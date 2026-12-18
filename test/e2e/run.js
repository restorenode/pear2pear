// Reliability scenarios across real processes on a local DHT testnet:
//
//   1. Large file streaming: the publisher adds a large file from disk. Peak memory
//      stays far below the file size.
//   2. Interrupted transfer: a subscriber is killed (SIGKILL) mid-download and
//      restarted. It resumes from what it already stored.
//   3. Reconnection: the publisher is killed mid-download and restarted. The running
//      subscriber reconnects and finishes without a restart.
//   4. Persistence + offline access: everything stops; the subscriber reopens with
//      no network at all, still lists the channel, and saves a byte-identical copy.
//   5. Re-seeding: the publisher stays offline; a second subscriber gets the whole
//      file from the first one.
//   6. Progress: what the app shows (lib/progress.js) matches the blocks actually
//      stored, never goes backwards, survives the restart, ends at the exact size,
//      and its speed matches the measured transfer rate.
//
// Run: npm run e2e               (1 GiB file)
//      E2E_SIZE_MB=4096 npm run e2e
// Needs `bare` on PATH (as npm test does) and about 4x the file size in free disk.

const { spawn, execFileSync } = require('child_process')
const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const createTestnet = require('hyperdht/testnet')

const SIZE_MB = Number(process.env.E2E_SIZE_MB || 1024)
const PEER = path.join(__dirname, 'peer.js')
const MEMORY_CAP_MB = 256 // streaming keeps memory flat whatever the file size
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'pear2pear-e2e-'))
const results = []
const processes = new Set()

main()
  .then(() => finish(0))
  .catch((err) => {
    console.error('\nFAIL', err.message)
    finish(1)
  })

async function main() {
  const testnet = await createTestnet(3)
  const bootstrap = testnet.bootstrap.map((n) => n.host + ':' + n.port).join(',')
  log('root ' + ROOT + ', file ' + SIZE_MB + ' MiB')

  const source = path.join(ROOT, 'lecture.bin')
  const sourceHash = await writeRandomFile(source, SIZE_MB)

  // 1. Large file streaming
  let pub = start('publisher', ['publish', dir('publisher'), bootstrap, source])
  const created = await pub.wait((e) => e.event === 'seeding', 'publisher seeding', 600_000)
  const key = created.key
  const published = pub.events.find((e) => e.event === 'published')
  check(
    'Large file streaming (publish)',
    pub.peakRssMb < MEMORY_CAP_MB,
    `${SIZE_MB} MiB added in ${seconds(published.ms)} s, publisher peak RSS ${pub.peakRssMb} MiB`
  )

  // 2. Interrupted transfer
  let a = start('subscriber-a', ['subscribe', dir('subscriber-a'), bootstrap, key])
  const before = await a.wait(
    (e) => e.event === 'progress' && e.length && e.local / e.length >= 0.3,
    'A at 30%'
  )
  a.kill()
  await a.exited
  const killedAt = await lastLocal('subscriber-a', bootstrap, key)
  a = start('subscriber-a', ['subscribe', dir('subscriber-a'), bootstrap, key])
  const resumed = await a.wait((e) => e.event === 'progress' && e.length, 'A reopened')
  check(
    'Interrupted transfer resumes',
    resumed.local >= killedAt.local && resumed.local > 0,
    `killed at ${pct(before)}, reopened with ${pct(resumed)} already stored`
  )

  // 3. Reconnection
  await a.wait((e) => e.event === 'progress' && e.local / e.length >= 0.6, 'A at 60%')
  const killedPublisherAt = Date.now()
  pub.kill()
  await pub.exited
  const stalled = await a.wait(
    (e) => e.t > killedPublisherAt && e.peers === 0,
    'A sees the publisher leave',
    120_000
  )
  await sleep(2000)
  pub = start('publisher', ['publish', dir('publisher'), bootstrap, source])
  await pub.wait((e) => e.event === 'seeding', 'publisher back')
  const done = await a.wait((e) => e.event === 'progress' && e.complete, 'A completes', 600_000)
  const progressAfterRestart = a.events.filter((e) => e.event === 'progress' && e.length)
  const killedFraction = killedAt.local / killedAt.length
  check(
    'Reconnection after the publisher restarts',
    done.complete,
    `A stalled as "${stalled.sync}" with 0 peers, then finished without a restart`
  )

  checkProgress(progressAfterRestart, killedFraction)

  // 4. Persistence + offline access
  a.kill()
  pub.kill()
  await Promise.all([a.exited, pub.exited])
  const copy = path.join(ROOT, 'copy.bin')
  const save = start('subscriber-a', ['save', dir('subscriber-a'), 'offline', key, copy])
  const opened = await save.wait((e) => e.event === 'opened', 'A reopened offline')
  await save.wait((e) => e.event === 'saved', 'A saved a copy offline', 600_000)
  const copyHash = await hashFile(copy)
  check(
    'Persistence and offline access',
    opened.title === 'E2E channel' && opened.files[0].local && copyHash === sourceHash,
    `no network: library listed "${opened.title}" (${opened.sync}), copy sha256 matches`
  )
  fs.rmSync(copy)

  // 5. Re-seeding: the publisher stays offline
  a = start('subscriber-a', ['subscribe', dir('subscriber-a'), bootstrap, key])
  await a.wait((e) => e.event === 'progress' && e.complete, 'A seeding')
  const startedB = Date.now()
  const b = start('subscriber-b', ['subscribe', dir('subscriber-b'), bootstrap, key])
  await b.wait((e) => e.event === 'progress' && e.complete, 'B completes from A', 600_000)
  const ms = Date.now() - startedB
  b.kill()
  a.kill()
  await Promise.all([a.exited, b.exited])
  const copyB = path.join(ROOT, 'copy-b.bin')
  const saveB = start('subscriber-b', ['save', dir('subscriber-b'), 'offline', key, copyB])
  await saveB.wait((e) => e.event === 'saved', 'B saved a copy', 600_000)
  check(
    'Subscriber re-seeds with the publisher offline',
    (await hashFile(copyB)) === sourceHash,
    `B received ${SIZE_MB} MiB from A in ${seconds(ms)} s (${Math.round(SIZE_MB / (ms / 1000))} MiB/s), sha256 matches; subscriber peak RSS ${b.peakRssMb} MiB`
  )

  await testnet.destroy()
}

