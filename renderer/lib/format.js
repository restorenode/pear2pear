// Pure formatting and progress math: sizes, times, counts and the percentage shown
// for a channel or file. Progress comes from measured blocks; byte counts of partly
// downloaded files are estimates (see lib/progress.js) and are labelled "About".

import { h } from './dom.js'

export const displayTitle = (c) => c.title || 'New channel'

export const fileName = (path) => path.replace(/^\/files\//, '')

export const shortKey = (key) => key.slice(0, 8) + '…' + key.slice(-4)

export const plural = (n, one, many) => (n === 1 ? one : many)

export function peersText(n) {
  if (n === 0) return 'No peers connected'
  return n + plural(n, ' peer connected', ' peers connected')
}

export function localCount(c) {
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
export function percent(local, total) {
  if (!total || local >= total) return 100
  return Math.min(99, Math.floor((local * 100) / total))
}

// item: a channel (bytes = { local, total }) or a file (bytes = number, size).
export function progressOf(item) {
  if (item.blocks) return percent(item.blocks.local, item.blocks.total)
  if (typeof item.bytes === 'number') return percent(item.bytes, item.size)
  return percent(item.bytes.local, item.bytes.total)
}

export function timeLeft(seconds) {
  if (seconds < 60) return 'less than a minute left'
  const minutes = Math.round(seconds / 60)
  if (minutes < 90) return 'about ' + minutes + ' min left'
  const hours = Math.round(minutes / 60)
  return 'about ' + hours + plural(hours, ' hour left', ' hours left')
}

export function formatTime(ms) {
  const date = new Date(ms)
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  if (date.toDateString() === new Date().toDateString()) return 'today ' + time
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ', ' + time
}

export function middleTruncate(name) {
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

export function formatSize(bytes) {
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
