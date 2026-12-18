// View pieces shared by the library and channel views: channel icons and labels,
// sync-state chips, peer indicators, progress meters and empty states.

import { h } from '../lib/dom.js'
import { displayTitle, peersText } from '../lib/format.js'
import { channelGlyph, icon, pear } from '../lib/icons.js'

// Sync badge on a channel icon: none for published/ready (design handoff).
const BADGE = {
  syncing: 'Syncing: getting files from other peers.',
  waiting: 'Waiting for peers: no one with this channel is reachable right now.',
  error: 'Sync error: Pear2Pear couldn’t update this channel.'
}

// The parent control names the state, so the badge itself is aria-hidden.
export function channelIcon(c, size) {
  const badge = BADGE[c.sync]
  return h(
    'span',
    { class: 'ci' },
    channelGlyph(c.icon, size),
    badge ? h('span', { class: 'badge ' + c.sync, 'aria-hidden': 'true', title: badge }) : null
  )
}

export function channelLabel(c) {
  const role = c.role === 'publisher' ? 'published by you' : 'subscribed'
  return displayTitle(c) + ', ' + role + ', ' + SYNC[c.sync].label.toLowerCase()
}

export function well(c, size) {
  return h('span', { class: 'well' + (size >= 24 ? ' large' : '') }, channelIcon(c, size))
}

export function meter(value) {
  return h(
    'span',
    { class: 'meter', 'aria-hidden': 'true' },
    h('span', { style: { width: value + '%' } })
  )
}

export const SYNC = {
  published: { label: 'Published', icon: 'check' },
  ready: { label: 'Ready', icon: 'check' },
  syncing: { label: 'Syncing', icon: 'clock' },
  waiting: { label: 'Waiting for peers', icon: 'clock' },
  error: { label: 'Sync error', icon: 'warning' }
}

export function syncChip(sync) {
  const { label, icon: name } = SYNC[sync]
  return h('span', { class: 'sync ' + sync }, icon(name, 13, 2.2), label)
}

export function peerIndicator(n) {
  return h(
    'span',
    { class: 'peers' },
    h('span', { class: 'dot' + (n ? '' : ' hollow') }),
    peersText(n)
  )
}

export function emptyState(title, text, action) {
  return h(
    'div',
    { class: 'empty' },
    pear('dashed', 44),
    h('h2', null, title),
    h('p', null, text),
    action || null
  )
}
