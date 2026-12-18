// End-to-end check of the command line (bin/pear2pear.js) on a local DHT testnet, with
// every command as its own `bare` process, the way people run it:
//
//   1. The publisher creates a channel with a description, publishes files and seeds.
//   2. A subscriber joins (waits until complete), lists, shows, saves a byte-identical
//      copy, and shares readiness under a name.
//   3. The seeding publisher received the report: after it stops, `show` lists the
//      subscriber with reported and confirmed status kept apart.
//   4. A second process on a storage in use is refused with a clear message.
//   5. `leave` without --yes deletes nothing; with --yes it deletes the channel.
//
// Run: npm test (Node orchestrates, the CLI runs in Bare). With PEAR2PEAR_CLI set to an
// installed `pear2pear` command, that command is tested instead (npm run pack:cli).

const { spawn } = require('child_process')
const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const createTestnet = require('hyperdht/testnet')

const CLI = path.join(__dirname, '..', 'bin', 'pear2pear.js')
const INSTALLED = process.env.PEAR2PEAR_CLI
const run = (args, options) =>
  INSTALLED ? spawn(INSTALLED, args, options) : spawn('bare', [CLI, ...args], options)
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'pear2pear-cli-'))
const timer = setTimeout(() => fail('timed out'), 120_000)

main().catch((err) => fail(err.stack || err.message))

