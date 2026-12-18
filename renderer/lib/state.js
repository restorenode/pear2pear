// Shared state and constants. The bridge to the main process (window.bridge, from
// electron/preload.js), limits that mirror the backend's, and `state`: everything the
// views render from. Views read `state`; actions change it and call render().

export const bridge = window.bridge

export const MAIN_WORKER = '/workers/main.js'

export const FEED_PREFIX = 'pear2pear:'

export const KEY_RE = /^[0-9a-f]{64}$/

// An invitation link: opens Pear2Pear at the Join dialog; also works pasted as a key.
export const inviteLink = (key) => 'pear2pear://' + key

export const MAX_TITLE = 60

export const MAX_NAME = 40 // readiness display name, as lib/readiness.js cuts it

export const MAX_DESCRIPTION = 280 // as lib/channel.js checks it

export const VIRTUAL_ABOVE = 200 // file rows rendered in a window above this

export const NARROW = window.matchMedia('(max-width: 999px)')

export const HAS_CHANNELS = 'pear2pear:hasChannels' // localStorage: skip Welcome while starting

export const RAIL = 'pear2pear:rail' // localStorage: sidebar collapsed on wide windows

// service: starting | connected | stopped    update: none | available | applying
// channel.sync (from the worker): published | waiting | syncing | ready | error

export const state = {
  service: 'starting',
  update: 'none',
  channels: null, // null until the worker first reports
  view: { name: 'library' },
  rail: localStorage.getItem(RAIL) === '1',
  overlay: false,
  compact: NARROW.matches,
  fullKey: false,
  copied: null, // channel key whose Copy button reads "Copied"
  publishing: new Set()
}

export const busy = () => state.service !== 'connected' || state.update === 'applying'

export const findChannel = (key) => (state.channels || []).find((c) => c.key === key)
