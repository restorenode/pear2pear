// End-to-end check of lib/feed.js, the backend the worker runs:
//
//   1. Teacher creates a channel and publishes a file; a student subscribes and
//      receives it.
//   2. Teacher publishes a second file; the student downloads it automatically.
//   3. The student restarts: the channel and files are still there, offline.
//   4. The teacher goes offline; a latecomer subscribes and gets everything from the
//      restarted student, which rejoined the channel on boot.
//
// Run: npm test (local DHT testnet, Bare)

const Hyperswarm = require('hyperswarm')
const Corestore = require('corestore')
const createTestnet = require('hyperdht/testnet')
const path = require('bare-path')
const storage = require('bare-storage')
const fs = require('bare-fs')
const Feed = require('../lib/feed')

const ROOT = path.join(storage.ephemeral(), 'pear2pear-test', String(Date.now()))
const timer = setTimeout(() => fail('timed out'), 60_000)

main().catch((err) => fail(err.stack || err.message))

async function main() {
  const testnet = await createTestnet(3)
  const { bootstrap } = testnet

  const teacher = await startPeer('teacher', bootstrap)
  const key = await teacher.feed.create(
    'Workshop 1',
    'code',
    '  Slides and recordings.\r\n\n\n\nWeekly. '
  )
  const draft = await teacher.feed.publish(key, 'welcome.md', Buffer.from('# Draft!\n\n'))
  const final = await teacher.feed.publish(key, 'welcome.md', Buffer.from('# Welcome\n'))
  assert(
    !draft.replaced && final.replaced && (await teacher.feed.list())[0].files.length === 1,
    'publishing a name again replaces that file and says so'
  )
  assert((await teacher.feed.list())[0].title === 'Workshop 1', 'teacher sees its channel')
  // The name lookup before writing is slow on purpose, so the file fails to open first
  // (as it did in the packaged worker).
  const drive = teacher.feed.channels.get(key).drive
  const lookup = drive.entry
  drive.entry = async (...args) => {
    await new Promise((resolve) => setTimeout(resolve, 100))
    return lookup.apply(drive, args)
  }
  const missing = path.join(ROOT, 'missing.bin')
  const refused = await teacher.feed
    .publishStream(key, 'missing.bin', fs.createReadStream(missing))
    .then(
      () => null,
      (err) => err
    )
  drive.entry = lookup
  assert(refused && refused.code === 'ENOENT', 'a missing file is an error, not a crash')

  // 1. subscribe
  let student = await startPeer('student', bootstrap)
  await student.feed.subscribe('pear2pear://' + key)
  await waitFor(student.feed, (c) => c.complete && c.files.length === 1, 'student got file 1')
  const text = await student.feed.read(key, '/files/welcome.md')
  assert(text.toString() === '# Welcome\n', 'student has the exact content')

  // 2. live update, streamed from disk
  fs.mkdirSync(ROOT, { recursive: true })
  const source = path.join(ROOT, 'slides.bin')
  fs.writeFileSync(source, Buffer.alloc(1024 * 1024, 7))
  await teacher.feed.publishStream(key, 'slides.bin', fs.createReadStream(source))
  await waitFor(student.feed, (c) => c.complete && c.files.length === 2, 'student got file 2')
  await waitFor(student.feed, (c) => c.sync === 'ready', 'student sync state is ready')
  assert((await teacher.feed.list())[0].sync === 'published', 'teacher sync state is published')
  const [got] = await student.feed.list()
  assert(
    got.bytes.total === 10 + 1024 * 1024 &&
      got.bytes.local === got.bytes.total &&
      got.files.every((f) => f.bytes === f.size && !f.estimated) &&
      !got.bytes.estimated &&
      got.blocks.local === got.blocks.total &&
      got.blocks.total > 0,
    'student progress counts every byte and block, exactly'
  )

  // save a copy to disk
  const copy = path.join(ROOT, 'copy.bin')
  await pipe(
    await student.feed.createReadStream(key, '/files/slides.bin'),
    fs.createWriteStream(copy)
  )
  assert(fs.readFileSync(copy).equals(fs.readFileSync(source)), 'saved copy matches the original')

  await waitFor(student.feed, (c) => c.icon === 'code', 'student sees the publisher icon')
  const other = await teacher.feed.create('Odd icon', 'not-an-icon')
  const odd = (await teacher.feed.list()).find((c) => c.key === other)
  assert(odd.icon === 'default', 'unknown icon keys fall back to default')
  await student.feed.subscribe(other)
  await waitForChannel(
    student.feed,
    other,
    (c) => c.title === 'Odd icon' && c.complete && c.sync === 'ready',
    'an empty channel is complete after its metadata arrives'
  )
  const unseen = '00'.repeat(32)
  await student.feed.subscribe(unseen)
  const unknown = (await student.feed.list()).find((c) => c.key === unseen)
  assert(!unknown.title && !unknown.complete, 'a key without metadata is not complete')
  await student.feed.leave(unseen)

  let tooLong = null
  await teacher.feed.create('x'.repeat(61)).catch((err) => (tooLong = err))
  assert(tooLong !== null, 'titles over 60 characters are refused')

  // descriptions: cleaned, replicated, editable by the publisher only
  await waitFor(
    student.feed,
    (c) => c.description === 'Slides and recordings.\n\nWeekly.',
    'student sees the cleaned description'
  )
  await teacher.feed.describe(key, 'Now with exercises.')
  await waitFor(
    student.feed,
    (c) => c.description === 'Now with exercises.' && c.title === 'Workshop 1' && c.icon === 'code',
    'an edited description reaches the student; title and icon are kept'
  )
  let denied = null
  await student.feed.describe(key, 'hijack').catch((err) => (denied = err))
  assert(denied !== null, 'a subscriber cannot edit the description')
  let longText = null
  await teacher.feed.describe(key, 'x'.repeat(281)).catch((err) => (longText = err))
  assert(longText !== null, 'descriptions over 280 characters are refused')
  assert(
    (await teacher.feed.list()).find((c) => c.key === other).description === '',
    'no description is empty'
  )

  // 3. restart, offline
  await student.close()
  student = await startPeer('student', bootstrap, { offline: true })
  const [restored] = await student.feed.list()
  assert(
    restored && restored.title === 'Workshop 1' && restored.complete,
    'library and files survive a restart'
  )
  const emptyRestored = (await student.feed.list()).find((c) => c.key === other)
  assert(
    emptyRestored && emptyRestored.complete && emptyRestored.sync === 'ready',
    'an empty channel stays complete after an offline restart'
  )
  assert(
    restored.bytes.local === restored.bytes.total && restored.rate === 0,
    'progress after a restart comes from stored data'
  )
  await student.close()

  // 4. teacher offline, latecomer gets it from the restarted student
  student = await startPeer('student', bootstrap)
  await teacher.close()
  const latecomer = await startPeer('latecomer', bootstrap)
  await latecomer.feed.subscribe(key)
  await waitFor(latecomer.feed, (c) => c.complete && c.files.length === 2, 'latecomer got both')
  assert(latecomer.remotes.has(student.id), 'latecomer downloaded from the student')

  clearTimeout(timer)
  await latecomer.close()
  await student.close()
  await testnet.destroy()
  console.log('PASS')
}

