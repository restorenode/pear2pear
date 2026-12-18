// Opt-in readiness. Subscribers choose to share (openShare, with a consent dialog)
// or stop; publishers see who shares, what each reports and what can be confirmed
// over the connection. "Reported" and "confirmed" are always shown apart.

import { h, region } from '../lib/dom.js'
import { displayTitle, formatTime, percent, plural } from '../lib/format.js'
import { icon, pear } from '../lib/icons.js'
import { MAX_NAME, busy, findChannel, state } from '../lib/state.js'
import {
  announce,
  button,
  closeDialog,
  dialog,
  footer,
  openDialog,
  para,
  setDialog,
  showError,
  title,
  toast
} from '../lib/ui.js'
import { request } from '../lib/worker.js'
import { SYNC, emptyState, syncChip } from './common.js'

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

export function readinessPanel(c) {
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
