// Creating a channel: title, optional description and icon, then the "ready"
// dialog with the invite link.

import { h } from '../lib/dom.js'
import { CHANNEL_ICONS, channelGlyph, icon, spinner } from '../lib/icons.js'
import { MAX_TITLE, bridge, busy, inviteLink, state } from '../lib/state.js'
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
import { navigate, render } from '../views/layout.js'
import { descriptionField } from './describe.js'

export function openCreate() {
  if (busy() || dialog) return
  createForm(openDialog(), '')
}

function createForm(d, value, chosen = 'default', about = '') {
  let attempted = false
  const picker = iconPicker(chosen)
  const describe = descriptionField('create-description', about)
  const input = h('input', {
    class: 'input',
    id: 'create-title',
    type: 'text',
    value,
    placeholder: 'For example, Pottery Workshop',
    autocomplete: 'off',
    spellcheck: false,
    'aria-describedby': 'create-hint create-error'
  })
  const hint = h('div', { class: 'hint', id: 'create-hint' })
  const error = h('div', { class: 'error', id: 'create-error', role: 'alert' })
  const submit = h('button', { class: 'btn large primary', type: 'submit' }, 'Create channel')
  const check = () => {
    const text = input.value.trim()
    hint.textContent = text.length + ' of ' + MAX_TITLE + ' characters'
    let message = ''
    if (text.length > MAX_TITLE) message = 'Use 60 characters or fewer.'
    else if (attempted && !text) message = 'Enter a channel title.'
    showError(error, message)
    input.classList.toggle('invalid', Boolean(message))
    input.setAttribute('aria-invalid', String(Boolean(message)))
    submit.disabled = busy()
    return text && text.length <= MAX_TITLE && describe.check() !== null ? text : null
  }
  input.addEventListener('input', check)
  const form = h(
    'form',
    {
      class: 'field',
      onsubmit: (evt) => {
        evt.preventDefault()
        attempted = true
        const text = check()
        if (!text || busy()) return (describe.check() === null ? describe.input : input).focus()
        createRun(d, text, picker.value(), describe.check())
      }
    },
    h('label', { for: 'create-title' }, 'Channel title'),
    h('div', { class: 'row' }, input),
    hint,
    error,
    describe.el,
    picker.el,
    footer(button('Cancel', closeDialog), submit)
  )
  setDialog(
    d,
    [
      title('Create a channel'),
      para('A channel is a set of files that you publish. Only you can add to it.'),
      form
    ],
    input
  )
  d.update = check
  check()
}

// Optional channel icon: a radiogroup, arrow keys move and select, Tab enters/leaves.
function iconPicker(initial) {
  let value = initial
  const nameOf = (key) => {
    const entry = CHANNEL_ICONS.find((i) => i.key === key)
    return key === 'default' ? entry.name + ' (default)' : entry.name
  }
  const selected = h('span', { class: 'muted' })
  const radios = CHANNEL_ICONS.map((entry, i) =>
    h(
      'button',
      {
        type: 'button',
        role: 'radio',
        'aria-label': nameOf(entry.key),
        title: nameOf(entry.key),
        onclick: () => select(i, false),
        onkeydown: (evt) => {
          const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[evt.key]
          let next = null
          if (step) next = (i + step + radios.length) % radios.length
          else if (evt.key === 'Home') next = 0
          else if (evt.key === 'End') next = radios.length - 1
          if (next === null) return
          evt.preventDefault()
          select(next, true)
        }
      },
      channelGlyph(entry.key, 20)
    )
  )
  function select(index, focus) {
    value = CHANNEL_ICONS[index].key
    radios.forEach((radio, i) => {
      radio.setAttribute('aria-checked', String(i === index))
      radio.tabIndex = i === index ? 0 : -1
    })
    selected.textContent = nameOf(value)
    if (focus) radios[index].focus()
  }
  select(
    Math.max(
      0,
      CHANNEL_ICONS.findIndex((i) => i.key === initial)
    ),
    false
  )
  const el = h(
    'div',
    { class: 'icon-field' },
    h(
      'div',
      { class: 'icon-head' },
      h(
        'span',
        { id: 'icon-label', class: 'label' },
        'Channel icon ',
        h('span', { class: 'muted' }, '(optional)')
      ),
      selected
    ),
    h('div', { class: 'picker', role: 'radiogroup', 'aria-labelledby': 'icon-label' }, radios),
    h('div', { class: 'hint' }, 'Subscribers see the same icon.')
  )
  return { el, value: () => value }
}

async function createRun(d, text, chosen, description) {
  const firstRun = (state.channels || []).length === 0
  setDialog(d, [
    title('Create a channel'),
    h('div', { class: 'status-line', role: 'status' }, spinner(20), 'Creating your channel…'),
    footer(button('Cancel', closeDialog, false, { disabled: true }))
  ])
  let key
  try {
    key = await request('create', { title: text, icon: chosen, description })
  } catch {
    setDialog(d, [
      title('Couldn’t create the channel'),
      para('Nothing was created. Try again.'),
      footer(
        button('Cancel', closeDialog),
        button('Try again', () => createRun(d, text, chosen, description), true)
      )
    ])
    return
  }
  state.view = { name: 'channel', key }
  state.fullKey = false
  render()
  if (d !== dialog) return
  const copy = button('Copy invite link', async () => {
    await bridge.writeClipboard(inviteLink(key))
    copy.replaceChildren(icon('check', 16), 'Copied')
    setTimeout(() => copy.replaceChildren(icon('copy', 16), 'Copy invite link'), 2000)
  })
  copy.prepend(icon('copy', 16))
  d.onclose = () => {
    navigate({ name: 'channel', key })
    if (firstRun) {
      toast({ title: 'Your channel is ready', detail: 'Copy the invite link to share it.' })
    }
  }
  setDialog(
    d,
    [
      title('Your channel is ready'),
      para(
        'Share this invite link with the people you want to subscribe. Anyone who has it can join, so send it only to them.'
      ),
      h('div', { class: 'keybox', 'aria-label': 'Invite link' }, inviteLink(key)),
      footer(copy, button('Open channel', closeDialog, true))
    ],
    null
  )
}
