// Download progress for one channel, from real Hypercore data.
//
// How much of a file is here = how many of its content blocks are stored and verified
// locally, read from the blob core's bitfield. A file is recounted only after a block
// in its range arrives (the core's 'download' event), so idle and complete files cost
// nothing. Block counts are measured. Bytes are exact only for complete (or empty)
// files; for a partly stored file they are an ESTIMATE, proportional to blocks
// (Hyperblobs stores each written chunk as one block, so block sizes vary), and are
// flagged `estimated` so nothing presents them as measured. Speed sums the bytes of
// blocks that actually arrived, so it is measured.
//
// Runtime-agnostic like the rest of lib/: no builtins.

const WINDOW = 5000 // ms of history behind the speed
const BUCKET = 250 // ms per speed sample
const STALL = 2000 // no block for this long = speed 0

module.exports = class Progress {
  constructor() {
    this.core = null
    this.counts = new Map() // blob id -> { start, end, blocks, dirty }
    this.ranges = [] // the same counts, sorted by start, for the download handler
    this.buckets = [] // { t, bytes }
    this._ondownload = (index, byteLength) => this._download(index, byteLength)
  }

  // The blob core appears once the drive header is local; it can't change after that.
  attach(core) {
    if (this.core === core) return
    this.detach()
    this.core = core
    core.on('download', this._ondownload)
  }

  detach() {
    if (this.core) this.core.off('download', this._ondownload)
    this.core = null
  }

  // blobs: the Hyperdrive blob ids of the channel's current files. Returns a lookup
  // from blob id to { blocks, bytes, local, estimated }.
  async measure(blobs) {
    const counts = new Map()
    for (const blob of blobs) {
      const id = blobId(blob)
      if (counts.has(id)) continue
      const count = this.counts.get(id) || {
        start: blob.blockOffset,
        end: blob.blockOffset + blob.blockLength,
        blocks: 0,
        dirty: true
      }
      counts.set(id, count)
    }
    // Swap in the new set before any await, so blocks arriving while we count still
    // mark their file dirty.
    this.counts = counts
    this.ranges = [...counts.values()].sort((a, b) => a.start - b.start)

    if (this.core) {
      for (const count of this.ranges) {
        if (!count.dirty) continue
        count.dirty = false
        count.blocks = await countLocal(this.core, count.start, count.end)
      }
    }

    return (blob) => {
      const count = counts.get(blobId(blob))
      const blocks = count ? count.blocks : 0
      const local = blocks === blob.blockLength
      const estimated = !local && blocks > 0
      const bytes = local
        ? blob.byteLength
        : Math.floor((blob.byteLength * blocks) / Math.max(1, blob.blockLength))
      return { blocks, bytes, local, estimated }
    }
  }

  // Bytes per second over the last few seconds; 0 when nothing is arriving.
  rate(now = Date.now()) {
    this._prune(now)
    const { buckets } = this
    if (buckets.length === 0 || now - buckets[buckets.length - 1].t > STALL) return 0
    let bytes = 0
    for (const bucket of buckets) bytes += bucket.bytes
    return Math.round((bytes * 1000) / Math.max(1000, now - buckets[0].t))
  }

  _download(index, byteLength) {
    const count = find(this.ranges, index)
    if (count) count.dirty = true

    const now = Date.now()
    const last = this.buckets[this.buckets.length - 1]
    if (last && now - last.t < BUCKET) last.bytes += byteLength
    else this.buckets.push({ t: now, bytes: byteLength })
    this._prune(now)
  }

  _prune(now) {
    let drop = 0
    while (drop < this.buckets.length && now - this.buckets[drop].t > WINDOW) drop++
    if (drop) this.buckets.splice(0, drop)
  }
}

function blobId(blob) {
  return blob.blockOffset + ':' + blob.blockLength
}

// Binary search for the range holding block `index`.
function find(ranges, index) {
  let lo = 0
  let hi = ranges.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1
    const range = ranges[mid]
    if (index < range.start) hi = mid - 1
    else if (index >= range.end) lo = mid + 1
    else return range
  }
  return null
}

// Stored blocks in [start, end). Hypercore's own bitfield counts a range in one call;
// it isn't public API, so this checks for it the way core.has() decides to use it
// (default session state) and otherwise splits the range with core.has(). The test
// suite compares both paths.
function countLocal(core, start, end) {
  const bitfield = core.state && core.state.isDefault() && core.core && core.core.bitfield
  if (bitfield && typeof bitfield.countSet === 'function') {
    return Promise.resolve(bitfield.countSet(start, end - start))
  }
  return countByHas(core, start, end)
}

async function countByHas(core, start, end) {
  if (start >= end) return 0
  if (await core.has(start, end)) return end - start
  if (end - start === 1) return 0
  const mid = (start + end) >>> 1
  return (await countByHas(core, start, mid)) + (await countByHas(core, mid, end))
}

module.exports.countLocal = countLocal
module.exports.countByHas = countByHas
