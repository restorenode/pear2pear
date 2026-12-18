// Pear2Pear backend: the channels this peer publishes or subscribes to.
//
// Owns no networking of its own: it takes the caller's Corestore and Hyperswarm, and
// the caller must run store.replicate(connection) on every swarm connection. Used by
// the Bare worker (desktop app) and the CLI (bin/pear2pear.js).
//
// The library (which channels this peer follows, and in which role, plus readiness
// consent) is a local append-only Hypercore that is never announced, so channels are
// rejoined, and keep being seeded, after a restart. Publishers keep the readiness
// reports they receive in a second local core (see lib/readiness.js).

const channel = require('./channel')
const Progress = require('./progress')
const readiness = require('./readiness')

const LIBRARY = 'pear2pear/library'
const READINESS = 'pear2pear/readiness'
const REPORT_EVERY = 2000 // ms between readiness checks while a channel shares
// Readiness storage on a publisher stays bounded, whoever connects:
// - at most MAX_REPORTERS reporters per channel; a new one replaces the reporter
//   heard from least recently among those offline (if all are connected, it's ignored)
// - the log is rewritten with only the current reports once it is COMPACT_AT records
//   long and more than half of it is outdated
const MAX_REPORTERS = 1000
const COMPACT_AT = 5000
// Limits on what one reporter can cost a publisher. Honest subscribers send a report
// only when it changes, at most every REPORT_EVERY.
const REPORT_GAP = 1000 // ms: a reporter's reports closer together than this are dropped
const STORE_EVERY = 10000 // ms: at most one stored record per reporter in this time;
// the latest report is still shown live, and stored when the reporter disconnects or
// the publisher closes
const FILES = '/files/'
const MAX_TITLE = 60

