// Pear2Pear backend: the channels this peer publishes or subscribes to.
//
// Owns no networking of its own: it takes the caller's Corestore and Hyperswarm, and
// the caller must run store.replicate(connection) on every swarm connection. Used by
// the Bare worker today and meant for a CLI later.
//
// The library (which channels this peer follows, and in which role) is a local
// append-only Hypercore that is never announced, so channels are rejoined, and keep
// being seeded, after a restart.

const channel = require('./channel')
const Progress = require('./progress')

const LIBRARY = 'pear2pear/library'
const FILES = '/files/'
const MAX_TITLE = 60

module.exports = class Feed {
  constructor(store, swarm) {
    this.store = store
    this.swarm = swarm
    this.library = store.get({ name: LIBRARY, valueEncoding: 'json' })
    this.channels = new Map() // hex key -> entry
    this.onchange = () => {}
    this.onerror = () => {}
    this.opening = this._open()
  }

  ready() {
    return this.opening
  }

  async _open() {
    await this.library.ready()
    for (let i = 0; i < this.library.length; i++) {
      const record = await this.library.get(i)
      if (record.type !== 'add' || this.channels.has(record.key)) continue
      const drive = await channel.openChannel(this.store, Buffer.from(record.key, 'hex'))
      this._track(drive, record.role)
    }
  }

  async create(title, icon) {
    await this.opening
    title = String(title || '').trim()
    if (!title) throw new Error('A channel needs a title')
    if (title.length > MAX_TITLE) throw new Error('Use ' + MAX_TITLE + ' characters or fewer')
    const drive = await channel.createChannel(this.store, { title, icon })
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

  async publish(key, name, data) {
    await this.opening
    const entry = this._writable(key)
    const path = FILES + fileName(name)
    await channel.publish(entry.drive, path, data)
    this._changed()
    return path
  }

  // Streams a file into the channel, so large files never sit in memory.
  async publishStream(key, name, source) {
    await this.opening
    const entry = this._writable(key)
    const path = FILES + fileName(name)
    await pipe(source, entry.drive.createWriteStream(path))
    this._changed()
    return path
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

  async list() {
    await this.opening
    return Promise.all([...this.channels.values()].map((entry) => this._state(entry)))
  }

  async close() {
    for (const entry of this.channels.values()) {
      entry.progress.detach()
      await entry.drive.close()
    }
    await this.library.close()
  }

  _entry(key) {
    const entry = this.channels.get(parseKey(key))
    if (!entry) throw new Error('Unknown channel')
    return entry
  }

  _writable(key) {
    const entry = this._entry(key)
    if (!entry.drive.writable) throw new Error('Only the publisher can add files')
    return entry
  }

  _track(drive, role) {
    const entry = {
      key: drive.key.toString('hex'),
      drive,
      role,
      title: null,
      icon: 'default',
      syncing: false,
      error: null,
      progress: new Progress()
    }
    this.channels.set(entry.key, entry)
    channel.joinChannel(this.swarm, drive)

    const changed = () => this._changed()
    drive.core.on('peer-add', changed)
    drive.core.on('peer-remove', changed)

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
    let rate = 0
    try {
      if (!entry.title) {
        const manifest = await drive.get(channel.MANIFEST, { wait: false })
        if (manifest) {
          const meta = JSON.parse(manifest.toString())
          entry.title = meta.title
          entry.icon = channel.iconKey(meta.icon)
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
      files
    }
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
