const bridge = window.bridge
const decoder = new TextDecoder('utf-8')

const MAIN_WORKER = '/workers/main.js'
const FEED_PREFIX = 'pear2pear:'

const $ = (id) => document.getElementById(id)

$('v').innerText += bridge.pkg().version

// --- OTA updates (template behaviour, unchanged) ---------------------------------

function showUpdateReady() {
  $('v').innerText = 'Update ready!'
  const btn = $('update-btn')
  btn.style.display = 'inline-block'
  btn.onclick = async () => {
    btn.disabled = true
    btn.innerText = 'Updating...'
    try {
      await bridge.applyUpdate()
      await bridge.appAfterUpdate()
    } catch (err) {
      $('v').innerText = 'Update failed: ' + err.message
      btn.style.display = 'none'
    }
  }
}

function onWorkerUpdaterEvent(name) {
  if (name === 'updating') {
    $('v').innerText = 'UPDATING...'
    return
  }
  if (name === 'updated') showUpdateReady()
}

// --- Worker protocol ---------------------------------------------------------------

const pending = new Map()
let nextId = 1

function request(cmd, args) {
  const id = nextId++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    bridge.writeWorkerIPC(MAIN_WORKER, FEED_PREFIX + JSON.stringify({ id, cmd, args }))
  })
}

function onFeedMessage(message) {
  if (message.event === 'state') return renderChannels(message.channels)
  if (message.event === 'error') return showMessage(message.message, true)
  const call = pending.get(message.id)
  if (!call) return
  pending.delete(message.id)
  if (message.ok) call.resolve(message.result)
  else call.reject(new Error(message.error))
}

const offWorkerStdout = bridge.onWorkerStdout(MAIN_WORKER, (data) => {
  console.log('worker stdout:', decoder.decode(data))
})

const offWorkerStderr = bridge.onWorkerStderr(MAIN_WORKER, (data) => {
  console.error('worker stderr:', decoder.decode(data))
})

const offWorkerIpc = bridge.onWorkerIPC(MAIN_WORKER, (data) => {
  const message = decoder.decode(data)
  if (message.startsWith(FEED_PREFIX)) {
    setBackend('up', 'Connected')
    onFeedMessage(JSON.parse(message.slice(FEED_PREFIX.length)))
    return
  }
  console.log('worker ipc:', message)
  onWorkerUpdaterEvent(message)
})

const offWorkerExit = bridge.onWorkerExit(MAIN_WORKER, (code) => {
  setBackend('down', 'Backend stopped (' + code + ')')
  for (const call of pending.values()) call.reject(new Error('Backend stopped'))
  pending.clear()
  offWorkerStdout()
  offWorkerStderr()
  offWorkerIpc()
  offWorkerExit()
})

await bridge.startWorker(MAIN_WORKER)
request('list')
  .then(renderChannels)
  .catch((err) => showMessage(err.message, true))

// --- UI ----------------------------------------------------------------------------

function setBackend(state, text) {
  $('backend').className = state
  $('backend').innerText = text
}

function showMessage(text, isError = false) {
  $('message').innerText = text
  $('message').className = isError ? 'error' : ''
}

async function run(button, action) {
  button.disabled = true
  try {
    await action()
  } catch (err) {
    showMessage(err.message, true)
  } finally {
    button.disabled = false
  }
}

$('create-form').onsubmit = (evt) => {
  evt.preventDefault()
  const button = evt.submitter
  run(button, async () => {
    await request('create', { title: $('create-title').value })
    $('create-title').value = ''
    showMessage('Channel created. Share its key with subscribers.')
  })
}

$('subscribe-form').onsubmit = (evt) => {
  evt.preventDefault()
  const button = evt.submitter
  run(button, async () => {
    await request('subscribe', { key: $('subscribe-key').value })
    $('subscribe-key').value = ''
    showMessage('Subscribed. Files download automatically and are shared with other peers.')
  })
}

// Cards are kept per channel and updated in place, so a periodic state refresh never
// replaces a file input while its picker is open.
const cards = new Map()

