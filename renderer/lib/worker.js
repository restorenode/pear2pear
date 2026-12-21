// The connection to the Bare worker (workers/main.js), through the bridge.
// Requests are 'pear2pear:' + JSON {id, cmd, args}; the worker answers {id, ok,
// result | error} and pushes {event: 'state', channels} whenever something changes.
// Also the over-the-air update events the worker forwards from the updater.

import { openLink, pendingLink } from '../dialogs/join.js'
import { SYNC } from '../views/common.js'
import { render } from '../views/layout.js'
import { displayTitle } from './format.js'
import {
  FEED_PREFIX,
  HAS_CHANNELS,
  MAIN_WORKER,
  bridge,
  busy,
  findChannel,
  state
} from './state.js'
import { announce, toast } from './ui.js'

const decoder = new TextDecoder('utf-8')

const pending = new Map()

let nextId = 1

export function request(cmd, args) {
  if (state.service === 'stopped') return Promise.reject(new Error('The sharing service stopped'))
  const id = nextId++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    Promise.resolve()
      .then(() =>
        bridge.writeWorkerIPC(MAIN_WORKER, FEED_PREFIX + JSON.stringify({ id, cmd, args }))
      )
      .catch((err) => {
        if (!pending.has(id)) return
        pending.delete(id)
        reject(err)
      })
  })
}

function onFeedMessage(message) {
  if (state.service === 'starting') {
    state.service = 'connected'
    render()
  }
  if (message.event === 'state') return setChannels(message.channels)
  if (message.event === 'error') return console.error('feed:', message.message)
  const call = pending.get(message.id)
  if (!call) return
  pending.delete(message.id)
  if (message.ok) call.resolve(message.result)
  else call.reject(new Error(message.error))
}

const previousSync = new Map()

export function setChannels(channels) {
  // Announce sync changes (not peer changes) for screen readers.
  for (const c of channels) {
    const before = previousSync.get(c.key)
    if (before && before !== c.sync) announce(displayTitle(c) + ': ' + SYNC[c.sync].label)
    previousSync.set(c.key, c.sync)
  }
  state.channels = channels
  if (channels.length > 0) localStorage.setItem(HAS_CHANNELS, '1')
  else localStorage.removeItem(HAS_CHANNELS)
  if (state.view.name === 'channel' && !findChannel(state.view.key)) {
    state.view = { name: 'library' }
  }
  render()
  if (pendingLink && !busy()) openLink(pendingLink)
}

const offWorkerStdout = bridge.onWorkerStdout(MAIN_WORKER, (data) => {
  console.log('worker stdout:', decoder.decode(data))
})

const offWorkerStderr = bridge.onWorkerStderr(MAIN_WORKER, (data) => {
  console.error('worker stderr:', decoder.decode(data))
})

const offWorkerIpc = bridge.onWorkerIPC(MAIN_WORKER, (data) => {
  const message = decoder.decode(data)
  if (message.startsWith(FEED_PREFIX)) {
    onFeedMessage(JSON.parse(message.slice(FEED_PREFIX.length)))
    return
  }
  console.log('worker ipc:', message)
  onWorkerUpdaterEvent(message)
})

const offWorkerExit = bridge.onWorkerExit(MAIN_WORKER, (code) => {
  console.error('worker exited with code', code)
  serviceStopped()
  offWorkerStdout()
  offWorkerStderr()
  offWorkerIpc()
  offWorkerExit()
})

export function serviceStopped() {
  state.service = 'stopped'
  for (const call of pending.values()) call.reject(new Error('The sharing service stopped'))
  pending.clear()
  render()
}

function onWorkerUpdaterEvent(name) {
  if (name === 'updated' && state.update === 'none') {
    state.update = 'available'
    render()
  }
}

export async function applyUpdate() {
  if (state.update !== 'available') return
  state.update = 'applying'
  render()
  try {
    await bridge.applyUpdate()
    await bridge.appAfterUpdate()
  } catch (err) {
    state.update = 'available'
    render()
    // Electron prefixes errors from the main process; show only the reason.
    const detail = err.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '')
    toast({ kind: 'error', title: 'Couldn’t apply the update', detail })
  }
}
