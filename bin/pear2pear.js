#!/usr/bin/env bare
// Pear2Pear on the command line: the same backend as the desktop app (lib/feed.js,
// which the worker runs), on its own storage. Publish, subscribe, seed from a server,
// share readiness and manage storage without the app.
//
//   bare bin/pear2pear.js --help        (or: npm run cli -- --help)
//
// One process at a time per storage folder: the app and `seed` lock theirs. The
// default folder is separate from the app's, so both can run side by side.

const { command, flag, arg, rest, summary, description, footer } = require('paparam')
const Hyperswarm = require('hyperswarm')
const Corestore = require('corestore')
const goodbye = require('graceful-goodbye')
const fs = require('bare-fs')
const path = require('bare-path')
const storage = require('bare-storage')
const Feed = require('../lib/feed')
const { ICONS, MAX_DESCRIPTION } = require('../lib/channel')

const DEFAULT_STORAGE = path.join(storage.persistent(), 'pear2pear-cli')
const FILES = '/files/'

// --- Session ---------------------------------------------------------------------

// Opens the backend. `online: false` skips the DHT for commands that only read or
// write local data, so they return at once and don't announce anything.
async function open(flags, { online = true } = {}) {
  const dir = path.resolve(flags.storage || DEFAULT_STORAGE)
  fs.mkdirSync(dir, { recursive: true })
  const store = new Corestore(path.join(dir, 'corestore'))
  try {
    await store.ready()
  } catch (err) {
    if (/lock/i.test(err.message)) {
      throw new Error(
        'This storage is in use by another Pear2Pear process (the app or `pear2pear seed`): ' +
          dir +
          '. Stop it, or pass --storage <dir>.'
      )
    }
    throw err
  }
  const bootstrap =
    flags.bootstrap && flags.bootstrap.length ? flags.bootstrap.map(hostPort) : undefined
  const swarm = new Hyperswarm({ bootstrap: online ? bootstrap : [] })
  swarm.on('connection', (connection) => {
    connection.on('error', () => {})
    store.replicate(connection)
  })
  const feed = new Feed(store, swarm)
  feed.onerror = (err) => warn(err.message)
  await feed.ready()
  let closing = null
  return {
    feed,
    dir,
    close() {
      if (!closing) {
        closing = (async () => {
          await swarm.destroy()
          await feed.close()
          await store.close()
        })()
      }
      return closing
    }
  }
}

function hostPort(text) {
  const [host, port] = String(text).split(':')
  return { host, port: Number(port) }
}

// paparam hands everything after a rest argument (publish's files) to the command
// as-is, flags included. Pull the shared flags back out, so they work in any position.
function splitRest(rest, flags) {
  const values = []
  flags = { ...flags, bootstrap: [...(flags.bootstrap || [])] }
  for (let i = 0; i < rest.length; i++) {
    const item = rest[i]
    if ((item === '--storage' || item === '-s') && i + 1 < rest.length) flags.storage = rest[++i]
    else if (item.startsWith('--storage=')) flags.storage = item.slice(10)
    else if (item === '--bootstrap' && i + 1 < rest.length) flags.bootstrap.push(rest[++i])
    else values.push(item)
  }
  return { values, flags }
}

// Runs a command with an open session, closes it, and sets the exit code.
function run(handler, options) {
  return async ({ args, flags: parsed, rest }) => {
    const { values, flags } = splitRest(rest || [], parsed)
    let session = null
    try {
      session = await open(flags, options)
      await handler(session, args, flags, values)
    } catch (err) {
      warn(err.message)
      exitCode = 1
    }
    if (session) await session.close()
    Bare.exit(exitCode)
  }
}

let exitCode = 0

// --- Output ----------------------------------------------------------------------

const print = (text = '') => console.log(text)
const warn = (text) => console.error('pear2pear: ' + text)
const json = (value) => print(JSON.stringify(value, null, 2))
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many)
const fileName = (p) => p.replace(/^\/files\//, '')

function formatSize(bytes) {
  if (bytes < 1000) return bytes + ' B'
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1000
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000
    unit++
  }
  return (value < 10 ? value.toFixed(1) : Math.round(value)) + ' ' + units[unit]
}

// Percent from measured blocks; 100 only when complete (like the app).
function percent(local, total) {
  if (!total || local >= total) return 100
  return Math.min(99, Math.floor((local * 100) / total))
}

// Bytes of partly stored files are estimates (lib/progress.js): say "about".
function amount(c) {
  const about = c.bytes.estimated ? 'about ' : ''
  return about + formatSize(c.bytes.local) + ' of ' + formatSize(c.bytes.total)
}