function renderChannels(channels) {
  const list = $('channels')
  if (channels.length === 0) {
    list.innerHTML = '<p class="empty">No channels yet.</p>'
    cards.clear()
    return
  }
  if (cards.size === 0) list.innerHTML = ''
  for (const channel of channels) {
    let card = cards.get(channel.key)
    if (!card) {
      card = createCard(channel)
      cards.set(channel.key, card)
      list.append(card.root)
    }
    updateCard(card, channel)
  }
}

function createCard(channel) {
  const root = document.createElement('section')
  root.className = 'channel'
  root.innerHTML = `
    <div class="channel-head">
      <h3></h3>
      <span class="badge"></span>
      <span class="status"></span>
    </div>
    <div class="row">
      <span class="key"></span>
      <button class="secondary copy" type="button">Copy key</button>
    </div>
    <table><tbody></tbody></table>`
  root.querySelector('.key').innerText = channel.key
  root.querySelector('.copy').onclick = () => copyKey(channel.key)

  if (channel.writable) {
    const picker = document.createElement('label')
    picker.className = 'file-btn'
    picker.innerHTML = 'Publish files<input type="file" multiple />'
    const input = picker.querySelector('input')
    input.onchange = () => publishFiles(channel.key, input)
    root.querySelector('.row').append(picker)
  }

  return {
    root,
    title: root.querySelector('h3'),
    badge: root.querySelector('.badge'),
    status: root.querySelector('.status'),
    files: root.querySelector('tbody'),
    last: ''
  }
}

function updateCard(card, channel) {
  const snapshot = JSON.stringify(channel)
  if (snapshot === card.last) return
  card.last = snapshot

  card.title.innerText = channel.title || 'Waiting for channel details…'
  card.badge.innerText = channel.role === 'publisher' ? 'Publisher' : 'Subscriber'
  card.status.innerText = describeStatus(channel)

  card.files.innerHTML = ''
  if (channel.files.length === 0) {
    const row = card.files.insertRow()
    row.insertCell().innerText =
      channel.role === 'publisher' ? 'No files yet. Publish some.' : 'No files yet.'
    row.cells[0].className = 'empty'
    return
  }
  for (const file of channel.files) {
    const row = card.files.insertRow()
    row.insertCell().innerText = file.path.replace(/^\/files\//, '')
    const size = row.insertCell()
    size.className = 'size'
    size.innerText = formatSize(file.size)
    const state = row.insertCell()
    state.className = 'state'
    state.innerText = file.local ? 'On this device' : 'Downloading…'
    const action = row.insertCell()
    action.className = 'action'
    if (file.local) {
      const save = document.createElement('button')
      save.className = 'secondary'
      save.innerText = 'Save'
      save.onclick = () => run(save, () => saveFile(channel.key, file.path))
      action.append(save)
    }
  }
}

function describeStatus(channel) {
  const peers = channel.peers === 1 ? '1 peer' : channel.peers + ' peers'
  if (channel.role === 'publisher') return 'Seeding to ' + peers
  if (channel.complete) return 'Up to date · seeding to ' + peers
  if (channel.peers === 0) return 'Looking for peers…'
  return 'Syncing from ' + peers
}

async function publishFiles(key, input) {
  const files = [...input.files]
  input.value = ''
  try {
    for (const file of files) {
      showMessage('Publishing ' + file.name + '…')
      const data = toBase64(new Uint8Array(await file.arrayBuffer()))
      await request('publish', { key, name: file.name, data })
    }
    showMessage('Published ' + files.length + (files.length === 1 ? ' file.' : ' files.'))
  } catch (err) {
    showMessage(err.message, true)
  }
}

async function saveFile(key, path) {
  const data = await request('read', { key, path })
  if (data === null) throw new Error('That file is not on this device yet')
  const url = URL.createObjectURL(new Blob([fromBase64(data)]))
  const link = document.createElement('a')
  link.href = url
  link.download = path.split('/').pop()
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

async function copyKey(key) {
  try {
    await navigator.clipboard.writeText(key)
    showMessage('Channel key copied.')
  } catch {
    showMessage('Copy failed: select the key and copy it manually.', true)
  }
}

function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
  return (bytes / 1024 / 1024).toFixed(1) + ' MB'
}

function toBase64(bytes) {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

function fromBase64(text) {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}
