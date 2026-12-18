// One Pear2Pear peer in its own Bare process, so test/e2e/run.js can kill and restart
// it like a user quitting the app or losing power. Runs lib/feed.js, the backend the
// worker runs, and reads and writes files with bare-fs like the worker does.
//
//   bare test/e2e/peer.js publish   <storage> <bootstrap|offline> <file>
//   bare test/e2e/peer.js subscribe <storage> <bootstrap|offline> <key>
//   bare test/e2e/peer.js save      <storage> <bootstrap|offline> <key> <dest>
//
// Prints one JSON object per line. bootstrap = "host:port,host:port"; "public" uses the
// public DHT (to pair with the desktop app on any machine); "offline" means no DHT at
// all, so nothing can connect.

const Hyperswarm = require('hyperswarm')
const Corestore = require('corestore')
const fs = require('bare-fs')
const path = require('bare-path')
const Feed = require('../../lib/feed')

const [mode, storageDir, bootstrapArg, ...rest] = Bare.argv.slice(2)

const bootstrap =
  bootstrapArg === 'public'
    ? undefined
    : bootstrapArg === 'offline'
      ? []
      : bootstrapArg.split(',').map((hostPort) => {
          const [host, port] = hostPort.split(':')
          return { host, port: Number(port) }
        })

const out = (event) => console.log(JSON.stringify({ t: Date.now(), ...event }))

main().catch((err) => {
  out({ event: 'error', message: err.stack || err.message })
  Bare.exit(1)
})

async function main() {
  const store = new Corestore(storageDir)
  const swarm = new Hyperswarm({ bootstrap })
  swarm.on('connection', (conn) => {
    conn.on('error', () => {})
    store.replicate(conn)
  })
  const feed = new Feed(store, swarm)
  feed.onerror = (err) => out({ event: 'feed-error', message: err.message })
  await feed.ready()

  if (mode === 'publish') return publish(feed, rest[0])
  if (mode === 'subscribe') return subscribe(feed, rest[0])
  if (mode === 'save') return save(feed, rest[0], rest[1], store, swarm)
  throw new Error('Unknown mode ' + mode)
}

// Reuses the channel already in this storage, so a restarted publisher seeds the
// same key instead of creating a new channel.
async function publish(feed, file) {
  const name = path.basename(file)
  let [channel] = await feed.list()
  if (!channel) {
    const key = await feed.create('E2E channel', 'code')
    ;[channel] = await feed.list()
    out({ event: 'created', key })
  }
  if (!channel.files.some((f) => f.path === '/files/' + name)) {
    const started = Date.now()
    await feed.publishStream(channel.key, name, fs.createReadStream(file))
    out({ event: 'published', key: channel.key, ms: Date.now() - started })
  }
  out({ event: 'seeding', key: channel.key })
  setInterval(async () => {
    const [c] = await feed.list()
    out({ event: 'state', peers: c.peers })
  }, 1000)
}

// Reports two views of the same download: blocks stored locally out of the blob
// core's length, counted here with core.has(), and the byte progress the app shows.
async function subscribe(feed, key) {
  await feed.subscribe(key)
  const entry = feed.channels.get(key)
  let last = -1
  const report = async () => {
    const [c] = await feed.list()
    const blobs = entry.drive.blobs
    const length = blobs ? blobs.core.length : 0
    const local = blobs ? await localBlocks(blobs.core) : 0
    if (local === last && !c.complete) return out({ event: 'tick', peers: c.peers, sync: c.sync })
    last = local
    out({
      event: 'progress',
      local,
      length,
      bytes: c.bytes, // what the app shows, from lib/progress.js
      rate: c.rate,
      peers: c.peers,
      sync: c.sync,
      complete: c.complete
    })
  }
  await report()
  setInterval(report, 250)
}

async function localBlocks(core) {
  let count = 0
  const step = 256
  for (let i = 0; i < core.length; i += step) {
    const end = Math.min(core.length, i + step)
    if (await core.has(i, end)) count += end - i
    else for (let j = i; j < end; j++) if (await core.has(j)) count++
  }
  return count
}

// Saves a copy straight from local storage, the way "Save a copy…" does.
async function save(feed, key, dest, store, swarm) {
  const [c] = await feed.list()
  out({ event: 'opened', title: c.title, sync: c.sync, peers: c.peers, files: c.files })
  const file = c.files[0]
  const source = await feed.createReadStream(key, file.path)
  await new Promise((resolve, reject) => {
    source.pipe(fs.createWriteStream(dest), (err) => (err ? reject(err) : resolve()))
  })
  out({ event: 'saved', dest })
  await swarm.destroy()
  await feed.close()
  await store.close()
  Bare.exit(0)
}
