const { app, BrowserWindow, ipcMain, dialog, clipboard, nativeTheme } = require('electron')
const os = require('os')
const path = require('path')
const fs = require('fs')
const PearRuntime = require('pear-runtime')
const FramedStream = require('framed-stream')
const canApplyPearUpdate = require('./updates')

const { isMac, isLinux, isWindows } = require('which-runtime')
const { command, flag, arg } = require('paparam')
const pkg = require('../package.json')
const { name, productName, version, upgrade } = pkg

const protocol = name
const mainWorkerSpecifier = '/workers/main.js'

const workers = new Map()

const appName = productName ?? name

const cmd = command(
  appName,
  flag('--storage <dir>', 'pass custom storage to pear-runtime'),
  flag('--no-updates', 'start without OTA updates'),
  flag('--no-sandbox', 'start without Chromium sandbox').hide(),
  // Windows and Linux start the app with the invitation link as an argument.
  arg('[link]', 'a pear2pear:// invitation link to open')
)

cmd.parse(app.isPackaged ? process.argv.slice(1) : process.argv.slice(2))

const pearStore = cmd.flags.storage
const updates = cmd.flags.updates

if (pearStore) app.setPath('userData', pearStore)

ipcMain.on('pkg', (evt) => {
  evt.returnValue = pkg
})

function getAppPath() {
  if (!app.isPackaged) return null
  if (isLinux && process.env.APPIMAGE) return process.env.APPIMAGE
  if (isWindows) return process.execPath
  return path.join(process.resourcesPath, '..', '..')
}

function sendToAll(name, data) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(name, data)
  }
}

function shouldUpdate() {
  return canApplyPearUpdate({
    updates,
    packaged: app.isPackaged,
    platform: process.platform,
    windowsStore: process.windowsStore,
    mas: process.mas,
    appImage: process.env.APPIMAGE,
    snap: process.env.SNAP || process.env.SNAP_USER_COMMON,
    flatpak: process.env.FLATPAK_ID || fs.existsSync('/.flatpak-info')
  })
}

function getWorker(specifier) {
  if (workers.has(specifier)) return workers.get(specifier)
  const appPath = getAppPath()
  let dir = null
  if (pearStore) {
    console.log('pear store: ' + pearStore)
    dir = pearStore
  } else if (appPath === null) {
    dir = path.join(os.tmpdir(), 'pear', appName)
  } else {
    const isSnap = !!process.env.SNAP_USER_COMMON
    const linuxConfigHome = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config')
    dir = isMac
      ? path.join(os.homedir(), 'Library', 'Application Support', appName)
      : isLinux
        ? isSnap
          ? path.join(process.env.SNAP_USER_COMMON, appName)
          : path.join(linuxConfigHome, appName)
        : path.join(os.homedir(), 'AppData', 'Local', appName)
  }

  const extension = isLinux ? '.AppImage' : isMac ? '.app' : '.msix'

  const worker = PearRuntime.run(require.resolve('..' + specifier), [
    shouldUpdate(),
    version,
    upgrade,
    productName + extension,
    dir,
    appPath
  ])
  const pipe = new FramedStream(worker)

  function sendWorkerStdout(data) {
    sendToAll('pear:worker:stdout:' + specifier, data)
  }
  function sendWorkerStderr(data) {
    sendToAll('pear:worker:stderr:' + specifier, data)
  }
  function sendWorkerIPC(data) {
    sendToAll('pear:worker:ipc:' + specifier, data)
  }
  function onBeforeQuit() {
    pipe.destroy()
  }
  ipcMain.handle('pear:worker:writeIPC:' + specifier, (evt, data) => {
    return pipe.write(data)
  })
  workers.set(specifier, pipe)
  pipe.on('data', sendWorkerIPC)
  worker.stdout.on('data', sendWorkerStdout)
  worker.stderr.on('data', sendWorkerStderr)
  worker.once('exit', (code) => {
    app.removeListener('before-quit', onBeforeQuit)
    ipcMain.removeHandler('pear:worker:writeIPC:' + specifier)
    pipe.removeListener('data', sendWorkerIPC)
    worker.stdout.removeListener('data', sendWorkerStdout)
    worker.stderr.removeListener('data', sendWorkerStderr)
    sendToAll('pear:worker:exit:' + specifier, code)
    workers.delete(specifier)
  })
  app.on('before-quit', onBeforeQuit)
  return pipe
}

// Top bar colors from the design tokens (color.top / color.ontop, light and dark).
function titleBarColors() {
  return nativeTheme.shouldUseDarkColors
    ? { color: '#A9BA66', symbolColor: '#171D0A', height: 48 }
    : { color: '#C9D787', symbolColor: '#1E2610', height: 48 }
}

// The renderer draws a 48 px top bar: macOS keeps its traffic lights inset in it,
// Windows draws its controls over it on the right, Linux keeps the native frame.
function windowChrome() {
  if (isMac) return { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 16 } }
  if (isWindows) return { titleBarStyle: 'hidden', titleBarOverlay: titleBarColors() }
  return { icon: path.join(__dirname, '..', 'build', 'icon.png') }
}

