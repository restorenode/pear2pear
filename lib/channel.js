// Pear2Pear channel primitives, shared by the Bare worker, the spike and a future CLI.
//
// A channel is one Hyperdrive. Its key is the channel id, its discovery key is the
// Hyperswarm topic, and /channel.json holds the channel's metadata. Only the
// publisher can write; every subscriber downloads the whole drive and announces the
// topic as a server, so it can serve the content to later subscribers even when the
// publisher is offline.
//
// Runtime-agnostic on purpose: no Node or Bare builtins, so it resolves the same in
// Bare (worker, CLI) and Node.

const Hyperdrive = require('hyperdrive')

const MANIFEST = '/channel.json'

// Channel icon keys (design handoff, assets/channel-icons). Stored in the manifest so
// subscribers see the publisher's choice; missing or unknown means 'default'.
const ICONS = [
  'default',
  'code',
  'network',
  'language',
  'ai',
  'camera',
  'music',
  'book',
  'video',
  'art',
  'science',
  'fitness'
]

function iconKey(icon) {
  return ICONS.includes(icon) ? icon : 'default'
}

// Each created channel gets its own corestore namespace, so one store can hold many
// channels without their writable cores colliding. A created channel can later be
// reopened writable with openChannel(store, key): corestore keeps its key pair.
async function createChannel(store, { title, icon }) {
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2)
  const drive = new Hyperdrive(store.namespace('pear2pear/channel/' + id))
  await drive.ready()
  const manifest = { title, icon: iconKey(icon), createdAt: new Date().toISOString() }
  await drive.put(MANIFEST, Buffer.from(JSON.stringify(manifest)))
  return drive
}

async function openChannel(store, key) {
  const drive = new Hyperdrive(store, key)
  await drive.ready()
  return drive
}

async function readManifest(drive) {
  const data = await drive.get(MANIFEST)
  return data ? JSON.parse(data.toString()) : null
}

function publish(drive, path, data) {
  return drive.put(path, data)
}

// Publisher and subscribers join the same way: client to find peers who have the
// content, server so that peers who need it can find us. The server side is what
// turns a subscriber into a distributor. The caller's swarm must already run
// store.replicate on every connection.
function joinChannel(swarm, drive) {
  const done = drive.findingPeers()
  const discovery = swarm.join(drive.discoveryKey, { client: true, server: true })
  swarm.flush().then(done, done)
  return discovery
}

// Fetch the latest version and every file in it. Resolves true only if every file's
// content is stored locally: Download#done() swallows individual failures, so the
// result is checked rather than trusted.
async function mirrorChannel(drive) {
  await drive.update({ wait: true })
  await drive.download('/').done()
  return drive.has('/')
}

async function stats(drive) {
  const blobs = await drive.getBlobs()
  return {
    version: drive.version,
    metadata: { length: drive.core.length, contiguous: drive.core.contiguousLength },
    content: { length: blobs.core.length, contiguous: blobs.core.contiguousLength },
    peers: drive.core.peers.length
  }
}

module.exports = {
  MANIFEST,
  ICONS,
  iconKey,
  createChannel,
  openChannel,
  readManifest,
  publish,
  joinChannel,
  mirrorChannel,
  stats
}