module.exports = class Feed {
  // `options` is for tests: { maxReporters, compactAt } (see the limits above).
  constructor(store, swarm, options = {}) {
    this.store = store
    this.swarm = swarm
    this.maxReporters = options.maxReporters || MAX_REPORTERS
    this.compactAt = options.compactAt || COMPACT_AT
    this.writing = Promise.resolve() // report-log writes, one at a time
    this.library = store.get({ name: LIBRARY, valueEncoding: 'json' })
    this.reports = store.get({ name: READINESS, valueEncoding: 'json' })
    this.received = new Map() // channel hex key -> Map(peer hex key -> stored report)
    this.channels = new Map() // hex key -> entry
    this.reportTimer = null
    this.onchange = () => {}
    this.onerror = () => {}
    this.opening = this._open()
  }

  ready() {
    return this.opening
  }

  async _open() {
    await this.library.ready()
    await this.reports.ready()
    const roles = new Map()
    const shares = new Map()
    const unpurged = new Set() // left, but storage not confirmed deleted (crash mid-way)
    for (let i = 0; i < this.library.length; i++) {
      const record = await this.library.get(i)
      if (record.type === 'add') {
        roles.set(record.key, record.role)
        unpurged.delete(record.key)
      } else if (record.type === 'remove') {
        roles.delete(record.key)
        shares.delete(record.key)
        unpurged.add(record.key)
      } else if (record.type === 'purged') unpurged.delete(record.key)
      else if (record.type === 'share') shares.set(record.key, shareFrom(record, shares))
      else if (record.type === 'withdrawn' && shares.has(record.key)) {
        shares.get(record.key).withdraw = false
      }
    }
    for (let i = 0; i < this.reports.length; i++) this._store(await this.reports.get(i))
    for (const [key, role] of roles) {
      const drive = await channel.openChannel(this.store, Buffer.from(key, 'hex'))
      this._track(drive, role, shares.get(key))
    }
    // Finish deleting channels whose removal was interrupted. In the background: the
    // library is usable without it.
    for (const key of unpurged) {
      this._cleanup(key).catch((err) => this.onerror(err))
    }
  }

  async _cleanup(key) {
    const drive = await channel.openChannel(this.store, Buffer.from(key, 'hex'))
    await this._purge(drive)
    await this.library.append({ type: 'purged', key })
  }

  async create(title, icon, description) {
    await this.opening
    title = String(title || '').trim()
    if (!title) throw new Error('A channel needs a title')
    if (title.length > MAX_TITLE) throw new Error('Use ' + MAX_TITLE + ' characters or fewer')
    description = checkDescription(description)
    const drive = await channel.createChannel(this.store, { title, icon, description })
    const key = drive.key.toString('hex')
    await this.library.append({ type: 'add', key, role: 'publisher' })
    this._track(drive, 'publisher')
    return key
  }

  async subscribe(key) {
    await this.opening
    key = parseKey(key)
    if (this.channels.has(key)) return key
    const drive = await channel.openChannel(this.store, Buffer.from(key, 'hex'))
    await this.library.append({ type: 'add', key, role: 'subscriber' })
    this._track(drive, 'subscriber')
    return key
  }

  // Publisher only: sets or clears the channel description. Subscribers get it with
  // the next sync, like a file.
  async describe(key, description) {
    await this.opening
    const entry = this._writable(key, 'Only the publisher can edit the description')
    description = checkDescription(description)
    await channel.updateManifest(entry.drive, { description })
    entry.manifestVersion = -1 // re-read on the next state
    this._changed()
    return description
  }

  // Adds a file, or replaces the one with the same name (that is how a publisher
  // updates a file). Returns { path, replaced } so callers can say which happened.
  async publish(key, name, data) {
    await this.opening
    const entry = this._writable(key)
    const path = FILES + fileName(name)
    const replaced = (await entry.drive.entry(path)) !== null
    await channel.publish(entry.drive, path, data)
    this._changed()
    return { path, replaced }
  }

  // Streams a file into the channel, so large files never sit in memory. Same result
  // as publish().
  async publishStream(key, name, source) {
    await this.opening
    const entry = this._writable(key)
    const path = FILES + fileName(name)
    // The source may fail (a missing file) while we look the name up, before pipe()
    // listens: hold that error, or it would go unhandled and crash the process.
    let failed = null
    const onerror = (err) => {
      failed = err
    }
    source.on('error', onerror)
    const replaced = (await entry.drive.entry(path)) !== null
    source.removeListener('error', onerror)
    if (failed) throw failed
    await pipe(source, entry.drive.createWriteStream(path))
    this._changed()
    return { path, replaced }
  }

  async read(key, path) {
    await this.opening
    const entry = this._entry(key)
    return entry.drive.get(path, { wait: false })
  }

  // A readable stream of a file that is fully on this device. Throws otherwise, so
  // saving never waits on the network.
  async createReadStream(key, path) {
    await this.opening
    const entry = this._entry(key)
    if (!(await entry.drive.has(path))) throw new Error('That file is not on this device yet')
    return entry.drive.createReadStream(path)
  }

  // Readiness sharing for a subscribed channel: on (with an optional display name) or
  // off. Turning it off asks the publisher to delete what it received, now if it's
  // connected, otherwise the next time it is.
  async setSharing(key, on, name) {
    await this.opening
    const entry = this._entry(key)
    if (entry.role !== 'subscriber') throw new Error('Only subscribers share readiness')
    on = Boolean(on)
    name = readiness.cleanName(name)
    const record = { type: 'share', key: entry.key, on, name }
    await this.library.append(record)
    entry.share = shareFrom(record, new Map([[entry.key, entry.share]]))
    entry.lastReport = null
    this._readinessTimer()
    await this._readinessTick(entry)
    this._changed()
    return { on: entry.share.on, name: entry.share.name }
  }

  // Leaves a channel and deletes its local copy. A subscriber stops downloading and
  // seeding; a publisher deletes the channel from this device and can never add to it
  // again (its signing key goes with it), while subscribers keep their copies. The
  // removal is recorded first, so a crash mid-way never brings the channel back, and
  // the next start finishes deleting the storage.
  async leave(key) {
    await this.opening
    const entry = this._entry(key)
    const result = { withdrawn: false, freed: 0 }
    try {
      result.freed = (await this._state(entry)).bytes.local
    } catch {}

    if (entry.role === 'subscriber' && (entry.share.on || entry.share.withdraw)) {
      if (!entry.identity) {
        const name = readiness.identityName(entry.drive.core.key)
        entry.identity = await this.store.createKeyPair(name)
      }
      result.withdrawn = this._sendWithdraw(entry)
    }
    if (entry.role === 'publisher' && this.received.has(entry.key)) {
      this._append({ channel: entry.key, cleared: true })
    }
    await this.library.append({ type: 'remove', key: entry.key })
    this.channels.delete(entry.key)
    this._readinessTimer()
    this._changed()

    await this._purge(entry.drive, entry)
    await this.library.append({ type: 'purged', key: entry.key })
    return result
  }

  async list() {
    await this.opening
    return Promise.all([...this.channels.values()].map((entry) => this._state(entry)))
  }

  async close() {
    clearInterval(this.reportTimer)
    this.reportTimer = null
    // Store the latest report of everyone still connected (see STORE_EVERY).
    const flushes = []
    for (const entry of this.channels.values()) {
      for (const [id, live] of entry.live) flushes.push(this._persist(entry, id, live.report, true))
    }
    await Promise.all(flushes)
    await this.writing
    for (const entry of this.channels.values()) {
      entry.progress.detach()
      await entry.drive.close()
    }
    await this.library.close()
    await this.reports.close()
  }

  _entry(key) {
    const entry = this.channels.get(parseKey(key))
    if (!entry) throw new Error('Unknown channel')
    return entry
  }

  _writable(key, message = 'Only the publisher can add files') {
    const entry = this._entry(key)
    if (!entry.drive.writable) throw new Error(message)
    return entry
  }

  _track(drive, role, share) {
    const entry = {
      key: drive.key.toString('hex'),
      drive,
      role,
      title: null,
      icon: 'default',
      description: '',
      manifestVersion: -1, // drive version the manifest fields were read at
      syncing: false,
      error: null,
      progress: new Progress(),
      // Readiness. Subscriber: consent, verified publisher peers, hellos waiting for
      // the manifest, the last report sent. Publisher: reports from connected peers.
      share: share || { on: false, name: '', withdraw: false },
      publishers: new Set(),
      hellos: new Map(),
      lastReport: null,
      live: new Map(),
      heard: new Map(), // reporter id -> when their last report was accepted
      storedAt: new Map() // reporter id -> when their report was last stored
    }
    this.channels.set(entry.key, entry)
    entry.extension = drive.core.registerExtension(readiness.EXTENSION, {
      encoding: 'json',
      onmessage: (message, peer) => this._onReadiness(entry, message, peer)
    })
    channel.joinChannel(this.swarm, drive)

    drive.core.on('peer-add', (peer) => {
      if (drive.writable) {
        const message = readiness.hello(drive.core, peer)
        if (message) entry.extension.send(message, peer)
      }
      this._changed()
    })
    drive.core.on('peer-remove', (peer) => {
      entry.publishers.delete(peer)
      entry.hellos.delete(peer)
      for (const [id, live] of entry.live) {
        if (live.peer !== peer) continue
        this._persist(entry, id, live.report, true)
        entry.live.delete(id)
      }
      this._changed()
    })
    this._readinessTimer()

    // A subscriber keeps a full copy: sync now, whenever the publisher (or anyone
    // with a newer version) appends, and whenever a peer shows up.
    if (role === 'subscriber') {
      const sync = () => this._sync(entry)
      drive.core.on('append', sync)
      drive.core.on('peer-add', sync)
      sync()
    }
    this._changed()
  }

  async _sync(entry) {
    if (entry.syncing) {
      entry.again = true
      return
    }
    entry.syncing = true
    this._changed()
    try {
      do {
        entry.again = false
        await channel.mirrorChannel(entry.drive)
      } while (entry.again)
      entry.error = null
    } catch (err) {
      if (!entry.drive.closing) {
        entry.error = err.message
        this.onerror(err)
      }
    } finally {
      entry.syncing = false
      this._changed()
    }
  }

  // Reads local data only (wait: false), so state never blocks on the network.
  async _state(entry) {
    const { drive, progress } = entry
    const files = []
    const ranges = [] // block range of each file, for readiness confirmation
    let rate = 0
    try {
      // Re-read when the drive changed: the publisher can edit the manifest.
      if (entry.manifestVersion !== drive.version) {
        const manifest = await drive.get(channel.MANIFEST, { wait: false })
        if (manifest) {
          const meta = JSON.parse(manifest.toString())
          entry.title = typeof meta.title === 'string' ? meta.title.slice(0, MAX_TITLE) : null
          entry.icon = channel.iconKey(meta.icon)
          entry.description = channel
            .cleanDescription(meta.description)
            .slice(0, channel.MAX_DESCRIPTION)
          entry.manifestVersion = drive.version
        }
      }
      // The blob core's key is in the drive header (block 0); without the header
      // locally, getBlobs() would wait on the network.
      const header = drive.core.length > 0 && (await drive.core.has(0))
      const blobs = drive.blobs || (header ? await drive.getBlobs() : null)
      if (blobs) progress.attach(blobs.core)

      const entries = []
      for await (const file of drive.list(FILES, { wait: false })) entries.push(file)
      const plain = (file) => file.value.blob && !file.value.blob.blockMap
      const measured = await progress.measure(entries.filter(plain).map((f) => f.value.blob))

      for (const file of entries) {
        const blob = file.value.blob
        const size = blob ? blob.byteLength : 0
        const total = blob ? blob.blockLength : 0
        let local = false
        let bytes = 0
        let blocks = 0
        let estimated = false
        if (blob && plain(file)) {
          ;({ local, bytes, blocks, estimated } = measured(blob))
        } else if (blob && blobs) {
          // Deduplicated blobs map to other blocks: fall back to all or nothing.
          local = await drive.has(file.key)
          bytes = local ? size : 0
          blocks = local ? total : 0
        } else if (!blob) {
          local = true // an empty file has no content to fetch
        }
        // bytes is exact unless `estimated` (part of the file is here); blocks are
        // always measured.
        if (blob) ranges.push({ start: blob.blockOffset, end: blob.blockOffset + blob.blockLength })
        else ranges.push({ start: 0, end: 0 })
        files.push({
          path: file.key,
          size,
          local,
          bytes,
          estimated,
          blocks: { local: blocks, total }
        })
      }
      rate = progress.rate()
    } catch {
      // Metadata not downloaded yet: report what we have.
    }
    const peers = drive.core.peers.length
    const complete = files.length > 0 && files.every((file) => file.local)
    const bytes = { local: 0, total: 0, estimated: false }
    const blocks = { local: 0, total: 0 }
    for (const file of files) {
      bytes.local += file.bytes
      bytes.total += file.size
      bytes.estimated = bytes.estimated || file.estimated
      blocks.local += file.blocks.local
      blocks.total += file.blocks.total
    }
    return {
      key: entry.key,
      title: entry.title,
      icon: entry.icon,
      description: entry.description,
      role: entry.role,
      writable: drive.writable,
      peers,
      version: drive.version,
      syncing: entry.syncing,
      complete,
      sync: syncState(entry, { peers, complete, files }),
      error: entry.error,
      bytes,
      blocks,
      rate,
      files,
      share:
        entry.role === 'subscriber'
          ? {
              on: entry.share.on,
              name: entry.share.name,
              publisher: entry.publishers.size > 0,
              // The latest report went to a connected publisher.
              sent: entry.publishers.size > 0 && entry.lastReport !== null,
              withdrawing: entry.share.withdraw
            }
          : null,
      readiness: entry.role === 'publisher' ? this._readiness(entry, ranges, files.length) : null
    }
  }

  // --- Readiness ---------------------------------------------------------------------

  _onReadiness(entry, raw, peer) {
    const message = readiness.parse(raw)
    if (!message || entry.drive.closing) return
    if (message.type === 'publisher') {
      if (entry.role !== 'subscriber') return
      const ok = readiness.verifyHello(entry.drive.core, peer, message)
      if (ok === null) entry.hellos.set(peer, message)
      else if (ok) this._verified(entry, peer)
      return
    }
    // Reports and withdrawals are only for a publisher, signed by the subscriber.
    if (!entry.drive.writable) return
    const id = readiness.sender(entry.drive.core, peer, message)
    if (!id) return
    if (message.type === 'withdraw') {
      entry.live.delete(id)
      const stored = this.received.get(entry.key)
      if (stored && stored.has(id)) this._append({ channel: entry.key, peer: id, withdrawn: true })
    } else {
      const known = entry.live.has(id) || this.received.get(entry.key)?.has(id)
      if (!known && !this._makeRoom(entry)) return
      const now = Date.now()
      if (now - (entry.heard.get(id) || 0) < REPORT_GAP) return
      entry.heard.set(id, now)
      const report = { ...message, at: now }
      delete report.type
      delete report.from
      delete report.proof
      entry.live.set(id, { peer, report })
      this._persist(entry, id, report)
    }
    this._changed()
  }

  // Stops seeding, closes the drive and deletes its cores (metadata and blobs) from the
  // store. Purge only deletes cores no session holds; anything left (a replication
  // session that hasn't closed yet) is forced, since the channel is gone either way.
  async _purge(drive, entry = null) {
    if (entry) entry.progress.detach()
    await drive.ready()
    const keys = [drive.core.key]
    const header = drive.core.length > 0 && (await drive.core.has(0))
    const blobs = drive.blobs || (header ? await drive.getBlobs().catch(() => null) : null)
    if (blobs) keys.push(blobs.core.key)
    await this.swarm.leave(drive.discoveryKey)
    await drive.close()
    const purged = await this.store.purge(keys)
    if (purged.length < keys.length) await this.store.purge(keys, { force: true })
  }

  // Sends a signed withdrawal to every verified publisher peer now. False if none is
  // connected.
  _sendWithdraw(entry) {
    if (entry.publishers.size === 0 || !entry.identity) return false
    let sent = false
    for (const peer of entry.publishers) {
      const signed = readiness.sign(entry.drive.core, peer, entry.identity, readiness.withdraw())
      if (signed) {
        entry.extension.send(signed, peer)
        sent = true
      }
    }
    return sent
  }

  _verified(entry, peer) {
    entry.hellos.delete(peer)
    if (entry.publishers.has(peer)) return
    entry.publishers.add(peer)
    entry.lastReport = null // the publisher may have restarted: send everything again
    this._readinessTick(entry).catch(() => {})
    this._changed()
  }

  _reporters(entry) {
    const ids = new Set(entry.live.keys())
    for (const id of this.received.get(entry.key)?.keys() || []) ids.add(id)
    return ids.size
  }

  // Appends only what changes the picture (not every block), and at most once per
  // STORE_EVERY per reporter unless `force`, so the log stays small even if a peer
  // sends a different report every time.
  _persist(entry, id, report, force = false) {
    const stored = this.received.get(entry.key)?.get(id)
    if (stored && sameReport(stored, report) && report.at - stored.at < 60000) return null
    if (!force && report.at - (entry.storedAt.get(id) || 0) < STORE_EVERY) return null
    entry.storedAt.set(id, report.at)
    return this._append({ channel: entry.key, peer: id, report })
  }

  // Frees a reporter slot if the channel is full, by forgetting the offline reporter
  // heard from least recently. False if every reporter is connected.
  _makeRoom(entry) {
    if (this._reporters(entry) < this.maxReporters) return true
    let oldest = null
    for (const [id, report] of this.received.get(entry.key) || []) {
      if (entry.live.has(id)) continue
      if (!oldest || report.at < oldest.at) oldest = { id, at: report.at }
    }
    if (!oldest) return false
    // Stored as a withdrawal, which every version reads as "forget this reporter".
    this._append({ channel: entry.key, peer: oldest.id, withdrawn: true })
    return true
  }

  // Updates the in-memory view now and queues the write. Writes run one at a time,
  // so a compaction never races an append.
  _append(record) {
    this._store(record)
    const write = this.writing.then(async () => {
      await this.reports.append(record)
      if (this._outdated()) await this._compact()
    })
    this.writing = write.catch((err) => this.onerror(err))
    return this.writing
  }

  _outdated() {
    let current = 0
    for (const reports of this.received.values()) current += reports.size
    return this.reports.length >= this.compactAt && this.reports.length > 2 * current
  }

  // Rewrites the log with only the current reports. A crash between the truncate and
  // the append loses the stored reports (not the channels): subscribers who share
  // report again the next time they connect.
  async _compact() {
    const records = []
    for (const [channel, reports] of this.received) {
      for (const [peer, report] of reports) records.push({ channel, peer, report })
    }
    await this.reports.truncate(0)
    if (records.length) await this.reports.append(records)
  }

  _store(record) {
    if (!this.received.has(record.channel)) this.received.set(record.channel, new Map())
    const reports = this.received.get(record.channel)
    if (record.cleared) this.received.delete(record.channel)
    else if (record.withdrawn) reports.delete(record.peer)
    else reports.set(record.peer, record.report)
  }

  // One timer for every channel that shares, or still owes the publisher a withdrawal.
  _readinessTimer() {
    const needed = [...this.channels.values()].some(
      (e) => e.role === 'subscriber' && (e.share.on || e.share.withdraw)
    )
    if (needed && !this.reportTimer) {
      this.reportTimer = setInterval(() => {
        for (const entry of this.channels.values()) this._readinessTick(entry).catch(() => {})
      }, REPORT_EVERY)
    } else if (!needed && this.reportTimer) {
      clearInterval(this.reportTimer)
      this.reportTimer = null
    }
  }

  // Ticks for one channel run one at a time, so a report computed before sharing was
  // turned off can't be sent after the withdrawal.
  _readinessTick(entry) {
    if (entry.role !== 'subscriber') return Promise.resolve()
    const step = () => this._readinessStep(entry)
    entry.ticking = (entry.ticking || Promise.resolve()).then(step, step)
    return entry.ticking
  }

  async _readinessStep(entry) {
    if (entry.drive.closing) return
    for (const [peer, message] of entry.hellos) {
      const ok = readiness.verifyHello(entry.drive.core, peer, message)
      if (ok === false) entry.hellos.delete(peer)
      else if (ok) this._verified(entry, peer)
    }
    if (entry.publishers.size === 0) return
    const core = entry.drive.core
    if (!entry.identity) {
      entry.identity = await this.store.createKeyPair(readiness.identityName(core.key))
    }
    const send = (message) => {
      for (const peer of entry.publishers) {
        const signed = readiness.sign(core, peer, entry.identity, message)
        if (signed) entry.extension.send(signed, peer)
      }
    }
    if (entry.share.withdraw) {
      send(readiness.withdraw())
      entry.share.withdraw = false
      await this.library.append({ type: 'withdrawn', key: entry.key })
      this._readinessTimer()
      this._changed()
    }
    if (!entry.share.on) return
    const state = await this._state(entry)
    if (!entry.share.on || entry.drive.closing) return
    const report = readiness.report(entry.share.name, state)
    const text = JSON.stringify(report)
    if (text === entry.lastReport) return
    entry.lastReport = text
    send(report)
  }

  // Publisher view: everyone who shares (connected or not), with what they reported and
  // what can be confirmed over the connection. Peers that don't share are a count.
  _readiness(entry, ranges, totalFiles) {
    const stored = this.received.get(entry.key) || new Map()
    const ids = new Set([...stored.keys(), ...entry.live.keys()])
    const blobPeers = (entry.drive.blobs && entry.drive.blobs.core.peers) || []
    const subscribers = []
    for (const id of ids) {
      const live = entry.live.get(id)
      const report = live ? live.report : stored.get(id)
      let confirmed = null
      if (live) {
        const key = live.peer.remotePublicKey
        const peer =
          key && blobPeers.find((p) => p.remotePublicKey && p.remotePublicKey.equals(key))
        const files = peer ? readiness.confirmed(peer, ranges) : totalFiles === 0 ? 0 : null
        if (files !== null) confirmed = { files, total: totalFiles }
      }
      subscribers.push({ id, connected: Boolean(live), report, confirmed })
    }
    subscribers.sort(
      (a, b) =>
        b.connected - a.connected || (a.report.name || '~').localeCompare(b.report.name || '~')
    )
    const sharing = subscribers.filter((s) => s.connected).length
    return { subscribers, others: Math.max(0, entry.drive.core.peers.length - sharing) }
  }

  _changed() {
    this.onchange()
  }
}

