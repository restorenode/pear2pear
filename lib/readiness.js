// Opt-in subscriber readiness: subscribers who choose to may tell the publisher how
// far their copy is. Off by default, per channel. Two kinds of information, never
// mixed up:
//
// - Reported: what the subscriber's app says (sync state, files and blocks it holds,
//   the channel version it has). Sent only after consent, and only to a peer that
//   proved it is the publisher. It can be wrong or stale; the UI says it's reported.
// - Confirmed: what the publisher can see on the subscriber's device over the
//   connection, from the blocks the subscriber announced through Hypercore's
//   replication (see `confirmed`). Only while connected, and only for subscribers
//   who report, so nobody appears without consent.
//
// The publisher proves itself on every connection by signing the connection's Noise
// handshake hash with the channel's signing key; subscribers check it against the
// key in the channel's Hypercore manifest. A subscriber identifies itself with a key
// pair of its own for that channel (derived from its Corestore, so it is stable across
// restarts but different for every channel: publishers can't link one subscriber
// across channels), proven the same way, so nobody can report or withdraw for someone
// else. Messages travel as a Hypercore extension on the channel's metadata core, so
// peers without Pear2Pear readiness ignore them.
//
// Runtime-agnostic like the rest of lib/: no builtins.

const crypto = require('hypercore-crypto')

const EXTENSION = 'pear2pear/readiness'
const VERSION = 1
const MAX_NAME = 40
const SYNC = ['waiting', 'syncing', 'ready', 'error']
const PUBLISHER = Buffer.from('pear2pear/readiness/publisher/v1')
const SUBSCRIBER = Buffer.from('pear2pear/readiness/subscriber/v1')
const HEX_SIGNATURE = /^[0-9a-f]{128}$/
const HEX_KEY = /^[0-9a-f]{64}$/

// What gets signed: bound to the role, this channel and this connection, so a proof
// can't be replayed on another connection, for another channel or in another role.
function proofMessage(role, channelKey, handshakeHash) {
  return crypto.hash([role, channelKey, handshakeHash])
}

// The Corestore name of a subscriber's readiness key pair for one channel.
const identityName = (channelKey) => 'pear2pear/readiness/' + channelKey.toString('hex')

function handshakeHash(peer) {
  const hash = peer && peer.stream && peer.stream.handshakeHash
  return hash && hash.length ? hash : null
}

// Publisher side: a hello carrying the proof, or null if this peer can't get one.
function hello(core, peer) {
  const hash = handshakeHash(peer)
  if (!hash || !core.keyPair || !core.keyPair.secretKey) return null
  const signature = crypto.sign(proofMessage(PUBLISHER, core.key, hash), core.keyPair.secretKey)
  return { v: VERSION, type: 'publisher', proof: signature.toString('hex') }
}

// The channel's signing key, from its manifest: a single ed25519 signer. Null until
// the manifest has arrived, or for a channel with another signing setup.
function signerKey(core) {
  const manifest = core.manifest
  if (!manifest || !manifest.signers || manifest.signers.length !== 1) return null
  const signer = manifest.signers[0]
  if (signer.signature && signer.signature !== 'ed25519') return null
  return signer.publicKey || null
}

// Subscriber side: true when the hello proves this peer holds the channel's key.
// Null means "can't tell yet" (the manifest hasn't arrived), so the caller retries.
function verifyHello(core, peer, message) {
  const publicKey = signerKey(core)
  if (!publicKey) return null
  const hash = handshakeHash(peer)
  if (!hash || typeof message.proof !== 'string' || !HEX_SIGNATURE.test(message.proof)) {
    return false
  }
  const signed = proofMessage(PUBLISHER, core.key, hash)
  return crypto.verify(signed, Buffer.from(message.proof, 'hex'), publicKey)
}

// Subscriber side: adds the subscriber's identity and its proof for this connection
// to a report or withdrawal. Null if the connection has no handshake hash.
function sign(core, peer, identity, message) {
  const hash = handshakeHash(peer)
  if (!hash) return null
  const proof = crypto.sign(proofMessage(SUBSCRIBER, core.key, hash), identity.secretKey)
  return { ...message, from: identity.publicKey.toString('hex'), proof: proof.toString('hex') }
}

// Publisher side: the subscriber id (hex public key) a report or withdrawal proves,
// or null.
function sender(core, peer, message) {
  const hash = handshakeHash(peer)
  if (!hash || !HEX_KEY.test(message.from) || !HEX_SIGNATURE.test(message.proof)) return null
  const signed = proofMessage(SUBSCRIBER, core.key, hash)
  const ok = crypto.verify(
    signed,
    Buffer.from(message.proof, 'hex'),
    Buffer.from(message.from, 'hex')
  )
  return ok ? message.from : null
}

function cleanName(name) {
  const text = String(name || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return text.slice(0, MAX_NAME)
}

const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : 0)
const pair = (value) => {
  const local = count(value && value.local)
  const total = count(value && value.total)
  return { local: Math.min(local, total), total }
}

// What a sharing subscriber sends. `state` is the channel state from Feed#list.
function report(name, state) {
  return {
    v: VERSION,
    type: 'report',
    name: cleanName(name),
    sync: SYNC.includes(state.sync) ? state.sync : 'syncing',
    files: { local: state.files.filter((f) => f.local).length, total: state.files.length },
    blocks: pair(state.blocks),
    version: count(state.version)
  }
}

const withdraw = () => ({ v: VERSION, type: 'withdraw' })

// Validates anything that arrives over the wire; returns a clean copy or null.
function parse(message) {
  if (!message || typeof message !== 'object' || message.v !== VERSION) return null
  if (message.type === 'publisher') return { type: 'publisher', proof: message.proof }
  const signed = { from: String(message.from || ''), proof: String(message.proof || '') }
  if (message.type === 'withdraw') return { type: 'withdraw', ...signed }
  if (message.type !== 'report') return null
  return {
    type: 'report',
    ...signed,
    name: cleanName(message.name),
    sync: SYNC.includes(message.sync) ? message.sync : 'syncing',
    files: pair(message.files),
    blocks: pair(message.blocks),
    version: count(message.version)
  }
}

// Publisher side: how many of the files (blob ranges) the peer has announced it holds,
// from its remote bitfield. A lower bound: Hypercore announces a peer's contiguous
// blocks on connect and all of them once it holds the whole core, but not every
// block as it arrives. Reads replication internals (remoteBitfield,
// remoteContiguousLength); returns null if they're missing, so the UI says it can't
// confirm instead of guessing. Hypercore is pinned for this (package.json#overrides).
function confirmed(peer, ranges) {
  const bitfield = peer && peer.remoteBitfield
  if (!bitfield || typeof bitfield.firstUnset !== 'function') return null
  const contiguous = peer.remoteContiguousLength || 0
  let files = 0
  for (const { start, end } of ranges) {
    if (end <= start || contiguous >= end || bitfield.firstUnset(start) >= end) files++
  }
  return files
}

module.exports = {
  EXTENSION,
  VERSION,
  MAX_NAME,
  identityName,
  hello,
  verifyHello,
  sign,
  sender,
  signerKey,
  report,
  withdraw,
  parse,
  cleanName,
  confirmed
}
