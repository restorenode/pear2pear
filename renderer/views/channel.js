// One channel: title, description, key bar, transfer progress, readiness panel and
// the file table, plus its actions (publish files, save a copy, copy the invite link).

import { openDescribe } from '../dialogs/describe.js'
import { leaveButton } from '../dialogs/leave.js'
import { h } from '../lib/dom.js'
import {
  displayTitle,
  fileName,
  formatSize,
  middleTruncate,
  plural,
  progressOf,
  shortKey,
  timeLeft
} from '../lib/format.js'
import { icon, pear } from '../lib/icons.js'
import { VIRTUAL_ABOVE, bridge, busy, inviteLink, state } from '../lib/state.js'
import { announce, toast } from '../lib/ui.js'
import { request } from '../lib/worker.js'
import { emptyState, meter, peerIndicator, syncChip, well } from './common.js'
import { render } from './layout.js'
import { readinessPanel } from './readiness.js'

export function buildChannel(c) {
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

let copiedTimer = null

export async function copyKey(key) {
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
