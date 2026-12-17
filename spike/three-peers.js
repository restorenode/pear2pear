// Milestone 1 spike: subscribers become distributors.
//
//   1. Publisher creates a channel and publishes files.
//   2. Subscriber A downloads the whole channel from the publisher.
//   3. The publisher goes offline.
//   4. Subscriber B, with empty storage, downloads the channel from A.
//
// Run: npm run spike            (local DHT testnet, deterministic, offline)
//      npm run spike -- --public (public HyperDHT)
//
// Each peer has its own Corestore and Hyperswarm, so they are as independent as
// separate processes; only the event loop is shared.

const Hyperswarm = require('hyperswarm')
const Corestore = require('corestore')
const createTestnet = require('hyperdht/testnet')
const path = require('bare-path')
const storage = require('bare-storage')
const channel = require('../lib/channel')

const PUBLIC = Bare.argv.includes('--public')
const TIMEOUT = PUBLIC ? 120_000 : 30_000
const ROOT = path.join(storage.ephemeral(), 'pear2pear-spike', String(Date.now()))

const FILES = {
  '/lessons/01-welcome.md': Buffer.from('# Welcome to Pear2Pear\n\nNo servers were harmed.\n'),
  '/media/lecture.bin': pattern(4 * 1024 * 1024) // 4 MiB, spans many blocks
}

const timer = setTimeout(() => fail(`timed out after ${TIMEOUT / 1000}s`), TIMEOUT)

main().catch((err) => fail(err.stack || err.message))

async function main() {
  const testnet = PUBLIC ? null : await createTestnet(3)
  const bootstrap = testnet ? testnet.bootstrap : undefined
  log(`network: ${PUBLIC ? 'public HyperDHT' : 'local testnet'}, storage: ${ROOT}`)

  const publisher = createPeer('publisher', bootstrap)
  const subA = createPeer('subscriber-A', bootstrap)
  const subB = createPeer('subscriber-B', bootstrap)

  // 1. Publish
  const pubDrive = await channel.createChannel(publisher.store, { title: 'Intro to Pear' })
  for (const [file, data] of Object.entries(FILES)) await channel.publish(pubDrive, file, data)
  await channel.joinChannel(publisher.swarm, pubDrive).flushed()
  log(`publisher: channel ${pubDrive.key.toString('hex')} published, announced`)

  // 2. A downloads from the publisher
  const driveA = await channel.openChannel(subA.store, pubDrive.key)
  const discoveryA = channel.joinChannel(subA.swarm, driveA)
  assert(await channel.mirrorChannel(driveA), 'A holds every file')
  await verify(driveA, 'subscriber-A')
  assert(subA.remotes.has(publisher.id), 'A downloaded while connected to the publisher')
  // A must be findable on the DHT before the publisher leaves.
  await discoveryA.flushed()
  log('subscriber-A: mirrored channel, announced as a seeder', await channel.stats(driveA))

  // 3. Publisher goes offline
  await publisher.close()
  log('publisher: offline')

  // 4. B downloads with the publisher gone
  const driveB = await channel.openChannel(subB.store, pubDrive.key)
  channel.joinChannel(subB.swarm, driveB)
  assert(await channel.mirrorChannel(driveB), 'B holds every file')
  await verify(driveB, 'subscriber-B')
  assert(subB.remotes.has(subA.id), 'B connected to A')
  assert(!subB.remotes.has(publisher.id), 'B never connected to the publisher')
  log('subscriber-B: mirrored channel from A', await channel.stats(driveB))

  clearTimeout(timer)
  await subA.close()
  await subB.close()
  if (testnet) await testnet.destroy()
  log('PASS: subscriber-B received the channel from subscriber-A after the publisher left')
}

function createPeer(name, bootstrap) {
  const store = new Corestore(path.join(ROOT, name))
  const swarm = new Hyperswarm({ bootstrap })
  const remotes = new Set()
  const id = swarm.keyPair.publicKey.toString('hex')

  swarm.on('connection', (conn, info) => {
    const remote = info.publicKey.toString('hex')
    remotes.add(remote)
    log(`${name}: connected to ${remote.slice(0, 8)}`)
    conn.on('error', () => {}) // a peer going offline resets its connections
    store.replicate(conn)
  })

  async function close() {
    await swarm.destroy()
    await store.close()
  }

  return { name, id, store, swarm, remotes, close }
}

async function verify(drive, name) {
  const manifest = await channel.readManifest(drive)
  assert(manifest && manifest.title === 'Intro to Pear', `${name} read the manifest`)
  for (const [file, data] of Object.entries(FILES)) {
    // wait: false reads local storage only, proving the bytes are on this peer.
    const local = await drive.get(file, { wait: false })
    assert(local && local.equals(data), `${name} has an exact copy of ${file}`)
  }
}

function pattern(size) {
  const buf = Buffer.alloc(size)
  for (let i = 0; i < size; i++) buf[i] = (i * 31 + 7) % 251
  return buf
}

function assert(ok, what) {
  if (!ok) throw new Error('assertion failed: ' + what)
  log('  ok - ' + what)
}

function log(...args) {
  console.log(...args)
}

function fail(reason) {
  console.error('FAIL: ' + reason)
  Bare.exit(1)
}
