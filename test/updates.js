const assert = require('node:assert/strict')
const canApplyPearUpdate = require('../electron/updates')

const base = { updates: true, packaged: true }

assert.equal(canApplyPearUpdate({ ...base, platform: 'darwin' }), true)
assert.equal(canApplyPearUpdate({ ...base, platform: 'darwin', mas: true }), false)
assert.equal(canApplyPearUpdate({ ...base, platform: 'win32', windowsStore: true }), true)
assert.equal(canApplyPearUpdate({ ...base, platform: 'win32' }), false)
assert.equal(
  canApplyPearUpdate({ ...base, platform: 'linux', appImage: '/app/Pear2Pear.AppImage' }),
  true
)
assert.equal(
  canApplyPearUpdate({
    ...base,
    platform: 'linux',
    appImage: '/app/Pear2Pear.AppImage',
    snap: true
  }),
  false
)
assert.equal(
  canApplyPearUpdate({
    ...base,
    platform: 'linux',
    appImage: '/app/Pear2Pear.AppImage',
    flatpak: true
  }),
  false
)
assert.equal(canApplyPearUpdate({ ...base, platform: 'linux', snap: true }), false)
assert.equal(canApplyPearUpdate({ ...base, platform: 'linux', flatpak: true }), false)
assert.equal(canApplyPearUpdate({ ...base, platform: 'linux' }), false)
assert.equal(
  canApplyPearUpdate({ ...base, platform: 'linux', appImage: 'yes', updates: false }),
  false
)
assert.equal(
  canApplyPearUpdate({ ...base, platform: 'linux', appImage: 'yes', packaged: false }),
  false
)

console.log('PASS Pear OTA availability by installation type')

// Applying an update: main settles on the worker's reply, its exit, or a timeout.
const { EventEmitter } = require('node:events')
const requestApply = require('../electron/apply-update')

function fakeWorker(reply) {
  const pipe = new EventEmitter()
  pipe.written = []
  pipe.write = (message) => {
    pipe.written.push(message)
    if (reply) setImmediate(() => reply(pipe))
  }
  return pipe
}

// A promise that never settles doesn't keep Node running, so a hang would end the
// test quietly with exit code 0. Fail it instead.
function settles(promise, ms = 2000) {
  let timer
  const deadline = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('requestApply never settled')), ms)
  })
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer))
}

function listening(pipe) {
  return pipe.listenerCount('data') + pipe.listenerCount('close')
}

async function applyChecks() {
  const applied = fakeWorker((pipe) => pipe.emit('data', Buffer.from('pear:updateApplied')))
  await settles(requestApply(applied, { timeout: 1000 }))
  assert.deepEqual(applied.written, ['pear:applyUpdate'])
  assert.equal(listening(applied), 0)

  const failed = fakeWorker((pipe) => pipe.emit('data', Buffer.from('pear:updateFailed disk full')))
  await assert.rejects(settles(requestApply(failed, { timeout: 1000 })), { message: 'disk full' })
  assert.equal(listening(failed), 0)

  const closed = fakeWorker((pipe) => pipe.emit('close'))
  await assert.rejects(settles(requestApply(closed, { timeout: 1000 })), {
    message: 'The sharing service stopped'
  })
  assert.equal(listening(closed), 0)

  // Other traffic on the pipe (feed messages, updater events) doesn't settle it.
  const busy = fakeWorker((pipe) => {
    pipe.emit('data', Buffer.from('pear2pear:{"event":"state"}'))
    pipe.emit('data', Buffer.from('updated'))
  })
  const started = Date.now()
  await assert.rejects(settles(requestApply(busy, { timeout: 50 })), /didn’t finish in time/)
  assert.ok(Date.now() - started >= 45)
  assert.equal(listening(busy), 0)

  // The regression: a worker that stays alive and never answers.
  const silent = fakeWorker(null)
  await assert.rejects(settles(requestApply(silent, { timeout: 50 })), /didn’t finish in time/)
  assert.equal(listening(silent), 0)
  silent.emit('data', Buffer.from('pear:updateApplied')) // a late reply is ignored

  assert.ok(requestApply.APPLY_TIMEOUT >= 60 * 1000)
  console.log('PASS applying an update settles on reply, failure, exit or timeout')
}

applyChecks().catch((err) => {
  console.error(err)
  process.exit(1)
})
