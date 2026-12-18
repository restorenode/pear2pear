// End-to-end check of opt-in readiness reporting (lib/readiness.js through lib/feed.js):
//
//   1. Two students subscribe; only Dana shares readiness. The teacher sees Dana
//      (reported ready, and confirmed holding every file), and only a count for the
//      student who didn't consent.
//   2. Reports go only to the peer that proved it's the publisher.
//   3. Dana goes offline: the teacher keeps her last report, unconfirmed. It survives
//      a teacher restart.
//   4. Dana stops sharing: the teacher deletes her report, also after a restart.
//   5. Forged or replayed publisher proofs and malformed reports are rejected.
//   6. A reporter flooding the publisher with reports is throttled.
//
// Run: npm test (local DHT testnet, Bare)

const Hyperswarm = require('hyperswarm')
const Corestore = require('corestore')
const createTestnet = require('hyperdht/testnet')
const path = require('bare-path')
const storage = require('bare-storage')
const Feed = require('../lib/feed')
const readiness = require('../lib/readiness')
const crypto = require('hypercore-crypto')

const ROOT = path.join(storage.ephemeral(), 'pear2pear-readiness', String(Date.now()))
const timer = setTimeout(() => fail('timed out'), 120_000)

main().catch((err) => fail(err.stack || err.message))