async function main() {
  const testnet = await createTestnet(3)
  const net = testnet.bootstrap.flatMap((n) => ['--bootstrap', n.host + ':' + n.port])
  const pub = (...args) => cli([...args, '-s', path.join(ROOT, 'pub'), ...net])
  const sub = (...args) => cli([...args, '-s', path.join(ROOT, 'sub'), ...net])

  // 1. publish
  const source = path.join(ROOT, 'lecture.bin')
  fs.writeFileSync(source, crypto.randomBytes(3 * 1024 * 1024 + 5))
  fs.writeFileSync(path.join(ROOT, 'notes.md'), '# Notes\n')
  const created = await pub(
    'create',
    'CLI Workshop',
    '--icon',
    'code',
    '--description',
    'Recorded weekly.'
  )
  const key = created.stdout.trim()
  assert(created.code === 0 && /^[0-9a-f]{64}$/.test(key), 'create prints the channel key')
  fs.mkdirSync(path.join(ROOT, 'other'))
  fs.writeFileSync(path.join(ROOT, 'other', 'notes.md'), 'a different file')
  const published = await pub(
    'publish',
    key,
    source,
    path.join(ROOT, 'notes.md'),
    path.join(ROOT, 'other', 'notes.md'),
    path.join(ROOT, 'missing.bin')
  )
  assert(
    published.code === 1 &&
      published.stdout.includes('added lecture.bin') &&
      published.stdout.includes('added notes.md') &&
      published.stderr.includes('missing.bin') &&
      published.stderr.includes('another file named notes.md'),
    'publish adds the real files and names the missing one and the same-name one'
  )
  const republished = await pub('publish', key, path.join(ROOT, 'notes.md'))
  assert(republished.stdout.trim() === 'replaced notes.md', 'publishing a name again says replaced')
  const seeder = start(['seed', '-s', path.join(ROOT, 'pub'), ...net])
  await seeder.waitFor('Seeding 1 channel')
  assert(true, 'seed starts')

  // 2. subscribe
  const joined = await sub('join', 'pear2pear://' + key)
  assert(
    joined.code === 0 && joined.stdout.includes('CLI Workshop: ready, 2 files'),
    'join waits until every file is here'
  )
  const listed = JSON.parse((await sub('list', '--json')).stdout)
  assert(
    listed.length === 1 &&
      listed[0].complete &&
      listed[0].description === 'Recorded weekly.' &&
      listed[0].bytes.local === 3 * 1024 * 1024 + 5 + 8 &&
      !listed[0].bytes.estimated,
    'list --json shows the channel, its description and exact bytes'
  )
  const shown = await sub('show', key)
  assert(
    shown.stdout.includes('lecture.bin') && shown.stdout.includes('Readiness: not shared'),
    'show lists files; readiness is off by default'
  )
  const copy = path.join(ROOT, 'copy.bin')
  const saved = await sub('save', key, 'lecture.bin', copy)
  assert(
    saved.code === 0 && fs.readFileSync(copy).equals(fs.readFileSync(source)),
    'save writes a byte-identical copy'
  )
  const again = await sub('save', key, 'lecture.bin', copy)
  assert(again.code === 1 && again.stderr.includes('already exists'), 'save never overwrites')
  const shared = await sub('share', key, '--name', 'Robin')
  assert(
    shared.code === 0 && shared.stdout.includes('as "Robin"'),
    'share records consent with a name'
  )
  const synced = await sub('sync')
  assert(synced.code === 0, 'sync exits once everything is here')

  // 3. the publisher got the report
  await seeder.stop()
  const report = JSON.parse((await pub('show', key, '--json')).stdout).readiness
  const robin = report.subscribers.find((s) => s.report.name === 'Robin')
  assert(
    robin && robin.report.sync === 'ready' && robin.report.files.local === 2,
    'the publisher has Robin’s reported status'
  )
  assert(!robin.connected && robin.confirmed === null, 'offline, so nothing is shown as confirmed')
  const text = (await pub('show', key)).stdout
  assert(
    text.includes('Robin  reported: last reported ready, 2 of 2 files  confirmed: not connected'),
    'show prints reported and confirmed apart'
  )

  // 4. storage in use
  const busy = start(['seed', '-s', path.join(ROOT, 'sub'), ...net])
  await busy.waitFor('Seeding')
  const blocked = await sub('list')
  assert(
    blocked.code === 1 && blocked.stderr.includes('in use by another Pear2Pear process'),
    'a locked storage is refused clearly'
  )
  await busy.stop()

  // 5. leave
  const dry = await sub('leave', key)
  assert(dry.code === 1 && dry.stdout.includes('--yes'), 'leave without --yes only explains')
  assert(JSON.parse((await sub('list', '--json')).stdout).length === 1, 'and deletes nothing')
  const left = await sub('leave', key, '--yes')
  assert(
    left.code === 0 && left.stdout.includes('Left "CLI Workshop", freed 3.1 MB'),
    'leave --yes deletes the channel'
  )
  assert(JSON.parse((await sub('list', '--json')).stdout).length === 0, 'the library is empty')

  // 6. A genuinely empty channel finishes join and sync, even after going offline.
  const emptyKey = (await pub('create', 'Empty workshop')).stdout.trim()
  const emptySeeder = start(['seed', '-s', path.join(ROOT, 'pub'), ...net])
  await emptySeeder.waitFor('Seeding 2 channels')
  const emptyJoin = await sub('join', emptyKey)
  assert(
    emptyJoin.code === 0 && emptyJoin.stdout.includes('Empty workshop: ready, 0 files'),
    'join exits after synchronizing an empty channel'
  )
  const emptySync = await sub('sync')
  assert(emptySync.code === 0, 'sync exits with an empty subscribed channel')
  await emptySeeder.stop()
  const emptyOffline = JSON.parse((await sub('show', emptyKey, '--json')).stdout)
  assert(
    emptyOffline.complete && emptyOffline.sync === 'ready' && emptyOffline.files.length === 0,
    'an empty channel remains complete while offline'
  )

  clearTimeout(timer)
  await testnet.destroy()
  fs.rmSync(ROOT, { recursive: true, force: true })
  console.log('PASS')
}

// Runs one CLI command to completion.
function cli(args) {
  return new Promise((resolve) => {
    const child = run(args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr += d))
    child.on('exit', (code) => resolve({ code, stdout, stderr }))
  })
}

// A long-running CLI process (seed), in its own process group: `bare` on PATH can be a
// Node wrapper, and the signal must reach the real Bare process.
function start(args) {
  const child = run(args, { stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  let output = ''
  child.stdout.on('data', (d) => (output += d))
  child.stderr.on('data', (d) => (output += d))
  const exited = new Promise((resolve) => child.on('exit', resolve))
  return {
    async waitFor(text) {
      while (!output.includes(text)) await new Promise((resolve) => setTimeout(resolve, 100))
    },
    async stop() {
      process.kill(-child.pid, 'SIGINT') // graceful-goodbye closes the store
      await exited
      while (groupAlive(child.pid)) await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }
}

function groupAlive(pid) {
  try {
    process.kill(-pid, 0)
    return true
  } catch {
    return false
  }
}

function assert(ok, what) {
  if (!ok) throw new Error('assertion failed: ' + what)
  console.log('  ok - ' + what)
}

function fail(reason) {
  console.error('FAIL: ' + reason)
  process.exit(1)
}
