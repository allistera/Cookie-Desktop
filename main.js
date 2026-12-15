// Cookie Desktop: a thin window around the Cookie web app. It exists for two
// things an installed browser app cannot do on macOS: stay running when its
// window is closed, and keep the Dock badge current while it is.
const { app, BrowserWindow, ipcMain, session, shell } = require('electron')
const path = require('node:path')

const APP_URL = process.env.COOKIE_URL || 'https://mail.infinitywave.online'
const APP_ORIGIN = new URL(APP_URL).origin

// Identity providers refuse sign-in from user agents that name an embedded
// browser, so present as the Chrome this is built on.
app.userAgentFallback = app.userAgentFallback.replace(
  /(\(KHTML, like Gecko\)) .*?(Chrome\/\S+) .*?(Safari\/)/,
  '$1 $2 $3',
)

let mainWindow = null
let quitting = false

function isAppUrl(url) {
  try {
    return new URL(url).origin === APP_ORIGIN
  } catch {
    return false
  }
}

function showMainWindow() {
  if (!mainWindow) return createMainWindow()
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function hideMainWindow() {
  // Hiding a full-screen window leaves its empty Space behind on macOS.
  if (mainWindow.isFullScreen()) {
    mainWindow.once('leave-full-screen', () => mainWindow.hide())
    mainWindow.setFullScreen(false)
  } else {
    mainWindow.hide()
  }
}

function setBadge(count) {
  const safeCount = Number.isFinite(count) && count > 0 ? Math.trunc(count) : 0
  if (process.platform === 'darwin') app.dock.setBadge(safeCount > 0 ? String(safeCount) : '')
  else app.setBadgeCount(safeCount)
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 480,
    minHeight: 400,
    title: 'Cookie',
    backgroundColor: '#f9f8f9',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      // The page must keep receiving mail and updating the badge while the
      // window is hidden; throttled, it would report itself as hidden and idle.
      backgroundThrottling: false,
      spellcheck: true,
    },
  })

  // The red button and Cmd+W hide the window; only Quit ends the app.
  mainWindow.on('close', (event) => {
    if (quitting) return
    event.preventDefault()
    hideMainWindow()
  })
  mainWindow.on('closed', () => {
    mainWindow = null
  })

  // Links out of the app belong in the real browser. Blank and same-origin
  // windows stay in-app: attachment previews open one and fill it afterwards.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url === 'about:blank' || isAppUrl(url)) return { action: 'allow' }
    if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  void mainWindow.loadURL(APP_URL)
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', showMainWindow)
  app.on('activate', showMainWindow)
  app.on('before-quit', () => {
    quitting = true
  })
  ipcMain.on('cookie:set-badge', (event, count) => {
    const fromApp =
      mainWindow &&
      event.sender === mainWindow.webContents &&
      event.senderFrame === mainWindow.webContents.mainFrame &&
      isAppUrl(event.senderFrame.url)
    if (fromApp) setBadge(count)
  })

  void app.whenReady().then(() => {
    // Electron grants every permission by default; only Cookie itself gets any.
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) =>
      callback(isAppUrl(details.requestingUrl)),
    )
    session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) =>
      isAppUrl(requestingOrigin),
    )
    createMainWindow()
  })
}