async function main() {
  const testnet = await createTestnet(3)
  const { bootstrap } = testnet

  let teacher = await startPeer('teacher', bootstrap)
  const key = await teacher.feed.create('Workshop 1', 'code')
  await teacher.feed.publish(key, 'welcome.md', Buffer.from('# Welcome\n'))
  await teacher.feed.publish(key, 'slides.bin', Buffer.alloc(300 * 1024, 7))

  // 1. Dana shares, Sam doesn't.
  let dana = await startPeer('dana', bootstrap)
  await dana.feed.subscribe(key)
  const danaId = await dana.readinessId(key)
  assert(danaId !== dana.id, 'Dana reports under a channel key, not her network key')
  const shared = await dana.feed.setSharing(key, true, '  Dana\n\u0007 ')
  assert(shared.on && shared.name === 'Dana', 'sharing is on, with a cleaned display name')
  const sam = await startPeer('sam', bootstrap)
  await sam.feed.subscribe(key)
  const samId = await sam.readinessId(key)
  await waitFor(sam.feed, (c) => c.complete, 'Sam (not sharing) has every file')

  const ready = await waitFor(
    teacher.feed,
    (c) => {
      const d = c.readiness.subscribers.find((s) => s.id === danaId)
      return d && d.connected && d.report.sync === 'ready' && d.confirmed?.files === 2
    },
    'teacher sees Dana: reported ready and confirmed holding 2 of 2 files'
  )
  const danaRow = ready.readiness.subscribers.find((s) => s.id === danaId)
  assert(
    danaRow.report.name === 'Dana' &&
      danaRow.report.files.local === 2 &&
      danaRow.report.files.total === 2 &&
      danaRow.confirmed.total === 2,
    'the report and the confirmation are separate fields'
  )
  assert(
    ready.readiness.subscribers.length === 1 &&
      !ready.readiness.subscribers.some((s) => s.id === sam.id || s.id === samId),
    'Sam, who did not consent, is not listed'
  )
  assert(ready.readiness.others >= 1, 'Sam is only part of a count of peers not sharing')
  const samState = (await sam.feed.list())[0]
  assert(samState.share && samState.share.on === false, 'sharing is off by default')

  // 2. Only the proven publisher hears from Dana.
  const danaEntry = dana.feed.channels.get(key)
  const verified = [...danaEntry.publishers].map((p) => p.remotePublicKey.toString('hex'))
  assert(verified.length === 1 && verified[0] === teacher.id, 'Dana verified only the teacher')
  assert(
    sam.feed.channels.get(key).live.size === 0 && !sam.feed.reports.received.has(key),
    'Sam, a fellow subscriber, received nothing from Dana'
  )
  assert((await dana.feed.list())[0].share.publisher, 'Dana sees that the publisher is connected')

  // 3. Dana goes offline; the teacher keeps her last report, without confirmation.
  await dana.close()
  await waitFor(
    teacher.feed,
    (c) => c.readiness.subscribers.some((s) => s.id === danaId && !s.connected),
    'Dana offline: shown as disconnected'
  )
  let [t] = await teacher.feed.list()
  let offline = t.readiness.subscribers.find((s) => s.id === danaId)
  assert(
    offline.report.sync === 'ready' && offline.confirmed === null && offline.report.at > 0,
    'her last report is kept, with its time, and nothing is confirmed'
  )

  await teacher.close()
  teacher = await startPeer('teacher', bootstrap)
  ;[t] = await teacher.feed.list()
  offline = t.readiness.subscribers.find((s) => s.id === danaId)
  assert(offline && offline.report.name === 'Dana', 'the last report survives a teacher restart')

  // 4. Dana comes back and stops sharing: the teacher forgets her.
  dana = await startPeer('dana', bootstrap)
  await waitFor(
    teacher.feed,
    (c) => c.readiness.subscribers.some((s) => s.id === danaId && s.connected),
    'Dana reconnects and reports again after both restarted'
  )
  ;[t] = await teacher.feed.list()
  assert(
    t.readiness.subscribers.length === 1 && (await dana.readinessId(key)) === danaId,
    'after restarting she is the same subscriber, not a second row'
  )
  await dana.feed.setSharing(key, false)
  await waitFor(
    teacher.feed,
    (c) => c.readiness.subscribers.length === 0,
    'Dana stopped sharing: removed'
  )
  await waitFor(dana.feed, (c) => !c.share.withdrawing, 'Dana delivered the withdrawal')
  await teacher.close()
  teacher = await startPeer('teacher', bootstrap)
  ;[t] = await teacher.feed.list()
  assert(t.readiness.subscribers.length === 0, 'the removal survives a teacher restart')

  // 5. Proofs and parsing.
  const publisherCore = teacher.feed.channels.get(key).drive.core
  const subscriberCore = dana.feed.channels.get(key).drive.core
  const peer = (hash) => ({ stream: { handshakeHash: Buffer.alloc(32, hash) } })
  const proof = readiness.hello(publisherCore, peer(1))
  assert(readiness.verifyHello(subscriberCore, peer(1), proof) === true, 'a real proof verifies')
  assert(readiness.verifyHello(subscriberCore, peer(2), proof) === false, 'a replayed proof fails')
  const forged = { ...proof, proof: proof.proof.replace(/^./, (x) => (x === 'a' ? 'b' : 'a')) }
  assert(readiness.verifyHello(subscriberCore, peer(1), forged) === false, 'a forged proof fails')
  assert(readiness.hello(subscriberCore, peer(1)) === null, 'a subscriber cannot make a proof')
  const identity = dana.feed.channels.get(key).identity
  const report = readiness.sign(subscriberCore, peer(3), identity, { v: 1, type: 'report' })
  assert(readiness.sender(publisherCore, peer(3), report) === danaId, 'a signed report names Dana')
  assert(
    readiness.sender(publisherCore, peer(4), report) === null,
    'replayed on another connection: rejected'
  )
  const other = '0'.repeat(63) + '1'
  assert(
    readiness.sender(publisherCore, peer(3), { ...report, from: other }) === null,
    'claiming to be someone else: rejected'
  )
  const otherChannel = await dana.store.createKeyPair(readiness.identityName(Buffer.alloc(32, 9)))
  assert(
    otherChannel.publicKey.toString('hex') !== danaId,
    'her key differs per channel, so channels cannot be linked'
  )
  assert(
    readiness.parse({ v: 1, type: 'report', name: 'x'.repeat(500) }).name.length === 40,
    'long names are cut'
  )
  assert(
    readiness.parse({ v: 1, type: 'report', sync: 'hacked', files: { local: 9, total: 2 } }).files
      .local === 2 && readiness.parse({ v: 1, type: 'report', sync: 'hacked' }).sync === 'syncing',
    'impossible counts and unknown states are clamped'
  )
  assert(
    readiness.parse({ v: 2, type: 'report' }) === null && readiness.parse('x') === null,
    'unknown messages are dropped'
  )

  // 6. One reporter can't flood the teacher's disk.
  const entry = teacher.feed.channels.get(key)
  const spam = (sync) =>
    readiness.sign(subscriberCore, peer(3), identity, {
      v: 1,
      type: 'report',
      name: 'Dana',
      sync,
      files: { local: 1, total: 2 },
      blocks: { local: 1, total: 2 },
      version: 1
    })
  const stored = teacher.feed.reports.length
  for (let i = 0; i < 50; i++) {
    teacher.feed._onReadiness(entry, spam(i % 2 ? 'ready' : 'syncing'), peer(3))
  }
  await new Promise((resolve) => setTimeout(resolve, 200))
  assert(
    entry.live.get(danaId).report.sync === 'syncing' && teacher.feed.reports.length === stored + 1,
    'a burst of 50 different reports: the first is taken and stored, the rest dropped'
  )
  await new Promise((resolve) => setTimeout(resolve, 1100))
  teacher.feed._onReadiness(entry, spam('ready'), peer(3))
  await new Promise((resolve) => setTimeout(resolve, 200))
  assert(
    entry.live.get(danaId).report.sync === 'ready' && teacher.feed.reports.length === stored + 1,
    'a change a second later is shown live but not stored yet'
  )
  await teacher.close()
  teacher = await startPeer('teacher', bootstrap)
  ;[t] = await teacher.feed.list()
  assert(
    t.readiness.subscribers.find((s) => s.id === danaId)?.report.sync === 'ready',
    'the latest report is stored when the teacher closes'
  )

  // 7. Many reporter identities: storage stays bounded. A teacher with small limits
  // (5 reporters, compaction from 20 records) hears from 10 made-up subscribers.
  const limits = { maxReporters: 5, compactAt: 20 }
  await teacher.close()
  teacher = await startPeer('teacher', bootstrap, limits)
  const channelEntry = teacher.feed.channels.get(key)
  const core = channelEntry.drive.core
  const fakes = []
  for (let i = 0; i < 10; i++) fakes.push({ identity: crypto.keyPair(), peer: peer(20 + i) })
  const say = (fake, sync, local) => {
    const message = { v: 1, type: 'report', name: 'S', sync, files: { local, total: 2 } }
    teacher.feed._onReadiness(
      channelEntry,
      readiness.sign(core, fake.peer, fake.identity, message),
      fake.peer
    )
    core.emit('peer-remove', fake.peer) // and goes offline: its report is stored
  }
  for (const fake of fakes) {
    say(fake, 'ready', 2)
    await new Promise((resolve) => setTimeout(resolve, 5)) // distinct report times
  }
  const ids = fakes.map((f) => f.identity.publicKey.toString('hex'))
  let [state] = await teacher.feed.list()
  const listed = state.readiness.subscribers.map((s) => s.id)
  assert(
    listed.length === 5 && ids.slice(5).every((id) => listed.includes(id)),
    '10 reporters with room for 5: the 5 heard from most recently are kept'
  )
  // 60 more identities, one report each: every one evicts the oldest and adds itself,
  // two records each, so the log has to compact to stay small.
  let longest = 0
  for (let i = 0; i < 60; i++) {
    const fake = { identity: crypto.keyPair(), peer: peer(40 + i) }
    fakes.push(fake)
    say(fake, i % 2 ? 'ready' : 'syncing', 1)
    await teacher.feed.reports.flush()
    longest = Math.max(longest, teacher.feed.reports.length)
  }
  assert(
    longest <= limits.compactAt,
    'the log never grew past ' + longest + ' records for 70 reporters'
  )
  const last = fakes.slice(-5).map((f) => f.identity.publicKey.toString('hex'))
  await teacher.close()
  teacher = await startPeer('teacher', bootstrap, limits)
  ;[state] = await teacher.feed.list()
  assert(
    state.readiness.subscribers.length === 5 &&
      state.readiness.subscribers.every((s) => last.includes(s.id)),
    'after a restart: the 5 latest reporters, read back from the compacted log'
  )

  clearTimeout(timer)
  await dana.close()
  await sam.close()
  await teacher.close()
  await testnet.destroy()
  console.log('PASS')
}

async function startPeer(name, bootstrap, options) {
  const store = new Corestore(path.join(ROOT, name))
  const swarm = new Hyperswarm({ bootstrap })
  swarm.on('connection', (conn) => {
    conn.on('error', () => {})
    store.replicate(conn)
  })
  const feed = new Feed(store, swarm, options)
  feed.onerror = (err) => console.error(name + ': ' + err.message)
  await feed.ready()
  return {
    feed,
    store,
    id: swarm.keyPair.publicKey.toString('hex'),
    async readinessId(key) {
      const pair = await store.createKeyPair(readiness.identityName(Buffer.from(key, 'hex')))
      return pair.publicKey.toString('hex')
    },
    async close() {
      await swarm.destroy()
      await feed.close()
      await store.close()
    }
  }
}

async function waitFor(feed, predicate, what) {
  while (true) {
    const [state] = await feed.list()
    if (state && predicate(state)) {
      assert(true, what)
      return state
    }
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