// Compares the app's byte progress with the stored-block count over a whole download.
function checkProgress(events, killedFraction) {
  fs.writeFileSync(path.join(ROOT, 'progress.json'), JSON.stringify(events, null, 1)) // kept on failure
  let worst = 0
  let backwards = 0
  for (let i = 0; i < events.length; i++) {
    const e = events[i]
    const blocks = e.local / e.length
    const bytes = e.bytes.local / e.bytes.total
    worst = Math.max(worst, Math.abs(blocks - bytes))
    if (i && e.bytes.local < events[i - 1].bytes.local) backwards++
  }
  const first = events[0]
  const last = events[events.length - 1]

  // Reported speed vs the measured rate, over consecutive samples while data kept
  // arriving (the publisher's restart in between is a stall, not a slow transfer).
  let moved = 0
  let elapsed = 0
  let reportedSum = 0
  let intervals = 0
  for (let i = 1; i < events.length; i++) {
    const [before, after] = [events[i - 1], events[i]]
    // Samples come every 250 ms while bytes change; a longer gap is the stall.
    const gap = after.t - before.t
    if (!(before.rate > 0 && after.rate > 0) || after.complete || gap > 1000) continue
    moved += after.bytes.local - before.bytes.local
    elapsed += (after.t - before.t) / 1000
    reportedSum += after.rate
    intervals++
  }
  const measured = moved / elapsed
  const reported = reportedSum / Math.max(1, intervals)
  const ratio = reported / measured

  check(
    'Progress matches stored data',
    worst < 0.01 &&
      backwards === 0 &&
      first.bytes.local / first.bytes.total >= killedFraction - 0.01 &&
      last.complete &&
      last.bytes.local === last.bytes.total &&
      ratio > 0.5 &&
      ratio < 2,
    `${events.length} samples: max gap to stored blocks ${(worst * 100).toFixed(2)}%, ` +
      `${backwards} steps backwards, resumed at ${pct({ local: first.bytes.local, length: first.bytes.total })} ` +
      `(killed at ${Math.round(killedFraction * 100)}%), ended at ${last.bytes.local} of ${last.bytes.total} bytes; ` +
      `shown speed ${mib(reported)} MiB/s vs measured ${mib(measured)} MiB/s over ${intervals} intervals`
  )
}