async function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    title: appName,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1C1D1E' : '#F5F5F2',
    ...windowChrome(),
    webPreferences: {
      preload: path.join(__dirname, '..', 'electron', 'preload.js'),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true
    }
  })

  // The window only ever shows the app. Without this, a file dropped on it would open
  // in its place, and the preload would hand that page the bridge to the worker.
  win.webContents.on('will-navigate', (evt) => evt.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  const devServerUrl = process.env.PEAR_DEV_SERVER_URL

  if (devServerUrl) {
    await win.loadURL(devServerUrl)
    win.webContents.openDevTools()
    return
  }

  await win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'))
}

// Settles on the worker's answer: applied, failed (`pear:updateFailed <reason>`), or
// the worker going away. Without the last two the renderer would wait forever.
ipcMain.handle('pear:applyUpdate', () => {
  const pipe = getWorker(mainWorkerSpecifier)

  return new Promise((resolve, reject) => {
    function done(err) {
      pipe.removeListener('data', onData)
      pipe.removeListener('close', onClose)
      if (err) reject(err)
      else resolve()
    }
    function onData(data) {
      const message = data.toString()
      if (message === 'pear:updateApplied') done()
      else if (message.startsWith('pear:updateFailed')) {
        done(new Error(message.slice('pear:updateFailed'.length).trim() || 'Update failed'))
      }
    }
    function onClose() {
      done(new Error('The sharing service stopped'))
    }

    pipe.on('data', onData)
    pipe.on('close', onClose)
    pipe.write('pear:applyUpdate')
  })
})
// Native pickers and clipboard for the renderer, which is sandboxed.
ipcMain.handle('app:pickFiles', async (evt) => {
  const win = BrowserWindow.fromWebContents(evt.sender)
  const result = await dialog.showOpenDialog(win, {
    title: 'Publish files',
    buttonLabel: 'Publish',
    properties: ['openFile', 'multiSelections']
  })
  return result.canceled ? [] : result.filePaths
})
ipcMain.handle('app:chooseSavePath', async (evt, name) => {
  const win = BrowserWindow.fromWebContents(evt.sender)
  const result = await dialog.showSaveDialog(win, {
    title: 'Save a copy',
    defaultPath: path.join(app.getPath('downloads'), path.basename(String(name)))
  })
  return result.canceled ? null : result.filePath
})
ipcMain.handle('app:readClipboard', () => clipboard.readText())
ipcMain.handle('app:writeClipboard', (evt, text) => clipboard.writeText(String(text)))

nativeTheme.on('updated', () => {
  if (!isWindows) return
  for (const win of BrowserWindow.getAllWindows()) win.setTitleBarOverlay(titleBarColors())
})

ipcMain.handle('pear:startWorker', (evt, filename) => {
  // Only the app's own worker: the renderer must not start arbitrary files.
  if (filename !== mainWorkerSpecifier) throw new Error('Unknown worker: ' + filename)
  getWorker(filename)
  return true
})
ipcMain.handle('app:afterUpdate', () => {
  if (isLinux && process.env.APPIMAGE) {
    app.relaunch({
      execPath: process.env.APPIMAGE,
      args: [
        '--appimage-extract-and-run',
        ...process.argv.slice(1).filter((arg) => arg !== '--appimage-extract-and-run')
      ]
    })
  } else if (!isWindows) {
    app.relaunch()
  }
  app.quit()
})

// Invitation links: pear2pear://<channel key>. The renderer opens the Join dialog with
// the key filled in (or the channel, if it's already in the library); nothing is
// joined until the user confirms. A link that arrives before the renderer is ready
// waits in `pendingLink` until the renderer asks for it (`app:takeLink`).
const LINK = new RegExp('^' + protocol + '://([0-9a-f]{64})/?$', 'i')
let pendingLink = null
const linkReady = new Set() // webContents ids whose renderer listens for links

function handleDeepLink(url) {
  const match = LINK.exec(String(url).trim())
  if (!match) return
  const link = protocol + '://' + match[1].toLowerCase()
  const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())
  if (win && linkReady.has(win.webContents.id)) {
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    win.webContents.send('app:openLink', link)
    return
  }
  pendingLink = link
  if (!win && app.isReady()) createWindow().catch((err) => console.error(err))
}

ipcMain.handle('app:takeLink', (evt) => {
  linkReady.add(evt.sender.id)
  evt.sender.once('did-start-loading', () => linkReady.delete(evt.sender.id))
  evt.sender.once('destroyed', () => linkReady.delete(evt.sender.id))
  const link = pendingLink
  pendingLink = null
  return link
})

if (cmd.args.link) handleDeepLink(cmd.args.link)

// Only the packaged app claims the scheme: in development it would register the bare
// Electron binary and take links away from an installed Pear2Pear. To try links in
// development: npm start -- pear2pear://<key>
if (app.isPackaged) app.setAsDefaultProtocolClient(protocol)

app.on('open-url', (evt, url) => {
  evt.preventDefault()
  handleDeepLink(url)
})

const lock = app.requestSingleInstanceLock()

if (!lock) {
  app.quit()
} else {
  app.on('second-instance', (evt, args) => {
    const url = args.find((arg) => arg.startsWith(protocol + '://'))
    if (url) return handleDeepLink(url)
    const win = BrowserWindow.getAllWindows()[0] // opening the app again: show it
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  app.whenReady().then(() => {
    createWindow().catch((err) => {
      console.error('Failed to create window:', err)
      app.quit()
    })

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow().catch((err) => {
          console.error('Failed to create window:', err)
        })
      }
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit()
    }
  })
}
