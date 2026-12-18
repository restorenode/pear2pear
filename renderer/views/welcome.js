// The first screen, before any channel exists: what Pear2Pear does, create or join.

import { openCreate } from '../dialogs/create.js'
import { openJoin } from '../dialogs/join.js'
import { h } from '../lib/dom.js'
import { icon, logo, pear } from '../lib/icons.js'
import { busy, state } from '../lib/state.js'
import { buildBanners } from './banners.js'
import { serviceStatus } from './sidebar.js'

export function buildWelcome() {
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
