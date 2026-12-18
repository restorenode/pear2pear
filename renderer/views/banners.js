// Banners above the main view: sharing service stopped, update ready to apply.

import { h } from '../lib/dom.js'
import { icon, spinner } from '../lib/icons.js'
import { state } from '../lib/state.js'
import { applyUpdate } from '../lib/worker.js'

export function buildBanners() {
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
