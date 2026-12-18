// Leaving a channel (subscribers) or deleting it (publishers): what happens to the
// files on this device, then the backend's leave and a toast with the space freed.

import { h } from '../lib/dom.js'
import { displayTitle, formatSize, plural } from '../lib/format.js'
import { icon, spinner } from '../lib/icons.js'
import { busy, findChannel } from '../lib/state.js'
import {
  button,
  closeDialog,
  dialog,
  footer,
  openDialog,
  para,
  setDialog,
  title,
  toast
} from '../lib/ui.js'
import { request } from '../lib/worker.js'
import { navigate } from '../views/layout.js'

export function leaveButton(c) {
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
