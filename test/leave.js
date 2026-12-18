// End-to-end check of leaving channels and deleting their storage (lib/feed.js):
//
//   1. A subscriber who shares readiness leaves while the publisher is connected: the
//      channel is gone, both of its cores are deleted from storage, the publisher
//      drops the readiness report, and it stays gone after a restart.
//   2. Joining again downloads everything again.
//   3. A removal interrupted before the storage was deleted is finished on the next
//      start.
//   4. The publisher deletes its channel: its cores and stored reports are gone, while
//      a subscriber keeps a complete copy and can still read it.
//
// Run: npm test (local DHT testnet, Bare)

const Hyperswarm = require('hyperswarm')
const Corestore = require('corestore')
const createTestnet = require('hyperdht/testnet')
const path = require('bare-path')
const storage = require('bare-storage')
const Feed = require('../lib/feed')

const ROOT = path.join(storage.ephemeral(), 'pear2pear-leave', String(Date.now()))
const timer = setTimeout(() => fail('timed out'), 90_000)

main().catch((err) => fail(err.stack || err.message))

async function main() {
  const testnet = await createTestnet(3)
  const { bootstrap } = testnet

  let teacher = await startPeer('teacher', bootstrap)
  const key = await teacher.feed.create('Workshop 1', 'code')
  await teacher.feed.publish(key, 'welcome.md', Buffer.from('# Welcome\n'))
  await teacher.feed.publish(key, 'slides.bin', Buffer.alloc(200 * 1024, 7))

  const otherKey = await teacher.feed.create('Workshop 2')
  await teacher.feed.publish(otherKey, 'notes.md', Buffer.from('notes'))

  let dana = await startPeer('dana', bootstrap)
  await dana.feed.subscribe(otherKey)
  await dana.feed.subscribe(key)
  await dana.feed.setSharing(key, true, 'Dana')
  await waitFor(dana.feed, key, (c) => c.complete, 'Dana has every file')
  await waitFor(
    teacher.feed,
    key,
    (c) => c.readiness.subscribers.some((s) => s.connected),
    'the teacher sees Dana sharing'
  )
  const cores = await coreKeys(dana.feed, key)
  assert(cores.length === 2 && (await stored(dana.store, cores)) === 2, 'Dana stores both cores')

  // 1. leave
  const result = await dana.feed.leave(key)
  assert(
    result.withdrawn && result.freed === 10 + 200 * 1024,
    'leave withdrew readiness and freed every byte'
  )
  const left = await dana.feed.list()
  assert(left.length === 1 && left[0].key === otherKey, 'the channel is gone from Dana’s library')
  await waitFor(dana.feed, otherKey, (c) => c.complete, 'her other channel is untouched')
  const notes = await dana.feed.read(otherKey, '/files/notes.md')
  assert(notes.toString() === 'notes', 'and still readable (the shared store stays open)')
  await dana.feed.leave(otherKey)
  assert((await stored(dana.store, cores)) === 0, 'both cores are deleted from storage')
  await waitFor(
    teacher.feed,
    key,
    (c) => c.readiness.subscribers.length === 0,
    'the teacher dropped Dana’s report'
  )
  await dana.close()
  dana = await startPeer('dana', bootstrap)
  assert((await dana.feed.list()).length === 0, 'still gone after a restart')
  assert((await stored(dana.store, cores)) === 0, 'and nothing came back on disk')

  // 2. join again
  await dana.feed.subscribe(key)
  await waitFor(
    dana.feed,
    key,
    (c) => c.complete && c.files.length === 2,
    'joining again downloads everything'
  )
  const [again] = await dana.feed.list()
  assert(again.share.on === false, 'readiness sharing starts off again')

  // 3. interrupted removal
  await dana.feed.library.append({ type: 'remove', key })
  await dana.close()
  dana = await startPeer('dana', bootstrap)
  assert((await dana.feed.list()).length === 0, 'a recorded removal holds after a crash')
  await until(async () => (await stored(dana.store, cores)) === 0)
  assert(true, 'the next start finished deleting the storage')
  await until(async () => {
    for (let i = dana.feed.library.length - 1; i >= 0; i--) {
      const record = await dana.feed.library.get(i)
      if (record.key === key) return record.type === 'purged'
    }
    return false
  })
  assert(true, 'and recorded it')

  // 4. publisher deletes; a subscriber's copy survives
  const sam = await startPeer('sam', bootstrap)
  await sam.feed.subscribe(key)
  await waitFor(sam.feed, key, (c) => c.complete, 'Sam has every file')
  const teacherCores = await coreKeys(teacher.feed, key)
  await teacher.feed.leave(key)
  const remaining = await teacher.feed.list()
  assert(
    !remaining.some((c) => c.key === key) && remaining.length === 1,
    'the teacher’s channel is deleted, the other kept'
  )
  assert((await stored(teacher.store, teacherCores)) === 0, 'its cores are deleted from storage')
  assert(!teacher.feed.reports.received.has(key), 'its readiness reports are deleted')
  await teacher.close()
  teacher = await startPeer('teacher', bootstrap)
  const restarted = await teacher.feed.list()
  assert(
    !teacher.feed.reports.received.has(key) &&
      restarted.length === 1 &&
      restarted[0].key === otherKey &&
      restarted[0].writable,
    'both stay deleted after a restart; the other channel is still writable'
  )
  const text = await sam.feed.read(key, '/files/welcome.md')
  const [samState] = await sam.feed.list()
  assert(
    text.toString() === '# Welcome\n' && samState.complete,
    'Sam keeps a complete, readable copy'
  )

  clearTimeout(timer)
  await sam.close()
  await dana.close()
  await teacher.close()
  await testnet.destroy()
  console.log('PASS')
}

async function coreKeys(feed, key) {
  const drive = feed.channels.get(key).drive
  const blobs = await drive.getBlobs()
  return [drive.core.discoveryKey, blobs.core.discoveryKey]
}

async function stored(store, discoveryKeys) {
  let n = 0
  for (const discoveryKey of discoveryKeys) if (await store.storage.hasCore(discoveryKey)) n++
  return n
}

async function startPeer(name, bootstrap) {
  const store = new Corestore(path.join(ROOT, name))
  const swarm = new Hyperswarm({ bootstrap })
  swarm.on('connection', (conn) => {
    conn.on('error', () => {})
    store.replicate(conn)
  })
  const feed = new Feed(store, swarm)
  feed.onerror = (err) => console.error(name + ': ' + err.message)
  await feed.ready()
  return {
    feed,
    store,
    async close() {
      await swarm.destroy()
      await feed.close()
      await store.close()
    }
  }
}

async function waitFor(feed, key, predicate, what) {
  await until(async () => {
    const state = (await feed.list()).find((c) => c.key === key)
    return state && predicate(state)
  })
  assert(true, what)
}

async function until(check) {
  while (!(await check())) await new Promise((resolve) => setTimeout(resolve, 100))
}

function assert(ok, what) {
  if (!ok) throw new Error('assertion failed: ' + what)
  console.log('  ok - ' + what)
}

function fail(reason) {
  console.error('FAIL: ' + reason)
  Bare.exit(1)
}