function progressLine(c) {
  const name = c.title || 'New channel'
  if (c.sync === 'published') return name + ': published, ' + plural(c.peers, 'peer', 'peers')
  const files = plural(c.files.length, 'file', 'files')
  if (c.complete) return name + ': ready, ' + files + ' on this device'
  if (c.peers === 0) return name + ': waiting for a peer'
  const pct = c.blocks.total ? percent(c.blocks.local, c.blocks.total) + '%, ' : ''
  const speed = c.rate > 0 ? ', ' + formatSize(c.rate) + '/s' : ''
  return name + ': syncing ' + pct + amount(c) + speed
}

function findChannel(channels, key) {
  const wanted = String(key)
    .replace(/^pear2pear:\/\//, '')
    .toLowerCase()
  const c = channels.find((x) => x.key === wanted)
  if (!c) throw new Error('No channel with that key in this library')
  return c
}

function filePath(c, name) {
  const wanted = name.startsWith(FILES) ? name : FILES + name
  const file = c.files.find((f) => f.path === wanted)
  if (!file) throw new Error('No file named ' + fileName(wanted) + ' in this channel')
  return file
}

// Readiness messages owed to a publisher: a report not yet sent, or a withdrawal.
const owed = (c) => c.share && ((c.share.on && !c.share.sent) || c.share.withdrawing)
const READINESS_WAIT = 15000 // ms a short-lived command waits to deliver readiness

// Waits (up to READINESS_WAIT) for readiness messages to reach a connected publisher,
// so a command that exits right away doesn't drop them. Then gives them a moment to
// leave the socket.
async function deliverReadiness(feed, keys) {
  const started = Date.now()
  let pending = true
  while (Date.now() - started < READINESS_WAIT) {
    const channels = (await feed.list()).filter((c) => !keys || keys.includes(c.key))
    pending = channels.some(owed)
    if (!pending) break
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  if (pending) warn('the publisher wasn’t reachable; readiness is sent next time you sync or seed')
  await new Promise((resolve) => setTimeout(resolve, 500))
}

// Polls the backend until `done(channels)` (or forever) and prints changes.
async function watch(feed, done, { quietFor = 1000 } = {}) {
  let last = ''
  let lastAt = 0
  while (true) {
    const channels = await feed.list()
    if (done && done(channels)) return channels
    const text = channels.map(progressLine).join('\n')
    const now = Date.now()
    if (text !== last && now - lastAt >= quietFor) {
      print(text)
      last = text
      lastAt = now
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
}

// --- Commands --------------------------------------------------------------------

const common = [
  flag('--storage|-s <dir>', 'storage folder (default: ' + DEFAULT_STORAGE + ')'),
  flag('--bootstrap <host:port>', 'DHT bootstrap node, for test networks').multiple().hide()
]

const create = command(
  'create',
  summary('Create a channel and print its key'),
  arg('<title>', 'channel title, up to 60 characters'),
  flag('--icon <name>', 'one of: ' + ICONS.join(', ')),
  flag('--description <text>', 'optional, up to ' + MAX_DESCRIPTION + ' characters'),
  ...common,
  run(
    async ({ feed }, args, flags) => {
      const key = await feed.create(args.title, flags.icon, flags.description)
      print(key)
      warn('created. Share the key with subscribers, publish files, then run `pear2pear seed`.')
    },
    { online: false }
  )
)

const publish = command(
  'publish',
  summary('Add files to a channel you publish'),
  description('Streams each file from disk. Subscribers get them while you seed.'),
  arg('<key>', 'channel key'),
  rest('<files...>', 'files to add'),
  ...common,
  run(
    async ({ feed }, args, flags, files) => {
      if (files.length === 0) throw new Error('Name at least one file')
      let failed = 0
      const names = new Set()
      for (const file of files) {
        const name = path.basename(file)
        try {
          if (!fs.statSync(file).isFile()) throw new Error('not a file')
          // One file per name: a second one in this run would replace the first.
          if (names.has(name)) throw new Error('another file named ' + name + ' was just added')
          names.add(name)
          const result = await feed.publishStream(args.key, name, fs.createReadStream(file))
          print((result.replaced ? 'replaced ' : 'added ') + name)
        } catch (err) {
          warn("couldn't add " + file + ': ' + err.message)
          failed++
        }
      }
      if (failed) exitCode = 1
    },
    { online: false }
  )
)

const join = command(
  'join',
  summary('Subscribe to a channel and download it'),
  description(
    'Stays until every file is on this device, printing progress. Interrupt any time: the download continues on the next join, sync or seed.'
  ),
  arg('<key>', 'channel key (64 hex characters, or pear2pear://…)'),
  ...common,
  run(async ({ feed }, args) => {
    const key = await feed.subscribe(args.key)
    const [c] = (await watch(feed, (all) => all.find((x) => x.key === key)?.complete)).filter(
      (x) => x.key === key
    )
    print(progressLine(c))
    if (owed(c)) await deliverReadiness(feed, [key])
  })
)

const sync = command(
  'sync',
  summary('Download what is missing in every subscribed channel, then exit'),
  ...common,
  run(async ({ feed }) => {
    const done = (all) => all.every((c) => c.role === 'publisher' || c.complete)
    const channels = await watch(feed, done)
    for (const c of channels) print(progressLine(c))
    if (channels.some(owed)) await deliverReadiness(feed)
  })
)

const seed = command(
  'seed',
  summary('Stay online: serve and sync every channel until interrupted'),
  description(
    'Publishers seed their channels, subscribers keep downloading and re-seed. Prints a line when something changes. Stop with Ctrl-C.'
  ),
  ...common,
  async ({ flags }) => {
    let session
    try {
      session = await open(flags)
    } catch (err) {
      warn(err.message)
      Bare.exit(1)
      return
    }
    goodbye(() => {
      print('Stopping… (leaving the network takes a few seconds)')
      return session.close()
    })
    print(
      'Seeding ' +
        plural((await session.feed.list()).length, 'channel', 'channels') +
        '. Stop with Ctrl-C.'
    )
    await watch(session.feed, null, { quietFor: 2000 })
  }
)

const list = command(
  'list',
  summary('List channels, their status and storage'),
  flag('--json', 'print JSON'),
  ...common,
  run(
    async ({ feed }, args, flags) => {
      const channels = await feed.list()
      if (flags.json) return json(channels.map(summarize))
      if (channels.length === 0) return print('No channels. Create one or join one with a key.')
      let total = 0
      for (const c of channels) {
        total += c.bytes.local
        const role = c.role === 'publisher' ? 'publish' : 'subscribed'
        print(c.key + '  ' + (c.title || 'New channel') + '  (' + role + ', ' + c.sync + ')')
        const files =
          c.files.filter((f) => f.local).length + ' of ' + plural(c.files.length, 'file', 'files')
        print('  ' + files + ', ' + amount(c) + ' on this device')
      }
      print()
      print(
        formatSize(total) + ' of files on this device. Free space with `pear2pear leave <key>`.'
      )
    },
    { online: false }
  )
)

function summarize(c) {
  return {
    key: c.key,
    title: c.title,
    description: c.description,
    icon: c.icon,
    role: c.role,
    sync: c.sync,
    complete: c.complete,
    files: { local: c.files.filter((f) => f.local).length, total: c.files.length },
    bytes: c.bytes,
    blocks: c.blocks
  }
}

const show = command(
  'show',
  summary('Show a channel: files, availability, readiness'),
  arg('<key>', 'channel key'),
  flag('--json', 'print JSON'),
  ...common,
  run(
    async ({ feed }, args, flags) => {
      const c = findChannel(await feed.list(), args.key)
      if (flags.json) return json(c)
      print(
        (c.title || 'New channel') +
          ' (' +
          (c.role === 'publisher' ? 'you publish' : 'subscribed') +
          ')'
      )
      if (c.description) print(c.description.replace(/^/gm, '  '))
      print('key ' + c.key)
      print('status ' + c.sync + (c.complete || c.role === 'publisher' ? '' : ', ' + amount(c)))
      print()
      for (const f of c.files) {
        let state = 'on this device'
        if (!f.local) {
          state = f.blocks.local
            ? percent(f.blocks.local, f.blocks.total) + '% on this device'
            : 'not here yet'
        }
        print('  ' + fileName(f.path) + '  ' + formatSize(f.size) + '  ' + state)
      }
      if (c.files.length === 0) print('  no files yet')
      if (c.share) {
        print()
        if (c.share.on) {
          print(
            'Readiness: shared with the publisher' +
              (c.share.name ? ' as "' + c.share.name + '"' : '')
          )
        } else print('Readiness: not shared' + (c.share.withdrawing ? ' (withdrawal pending)' : ''))
      }
      if (c.readiness) printReadiness(c)
    },
    { online: false }
  )
)

// Reported (what the subscriber's app says) and confirmed (what was seen on their
// device over the connection) stay in separate columns, as in the app.
function printReadiness(c) {
  const r = c.readiness
  print()
  print('Readiness (only subscribers who chose to share):')
  if (r.subscribers.length === 0) print('  nobody is sharing yet')
  for (const s of r.subscribers) {
    const report = s.report
    const reported =
      (s.connected ? '' : 'last reported ') +
      report.sync +
      ', ' +
      report.files.local +
      ' of ' +
      plural(report.files.total, 'file', 'files')
    let confirmed = 'not connected'
    if (s.connected) {
      confirmed = s.confirmed
        ? s.confirmed.files + ' of ' + plural(s.confirmed.total, 'file', 'files')
        : "can't confirm right now"
    }
    const when = new Date(report.at).toISOString().slice(0, 16).replace('T', ' ')
    print(
      '  ' +
        (report.name || 'Unnamed subscriber') +
        '  reported: ' +
        reported +
        '  confirmed: ' +
        confirmed +
        '  (' +
        when +
        ' UTC)'
    )
  }
  if (r.others) {
    const others = plural(r.others, 'other connected peer isn’t', 'other connected peers aren’t')
    print('  ' + others + ' sharing')
  }
}

const save = command(
  'save',
  summary('Copy a file that is on this device to disk'),
  arg('<key>', 'channel key'),
  arg('<file>', 'file name in the channel'),
  arg('[dest]', 'destination (default: the file name in the current folder)'),
  ...common,
  run(
    async ({ feed }, args) => {
      const c = findChannel(await feed.list(), args.key)
      const file = filePath(c, args.file)
      // The base name only: another writer could have put folders under /files/.
      const name = path.basename(fileName(file.path))
      let dest = args.dest || name
      if (fs.existsSync(dest) && fs.statSync(dest).isDirectory()) dest = path.join(dest, name)
      if (fs.existsSync(dest)) throw new Error(dest + ' already exists')
      const source = await feed.createReadStream(c.key, file.path)
      await new Promise((resolve, reject) => {
        source.pipe(fs.createWriteStream(dest), (err) => (err ? reject(err) : resolve()))
      })
      print('saved ' + dest)
    },
    { online: false }
  )
)

const describeCommand = command(
  'describe',
  summary('Set or clear the description of a channel you publish'),
  arg('<key>', 'channel key'),
  arg('[text]', 'new description; leave out to clear it'),
  ...common,
  run(
    async ({ feed }, args) => {
      const text = await feed.describe(args.key, args.text || '')
      print(text ? 'description saved' : 'description cleared')
    },
    { online: false }
  )
)

const share = command(
  'share',
  summary('Share your readiness with the publisher of a channel'),
  description(
    'The publisher sees the name you choose, whether your copy is ready, how many files you have and when you reported. Nothing goes to other subscribers. Reports are sent while you join, sync or seed.'
  ),
  arg('<key>', 'channel key'),
  flag('--name <name>', 'name shown to the publisher (optional, up to 40 characters)'),
  ...common,
  run(
    async ({ feed }, args, flags) => {
      const result = await feed.setSharing(args.key, true, flags.name)
      print(
        'Sharing readiness' +
          (result.name ? ' as "' + result.name + '"' : '') +
          '. Stop with `pear2pear unshare`.'
      )
    },
    { online: false }
  )
)

const unshare = command(
  'unshare',
  summary('Stop sharing readiness; the publisher deletes what you shared'),
  arg('<key>', 'channel key'),
  ...common,
  run(
    async ({ feed }, args) => {
      await feed.setSharing(args.key, false)
      print(
        'Stopped. The publisher is asked to delete your report the next time you are both online.'
      )
    },
    { online: false }
  )
)

const leave = command(
  'leave',
  summary('Leave a channel and delete its files from this device'),
  description(
    'Without --yes it only says what would happen. A publisher who leaves deletes the channel for good: nobody can add files to it again. Subscribers keep their copies.'
  ),
  arg('<key>', 'channel key'),
  flag('--yes', 'really delete'),
  ...common,
  run(async ({ feed }, args, flags) => {
    const c = findChannel(await feed.list(), args.key)
    const name = '"' + (c.title || 'New channel') + '"'
    if (!flags.yes) {
      if (c.role === 'publisher') {
        print('This deletes ' + name + ' from this device for good (' + amount(c) + ' of files).')
        print("You won't be able to add files to it again. Subscribers keep their copies.")
      } else {
        print(
          'This stops syncing ' +
            name +
            ' and deletes its files from this device (' +
            amount(c) +
            ').'
        )
      }
      print('Run again with --yes to do it.')
      exitCode = 1
      return
    }
    const result = await feed.leave(c.key)
    print(
      (c.role === 'publisher' ? 'Deleted ' : 'Left ') +
        name +
        ', freed ' +
        formatSize(result.freed) +
        '.'
    )
    if (c.share && c.share.on && !result.withdrawn) {
      print('The publisher was not connected, so it keeps your last readiness report.')
    }
  })
)

const cli = command(
  'pear2pear',
  summary('Sharing is pearing: publish and subscribe to peer-to-peer channels'),
  footer('Storage: ' + DEFAULT_STORAGE + ' unless --storage is given.'),
  create,
  publish,
  join,
  sync,
  seed,
  list,
  show,
  save,
  describeCommand,
  share,
  unshare,
  leave,
  () => print(cli.help())
)

try {
  cli.parse(Bare.argv.slice(2))
} catch (err) {
  warn(err.message)
  Bare.exit(2)
}
