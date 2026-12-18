// https://github.com/holepunchto/hello-pear-worker v1.2.0

const PearRuntime = require('pear-runtime') // pear-runtime on desktop; pear-mobile on mobile
const Hyperswarm = require('hyperswarm')
const Corestore = require('corestore')
const goodbye = require('graceful-goodbye')
const FramedStream = require('framed-stream')
const path = require('bare-path')
const dir = require('bare-storage')
const { isBareKit } = require('which-runtime')
const fs = require('bare-fs')
const Feed = require('../lib/feed')

// mobile doesn't have the executable path (argv[0])
// and the worker entry path (argv[1]) in the workers argv‘s
// ... to reuse the same worker in all platforms this logic is needed
const argv = (index) => Bare.argv[index + (isBareKit ? 0 : 2)]

const updaterConfig = {
  updates: argv(0) !== 'false',
  version: argv(1),
  upgrade: argv(2),
  name: argv(3),
  dir: argv(4) || dir.persistent(), // argv[4] is undefined in mobile
  app: argv(5) // argv[5] is undefined in mobile
}

const pipe = new FramedStream(Bare.IPC)
const store = new Corestore(path.join(updaterConfig.dir, 'pear-runtime', 'corestore'))
const swarm = new Hyperswarm()
const pear = new PearRuntime({ ...updaterConfig, swarm, store })

pear.updater.on('error', (err) => pipe.write('updater-error ' + err.message))

// Pear2Pear channels live in the same corestore and swarm as the updater, so
// replication runs for every connection, not only when updates are enabled.
swarm.on('connection', (connection) => {
  connection.on('error', () => {}) // peers going offline reset their connections
  store.replicate(connection)
})

const feed = new Feed(store, swarm)
feed.onchange = scheduleState
feed.onerror = (err) => send({ event: 'error', message: err.message })
// Peer counts and progress: every second while something downloads, else every two.
let downloading = false
let tick = 0
const stateInterval = setInterval(() => {
  if (downloading || ++tick % 2 === 0) scheduleState()
}, 1000)

if (updaterConfig.updates !== false) {
  swarm.join(pear.updater.drive.core.discoveryKey, {
    client: true,
    server: false
  })
}

// An append on the app's drive doesn't check for an update straight away: the
// updater defers it by a random delay of up to an hour (see PearRuntimeUpdater)
// so that a released fleet doesn't hit the seeder all at once. Forward the
// delay so the app can say it is waiting rather than look inert — without it,
// a staged update is indistinguishable from a broken updater for up to an hour.
pear.updater.on('update-scheduled', (delay) => pipe.write('update-scheduled ' + delay))
pear.updater.on('updating', () => pipe.write('updating'))
pear.updater.on('updated', () => pipe.write('updated'))
pear.on('minver-required', () => pipe.write('minver-required')) // for mobile store update notification

goodbye(async () => {
  clearInterval(stateInterval)
  await swarm.destroy()
  await feed.close()
  await pear.close()
  await store.close()
})

// Pear2Pear protocol: 'pear2pear:' + JSON, both directions.
//   renderer -> worker  { id, cmd, args }
//   worker -> renderer  { id, ok, result | error }  or  { event, ... }
const FEED_PREFIX = 'pear2pear:'

function send(message) {
  pipe.write(FEED_PREFIX + JSON.stringify(message))
}

let stateTimer = null
function scheduleState() {
  if (stateTimer) return
  stateTimer = setTimeout(async () => {
    stateTimer = null
    try {
      const channels = await feed.list()
      downloading = channels.some((c) => c.rate > 0 || c.sync === 'syncing')
      send({ event: 'state', channels })
    } catch (err) {
      send({ event: 'error', message: err.message })
    }
  }, 100)
}

const commands = {
  list: () => feed.list(),
  create: ({ title, icon, description }) => feed.create(title, icon, description),
  describe: ({ key, description }) => feed.describe(key, description),
  leave: ({ key }) => feed.leave(key),
  subscribe: ({ key }) => feed.subscribe(key),
  setSharing: ({ key, on, name }) => feed.setSharing(key, on, name),
  // Paths come from the native picker in the main process. Each file is streamed
  // from disk; one failure doesn't stop the rest. A channel holds one file per name:
  // a name already in the channel is replaced (listed in `replaced` too), and a second
  // file with the same name in one batch is refused (`duplicate: true`), since it
  // would silently replace the first.
  publishFiles: async ({ key, paths }) => {
    const added = []
    const replaced = []
    const failed = []
    const names = new Set()
    for (const filePath of paths) {
      const name = path.basename(filePath)
      if (names.has(name)) {
        failed.push({ name, path: filePath, error: 'Same name as another file', duplicate: true })
        continue
      }
      names.add(name)
      try {
        const result = await feed.publishStream(key, name, fs.createReadStream(filePath))
        added.push(name)
        if (result.replaced) replaced.push(name)
      } catch (err) {
        failed.push({ name, path: filePath, error: err.message })
      }
    }
    return { added, replaced, failed }
  },
  saveFile: async ({ key, path: filePath, dest }) => {
    const source = await feed.createReadStream(key, filePath)
    await new Promise((resolve, reject) => {
      source.pipe(fs.createWriteStream(dest), (err) => (err ? reject(err) : resolve()))
    })
    return dest
  }
}

async function onFeedMessage(message) {
  let request = null
  try {
    request = JSON.parse(message.slice(FEED_PREFIX.length))
    const command = commands[request.cmd]
    if (!command) throw new Error('Unknown command: ' + request.cmd)
    send({ id: request.id, ok: true, result: await command(request.args || {}) })
  } catch (err) {
    send({ id: request && request.id, ok: false, error: err.message })
  }
}

// One apply per run. A repeated request, say after main stopped waiting, gets the
// first attempt's outcome: the updater runs applyUpdate() once and would report a
// second call as done without applying anything.
let applying = null

pipe.on('data', async (data) => {
  const message = data.toString()
  if (message.startsWith(FEED_PREFIX)) {
    onFeedMessage(message)
    return
  }
  if (message !== 'pear:applyUpdate') {
    pipe.write('unknown-message ' + message)
    return
  }

  try {
    applying ??= pear.ready().then(() => pear.updater.applyUpdate())
    await applying
    pipe.write('pear:updateApplied')
  } catch (err) {
    pipe.write('pear:updateFailed ' + err.message)
  }
})

pipe.write('Hello from worker')