// Reopens offline to read how much a killed peer had stored.
async function lastLocal(name, bootstrap, key) {
  const p = start(name + '-probe', ['subscribe', dir(name), 'offline', key])
  const e = await p.wait((e) => e.event === 'progress' && e.length, name + ' probe')
  p.kill()
  await p.exited
  return e
}

function start(name, args) {
  // `bare` on PATH is usually a Node wrapper that spawns the real runtime, so each
  // peer gets its own process group: kills and memory readings cover the real process.
  const child = spawn('bare', [PEER, ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true
  })
  const peer = { name, child, events: [], waiters: [], peakRssMb: 0 }
  processes.add(peer)
  peer.exited = new Promise((resolve) => child.once('exit', resolve)).then(() =>
    groupGone(child.pid)
  )
  child.once('exit', () => {
    processes.delete(peer)
    clearInterval(rss)
  })
  let buffer = ''
  child.stdout.on('data', (data) => {
    buffer += data
    let nl
    while ((nl = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, nl)
      buffer = buffer.slice(nl + 1)
      let event
      try {
        event = JSON.parse(line)
      } catch {
        continue
      }
      peer.events.push(event)
      if (event.event === 'error') console.error(`[${name}]`, event.message)
      for (const w of [...peer.waiters]) {
        if (w.predicate(event)) {
          peer.waiters.splice(peer.waiters.indexOf(w), 1)
          w.resolve(event)
        }
      }
    }
  })
  child.stderr.on('data', (d) => process.stderr.write(`[${name}] ${d}`))
  const rss = setInterval(() => {
    try {
      const rows = execFileSync('ps', ['-A', '-o', 'pgid=,rss=,comm=']).toString().split('\n')
      for (const row of rows) {
        const [pgid, kb, ...comm] = row.trim().split(/\s+/)
        if (Number(pgid) !== child.pid || !comm.join(' ').endsWith('/bare')) continue
        peer.peakRssMb = Math.max(peer.peakRssMb, Math.round(Number(kb) / 1024))
      }
    } catch {}
  }, 200)
  peer.kill = () => {
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {}
  }
  peer.wait = (predicate, what, timeout = 300_000) => {
    const seen = peer.events.find(predicate)
    if (seen) return Promise.resolve(seen)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out: ' + what)), timeout)
      peer.waiters.push({
        predicate,
        resolve: (e) => {
          clearTimeout(timer)
          log(`  ${name}: ${what}`)
          resolve(e)
        }
      })
      child.once('exit', (code) => {
        if (code) reject(new Error(`${name} exited with ${code} while waiting for: ${what}`))
      })
    })
  }
  return peer
}

function check(name, ok, detail) {
  results.push({ name, ok, detail })
  log((ok ? 'PASS ' : 'FAIL ') + name + ' — ' + detail)
  if (!ok) throw new Error(name)
}

async function writeRandomFile(file, mb) {
  const hash = crypto.createHash('sha256')
  const out = fs.createWriteStream(file)
  const chunk = 1024 * 1024
  for (let i = 0; i < mb; i++) {
    const data = crypto.randomBytes(chunk)
    hash.update(data)
    if (!out.write(data)) await new Promise((resolve) => out.once('drain', resolve))
  }
  await new Promise((resolve) => out.end(resolve))
  return hash.digest('hex')
}

function hashFile(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    fs.createReadStream(file)
      .on('data', (d) => hash.update(d))
      .on('end', () => resolve(hash.digest('hex')))
      .on('error', reject)
  })
}

// Resolves once no process of the peer's group is left (its storage lock is free).
async function groupGone(pgid) {
  for (;;) {
    try {
      process.kill(-pgid, 0)
    } catch {
      return
    }
    await sleep(50)
  }
}

const dir = (name) => path.join(ROOT, name)
const pct = (e) => Math.round((100 * e.local) / e.length) + '%'
const seconds = (ms) => (ms / 1000).toFixed(1)
const mib = (bytes) => (bytes / 1048576).toFixed(1)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const log = (line) => console.log(line)

function finish(code) {
  for (const p of processes) p.kill()
  console.log('\n' + results.map((r) => (r.ok ? '✔ ' : '✘ ') + r.name).join('\n'))
  if (code === 0) fs.rmSync(ROOT, { recursive: true, force: true })
  else console.log('kept ' + ROOT + ' for inspection')
  process.exit(code)
}
