// The description field (shared with create) and editing a channel's description.

import { h } from '../lib/dom.js'
import { MAX_DESCRIPTION, busy, findChannel } from '../lib/state.js'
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
  title
} from '../lib/ui.js'
import { request } from '../lib/worker.js'

// A description textarea with its counter. check() returns the text, or null when
// it is too long.
export function descriptionField(id, value) {
  const input = h('textarea', {
    class: 'input prose',
    id,
    rows: 4,
    placeholder: 'What subscribers will find here',
    'aria-describedby': id + '-hint ' + id + '-error'
  })
  input.value = value
  const hint = h('div', { class: 'hint', id: id + '-hint' })
  const error = h('div', { class: 'error', id: id + '-error', role: 'alert' })
  const check = () => {
    const text = input.value.trim()
    hint.textContent = text.length + ' of ' + MAX_DESCRIPTION + ' characters'
    const message =
      text.length > MAX_DESCRIPTION ? 'Use ' + MAX_DESCRIPTION + ' characters or fewer.' : ''
    showError(error, message)
    input.classList.toggle('invalid', Boolean(message))
    input.setAttribute('aria-invalid', String(Boolean(message)))
    return message ? null : text
  }
  input.addEventListener('input', check)
  check()
  return {
    input,
    check,
    el: h(
      'div',
      { class: 'field nested' },
      h('label', { for: id }, 'Description (optional)'),
      input,
      hint,
      error
    )
  }
}

export function openDescribe(key) {
  const c = findChannel(key)
  if (busy() || dialog || !c) return
  const d = openDialog()
  const field = descriptionField('edit-description', c.description || '')
  const error = h('div', { class: 'error', role: 'alert' })
  const submit = h('button', { class: 'btn large primary', type: 'submit' }, 'Save')
  const form = h(
    'form',
    {
      class: 'field',
      onsubmit: async (evt) => {
        evt.preventDefault()
        const text = field.check()
        if (text === null || busy()) return field.input.focus()
        submit.disabled = true
        try {
          await request('describe', { key, description: text })
          closeDialog()
          announce(text ? 'Description saved' : 'Description removed')
        } catch (err) {
          showError(error, err.message)
          submit.disabled = false
        }
      }
    },
    field.el,
    error,
    footer(button('Cancel', closeDialog), submit)
  )
  setDialog(
    d,
    [
      title(c.description ? 'Edit description' : 'Add a description'),
      para('Subscribers see it under the channel name, including those who already joined.'),
      form
    ],
    field.input
  )
}
