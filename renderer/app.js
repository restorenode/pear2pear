import { h, region, trapFocus, byFid } from './lib/dom.js'
import { icon, pear, logo, spinner, channelGlyph, CHANNEL_ICONS } from './lib/icons.js'

const bridge = window.bridge
const decoder = new TextDecoder('utf-8')

const MAIN_WORKER = '/workers/main.js'
const FEED_PREFIX = 'pear2pear:'
const KEY_RE = /^[0-9a-f]{64}$/
// An invitation link: opens Pear2Pear at the Join dialog; also works pasted as a key.
const inviteLink = (key) => 'pear2pear://' + key
const MAX_TITLE = 60
const MAX_NAME = 40 // readiness display name, as lib/readiness.js cuts it
const MAX_DESCRIPTION = 280 // as lib/channel.js checks it
const VIRTUAL_ABOVE = 200 // file rows rendered in a window above this
const NARROW = window.matchMedia('(max-width: 999px)')
const HAS_CHANNELS = 'pear2pear:hasChannels' // localStorage: skip Welcome while starting
const RAIL = 'pear2pear:rail' // localStorage: sidebar collapsed on wide windows

document.documentElement.classList.add('platform-' + bridge.platform)

// --- State -------------------------------------------------------------------------
// service: starting | connected | stopped    update: none | available | applying
// channel.sync (from the worker): published | waiting | syncing | ready | error

