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

const LIBRARY = 'pear2pear/library'
const FILES = '/files/'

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

  async create(title) {
    await this.opening
    title = String(title || '').trim()
    if (!title) throw new Error('A channel needs a title')
    const drive = await channel.createChannel(this.store, { title })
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
    const entry = this.channels.get(parseKey(key))
    if (!entry) throw new Error('Unknown channel')
    if (!entry.drive.writable) throw new Error('Only the publisher can add files')
    const path = FILES + fileName(name)
    await channel.publish(entry.drive, path, data)
    this._changed()
    return path
  }

  async read(key, path) {
    await this.opening
    const entry = this.channels.get(parseKey(key))
    if (!entry) throw new Error('Unknown channel')
    return entry.drive.get(path, { wait: false })
  }

  async list() {
    await this.opening
    return Promise.all([...this.channels.values()].map((entry) => this._state(entry)))
  }

  async close() {
    for (const entry of this.channels.values()) await entry.drive.close()
    await this.library.close()
  }

  _track(drive, role) {
    const entry = { key: drive.key.toString('hex'), drive, role, title: null, syncing: false }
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
    } catch (err) {
      if (!entry.drive.closing) this.onerror(err)
    } finally {
      entry.syncing = false
      this._changed()
    }
  }

  // Reads local data only (wait: false), so state never blocks on the network.
  async _state(entry) {
    const { drive } = entry
    const files = []
    try {
      if (!entry.title) {
        const manifest = await drive.get(channel.MANIFEST, { wait: false })
        if (manifest) entry.title = JSON.parse(manifest.toString()).title
      }
      // drive.has() needs the blobs key from the drive header (block 0); without it
      // locally it would wait on the network.
      const header = drive.core.length > 0 && (await drive.core.has(0))
      for await (const file of drive.list(FILES, { wait: false })) {
        const blob = file.value.blob
        files.push({
          path: file.key,
          size: blob ? blob.byteLength : 0,
          local: header && blob ? await drive.has(file.key) : false
        })
      }
    } catch {
      // Metadata not downloaded yet: report what we have.
    }
    return {
      key: entry.key,
      title: entry.title,
      role: entry.role,
      writable: drive.writable,
      peers: drive.core.peers.length,
      version: drive.version,
      syncing: entry.syncing,
      complete: files.length > 0 && files.every((file) => file.local),
      files
    }
  }

  _changed() {
    this.onchange()
  }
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
