// Joining a channel by key or invitation link (pear2pear://<key>), and opening
// links handed over by the main process. Nothing is joined without the user's click.

import { h } from '../lib/dom.js'
import { displayTitle, shortKey } from '../lib/format.js'
import { icon, spinner } from '../lib/icons.js'
import { KEY_RE, bridge, busy, findChannel, state } from '../lib/state.js'
import {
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
import { peerIndicator, well } from '../views/common.js'
import { navigate, render } from '../views/layout.js'

const normalizeKey = (text) =>
  String(text)
    .replace(/\s+/g, '')
    .replace(/^pear2pear:\/\//i, '')
    .toLowerCase()

export function openJoin() {
  if (busy() || dialog) return
  joinForm(openDialog(), '')
}

// Invitation links (pear2pear://<key>) from the main process. Before the library has
// loaded, the link waits; a channel already in the library just opens; otherwise the
// Join dialog opens with the key filled in, and nothing happens until the user joins.
export let pendingLink = null

export function openLink(link) {
  const key = normalizeKey(link)
  if (!KEY_RE.test(key)) return
  if (busy() || state.channels === null) {
    pendingLink = key
    return
  }
  pendingLink = null
  if (findChannel(key)) return navigate({ name: 'channel', key })
  if (dialog) {
    const t = toast({
      title: 'You opened an invitation link',
      detail: 'Finish what you’re doing here, then join the channel.',
      actions: [
        {
          label: 'Join channel',
          run: () => {
            t.close()
            if (dialog) closeDialog()
            openLink(key)
          }
        }
      ]
    })
    return
  }
  joinForm(openDialog(), key, true)
}

bridge.onOpenLink(openLink)

bridge
  .takeLink()
  .then((link) => link && openLink(link))
  .catch(() => {})

function joinForm(d, value, fromLink = false) {
  let touched = Boolean(value)
  const input = h('textarea', {
    class: 'input',
    id: 'join-key',
    rows: 2,
    placeholder: '64-character key',
    autocomplete: 'off',
    spellcheck: false,
    'aria-describedby': 'join-hint join-error'
  })
  input.value = value
  const hint = h('div', { class: 'hint', id: 'join-hint' })
  const error = h('div', { class: 'error', id: 'join-error', role: 'alert' })
  const submit = h('button', { class: 'btn large primary', type: 'submit' }, 'Join channel')
  const check = () => {
    const key = normalizeKey(input.value)
    hint.textContent = key.length + ' of 64 characters'
    let message = ''
    const known = KEY_RE.test(key) && Boolean(findChannel(key))
    if (/[^0-9a-f]/.test(key)) message = 'Keys use only 0–9 and a–f.'
    else if (touched && key.length > 0 && key.length !== 64) {
      message = 'A channel key has 64 characters. This one has ' + key.length + '.'
    } else if (known) message = 'This channel is already in your library.'
    showError(error, message)
    input.classList.toggle('invalid', Boolean(message))
    input.setAttribute('aria-invalid', String(Boolean(message)))
    submit.disabled = busy() || !KEY_RE.test(key) || known
    return submit.disabled ? null : key
  }
  const insert = (text) => {
    input.value = normalizeKey(text)
    touched = true
    check()
    input.focus()
  }
  input.addEventListener('input', check)
  input.addEventListener('blur', () => {
    touched = true
    check()
  })
  input.addEventListener('paste', (evt) => {
    evt.preventDefault()
    insert(evt.clipboardData.getData('text'))
  })
  const form = h(
    'form',
    {
      class: 'field',
      onsubmit: (evt) => {
        evt.preventDefault()
        touched = true
        const key = check()
        if (key) joinRun(d, key)
      }
    },
    h('label', { for: 'join-key' }, 'Channel key'),
    h(
      'div',
      { class: 'row' },
      input,
      h(
        'button',
        {
          class: 'btn large',
          type: 'button',
          onclick: async () => insert(await bridge.readClipboard())
        },
        icon('paste', 16),
        'Paste'
      )
    ),
    hint,
    error,
    footer(button('Cancel', closeDialog), submit)
  )
  input.addEventListener('keydown', (evt) => {
    if (evt.key === 'Enter' && !evt.shiftKey) {
      evt.preventDefault()
      form.requestSubmit()
    }
  })
  const intro = fromLink
    ? 'You opened an invitation link. Joining downloads this channel’s files to this computer and shares them with other subscribers.'
    : 'Paste the channel key you were given.'
  setDialog(d, [title('Join a channel'), para(intro), form], fromLink ? submit : input)
  d.update = check
  check()
}

async function joinRun(d, key) {
  setDialog(d, [
    title('Looking for the channel'),
    h(
      'div',
      { class: 'status-line', role: 'status' },
      spinner(20),
      'Looking for peers who have this channel… This can take a moment.'
    ),
    h('div', { class: 'mono muted' }, shortKey(key)),
    footer(button('Close', closeDialog))
  ])
  try {
    await request('subscribe', { key })
  } catch {
    setDialog(d, [
      title('Couldn’t join this channel'),
      para('Something went wrong while joining. Your key is still here.'),
      h('div', { class: 'keybox' }, key),
      footer(
        button('Cancel', closeDialog),
        button('Try again', () => joinRun(d, key), true)
      )
    ])
    return
  }
  state.view = { name: 'channel', key }
  state.fullKey = false
  render()
  if (d !== dialog) return

  // Closing doesn't cancel: the channel is in the library and keeps syncing.
  const started = Date.now()
  let step = 'discovering'
  const watch = () => {
    const c = findChannel(key)
    if (!c) return
    if (c.title) {
      if (step !== 'subscribed') joinSubscribed(d, key)
      step = 'subscribed'
    } else if (step === 'discovering' && c.peers === 0 && Date.now() - started > 10_000) {
      step = 'waiting'
      joinWaiting(d, key)
      d.update = watch
    }
  }
  d.update = watch
  setTimeout(() => dialog === d && render(), 10_500)
  watch()
}

function joinWaiting(d, key) {
  setDialog(d, [
    title('Waiting for peers'),
    para(
      'No one with this channel is reachable right now. Pear2Pear keeps looking, and the channel is in your library while it does.'
    ),
    para(
      'Ask the publisher or another subscriber to open Pear2Pear, and check that the key is correct.'
    ),
    footer(
      button('Back to library', () => {
        closeDialog()
        navigate({ name: 'library' })
      }),
      button(
        'View channel',
        () => {
          closeDialog()
          navigate({ name: 'channel', key })
        },
        true
      )
    )
  ])
}

function joinSubscribed(d, key) {
  const c = findChannel(key)
  const peers = h('span')
  setDialog(d, [
    title('You’re subscribed'),
    h(
      'div',
      { class: 'center' },
      well(c, 24),
      h('strong', { class: 'channel-link', style: { cursor: 'default' } }, displayTitle(c)),
      c.description ? h('p', { class: 'description' }, c.description) : null,
      peers
    ),
    para('Files download on their own. As they arrive, you help pass them to others.'),
    footer(
      button(
        'View channel',
        () => {
          closeDialog()
          navigate({ name: 'channel', key })
        },
        true
      )
    )
  ])
  d.update = () => {
    const now = findChannel(key)
    if (now) peers.replaceChildren(peerIndicator(now.peers))
  }
  d.update()
}
