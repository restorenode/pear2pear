// The sidebar (wide windows) and the icon rail (narrow windows, or collapsed):
// library, published and subscribed channels, create and join, service status.

import { openCreate } from '../dialogs/create.js'
import { openJoin } from '../dialogs/join.js'
import { h, trapFocus } from '../lib/dom.js'
import { displayTitle } from '../lib/format.js'
import { icon } from '../lib/icons.js'
import { busy, state } from '../lib/state.js'
import { channelIcon, channelLabel } from './common.js'
import { closeOverlay, navigate } from './layout.js'

export function serviceStatus(withText = true) {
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

export function buildSidebar(overlay) {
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

export function buildRail() {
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