async function startPeer(name, bootstrap, { offline = false } = {}) {
  const store = new Corestore(path.join(ROOT, name))
  const swarm = new Hyperswarm({ bootstrap: offline ? [] : bootstrap })
  const remotes = new Set()
  swarm.on('connection', (conn, info) => {
    remotes.add(info.publicKey.toString('hex'))
    conn.on('error', () => {})
    store.replicate(conn)
  })
  const feed = new Feed(store, swarm)
  feed.onerror = (err) => console.error(name + ': ' + err.message)
  await feed.ready()
  return {
    feed,
    remotes,
    id: swarm.keyPair.publicKey.toString('hex'),
    async close() {
      await swarm.destroy()
      await feed.close()
      await store.close()
    }
  }
}

function pipe(source, destination) {
  return new Promise((resolve, reject) => {
    source.pipe(destination, (err) => (err ? reject(err) : resolve()))
  })
}

async function waitFor(feed, predicate, what) {
  while (true) {
    const [state] = await feed.list()
    if (state && predicate(state)) return assert(true, what)
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

async function waitForChannel(feed, key, predicate, what) {
  while (true) {
    const state = (await feed.list()).find((c) => c.key === key)
    if (state && predicate(state)) return assert(true, what)
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

function assert(ok, what) {
  if (!ok) throw new Error('assertion failed: ' + what)
  console.log('  ok - ' + what)
}

function fail(reason) {
  console.error('FAIL: ' + reason)
  Bare.exit(1)
}
