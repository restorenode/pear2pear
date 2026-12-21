// The readiness reports a publisher has received, kept in a local Hypercore so the
// dashboard still lists subscribers who are offline. Records, read by every installed
// version (keep reading old ones):
//   { channel, peer, report }       the latest report from one subscriber
//   { channel, peer, withdrawn }    forget that subscriber
//   { channel, cleared }            forget the whole channel (it was deleted)
//
// Storage stays bounded whoever connects:
// - at most `maxReporters` per channel: room for a new one is made by forgetting the
//   offline reporter heard from least recently (if all are connected, there's no room)
// - at most one stored report per reporter every STORE_EVERY, unless forced (on
//   disconnect and on close), and none when nothing meaningful changed
// - once the log is `compactAt` records long and more than half of it is outdated,
//   it is rewritten with only the current reports
// The in-memory view (`received`) changes at once; writes run one at a time, so a
// compaction never races an append.

const MAX_REPORTERS = 1000
const COMPACT_AT = 5000
const STORE_EVERY = 10000 // ms
const SAME_FOR = 60000 // ms: an unchanged report is stored again after this long

module.exports = class ReportLog {
  constructor(core, { maxReporters = MAX_REPORTERS, compactAt = COMPACT_AT, onerror } = {}) {
    this.core = core
    this.maxReporters = maxReporters
    this.compactAt = compactAt
    this.onerror = onerror || (() => {})
    this.received = new Map() // channel hex key -> Map(reporter id -> report)
    this.storedAt = new Map() // channel hex key -> Map(reporter id -> when last stored)
    this.writing = Promise.resolve()
  }

  get length() {
    return this.core.length
  }

  async open() {
    await this.core.ready()
    for (let i = 0; i < this.core.length; i++) this._apply(await this.core.get(i))
  }

  // Stored reports for one channel (reporter id -> report); empty if none.
  of(channel) {
    return this.received.get(channel) || new Map()
  }

  has(channel, id) {
    return Boolean(this.received.get(channel)?.has(id))
  }

  // Stores a report, within the limits above. Returns the pending write, or null if
  // nothing was stored.
  store(channel, id, report, force = false) {
    const stored = this.received.get(channel)?.get(id)
    if (stored && sameReport(stored, report) && report.at - stored.at < SAME_FOR) return null
    if (!this.storedAt.has(channel)) this.storedAt.set(channel, new Map())
    const storedAt = this.storedAt.get(channel)
    if (!force && report.at - (storedAt.get(id) || 0) < STORE_EVERY) return null
    storedAt.set(id, report.at)
    return this._append({ channel, peer: id, report })
  }

  withdraw(channel, id) {
    if (!this.has(channel, id)) return null
    return this._append({ channel, peer: id, withdrawn: true })
  }

  clear(channel) {
    this.storedAt.delete(channel)
    if (!this.received.has(channel)) return null
    return this._append({ channel, cleared: true })
  }

  // Makes room for a new reporter if the channel is full, by forgetting the offline
  // reporter heard from least recently. `connected` holds the ids of reporters online
  // now (they also count toward the limit). False if there is no room.
  makeRoom(channel, connected) {
    const stored = this.of(channel)
    let count = stored.size
    for (const id of connected.keys()) if (!stored.has(id)) count++
    if (count < this.maxReporters) return true
    let oldest = null
    for (const [id, report] of stored) {
      if (connected.has(id)) continue
      if (!oldest || report.at < oldest.at) oldest = { id, at: report.at }
    }
    if (!oldest) return false
    this.withdraw(channel, oldest.id)
    return true
  }

  // Waits for every queued write.
  flush() {
    return this.writing
  }

  async close() {
    await this.writing
    await this.core.close()
  }

  _append(record) {
    this._apply(record)
    const write = this.writing.then(async () => {
      await this.core.append(record)
      if (this._outdated()) await this._compact()
    })
    this.writing = write.catch((err) => this.onerror(err))
    return this.writing
  }

  _outdated() {
    let current = 0
    for (const reports of this.received.values()) current += reports.size
    return this.core.length >= this.compactAt && this.core.length > 2 * current
  }

  // A crash between the truncate and the append loses the stored reports (not the
  // channels): subscribers who share report again the next time they connect.
  async _compact() {
    const records = []
    for (const [channel, reports] of this.received) {
      for (const [peer, report] of reports) records.push({ channel, peer, report })
    }
    await this.core.truncate(0)
    if (records.length) await this.core.append(records)
  }

  _apply(record) {
    if (record.cleared) {
      this.received.delete(record.channel)
      return
    }
    if (!this.received.has(record.channel)) this.received.set(record.channel, new Map())
    const reports = this.received.get(record.channel)
    if (record.withdrawn) reports.delete(record.peer)
    else reports.set(record.peer, record.report)
  }
}

// Same in everything the dashboard shows.
function sameReport(a, b) {
  return (
    a.name === b.name &&
    a.sync === b.sync &&
    a.version === b.version &&
    a.files.local === b.files.local &&
    a.files.total === b.files.total &&
    a.blocks.local === b.blocks.local &&
    a.blocks.total === b.blocks.total
  )
}
