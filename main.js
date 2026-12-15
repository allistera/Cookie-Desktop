// Cookie Desktop: a thin window around the Cookie web app. It exists for two
// things an installed browser app cannot do on macOS: stay running when its
// window is closed, and keep the Dock badge current while it is.
const { app, BrowserWindow, ipcMain, Notification, session, shell } = require('electron')
const path = require('node:path')
const policy = require('./lib/policy')

const APP_URL = process.env.COOKIE_URL || 'https://mail.infinitywave.online'
const APP_ORIGIN = new URL(APP_URL).origin

app.userAgentFallback = policy.browserUserAgent(app.userAgentFallback)

let mainWindow = null
let quitting = false
// Unread count last reported by the current page load; null until it reports.
let lastUnread = null
// Held so the notification is not garbage collected before it is clicked.
let newMailNotification = null

const isAppUrl = (url) => policy.isAppUrl(url, APP_ORIGIN)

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
  const unread = policy.badgeCount(count)
  if (process.platform === 'darwin') app.dock.setBadge(unread > 0 ? String(unread) : '')
  else app.setBadgeCount(unread)

  const windowActive = mainWindow.isVisible() && mainWindow.isFocused()
  const arrived = policy.newMailCount(lastUnread, unread, windowActive)
  lastUnread = unread
  if (arrived > 0) notifyNewMail(arrived, unread)
}

function notifyNewMail(arrived, unread) {
  if (!Notification.isSupported()) return
  // A newer notification replaces the last one instead of stacking up.
  newMailNotification?.close()
  newMailNotification = new Notification(policy.newMailNotification(arrived, unread))
  newMailNotification.on('click', showMainWindow)
  // macOS refuses notifications from an app it does not consider signed.
  newMailNotification.on('failed', (event, error) =>
    console.error('New-mail notification failed:', error),
  )
  newMailNotification.show()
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

  // A fresh page load reports its whole unread count again; that first
  // report is where it starts counting from, not mail that just arrived.
  mainWindow.webContents.on('did-start-navigation', (event) => {
    if (event.isMainFrame && !event.isSameDocument) lastUnread = null
  })

  // Links out of the app belong in the real browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const target = policy.windowOpenTarget(url, APP_ORIGIN)
    if (target === 'browser') void shell.openExternal(url)
    return { action: target === 'app' ? 'allow' : 'deny' }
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
    session.defaultSession.setPermissionRequestHandler(
      (webContents, permission, callback, details) => callback(isAppUrl(details.requestingUrl)),
    )
    session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) =>
      isAppUrl(requestingOrigin),
    )
    createMainWindow()
  })
}