// published | waiting | syncing | ready | error, as the UI shows them.
function syncState(entry, { peers, complete, files }) {
  if (entry.role === 'publisher') return 'published'
  if (entry.error) return 'error'
  if (complete) return 'ready'
  // Metadata arrived and the channel has no files: nothing left to fetch.
  if (entry.title && files.length === 0 && !entry.syncing && peers > 0) return 'ready'
  if (peers === 0) return 'waiting'
  return 'syncing'
}

function checkDescription(text) {
  const description = channel.cleanDescription(text)
  if (description.length > channel.MAX_DESCRIPTION) {
    throw new Error('Use ' + channel.MAX_DESCRIPTION + ' characters or fewer')
  }
  return description
}

// Consent from a library 'share' record. Turning sharing off after it was on leaves a
// withdrawal to deliver; turning it on again cancels it.
function shareFrom(record, shares) {
  const before = shares.get(record.key)
  const on = Boolean(record.on)
  return {
    on,
    name: readiness.cleanName(record.name),
    withdraw: !on && Boolean(before && (before.on || before.withdraw))
  }
}

function sameReport(a, b) {
  return (
    a.name === b.name &&
    a.sync === b.sync &&
    a.version === b.version &&
    a.files.local === b.files.local &&
    a.files.total === b.files.total
  )
}

function pipe(source, destination) {
  return new Promise((resolve, reject) => {
    source.pipe(destination, (err) => (err ? reject(err) : resolve()))
  })
}

function parseKey(key) {
  key = String(key || '')
    .trim()
    .replace(/^pear2pear:\/\//, '')
    .toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(key)) throw new Error('A channel key is 64 hex characters')
  return key
}

function fileName(name) {
  const base = String(name || '')
    .split(/[\\/]/)
    .pop()
    .trim()
  if (!base || base === '.' || base === '..') throw new Error('Invalid file name')
  return base
}
