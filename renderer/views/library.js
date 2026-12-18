// The library: every channel with its files on this device, peers and sync state,
// and how much space channels take.

import { h } from '../lib/dom.js'
import { displayTitle, formatSize, localCount, plural } from '../lib/format.js'
import { state } from '../lib/state.js'
import { peerIndicator, syncChip, well } from './common.js'
import { navigate } from './layout.js'

export function buildLibrary() {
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
