// Pear2Pear renderer entry: keyboard shortcuts, then start the worker and show the
// library. The code lives in modules:
//   lib/      state, formatting, the worker connection, toasts and dialogs
//   views/    the page frame, sidebar, library, channel and readiness views
//   dialogs/  create, join (and invitation links), describe, leave
// Plain ES modules, no build step; lib/dom.js h() builds elements.

import { openCreate } from './dialogs/create.js'
import { openJoin } from './dialogs/join.js'
import { MAIN_WORKER, bridge, state } from './lib/state.js'
import { dialog } from './lib/ui.js'
import { request, serviceStopped, setChannels } from './lib/worker.js'
import { copyKey } from './views/channel.js'
import { closeOverlay, layout, navigate, render } from './views/layout.js'

document.addEventListener('keydown', (evt) => {
  const mod = bridge.platform === 'darwin' ? evt.metaKey : evt.ctrlKey
  if (mod && !evt.altKey) {
    const key = evt.key.toLowerCase()
    if (key === 'n' && !evt.shiftKey) {
      evt.preventDefault()
      openCreate()
      return
    }
    if (key === 'j' && !evt.shiftKey) {
      evt.preventDefault()
      openJoin()
      return
    }
    if (key === 'c' && evt.shiftKey && state.view.name === 'channel' && !dialog) {
      evt.preventDefault()
      copyKey(state.view.key)
      return
    }
  }
  if (evt.key === 'Escape' && !dialog) {
    if (state.overlay) closeOverlay()
    else if (state.view.name === 'channel' && layout.mode === 'shell') {
      navigate({ name: 'library' })
      layout.main.querySelector('h1')?.focus?.()
    }
  }
})

render()

try {
  await bridge.startWorker(MAIN_WORKER)
  setChannels(await request('list'))
} catch (err) {
  console.error('worker failed to start:', err)
  if (state.service !== 'connected') serviceStopped()
}
