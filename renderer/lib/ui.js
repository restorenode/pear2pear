// Toasts, screen-reader announcements and the dialog frame every dialog uses
// (openDialog/setDialog/closeDialog), plus small builders for dialog content.
// One dialog at a time: `dialog` is the open one, or null.

import { layout } from '../views/layout.js'
import { byFid, h, trapFocus } from './dom.js'
import { icon, spinner } from './icons.js'

const dialogLayer = document.getElementById('dialogs')

const toastLayer = document.getElementById('toasts')

const live = document.getElementById('live')

export function toast({ kind = 'ok', title, detail, actions = [] }) {
  const mark =
    kind === 'error'
      ? icon('warning', 18)
      : kind === 'progress'
        ? spinner(18)
        : icon('check', 18, 2.2)
  const el = h(
    'div',
    { class: 'toast ' + kind, role: kind === 'error' ? 'alert' : 'status' },
    mark,
    h(
      'div',
      { class: 'text' },
      h('strong', null, title),
      detail ? h('span', { class: 'detail' }, detail) : null
    ),
    actions.map(({ label, run }) =>
      h('button', { class: 'btn', type: 'button', onclick: run }, label)
    ),
    // Errors stay until dismissed; give them a way out when no Dismiss action is offered.
    kind === 'error' && !actions.some((a) => a.label === 'Dismiss')
      ? h(
          'button',
          {
            class: 'btn link icon-only',
            type: 'button',
            'aria-label': 'Dismiss',
            title: 'Dismiss',
            onclick: () => close()
          },
          icon('close', 16)
        )
      : null
  )
  toastLayer.append(el)
  function close() {
    el.remove()
  }
  if (kind === 'ok') setTimeout(close, 4000)
  return { close }
}

export function announce(text) {
  live.textContent = ''
  setTimeout(() => (live.textContent = text), 50)
}

export let dialog = null

export function openDialog() {
  const opener = document.activeElement
  const panel = h('div', {
    class: 'dialog',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-labelledby': 'dialog-title'
  })
  const scrim = h('div', { class: 'dialog-scrim' }, panel)
  panel.addEventListener('keydown', (evt) => {
    if (evt.key === 'Escape') {
      evt.preventDefault()
      evt.stopPropagation()
      closeDialog()
    } else trapFocus(panel, evt)
  })
  dialogLayer.append(scrim)
  dialog = {
    panel,
    scrim,
    openerId: opener?.dataset?.fid,
    update: () => {},
    onclose: null
  }
  return dialog
}

export function setDialog(d, children, focus) {
  if (d !== dialog) return
  d.update = () => {}
  d.panel.replaceChildren(...children.flat().filter(Boolean))
  ;(focus || d.panel.querySelector('input, textarea, button:not([disabled])'))?.focus()
}

export function closeDialog() {
  if (!dialog) return
  const { scrim, openerId, onclose } = dialog
  dialog = null
  scrim.remove()
  if (onclose) onclose()
  const opener = openerId && byFid(document, openerId)
  ;(opener || layout.main || document.body).focus?.()
}

export const title = (text) => h('h2', { id: 'dialog-title' }, text)

export const para = (text) => h('p', null, text)

export const footer = (...buttons) => h('div', { class: 'footer' }, buttons)

export const button = (label, onclick, primary = false, extra = {}) =>
  h(
    'button',
    { class: 'btn large' + (primary ? ' primary' : ''), type: 'button', onclick, ...extra },
    label
  )

export function showError(el, message) {
  el.replaceChildren(...(message ? [icon('warning', 16), message] : []))
  el.hidden = !message
}
