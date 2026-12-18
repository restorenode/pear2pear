const { contextBridge, ipcRenderer } = require('electron')

// Worker output as bytes. A plain Uint8Array: since Electron 45 a sandboxed preload
// has no Buffer, and the renderer only decodes it with TextDecoder.
function toBytes(data) {
  if (data === null || data === undefined || typeof data === 'number') return data
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
}

contextBridge.exposeInMainWorld('bridge', {
  pkg() {
    return ipcRenderer.sendSync('pkg')
  },
  platform: process.platform,
  pickFiles: () => ipcRenderer.invoke('app:pickFiles'),
  chooseSavePath: (name) => ipcRenderer.invoke('app:chooseSavePath', name),
  readClipboard: () => ipcRenderer.invoke('app:readClipboard'),
  writeClipboard: (text) => ipcRenderer.invoke('app:writeClipboard', text),
  applyUpdate: () => ipcRenderer.invoke('pear:applyUpdate'),
  appAfterUpdate: () => ipcRenderer.invoke('app:afterUpdate'),
  // Invitation links: the one that started the app (if any), then each new one.
  takeLink: () => ipcRenderer.invoke('app:takeLink'),
  onOpenLink: (listener) => {
    const wrap = (evt, link) => listener(link)
    ipcRenderer.on('app:openLink', wrap)
    return () => ipcRenderer.removeListener('app:openLink', wrap)
  },
  startWorker: (specifier) => ipcRenderer.invoke('pear:startWorker', specifier),
  onWorkerStdout: (specifier, listener) => {
    const wrap = (evt, data) => listener(toBytes(data))
    ipcRenderer.on('pear:worker:stdout:' + specifier, wrap)
    return () => ipcRenderer.removeListener('pear:worker:stdout:' + specifier, wrap)
  },
  onWorkerStderr: (specifier, listener) => {
    const wrap = (evt, data) => listener(toBytes(data))
    ipcRenderer.on('pear:worker:stderr:' + specifier, wrap)
    return () => ipcRenderer.removeListener('pear:worker:stderr:' + specifier, wrap)
  },
  onWorkerIPC: (specifier, listener) => {
    const wrap = (evt, data) => listener(toBytes(data))
    ipcRenderer.on('pear:worker:ipc:' + specifier, wrap)
    return () => ipcRenderer.removeListener('pear:worker:ipc:' + specifier, wrap)
  },
  onWorkerExit: (specifier, listener) => {
    const wrap = (evt, code) => listener(code)
    ipcRenderer.on('pear:worker:exit:' + specifier, wrap)
    return () => ipcRenderer.removeListener('pear:worker:exit:' + specifier, wrap)
  },
  writeWorkerIPC: (specifier, data) => {
    return ipcRenderer.invoke('pear:worker:writeIPC:' + specifier, data)
  }
})
