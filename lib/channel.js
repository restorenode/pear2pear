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

// Optional channel description, in the manifest. Plain text: line breaks are kept
// (at most one blank line in a row), other control characters dropped. Subscribers
// clean what they read too, since a manifest can hold anything.
const MAX_DESCRIPTION = 280

function cleanDescription(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

// Each created channel gets its own corestore namespace, so one store can hold many
// channels without their writable cores colliding. A created channel can later be
// reopened writable with openChannel(store, key): corestore keeps its key pair.
async function createChannel(store, { title, icon, description }) {
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2)
  const drive = new Hyperdrive(store.namespace('pear2pear/channel/' + id))
  await drive.ready()
  const manifest = { title, icon: iconKey(icon), createdAt: new Date().toISOString() }
  description = cleanDescription(description)
  if (description) manifest.description = description
  await drive.put(MANIFEST, Buffer.from(JSON.stringify(manifest)))
  return drive
}

// Publisher only: merges `changes` into the manifest. Fields it doesn't know are kept,
// so a newer version's additions survive an older version's edit.
async function updateManifest(drive, changes) {
  const manifest = { ...((await readManifest(drive)) || {}), ...changes }
  for (const [name, value] of Object.entries(manifest)) {
    if (value === undefined || value === '') delete manifest[name]
  }
  await drive.put(MANIFEST, Buffer.from(JSON.stringify(manifest)))
  return manifest
}

// The drive gets its own Corestore session: Hyperdrive closes the store it is given,
// and closing one channel must not close the store every other channel (and the
// updater) shares.
async function openChannel(store, key) {
  const drive = new Hyperdrive(store.session(), key)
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
  MAX_DESCRIPTION,
  iconKey,
  cleanDescription,
  createChannel,
  updateManifest,
  openChannel,
  readManifest,
  publish,
  joinChannel,
  mirrorChannel,
  stats
}
