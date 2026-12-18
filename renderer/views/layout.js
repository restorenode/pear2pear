// The page frame: Welcome before the first channel, otherwise the shell (top bar,
// sidebar or rail, banners, main view). render() rebuilds only what changed; the
// main view is the library or one channel (state.view).

import { h, region } from '../lib/dom.js'
import { icon, logo } from '../lib/icons.js'
import { HAS_CHANNELS, NARROW, RAIL, bridge, busy, findChannel, state } from '../lib/state.js'
import { dialog } from '../lib/ui.js'
import { buildBanners } from './banners.js'
import { buildChannel } from './channel.js'
import { buildLibrary } from './library.js'
import { buildRail, buildSidebar } from './sidebar.js'
import { buildWelcome } from './welcome.js'

document.documentElement.classList.add('platform-' + bridge.platform)

// Files can't be dropped on the window (publishing uses the picker): stop the browser
// from trying to open them. The main process blocks the navigation as well.
for (const type of ['dragover', 'drop']) {
  document.addEventListener(type, (evt) => evt.preventDefault())
}

const root = document.getElementById('app')

export const layout = { mode: null }

function showWelcome() {
  if (state.channels === null) return localStorage.getItem(HAS_CHANNELS) !== '1'
  return state.channels.length === 0
}

export function render() {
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

export function navigate(view) {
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

export function closeOverlay() {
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