const state = {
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

const busy = () => state.service !== 'connected' || state.update === 'applying'
const findChannel = (key) => (state.channels || []).find((c) => c.key === key)
const displayTitle = (c) => c.title || 'New channel'
const fileName = (path) => path.replace(/^\/files\//, '')
const shortKey = (key) => key.slice(0, 8) + '…' + key.slice(-4)
const plural = (n, one, many) => (n === 1 ? one : many)

function peersText(n) {
  if (n === 0) return 'No peers connected'
  return n + plural(n, ' peer connected', ' peers connected')
}

// Sync badge on a channel icon: none for published/ready (design handoff).
const BADGE = {
  syncing: 'Syncing: getting files from other peers.',
  waiting: 'Waiting for peers: no one with this channel is reachable right now.',
  error: 'Sync error: Pear2Pear couldn’t update this channel.'
}

// The parent control names the state, so the badge itself is aria-hidden.
function channelIcon(c, size) {
  const badge = BADGE[c.sync]
  return h(
    'span',
    { class: 'ci' },
    channelGlyph(c.icon, size),
    badge ? h('span', { class: 'badge ' + c.sync, 'aria-hidden': 'true', title: badge }) : null
  )
}

function channelLabel(c) {
  const role = c.role === 'publisher' ? 'published by you' : 'subscribed'
  return displayTitle(c) + ', ' + role + ', ' + SYNC[c.sync].label.toLowerCase()
}

function well(c, size) {
  return h('span', { class: 'well' + (size >= 24 ? ' large' : '') }, channelIcon(c, size))
}

function localCount(c) {
  const total = c.files.length
  if (total === 0) return 'No files yet'
  const local = c.files.filter((f) => f.local).length
  const text = local + ' of ' + total + plural(total, ' file', ' files')
  if (c.complete || !c.bytes || c.bytes.local === 0) return text
  return text + ' · ' + progressOf(c) + '%'
}

// Download progress comes from the worker: blocks stored and verified on this device
// (measured), never peer counts. Percentages use blocks; byte amounts of partly
// downloaded files are estimates and say so ("About"). Only complete shows 100%.
function percent(local, total) {
  if (!total || local >= total) return 100
  return Math.min(99, Math.floor((local * 100) / total))
}

// item: a channel (bytes = { local, total }) or a file (bytes = number, size).
function progressOf(item) {
  if (item.blocks) return percent(item.blocks.local, item.blocks.total)
  if (typeof item.bytes === 'number') return percent(item.bytes, item.size)
  return percent(item.bytes.local, item.bytes.total)
}

function meter(value) {
  return h(
    'span',
    { class: 'meter', 'aria-hidden': 'true' },
    h('span', { style: { width: value + '%' } })
  )
}

function timeLeft(seconds) {
  if (seconds < 60) return 'less than a minute left'
  const minutes = Math.round(seconds / 60)
  if (minutes < 90) return 'about ' + minutes + ' min left'
  const hours = Math.round(minutes / 60)
  return 'about ' + hours + plural(hours, ' hour left', ' hours left')
}

// --- Worker protocol (pear2pear: + JSON) --------------------------------------------

const pending = new Map()
let nextId = 1

function request(cmd, args) {
  if (state.service === 'stopped') return Promise.reject(new Error('The sharing service stopped'))
  const id = nextId++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    bridge.writeWorkerIPC(MAIN_WORKER, FEED_PREFIX + JSON.stringify({ id, cmd, args }))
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

function setChannels(channels) {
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

function serviceStopped() {
  state.service = 'stopped'
  for (const call of pending.values()) call.reject(new Error('The sharing service stopped'))
  pending.clear()
  render()
}

// --- OTA updates (template behaviour: worker announces, the user applies) ----------

function onWorkerUpdaterEvent(name) {
  if (name === 'updated' && state.update === 'none') {
    state.update = 'available'
    render()
  }
}

async function applyUpdate() {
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

// --- Layout ------------------------------------------------------------------------

// Files can't be dropped on the window (publishing uses the picker): stop the browser
// from trying to open them. The main process blocks the navigation as well.
for (const type of ['dragover', 'drop']) {
  document.addEventListener(type, (evt) => evt.preventDefault())
}

const root = document.getElementById('app')
const dialogLayer = document.getElementById('dialogs')
const toastLayer = document.getElementById('toasts')
const live = document.getElementById('live')

const layout = { mode: null }

function showWelcome() {
  if (state.channels === null) return localStorage.getItem(HAS_CHANNELS) !== '1'
  return state.channels.length === 0
}

function render() {
  document.body.classList.toggle('compact', state.compact)
  if (showWelcome()) {
    if (layout.mode !== 'welcome') {
      layout.mode = 'welcome'
      layout.welcome = h('div', { class: 'welcome' })
      root.replaceChildren(layout.welcome)
    }
    region(
      layout.welcome,
      JSON.stringify([state.service, state.update, state.compact]),
      buildWelcome
    )
  } else {
    if (layout.mode !== 'shell') buildShell()
    renderShell()
  }
  if (dialog) dialog.update()
}

function buildShell() {
  layout.mode = 'shell'
  layout.toggle = h(
    'button',
    { class: 'toggle', type: 'button', onclick: toggleSidebar, 'data-fid': 'toggle' },
    icon('sidebar', 18)
  )
  layout.side = h('div', { style: 'display:contents' })
  layout.overlay = h('div', { style: 'display:contents' })
  layout.banners = h('div', { style: 'display:contents' })
  layout.main = h('main', { id: 'main', tabindex: '-1' })
  root.replaceChildren(
    h(
      'header',
      { class: 'topbar' },
      layout.toggle,
      h('div', { class: 'brand' }, logo('top', 32), h('span', null, 'Pear2Pear'))
    ),
    h(
      'div',
      { class: 'body' },
      layout.side,
      layout.overlay,
      h('div', { class: 'content' }, layout.banners, layout.main)
    )
  )
}

function renderShell() {
  const useRail = state.compact || state.rail
  const expanded = state.compact ? state.overlay : !state.rail
  const label = expanded ? 'Collapse sidebar' : 'Expand sidebar'
  layout.toggle.setAttribute('aria-label', label)
  layout.toggle.title = label
  layout.toggle.setAttribute('aria-expanded', String(expanded))

  const nav = {
    view: state.view,
    busy: busy(),
    service: state.service,
    channels: (state.channels || []).map((c) => [c.key, c.title, c.role, c.sync])
  }
  region(layout.side, JSON.stringify(['side', useRail, nav]), () =>
    useRail ? buildRail() : buildSidebar(false)
  )
  const overlayOpen = state.compact && state.overlay
  const opened = region(layout.overlay, JSON.stringify(['overlay', overlayOpen, nav]), () =>
    overlayOpen ? [h('div', { class: 'scrim', onclick: closeOverlay }), buildSidebar(true)] : []
  )
  if (opened && overlayOpen && !layout.overlay.contains(document.activeElement)) {
    layout.overlay.querySelector('.nav-item')?.focus()
  }

  region(layout.banners, JSON.stringify(['banners', state.service, state.update]), buildBanners)

  const channel = state.view.name === 'channel' ? findChannel(state.view.key) : null
  const mainKey = JSON.stringify([
    state.view,
    state.compact,
    busy(),
    state.fullKey,
    state.copied,
    channel ? state.publishing.has(channel.key) : false,
    channel || state.channels
  ])
  layout.main.className = channel ? 'channel-main' : ''
  if (region(layout.main, mainKey, () => (channel ? buildChannel(channel) : buildLibrary()))) {
    for (const el of layout.main.querySelectorAll('[data-virtual]')) el.refresh()
  }
}

function navigate(view) {
  state.view = view
  state.fullKey = false
  state.overlay = false
  render()
  layout.main?.scrollTo(0, 0)
}

function toggleSidebar() {
  if (state.compact) {
    state.overlay = !state.overlay
  } else {
    state.rail = !state.rail
    localStorage.setItem(RAIL, state.rail ? '1' : '0')
  }
  render()
}

function closeOverlay() {
  if (!state.overlay) return
  state.overlay = false
  render()
  layout.toggle?.focus()
}

NARROW.addEventListener('change', (evt) => {
  state.compact = evt.matches
  state.overlay = false
  render()
})

window.addEventListener('resize', () => {
  for (const el of document.querySelectorAll('[data-virtual]')) el.refresh()
})

// --- Sidebar and rail --------------------------------------------------------------

function serviceStatus(withText = true) {
  const text = {
    starting: 'Sharing service: Starting…',
    connected: 'Sharing service: Connected',
    stopped: 'Sharing service: Stopped'
  }[state.service]
  return h(
    'div',
    { class: 'service', role: 'status', title: withText ? null : text },
    h('span', { class: 'dot ' + state.service }),
    withText ? text : h('span', { class: 'sr-only' }, text)
  )
}

function buildSidebar(overlay) {
  const channels = state.channels || []
  const item = (c) =>
    h(
      'button',
      {
        class: 'nav-item',
        type: 'button',
        title: channelLabel(c),
        'aria-label': channelLabel(c),
        'data-fid': 'nav-' + c.key,
        'aria-current': isCurrent(c.key) ? 'page' : null,
        onclick: () => navigate({ name: 'channel', key: c.key })
      },
      channelIcon(c, 18),
      h('span', { class: 'name' }, displayTitle(c))
    )
  const group = (label, list, empty) => [
    h('div', { class: 'group-label' }, label),
    list.length ? list.map(item) : h('div', { class: 'group-empty' }, empty)
  ]
  return h(
    'nav',
    {
      class: 'sidebar' + (overlay ? ' overlay' : ''),
      'aria-label': 'Channels',
      onkeydown: overlay
        ? (evt) => {
            if (evt.key === 'Escape') {
              evt.stopPropagation()
              closeOverlay()
            } else trapFocus(evt.currentTarget, evt)
          }
        : null
    },
    h(
      'button',
      {
        class: 'nav-item',
        type: 'button',
        'data-fid': 'nav-library',
        'aria-current': state.view.name === 'library' ? 'page' : null,
        onclick: () => navigate({ name: 'library' })
      },
      icon('home', 17),
      h('span', { class: 'name' }, 'Library')
    ),
    h(
      'div',
      { class: 'lists', 'data-sid': 'side-lists' },
      group(
        'Published',
        channels.filter((c) => c.role === 'publisher'),
        'Channels you create appear here.'
      ),
      group(
        'Subscribed',
        channels.filter((c) => c.role !== 'publisher'),
        'Channels you join appear here.'
      )
    ),
    h(
      'div',
      { class: 'actions' },
      h(
        'button',
        {
          class: 'btn primary',
          type: 'button',
          disabled: busy(),
          'data-fid': 'side-create',
          onclick: openCreate
        },
        icon('plus', 16),
        'Create channel'
      ),
      h(
        'button',
        {
          class: 'btn',
          type: 'button',
          disabled: busy(),
          'data-fid': 'side-join',
          onclick: openJoin
        },
        icon('link', 16),
        'Join channel'
      ),
      serviceStatus()
    )
  )
}

function isCurrent(key) {
  return state.view.name === 'channel' && state.view.key === key
}

function buildRail() {
  const channels = state.channels || []
  const tile = (c) =>
    h(
      'button',
      {
        class: 'tile ' + (c.role === 'publisher' ? 'published' : 'subscribed'),
        type: 'button',
        title: channelLabel(c),
        'aria-label': channelLabel(c),
        'data-fid': 'rail-' + c.key,
        'aria-current': isCurrent(c.key) ? 'page' : null,
        onclick: () => navigate({ name: 'channel', key: c.key })
      },
      channelIcon(c, 20)
    )
  const published = channels.filter((c) => c.role === 'publisher')
  const subscribed = channels.filter((c) => c.role !== 'publisher')
  return h(
    'nav',
    { class: 'rail', 'aria-label': 'Channels' },
    h(
      'button',
      {
        class: 'tile plain',
        type: 'button',
        title: 'Library',
        'aria-label': 'Library',
        'data-fid': 'rail-library',
        'aria-current': state.view.name === 'library' ? 'page' : null,
        onclick: () => navigate({ name: 'library' })
      },
      icon('home', 18)
    ),
    h(
      'div',
      { class: 'lists', 'data-sid': 'rail-lists' },
      published.length
        ? [
            h('span', { class: 'group-icon', title: 'Published' }, icon('upload', 16)),
            published.map(tile)
          ]
        : null,
      subscribed.length
        ? [
            h('span', { class: 'group-icon', title: 'Subscribed' }, icon('download', 16)),
            subscribed.map(tile)
          ]
        : null
    ),
    h(
      'button',
      {
        class: 'tile primary',
        type: 'button',
        title: 'Create channel',
        'aria-label': 'Create channel',
        disabled: busy(),
        'data-fid': 'rail-create',
        onclick: openCreate
      },
      icon('plus', 18)
    ),
    h(
      'button',
      {
        class: 'tile',
        type: 'button',
        title: 'Join channel',
        'aria-label': 'Join channel',
        disabled: busy(),
        'data-fid': 'rail-join',
        onclick: openJoin
      },
      icon('link', 18)
    ),
    serviceStatus(false)
  )
}

// --- Banners -----------------------------------------------------------------------

function buildBanners() {
  const banners = []
  if (state.service === 'starting') {
    banners.push(
      h(
        'div',
        { class: 'banner neutral', role: 'status' },
        spinner(18),
        h(
          'span',
          { class: 'text' },
          h('strong', null, 'Starting the sharing service…'),
          ' Your library will be ready in a moment.'
        )
      )
    )
  }
  if (state.service === 'stopped') {
    banners.push(
      h(
        'div',
        { class: 'banner danger', role: 'alert' },
        icon('warning', 18),
        h(
          'span',
          { class: 'text' },
          h('strong', null, 'The sharing service stopped.'),
          ' Nothing is being shared. Quit and reopen Pear2Pear.'
        )
      )
    )
  }
  if (state.update === 'available') {
    banners.push(
      h(
        'div',
        { class: 'banner update', role: 'status' },
        icon('upload', 18),
        h(
          'span',
          { class: 'text' },
          h('strong', null, 'An update is available.'),
          ' Apply it when you’re ready.'
        ),
        h(
          'button',
          { class: 'btn primary', type: 'button', 'data-fid': 'apply', onclick: applyUpdate },
          'Apply update'
        )
      )
    )
  }
  if (state.update === 'applying') {
    banners.push(
      h(
        'div',
        { class: 'banner update', role: 'status' },
        spinner(18),
        h(
          'span',
          { class: 'text' },
          h('strong', null, 'Applying update…'),
          ' Keep Pear2Pear open.'
        ),
        h('span', { class: 'progress', 'aria-hidden': 'true' })
      )
    )
  }
  return banners
}

// --- Welcome -----------------------------------------------------------------------

function buildWelcome() {
  const point = (mark, title, text) =>
    h('li', null, pear(mark, 22), h('strong', null, title), h('p', null, text))
  const banner = buildBanners().filter((b) => !b.classList.contains('neutral'))
  return [
    h('div', { class: 'drag', 'aria-hidden': 'true' }),
    ...banner,
    h(
      'main',
      { class: 'hero' },
      logo('hero', state.compact ? 80 : 128),
      h('h1', null, 'Pear2Pear'),
      h('div', { class: 'tagline' }, 'Sharing is pearing 🍐'),
      h(
        'p',
        { class: 'intro' },
        'Publish files to a channel, or join one with a key. No account needed.'
      ),
      h(
        'div',
        { class: 'buttons' },
        h(
          'button',
          {
            class: 'btn primary huge',
            type: 'button',
            disabled: busy(),
            'data-fid': 'welcome-create',
            onclick: openCreate
          },
          icon('plus', 18),
          'Create channel'
        ),
        h(
          'button',
          {
            class: 'btn huge',
            type: 'button',
            disabled: busy(),
            'data-fid': 'welcome-join',
            onclick: openJoin
          },
          icon('link', 18),
          'Join channel'
        )
      ),
      h(
        'ul',
        { class: 'points' },
        point(
          'filled',
          'Arrives from peers',
          'Files come directly from people sharing the channel.'
        ),
        point('filled', 'Stays with you', 'What you download is kept on this computer.'),
        point(
          'half',
          'Keeps spreading',
          'You pass files on, even if the publisher is away, while a peer with them is reachable.'
        )
      )
    ),
    h('div', { class: 'footer' }, serviceStatus())
  ]
}

// --- Library -----------------------------------------------------------------------

const SYNC = {
  published: { label: 'Published', icon: 'check' },
  ready: { label: 'Ready', icon: 'check' },
  syncing: { label: 'Syncing', icon: 'clock' },
  waiting: { label: 'Waiting for peers', icon: 'clock' },
  error: { label: 'Sync error', icon: 'warning' }
}

function syncChip(sync) {
  const { label, icon: name } = SYNC[sync]
  return h('span', { class: 'sync ' + sync }, icon(name, 13, 2.2), label)
}

function peerIndicator(n) {
  return h(
    'span',
    { class: 'peers' },
    h('span', { class: 'dot' + (n ? '' : ' hollow') }),
    peersText(n)
  )
}

function buildLibrary() {
  const channels = state.channels || []
  const columns = state.compact
    ? [
        ['Channel', '54%'],
        ['On this device', '24%'],
        ['Status', '22%']
      ]
    : [
        ['Channel', '44%'],
        ['On this device', '18%'],
        ['Peers', '20%'],
        ['Status', '18%']
      ]
  const row = (c) =>
    h(
      'tr',
      null,
      h(
        'th',
        { scope: 'row' },
        h(
          'div',
          { class: 'channel-cell' },
          well(c, 20),
          h(
            'div',
            { class: 'names' },
            h(
              'button',
              {
                class: 'channel-link',
                type: 'button',
                'data-fid': 'lib-' + c.key,
                onclick: () => navigate({ name: 'channel', key: c.key })
              },
              displayTitle(c)
            ),
            h('span', { class: 'sub' }, c.role === 'publisher' ? 'You publish' : 'Subscribed')
          )
        )
      ),
      h('td', { class: 'muted' }, localCount(c)),
      state.compact ? null : h('td', null, peerIndicator(c.peers)),
      h('td', null, syncChip(c.sync))
    )
  return [
    h(
      'div',
      { class: 'page-head' },
      h('h1', null, 'Library'),
      h(
        'p',
        { class: 'help' },
        'Downloaded files stay on this computer. While Pear2Pear runs, you help pass them on.'
      ),
      storageSummary(channels)
    ),
    channels.length
      ? h(
          'div',
          { class: 'table-wrap' },
          h(
            'table',
            { class: 'library' },
            h(
              'colgroup',
              null,
              columns.map(([, width]) => h('col', { style: { width } }))
            ),
            h(
              'thead',
              null,
              h(
                'tr',
                null,
                columns.map(([name]) => h('th', { scope: 'col' }, name))
              )
            ),
            h('tbody', null, channels.map(row))
          )
        )
      : null
  ]
}

// Files on this device across every channel. To free space, leave a channel.
function storageSummary(channels) {
  if (channels.length === 0) return null
  let bytes = 0
  let estimated = false
  for (const c of channels) {
    if (!c.bytes) continue
    bytes += c.bytes.local
    estimated = estimated || c.bytes.estimated
  }
  return h(
    'p',
    { class: 'sub storage' },
    (estimated ? 'About ' : '') +
      formatSize(bytes) +
      ' of files on this device in ' +
      channels.length +
      plural(channels.length, ' channel', ' channels') +
      '. To free space, open a channel and leave it.'
  )
}

// --- Channel -----------------------------------------------------------------------

function buildChannel(c) {
  const publisher = c.role === 'publisher'
  const parts = [channelHead(c), keyBar(c), transfer(c), readinessPanel(c)].filter(Boolean)

  let line
  if (publisher) {
    line = c.files.length
      ? 'Subscribers receive files from you and from each other. A connected peer may not have every file yet.'
      : 'Copy the invite link and send it to your subscribers.'
  } else if (c.sync === 'error') {
    line = 'Other files arrive only when sync works again and a peer who has them is reachable.'
  } else if (!c.title) {
    line = 'The channel name and files appear once a peer who has them is reachable.'
  } else if (c.files.length === 0) {
    line = 'New files arrive on their own.'
  } else if (c.sync === 'ready') {
    line =
      'These files stay on this computer, even if the publisher goes offline. While Pear2Pear is running, you help pass them on.'
  } else {
    line = 'Files arrive from peers who have them. Some are not on this computer yet.'
  }
  parts.push(h('p', { class: 'help' }, line))

  if (c.sync === 'error') {
    parts.push(
      h(
        'div',
        { class: 'callout', role: 'alert' },
        icon('warning', 18),
        h(
          'span',
          null,
          h('strong', null, 'Couldn’t sync this channel.'),
          ' Files already on this device can still be saved.'
        )
      )
    )
  }

  if (c.files.length) parts.push(fileTable(c))
  else if (publisher) {
    parts.push(
      emptyState(
        'No files yet',
        'Add the files you want subscribers to receive. You can choose several at once.',
        publishButton(c, 'empty-publish')
      )
    )
  } else if (!c.title && c.peers === 0) {
    parts.push(
      emptyState(
        'Waiting for peers',
        'Pear2Pear is still looking. It helps if the publisher or another subscriber has Pear2Pear open.'
      )
    )
  } else {
    parts.push(emptyState('No files yet', 'New files appear here when the publisher adds them.'))
  }
  return parts
}

function channelHead(c) {
  return h(
    'div',
    { class: 'channel-head' },
    h(
      'div',
      { class: 'titles' },
      h('div', { class: 'title-row' }, well(c, 24), h('h1', null, displayTitle(c))),
      description(c),
      h(
        'div',
        { class: 'chips' },
        h('span', { class: 'role' }, c.role === 'publisher' ? 'You publish' : 'Subscribed'),
        peerIndicator(c.peers),
        syncChip(c.sync)
      )
    ),
    h(
      'div',
      { class: 'head-actions' },
      leaveButton(c),
      c.role === 'publisher' ? publishButton(c, 'publish') : null
    )
  )
}

// --- Leaving -----------------------------------------------------------------------

function leaveButton(c) {
  return h(
    'button',
    {
      class: 'btn large',
      type: 'button',
      disabled: busy(),
      'data-fid': 'leave',
      onclick: () => openLeave(c.key)
    },
    c.role === 'publisher' ? 'Delete channel' : 'Leave channel'
  )
}

// Bytes of channel files on this device, as text. "About" when part of a file is
// counted (an estimate, see lib/progress.js).
function storedText(c) {
  if (!c.bytes) return null
  return (c.bytes.estimated ? 'about ' : '') + formatSize(c.bytes.local)
}

function openLeave(key) {
  const c = findChannel(key)
  if (busy() || dialog || !c) return
  const d = openDialog()
  const publisher = c.role === 'publisher'
  const name = '“' + displayTitle(c) + '”'
  const size = storedText(c)
  const parts = []
  if (publisher) {
    const holders = (c.readiness?.subscribers || []).filter(
      (s) => s.confirmed && s.confirmed.total > 0 && s.confirmed.files === s.confirmed.total
    ).length
    parts.push(
      title('Delete ' + name + ' from this device?'),
      h(
        'div',
        { class: 'callout' },
        icon('warning', 18),
        h(
          'span',
          null,
          h('strong', null, 'This can’t be undone.'),
          ' You won’t be able to add files to this channel again, even if you join it later.'
        )
      ),
      para(
        'Its files (' +
          size +
          ') are deleted from this computer. Subscribers keep their copies and keep sharing them with each other.'
      ),
      c.files.length === 0
        ? null
        : holders > 0
          ? para(
              'Pear2Pear confirmed that ' +
                holders +
                plural(holders, ' subscriber has', ' subscribers have') +
                ' every file right now.'
            )
          : h(
              'div',
              { class: 'callout warn' },
              icon('warning', 18),
              h(
                'span',
                null,
                'No subscriber is confirmed to have every file right now (only subscribers who share readiness can be). If no one else has them, the files will be gone.'
              )
            )
    )
  } else {
    parts.push(
      title('Leave ' + name + '?'),
      para(
        'Pear2Pear stops downloading and sharing this channel and deletes its files (' +
          size +
          ') from this computer. Copies you saved elsewhere stay.'
      ),
      c.share && (c.share.on || c.share.withdrawing)
        ? para(
            c.share.publisher
              ? 'The publisher is asked to delete your readiness report.'
              : 'The publisher isn’t connected, so it keeps your last readiness report.'
          )
        : null,
      para('You can join again later with the key and download the files from anyone who has them.')
    )
  }
  const confirm = button(
    publisher ? 'Delete channel' : 'Leave and delete files',
    () => leaveRun(d, c),
    false,
    { class: 'btn large danger', 'data-fid': 'leave-confirm' }
  )
  setDialog(d, [...parts, footer(button('Cancel', closeDialog), confirm)].filter(Boolean))
}

async function leaveRun(d, c) {
  const publisher = c.role === 'publisher'
  setDialog(d, [
    title(publisher ? 'Deleting the channel' : 'Leaving the channel'),
    h(
      'div',
      { class: 'status-line', role: 'status' },
      spinner(20),
      'Deleting files from this device…'
    ),
    footer(button('Close', closeDialog, false, { disabled: true }))
  ])
  try {
    const result = await request('leave', { key: c.key })
    closeDialog()
    navigate({ name: 'library' })
    toast({
      title: (publisher ? 'Deleted ' : 'Left ') + '“' + displayTitle(c) + '”',
      detail: 'Deleted ' + formatSize(result.freed) + ' of files from this device.'
    })
  } catch (err) {
    setDialog(d, [
      title('Couldn’t finish'),
      para(
        'The channel is out of your library, but some of its files may still be on disk. Pear2Pear finishes deleting them the next time it starts.'
      ),
      h('div', { class: 'mono muted' }, err.message),
      footer(button('Close', closeDialog, true))
    ])
  }
}

// Subscriber download summary: how much is here, how fast it arrives, time left.
function transfer(c) {
  if (c.role === 'publisher' || c.complete || !c.bytes || c.bytes.total === 0) return null
  const { local, total, estimated } = c.bytes
  const value = progressOf(c)
  const amount =
    (estimated ? 'About ' : '') + formatSize(local) + ' of ' + formatSize(total) + ' on this device'
  let detail
  if (c.rate > 0) detail = formatSize(c.rate) + '/s · ' + timeLeft((total - local) / c.rate)
  else if (c.peers === 0) detail = 'Paused until a peer is reachable'
  else detail = 'No data arriving right now'
  return h(
    'div',
    {
      class: 'transfer',
      role: 'progressbar',
      'aria-label': 'Download progress',
      'aria-valuemin': '0',
      'aria-valuemax': '100',
      'aria-valuenow': String(value),
      'aria-valuetext': value + '%, ' + amount + ', ' + detail
    },
    h(
      'div',
      { class: 'transfer-text' },
      h('strong', null, value + '%'),
      h('span', null, amount),
      h('span', { class: 'detail' }, detail)
    ),
    meter(value)
  )
}

// --- Readiness ---------------------------------------------------------------------
// Opt-in (lib/readiness.js). "Reported" is what a subscriber's app says; "confirmed" is
// what Pear2Pear sees on their device over the connection. The two are never merged.

function readinessCounts(r) {
  const counts = { ready: 0, syncing: 0, offline: 0 }
  for (const s of r.subscribers) {
    if (!s.connected) counts.offline++
    else if (s.report.sync === 'ready') counts.ready++
    else counts.syncing++
  }
  return counts
}

function readinessPanel(c) {
  if (c.role === 'publisher' && c.readiness) {
    const r = c.readiness
    let text
    let detail
    if (r.subscribers.length === 0) {
      text = 'No subscribers are sharing readiness yet'
      detail = 'Subscribers can choose to share it from their channel page.'
    } else {
      const n = readinessCounts(r)
      text =
        r.subscribers.length +
        plural(r.subscribers.length, ' subscriber shares', ' subscribers share') +
        ' readiness'
      detail = [
        n.ready && n.ready + ' ready',
        n.syncing && n.syncing + ' syncing',
        n.offline && n.offline + ' offline'
      ]
        .filter(Boolean)
        .join(' · ')
    }
    return h(
      'div',
      { class: 'readiness' },
      h(
        'div',
        { class: 'transfer-text' },
        h('strong', null, text),
        h('span', { class: 'detail' }, detail)
      ),
      h(
        'button',
        {
          class: 'btn',
          type: 'button',
          'data-fid': 'readiness',
          onclick: () => openReadiness(c.key)
        },
        'View subscribers'
      )
    )
  }
  if (c.role !== 'subscriber' || !c.share) return null
  const share = c.share
  let text
  let detail
  let action
  if (share.on) {
    text = 'Sharing readiness with the publisher' + (share.name ? ' as “' + share.name + '”' : '')
    detail = share.publisher
      ? 'The publisher is connected and sees your progress.'
      : 'Sent when the publisher is next connected.'
    action = h(
      'button',
      {
        class: 'btn',
        type: 'button',
        'data-fid': 'share',
        disabled: busy(),
        onclick: () => stopSharing(c.key)
      },
      'Stop sharing'
    )
  } else {
    text = 'Readiness sharing is off'
    detail = share.withdrawing
      ? 'The publisher will delete what you shared when it’s next connected.'
      : 'The publisher can’t see whether your files are ready.'
    action = h(
      'button',
      {
        class: 'btn',
        type: 'button',
        'data-fid': 'share',
        disabled: busy(),
        onclick: () => openShare(c.key)
      },
      'Share readiness…'
    )
  }
  return h(
    'div',
    { class: 'readiness' },
    h(
      'div',
      { class: 'transfer-text' },
      h('strong', null, text),
      h('span', { class: 'detail' }, detail)
    ),
    action
  )
}

function formatTime(ms) {
  const date = new Date(ms)
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  if (date.toDateString() === new Date().toDateString()) return 'today ' + time
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ', ' + time
}

function openShare(key) {
  const c = findChannel(key)
  if (busy() || dialog || !c) return
  const d = openDialog()
  const input = h('input', {
    class: 'input',
    id: 'share-name',
    type: 'text',
    maxLength: MAX_NAME,
    placeholder: 'For example, Dana',
    autocomplete: 'off',
    spellcheck: false,
    'aria-describedby': 'share-hint share-error'
  })
  const error = h('div', { class: 'error', id: 'share-error', role: 'alert' })
  const submit = h('button', { class: 'btn large primary', type: 'submit' }, 'Start sharing')
  const form = h(
    'form',
    {
      class: 'field',
      onsubmit: async (evt) => {
        evt.preventDefault()
        if (busy()) return
        submit.disabled = true
        try {
          await request('setSharing', { key, on: true, name: input.value })
          closeDialog()
          announce('Sharing readiness with the publisher')
        } catch (err) {
          showError(error, err.message)
          submit.disabled = false
        }
      }
    },
    h('label', { for: 'share-name' }, 'Name shown to the publisher (optional)'),
    h('div', { class: 'row' }, input),
    h(
      'div',
      { class: 'hint', id: 'share-hint' },
      'Leave it empty to appear as “Unnamed subscriber”.'
    ),
    error,
    footer(button('Cancel', closeDialog), submit)
  )
  setDialog(
    d,
    [
      title('Share readiness with the publisher?'),
      para('The publisher of “' + displayTitle(c) + '” will see:'),
      h(
        'ul',
        { class: 'facts' },
        h('li', null, 'The name you choose below, if any'),
        h('li', null, 'Whether your copy is ready, and how many files are on this device'),
        h('li', null, 'When you last reported')
      ),
      para(
        'Nothing goes to other subscribers. You can stop at any time, and the publisher then deletes what you shared.'
      ),
      form
    ],
    input
  )
}

async function stopSharing(key) {
  const c = findChannel(key)
  try {
    await request('setSharing', { key, on: false })
    toast({
      title: 'Stopped sharing readiness',
      detail:
        c && c.share && c.share.publisher
          ? 'The publisher was asked to delete what you shared.'
          : 'The publisher deletes what you shared when it’s next connected.'
    })
  } catch (err) {
    toast({ kind: 'error', title: 'Couldn’t stop sharing', detail: err.message })
  }
}

function openReadiness(key) {
  if (dialog) return
  const d = openDialog()
  d.panel.classList.add('wide')
  const body = h('div', { class: 'readiness-body' })
  setDialog(d, [
    title('Subscriber readiness'),
    para('Only subscribers who chose to share appear here.'),
    h(
      'dl',
      { class: 'legend' },
      h('dt', null, 'Reported'),
      h('dd', null, 'What the subscriber’s app says. It can be out of date.'),
      h('dt', null, 'Confirmed'),
      h(
        'dd',
        null,
        'Files Pear2Pear can see on their device over the connection, only while they’re connected. It can trail what they report.'
      )
    ),
    body,
    footer(button('Close', closeDialog, true))
  ])
  d.update = () => {
    const c = findChannel(key)
    if (!c || !c.readiness) return closeDialog()
    region(body, JSON.stringify([c.readiness, c.version, c.files.length, state.compact]), () =>
      readinessTable(c)
    )
  }
  d.update()
}

// An offline subscriber's status is history, not the present: muted, and it says so.
function lastChip(sync) {
  return h(
    'span',
    { class: 'sync waiting' },
    icon('clock', 13, 2.2),
    'Last reported: ' + SYNC[sync].label
  )
}

// What Pear2Pear itself sees on a sharing subscriber's device (never the report).
function confirmedCell(s) {
  if (!s.connected) return [pear('dashed', 18), h('span', null, 'Not connected')]
  if (!s.confirmed) return [pear('dashed', 18), h('span', null, 'Can’t confirm right now')]
  const { files, total } = s.confirmed
  if (files === total) {
    const text = total ? 'All ' + total + plural(total, ' file', ' files') : 'Nothing to confirm'
    return [pear('filled', 18), h('span', null, text)]
  }
  return [pear('half', 18), h('span', null, files + ' of ' + total + ' files so far')]
}

function readinessTable(c) {
  const r = c.readiness
  const parts = []
  if (r.subscribers.length === 0) {
    parts.push(
      emptyState(
        'No one is sharing yet',
        'Subscribers can turn on readiness sharing from their channel page. Pear2Pear never shares it without their consent.'
      )
    )
  } else {
    const row = (s) => {
      const report = s.report
      const name = report.name || 'Unnamed subscriber'
      const seen = s.connected
        ? 'Connected · reported ' + formatTime(report.at)
        : 'Offline · last report ' + formatTime(report.at)
      const counts = report.files.total
        ? report.files.local +
          ' of ' +
          report.files.total +
          plural(report.files.total, ' file', ' files')
        : 'No files'
      const blocks =
        report.blocks.total && report.sync !== 'ready'
          ? ' · ' + percent(report.blocks.local, report.blocks.total) + '%'
          : ''
      const older =
        report.version < c.version
          ? h('span', { class: 'sub' }, 'For an earlier version of the channel')
          : null
      return h(
        'tr',
        null,
        h(
          'th',
          { scope: 'row' },
          h(
            'div',
            { class: 'names' },
            h('span', { class: 'who' }, name),
            h('span', { class: 'sub' }, seen)
          )
        ),
        h(
          'td',
          null,
          h(
            'div',
            { class: 'names' },
            s.connected ? syncChip(report.sync) : lastChip(report.sync),
            h('span', { class: 'sub' }, counts + blocks),
            older
          )
        ),
        h('td', null, h('div', { class: 'confirmed' }, confirmedCell(s)))
      )
    }
    parts.push(
      h(
        'div',
        { class: 'table-wrap readiness-table', 'data-sid': 'readiness' },
        h(
          'table',
          null,
          h(
            'colgroup',
            null,
            ['38%', '32%', '30%'].map((width) => h('col', { style: { width } }))
          ),
          h(
            'thead',
            null,
            h(
              'tr',
              null,
              ['Subscriber', 'Reported', 'Confirmed'].map((name) => h('th', { scope: 'col' }, name))
            )
          ),
          h('tbody', null, r.subscribers.map(row))
        )
      )
    )
  }
  if (r.others > 0) {
    parts.push(
      h(
        'p',
        { class: 'sub' },
        r.others +
          plural(r.others, ' other connected peer isn’t', ' other connected peers aren’t') +
          ' sharing readiness.'
      )
    )
  }
  return parts
}

function publishButton(c, fid) {
  return h(
    'button',
    {
      class: 'btn primary large',
      type: 'button',
      disabled: busy() || state.publishing.has(c.key),
      'data-fid': fid,
      onclick: () => publishFiles(c.key)
    },
    icon('upload', 18),
    'Publish files'
  )
}

function keyBar(c) {
  const full = state.fullKey
  const copied = state.copied === c.key
  return h(
    'div',
    { class: 'keybar' + (full ? ' expanded' : '') },
    icon('key', 16),
    h('span', { class: 'label' }, 'Channel key'),
    h(
      'span',
      { class: 'key', 'aria-label': full ? null : 'Channel key ' + c.key },
      full ? c.key : shortKey(c.key)
    ),
    h(
      'button',
      {
        class: 'btn link',
        type: 'button',
        'aria-expanded': String(full),
        'data-fid': 'showkey',
        onclick: () => {
          state.fullKey = !state.fullKey
          render()
        }
      },
      full ? 'Hide' : state.compact ? 'Show' : 'Show full key'
    ),
    h(
      'button',
      {
        class: 'btn',
        type: 'button',
        'data-fid': 'copykey',
        onclick: () => copyKey(c.key)
      },
      icon(copied ? 'check' : 'copy', 16),
      copied ? 'Copied' : state.compact ? 'Copy link' : 'Copy invite link'
    )
  )
}

function emptyState(title, text, action) {
  return h(
    'div',
    { class: 'empty' },
    pear('dashed', 44),
    h('h2', null, title),
    h('p', null, text),
    action || null
  )
}

// File table; virtualized above VIRTUAL_ABOVE rows (aria-rowcount keeps the real count).
function fileTable(c) {
  const files = c.files
  const compact = state.compact
  const columns = compact
    ? [
        ['File', '62%'],
        ['Size', '20%'],
        ['Actions', '18%', true]
      ]
    : [
        ['File', '52%'],
        ['Size', '12%'],
        ['Availability', '18%'],
        ['Actions', '18%', true]
      ]
  const tbody = h('tbody')
  const wrap = h(
    'div',
    { class: 'table-wrap files-wrap', 'data-sid': 'files-' + c.key },
    h(
      'table',
      { class: 'files', 'aria-rowcount': String(files.length + 1) },
      h(
        'colgroup',
        null,
        columns.map(([, width]) => h('col', { style: { width } }))
      ),
      h(
        'thead',
        null,
        h(
          'tr',
          { 'aria-rowindex': '1' },
          columns.map(([name, , hidden]) =>
            h('th', { scope: 'col' }, hidden ? h('span', { class: 'sr-only' }, name) : name)
          )
        )
      ),
      tbody
    )
  )
  const row = (file, i) => fileRow(c, file, i, compact)

  if (files.length <= VIRTUAL_ABOVE) {
    tbody.append(...files.map(row))
    return wrap
  }

  const rowHeight = compact ? 62 : 57
  const head = 38
  const spacer = (height) =>
    height > 0
      ? h(
          'tr',
          { class: 'spacer', 'aria-hidden': 'true' },
          h('td', { colspan: String(columns.length), style: { height: height + 'px' } })
        )
      : null
  let last = ''
  wrap.dataset.virtual = ''
  wrap.refresh = () => {
    const first = Math.max(0, Math.floor((wrap.scrollTop - head) / rowHeight) - 10)
    const end = Math.min(files.length, first + Math.ceil(wrap.clientHeight / rowHeight) + 20)
    if (first + ':' + end === last) return
    last = first + ':' + end
    tbody.replaceChildren(
      ...[
        spacer(first * rowHeight),
        ...files.slice(first, end).map((file, j) => row(file, first + j)),
        spacer((files.length - end) * rowHeight)
      ].filter(Boolean)
    )
  }
  wrap.addEventListener('scroll', wrap.refresh, { passive: true })
  tbody.append(spacer(files.length * rowHeight)) // full height, so scroll position restores
  return wrap
}

// Marks follow the handoff: filled = on this device, half = not here yet, dashed =
// waiting for a peer. A file partly here adds its percentage and a meter.
function availability(c, file) {
  if (file.local) return { mark: 'filled', text: 'On this device', value: null }
  const started = file.blocks ? file.blocks.local > 0 : file.bytes > 0
  const value = started ? progressOf(file) : null
  if (c.peers === 0) {
    const text = value === null ? 'Waiting for a peer' : value + '%, waiting for a peer'
    return { mark: 'dashed', text, value }
  }
  const text = value === null ? 'Not here yet' : value + '% on this device'
  return { mark: 'half', text, value }
}

// Compact rows have a fixed height (the virtualized table relies on it), so the
// percentage stays in the text and the meter only shows in the wide table.
function availabilityText(avail, withMeter) {
  return [
    h('span', null, avail.text),
    withMeter && avail.value !== null ? meter(avail.value) : null
  ]
}

function middleTruncate(name) {
  const ext = /\.[^.]{1,8}$/.exec(name)
  const tail = Math.min(name.length, (ext ? ext[0].length : 0) + 4)
  if (name.length <= tail + 8) return h('span', { class: 'file-name', title: name }, name)
  return h(
    'span',
    { class: 'file-name', title: name },
    h('span', { class: 'start' }, name.slice(0, -tail)),
    h('span', { class: 'end' }, name.slice(-tail))
  )
}

function fileRow(c, file, index, compact) {
  const name = fileName(file.path)
  const avail = availability(c, file)
  const save = file.local
    ? h(
        'button',
        {
          class: 'btn' + (compact ? ' icon-only' : ''),
          type: 'button',
          disabled: busy(),
          title: compact ? 'Save a copy…' : null,
          'aria-label': 'Save a copy of ' + name,
          'data-fid': 'save-' + file.path,
          onclick: () => saveFile(c.key, file.path)
        },
        icon('download', 16),
        compact ? null : 'Save a copy…'
      )
    : null
  return h(
    'tr',
    { class: 'file-row' + (file.local ? '' : ' absent'), 'aria-rowindex': String(index + 2) },
    h(
      'td',
      null,
      h(
        'div',
        { class: 'file-cell' },
        pear(avail.mark, 20),
        h(
          'div',
          { class: 'names' },
          middleTruncate(name),
          compact ? h('span', { class: 'sub' }, avail.text) : null
        )
      )
    ),
    h('td', { class: 'muted' }, formatSize(file.size)),
    compact
      ? null
      : h('td', { class: 'muted' }, h('div', { class: 'avail' }, ...availabilityText(avail, true))),
    h('td', { class: 'actions' }, save)
  )
}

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

// --- Actions -----------------------------------------------------------------------

let copiedTimer = null

async function copyKey(key) {
  try {
    await bridge.writeClipboard(inviteLink(key))
  } catch {
    toast({
      kind: 'error',
      title: 'Couldn’t copy the invite link',
      detail: 'Show the full key and copy it.'
    })
    return
  }
  state.copied = key
  clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => {
    state.copied = null
    render()
  }, 2000)
  render()
  toast({
    title: 'Invite link copied',
    detail: 'Send it to people you want to subscribe. It opens Pear2Pear, or they can paste it.'
  })
}

async function publishFiles(key) {
  if (busy() || state.publishing.has(key)) return
  const paths = await bridge.pickFiles()
  if (!paths.length) return
  state.publishing.add(key)
  render()
  const n = paths.length
  const progress = toast({
    kind: 'progress',
    title: 'Adding ' + n + plural(n, ' file…', ' files…')
  })
  try {
    const { added, replaced = [], failed } = await request('publishFiles', { key, paths })
    if (added.length) announce('Added ' + added.length + plural(added.length, ' file', ' files'))
    if (replaced.length) publishReplaced(replaced)
    const duplicates = failed.filter((f) => f.duplicate)
    const others = failed.filter((f) => !f.duplicate)
    if (duplicates.length) publishDuplicates(duplicates.map((f) => f.name))
    if (others.length) {
      publishFailed(
        key,
        others.map((f) => f.name)
      )
    }
  } catch {
    publishFailed(
      key,
      paths.map((p) => p.split(/[\\/]/).pop())
    )
  } finally {
    progress.close()
    state.publishing.delete(key)
    render()
  }
}

// A channel holds one file per name, so publishing a name again updates that file.
function publishReplaced(names) {
  const n = names.length
  toast({
    title: 'Replaced ' + n + plural(n, ' file', ' files'),
    detail:
      names.join(', ') +
      plural(n, ' had the same name as a file', ' had the same names as files') +
      ' in this channel. Subscribers get the new version.'
  })
}

function publishDuplicates(names) {
  const n = names.length
  toast({
    kind: 'error',
    title: 'Skipped ' + n + plural(n, ' file', ' files'),
    detail:
      'You picked more than one file named ' +
      [...new Set(names)].join(', ') +
      '. The first was added; rename the others and add them again.'
  })
}

function publishFailed(key, names) {
  const n = names.length
  const t = toast({
    kind: 'error',
    title: 'Couldn’t publish ' + n + plural(n, ' file', ' files'),
    detail: names.join(', ') + plural(n, ' wasn’t added.', ' weren’t added.'),
    actions: [{ label: 'Try again', run: () => (t.close(), publishFiles(key)) }]
  })
}

async function saveFile(key, path) {
  if (busy()) return
  const name = fileName(path)
  const dest = await bridge.chooseSavePath(name)
  if (!dest) return
  try {
    await request('saveFile', { key, path, dest })
    toast({ title: 'Copy saved', detail: dest.split(/[\\/]/).pop() })
  } catch {
    const t = toast({
      kind: 'error',
      title: 'Couldn’t save the file',
      detail: 'Choose another folder and try again.',
      actions: [{ label: 'Dismiss', run: () => t.close() }]
    })
  }
}

// --- Toasts and announcements -----------------------------------------------------

function toast({ kind = 'ok', title, detail, actions = [] }) {
  const mark =
    kind === 'error'
      ? icon('warning', 18)
      : kind === 'progress'
        ? spinner(18)
        : icon('check', 18, 2.2)
  const el = h(
    'div',
    { class: 'toast ' + kind, role: kind === 'error' ? 'alert' : 'status' },
    mark,
    h(
      'div',
      { class: 'text' },
      h('strong', null, title),
      detail ? h('span', { class: 'detail' }, detail) : null
    ),
    actions.map(({ label, run }) =>
      h('button', { class: 'btn', type: 'button', onclick: run }, label)
    ),
    // Errors stay until dismissed; give them a way out when no Dismiss action is offered.
    kind === 'error' && !actions.some((a) => a.label === 'Dismiss')
      ? h(
          'button',
          {
            class: 'btn link icon-only',
            type: 'button',
            'aria-label': 'Dismiss',
            title: 'Dismiss',
            onclick: () => close()
          },
          icon('close', 16)
        )
      : null
  )
  toastLayer.append(el)
  function close() {
    el.remove()
  }
  if (kind === 'ok') setTimeout(close, 4000)
  return { close }
}

function announce(text) {
  live.textContent = ''
  setTimeout(() => (live.textContent = text), 50)
}

// --- Dialogs -----------------------------------------------------------------------

let dialog = null

function openDialog() {
  const opener = document.activeElement
  const panel = h('div', {
    class: 'dialog',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-labelledby': 'dialog-title'
  })
  const scrim = h('div', { class: 'dialog-scrim' }, panel)
  panel.addEventListener('keydown', (evt) => {
    if (evt.key === 'Escape') {
      evt.preventDefault()
      evt.stopPropagation()
      closeDialog()
    } else trapFocus(panel, evt)
  })
  dialogLayer.append(scrim)
  dialog = {
    panel,
    scrim,
    openerId: opener?.dataset?.fid,
    update: () => {},
    onclose: null
  }
  return dialog
}

function setDialog(d, children, focus) {
  if (d !== dialog) return
  d.update = () => {}
  d.panel.replaceChildren(...children.flat().filter(Boolean))
  ;(focus || d.panel.querySelector('input, textarea, button:not([disabled])'))?.focus()
}

function closeDialog() {
  if (!dialog) return
  const { scrim, openerId, onclose } = dialog
  dialog = null
  scrim.remove()
  if (onclose) onclose()
  const opener = openerId && byFid(document, openerId)
  ;(opener || layout.main || document.body).focus?.()
}

const title = (text) => h('h2', { id: 'dialog-title' }, text)
const para = (text) => h('p', null, text)
const footer = (...buttons) => h('div', { class: 'footer' }, buttons)
const button = (label, onclick, primary = false, extra = {}) =>
  h(
    'button',
    { class: 'btn large' + (primary ? ' primary' : ''), type: 'button', onclick, ...extra },
    label
  )

function showError(el, message) {
  el.replaceChildren(...(message ? [icon('warning', 16), message] : []))
  el.hidden = !message
}

// Create channel

function openCreate() {
  if (busy() || dialog) return
  createForm(openDialog(), '')
}

function createForm(d, value, chosen = 'default', about = '') {
  let attempted = false
  const picker = iconPicker(chosen)
  const describe = descriptionField('create-description', about)
  const input = h('input', {
    class: 'input',
    id: 'create-title',
    type: 'text',
    value,
    placeholder: 'For example, Pottery Workshop',
    autocomplete: 'off',
    spellcheck: false,
    'aria-describedby': 'create-hint create-error'
  })
  const hint = h('div', { class: 'hint', id: 'create-hint' })
  const error = h('div', { class: 'error', id: 'create-error', role: 'alert' })
  const submit = h('button', { class: 'btn large primary', type: 'submit' }, 'Create channel')
  const check = () => {
    const text = input.value.trim()
    hint.textContent = text.length + ' of ' + MAX_TITLE + ' characters'
    let message = ''
    if (text.length > MAX_TITLE) message = 'Use 60 characters or fewer.'
    else if (attempted && !text) message = 'Enter a channel title.'
    showError(error, message)
    input.classList.toggle('invalid', Boolean(message))
    input.setAttribute('aria-invalid', String(Boolean(message)))
    submit.disabled = busy()
    return text && text.length <= MAX_TITLE && describe.check() !== null ? text : null
  }
  input.addEventListener('input', check)
  const form = h(
    'form',
    {
      class: 'field',
      onsubmit: (evt) => {
        evt.preventDefault()
        attempted = true
        const text = check()
        if (!text || busy()) return (describe.check() === null ? describe.input : input).focus()
        createRun(d, text, picker.value(), describe.check())
      }
    },
    h('label', { for: 'create-title' }, 'Channel title'),
    h('div', { class: 'row' }, input),
    hint,
    error,
    describe.el,
    picker.el,
    footer(button('Cancel', closeDialog), submit)
  )
  setDialog(
    d,
    [
      title('Create a channel'),
      para('A channel is a set of files that you publish. Only you can add to it.'),
      form
    ],
    input
  )
  d.update = check
  check()
}

// --- Descriptions ------------------------------------------------------------------

// The publisher's description under the title. Publishers get Add or Edit.
function description(c) {
  const publisher = c.role === 'publisher'
  if (!c.description && !publisher) return null
  const edit = publisher
    ? h(
        'button',
        {
          class: 'btn link',
          type: 'button',
          'data-fid': 'describe',
          disabled: busy(),
          onclick: () => openDescribe(c.key)
        },
        c.description ? 'Edit description' : 'Add a description'
      )
    : null
  if (!c.description) return h('div', { class: 'description-row' }, edit)
  return h(
    'div',
    { class: 'description-row' },
    h('p', { class: 'description' }, c.description),
    edit
  )
}

// A description textarea with its counter. check() returns the text, or null when
// it is too long.
function descriptionField(id, value) {
  const input = h('textarea', {
    class: 'input prose',
    id,
    rows: 4,
    placeholder: 'What subscribers will find here',
    'aria-describedby': id + '-hint ' + id + '-error'
  })
  input.value = value
  const hint = h('div', { class: 'hint', id: id + '-hint' })
  const error = h('div', { class: 'error', id: id + '-error', role: 'alert' })
  const check = () => {
    const text = input.value.trim()
    hint.textContent = text.length + ' of ' + MAX_DESCRIPTION + ' characters'
    const message =
      text.length > MAX_DESCRIPTION ? 'Use ' + MAX_DESCRIPTION + ' characters or fewer.' : ''
    showError(error, message)
    input.classList.toggle('invalid', Boolean(message))
    input.setAttribute('aria-invalid', String(Boolean(message)))
    return message ? null : text
  }
  input.addEventListener('input', check)
  check()
  return {
    input,
    check,
    el: h(
      'div',
      { class: 'field nested' },
      h('label', { for: id }, 'Description (optional)'),
      input,
      hint,
      error
    )
  }
}

function openDescribe(key) {
  const c = findChannel(key)
  if (busy() || dialog || !c) return
  const d = openDialog()
  const field = descriptionField('edit-description', c.description || '')
  const error = h('div', { class: 'error', role: 'alert' })
  const submit = h('button', { class: 'btn large primary', type: 'submit' }, 'Save')
  const form = h(
    'form',
    {
      class: 'field',
      onsubmit: async (evt) => {
        evt.preventDefault()
        const text = field.check()
        if (text === null || busy()) return field.input.focus()
        submit.disabled = true
        try {
          await request('describe', { key, description: text })
          closeDialog()
          announce(text ? 'Description saved' : 'Description removed')
        } catch (err) {
          showError(error, err.message)
          submit.disabled = false
        }
      }
    },
    field.el,
    error,
    footer(button('Cancel', closeDialog), submit)
  )
  setDialog(
    d,
    [
      title(c.description ? 'Edit description' : 'Add a description'),
      para('Subscribers see it under the channel name, including those who already joined.'),
      form
    ],
    field.input
  )
}

// Optional channel icon: a radiogroup, arrow keys move and select, Tab enters/leaves.
function iconPicker(initial) {
  let value = initial
  const nameOf = (key) => {
    const entry = CHANNEL_ICONS.find((i) => i.key === key)
    return key === 'default' ? entry.name + ' (default)' : entry.name
  }
  const selected = h('span', { class: 'muted' })
  const radios = CHANNEL_ICONS.map((entry, i) =>
    h(
      'button',
      {
        type: 'button',
        role: 'radio',
        'aria-label': nameOf(entry.key),
        title: nameOf(entry.key),
        onclick: () => select(i, false),
        onkeydown: (evt) => {
          const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[evt.key]
          let next = null
          if (step) next = (i + step + radios.length) % radios.length
          else if (evt.key === 'Home') next = 0
          else if (evt.key === 'End') next = radios.length - 1
          if (next === null) return
          evt.preventDefault()
          select(next, true)
        }
      },
      channelGlyph(entry.key, 20)
    )
  )
  function select(index, focus) {
    value = CHANNEL_ICONS[index].key
    radios.forEach((radio, i) => {
      radio.setAttribute('aria-checked', String(i === index))
      radio.tabIndex = i === index ? 0 : -1
    })
    selected.textContent = nameOf(value)
    if (focus) radios[index].focus()
  }
  select(
    Math.max(
      0,
      CHANNEL_ICONS.findIndex((i) => i.key === initial)
    ),
    false
  )
  const el = h(
    'div',
    { class: 'icon-field' },
    h(
      'div',
      { class: 'icon-head' },
      h(
        'span',
        { id: 'icon-label', class: 'label' },
        'Channel icon ',
        h('span', { class: 'muted' }, '(optional)')
      ),
      selected
    ),
    h('div', { class: 'picker', role: 'radiogroup', 'aria-labelledby': 'icon-label' }, radios),
    h('div', { class: 'hint' }, 'Subscribers see the same icon.')
  )
  return { el, value: () => value }
}

async function createRun(d, text, chosen, description) {
  const firstRun = (state.channels || []).length === 0
  setDialog(d, [
    title('Create a channel'),
    h('div', { class: 'status-line', role: 'status' }, spinner(20), 'Creating your channel…'),
    footer(button('Cancel', closeDialog, false, { disabled: true }))
  ])
  let key
  try {
    key = await request('create', { title: text, icon: chosen, description })
  } catch {
    setDialog(d, [
      title('Couldn’t create the channel'),
      para('Nothing was created. Try again.'),
      footer(
        button('Cancel', closeDialog),
        button('Try again', () => createRun(d, text, chosen, description), true)
      )
    ])
    return
  }
  state.view = { name: 'channel', key }
  state.fullKey = false
  render()
  if (d !== dialog) return
  const copy = button('Copy invite link', async () => {
    await bridge.writeClipboard(inviteLink(key))
    copy.replaceChildren(icon('check', 16), 'Copied')
    setTimeout(() => copy.replaceChildren(icon('copy', 16), 'Copy invite link'), 2000)
  })
  copy.prepend(icon('copy', 16))
  d.onclose = () => {
    navigate({ name: 'channel', key })
    if (firstRun) {
      toast({ title: 'Your channel is ready', detail: 'Copy the invite link to share it.' })
    }
  }
  setDialog(
    d,
    [
      title('Your channel is ready'),
      para(
        'Share this invite link with the people you want to subscribe. Anyone who has it can join, so send it only to them.'
      ),
      h('div', { class: 'keybox', 'aria-label': 'Invite link' }, inviteLink(key)),
      footer(copy, button('Open channel', closeDialog, true))
    ],
    null
  )
}

// Join channel

const normalizeKey = (text) =>
  String(text)
    .replace(/\s+/g, '')
    .replace(/^pear2pear:\/\//i, '')
    .toLowerCase()

function openJoin() {
  if (busy() || dialog) return
  joinForm(openDialog(), '')
}

// Invitation links (pear2pear://<key>) from the main process. Before the library has
// loaded, the link waits; a channel already in the library just opens; otherwise the
// Join dialog opens with the key filled in, and nothing happens until the user joins.
let pendingLink = null

function openLink(link) {
  const key = normalizeKey(link)
  if (!KEY_RE.test(key)) return
  if (busy() || state.channels === null) {
    pendingLink = key
    return
  }
  pendingLink = null
  if (findChannel(key)) return navigate({ name: 'channel', key })
  if (dialog) {
    const t = toast({
      title: 'You opened an invitation link',
      detail: 'Finish what you’re doing here, then join the channel.',
      actions: [
        {
          label: 'Join channel',
          run: () => {
            t.close()
            if (dialog) closeDialog()
            openLink(key)
          }
        }
      ]
    })
    return
  }
  joinForm(openDialog(), key, true)
}

bridge.onOpenLink(openLink)
bridge
  .takeLink()
  .then((link) => link && openLink(link))
  .catch(() => {})

function joinForm(d, value, fromLink = false) {
  let touched = Boolean(value)
  const input = h('textarea', {
    class: 'input',
    id: 'join-key',
    rows: 2,
    placeholder: '64-character key',
    autocomplete: 'off',
    spellcheck: false,
    'aria-describedby': 'join-hint join-error'
  })
  input.value = value
  const hint = h('div', { class: 'hint', id: 'join-hint' })
  const error = h('div', { class: 'error', id: 'join-error', role: 'alert' })
  const submit = h('button', { class: 'btn large primary', type: 'submit' }, 'Join channel')
  const check = () => {
    const key = normalizeKey(input.value)
    hint.textContent = key.length + ' of 64 characters'
    let message = ''
    const known = KEY_RE.test(key) && Boolean(findChannel(key))
    if (/[^0-9a-f]/.test(key)) message = 'Keys use only 0–9 and a–f.'
    else if (touched && key.length > 0 && key.length !== 64) {
      message = 'A channel key has 64 characters. This one has ' + key.length + '.'
    } else if (known) message = 'This channel is already in your library.'
    showError(error, message)
    input.classList.toggle('invalid', Boolean(message))
    input.setAttribute('aria-invalid', String(Boolean(message)))
    submit.disabled = busy() || !KEY_RE.test(key) || known
    return submit.disabled ? null : key
  }
  const insert = (text) => {
    input.value = normalizeKey(text)
    touched = true
    check()
    input.focus()
  }
  input.addEventListener('input', check)
  input.addEventListener('blur', () => {
    touched = true
    check()
  })
  input.addEventListener('paste', (evt) => {
    evt.preventDefault()
    insert(evt.clipboardData.getData('text'))
  })
  const form = h(
    'form',
    {
      class: 'field',
      onsubmit: (evt) => {
        evt.preventDefault()
        touched = true
        const key = check()
        if (key) joinRun(d, key)
      }
    },
    h('label', { for: 'join-key' }, 'Channel key'),
    h(
      'div',
      { class: 'row' },
      input,
      h(
        'button',
        {
          class: 'btn large',
          type: 'button',
          onclick: async () => insert(await bridge.readClipboard())
        },
        icon('paste', 16),
        'Paste'
      )
    ),
    hint,
    error,
    footer(button('Cancel', closeDialog), submit)
  )
  input.addEventListener('keydown', (evt) => {
    if (evt.key === 'Enter' && !evt.shiftKey) {
      evt.preventDefault()
      form.requestSubmit()
    }
  })
  const intro = fromLink
    ? 'You opened an invitation link. Joining downloads this channel’s files to this computer and shares them with other subscribers.'
    : 'Paste the channel key you were given.'
  setDialog(d, [title('Join a channel'), para(intro), form], fromLink ? submit : input)
  d.update = check
  check()
}

async function joinRun(d, key) {
  setDialog(d, [
    title('Looking for the channel'),
    h(
      'div',
      { class: 'status-line', role: 'status' },
      spinner(20),
      'Looking for peers who have this channel… This can take a moment.'
    ),
    h('div', { class: 'mono muted' }, shortKey(key)),
    footer(button('Close', closeDialog))
  ])
  try {
    await request('subscribe', { key })
  } catch {
    setDialog(d, [
      title('Couldn’t join this channel'),
      para('Something went wrong while joining. Your key is still here.'),
      h('div', { class: 'keybox' }, key),
      footer(
        button('Cancel', closeDialog),
        button('Try again', () => joinRun(d, key), true)
      )
    ])
    return
  }
  state.view = { name: 'channel', key }
  state.fullKey = false
  render()
  if (d !== dialog) return

  // Closing doesn't cancel: the channel is in the library and keeps syncing.
  const started = Date.now()
  let step = 'discovering'
  const watch = () => {
    const c = findChannel(key)
    if (!c) return
    if (c.title) {
      if (step !== 'subscribed') joinSubscribed(d, key)
      step = 'subscribed'
    } else if (step === 'discovering' && c.peers === 0 && Date.now() - started > 10_000) {
      step = 'waiting'
      joinWaiting(d, key)
      d.update = watch
    }
  }
  d.update = watch
  setTimeout(() => dialog === d && render(), 10_500)
  watch()
}

function joinWaiting(d, key) {
  setDialog(d, [
    title('Waiting for peers'),
    para(
      'No one with this channel is reachable right now. Pear2Pear keeps looking, and the channel is in your library while it does.'
    ),
    para(
      'Ask the publisher or another subscriber to open Pear2Pear, and check that the key is correct.'
    ),
    footer(
      button('Back to library', () => {
        closeDialog()
        navigate({ name: 'library' })
      }),
      button(
        'View channel',
        () => {
          closeDialog()
          navigate({ name: 'channel', key })
        },
        true
      )
    )
  ])
}

function joinSubscribed(d, key) {
  const c = findChannel(key)
  const peers = h('span')
  setDialog(d, [
    title('You’re subscribed'),
    h(
      'div',
      { class: 'center' },
      well(c, 24),
      h('strong', { class: 'channel-link', style: { cursor: 'default' } }, displayTitle(c)),
      c.description ? h('p', { class: 'description' }, c.description) : null,
      peers
    ),
    para('Files download on their own. As they arrive, you help pass them to others.'),
    footer(
      button(
        'View channel',
        () => {
          closeDialog()
          navigate({ name: 'channel', key })
        },
        true
      )
    )
  ])
  d.update = () => {
    const now = findChannel(key)
    if (now) peers.replaceChildren(peerIndicator(now.peers))
  }
  d.update()
}

// --- Keyboard ----------------------------------------------------------------------

document.addEventListener('keydown', (evt) => {
  const mod = bridge.platform === 'darwin' ? evt.metaKey : evt.ctrlKey
  if (mod && !evt.altKey) {
    const key = evt.key.toLowerCase()
    if (key === 'n' && !evt.shiftKey) {
      evt.preventDefault()
      openCreate()
      return
    }
    if (key === 'j' && !evt.shiftKey) {
      evt.preventDefault()
      openJoin()
      return
    }
    if (key === 'c' && evt.shiftKey && state.view.name === 'channel' && !dialog) {
      evt.preventDefault()
      copyKey(state.view.key)
      return
    }
  }
  if (evt.key === 'Escape' && !dialog) {
    if (state.overlay) closeOverlay()
    else if (state.view.name === 'channel' && layout.mode === 'shell') {
      navigate({ name: 'library' })
      layout.main.querySelector('h1')?.focus?.()
    }
  }
})

// --- Start -------------------------------------------------------------------------

render()

try {
  await bridge.startWorker(MAIN_WORKER)
  setChannels(await request('list'))
} catch (err) {
  console.error('worker failed to start:', err)
  if (state.service !== 'connected') serviceStopped()
}
