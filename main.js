// Cookie Desktop: a thin window around the Cookie web app.
const {
  app,
  BaseWindow,
  dialog,
  ipcMain,
  Menu,
  Notification,
  session,
  shell,
  WebContentsView,
} = require('electron')
const path = require('node:path')
const policy = require('./lib/policy')
const { createUpdater } = require('./lib/updater')

const APP_URL = process.env.COOKIE_URL || 'https://mail.infinitywave.online'
const APP_ORIGIN = new URL(APP_URL).origin

app.userAgentFallback = policy.browserUserAgent(app.userAgentFallback)

let mainWindow = null
// The window holds two pages: Cookie, and above it on macOS a title bar drawn
// to match it.
let appView = null
let titleBar = null
let chrome = policy.DEFAULT_CHROME
let title = 'Cookie'
let quitting = false
// Unread count last reported by the current page load; null until it reports.
let lastUnread = null
// Held so the notification is not garbage collected before it is clicked.
let newMailNotification = null
// The page's newest unread mail, and its id as of the last unread count: a
// different one by the next count is the mail that arrived.
let latestMail = null
let countedMailId = null
// Whether Command is down, as the page was last told.
let commandDown = false
let updater = null

const isAppUrl = (url) => policy.isAppUrl(url, APP_ORIGIN)

function openSettings() {
  showMainWindow()
  if (!appView || !isAppUrl(appView.webContents.getURL())) return
  appView.webContents.send('cookie:open-settings')
}

function buildAppMenu() {
  if (process.platform !== 'darwin' || !updater) return
  const template = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        {
          label: updater.menuLabel(),
          enabled: updater.menuEnabled(),
          click: () => void updater.handleMenuClick(),
        },
        { type: 'separator' },
        {
          label: 'Settings…',
          accelerator: 'Command+,',
          click: openSettings,
        },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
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
  const unread = policy.badgeCount(count)
  if (process.platform === 'darwin') app.dock.setBadge(unread > 0 ? String(unread) : '')
  else app.setBadgeCount(unread)

  const windowActive = mainWindow.isVisible() && mainWindow.isFocused()
  const arrived = policy.newMailCount(lastUnread, unread, windowActive)
  const newMail = latestMail && latestMail.id !== countedMailId ? latestMail : null
  lastUnread = unread
  countedMailId = latestMail?.id ?? null
  if (arrived > 0) notifyNewMail(arrived, unread, newMail)
}

function notifyNewMail(arrived, unread, mail) {
  if (!Notification.isSupported()) return
  // A newer notification replaces the last one instead of stacking up.
  newMailNotification?.close()
  newMailNotification = new Notification(policy.newMailNotification(arrived, unread, mail))
  newMailNotification.on('click', showMainWindow)
  // macOS refuses notifications from an app it does not consider signed.
  newMailNotification.on('failed', (event, error) =>
    console.error('New-mail notification failed:', error),
  )
  newMailNotification.show()
}

function layoutViews() {
  const { width, height } = mainWindow.getContentBounds()
  const bar = policy.titleBarHeight(process.platform, mainWindow.isFullScreen())
  titleBar.setBounds({ x: 0, y: 0, width, height: bar })
  appView.setBounds({ x: 0, y: bar, width, height: height - bar })
}

function paintTitleBar() {
  if (!mainWindow) return
  mainWindow.setBackgroundColor(chrome.background)
  titleBar.setBackgroundColor(chrome.background)
  const state = { ...chrome, focused: mainWindow.isFocused() }
  // Before the title bar's page has loaded this fails; it is painted again
  // once it has.
  titleBar.webContents
    .executeJavaScript(
      `(() => {
        const state = ${JSON.stringify(state)}
        document.body.style.background = state.background
        document.body.style.color = state.color
        document.body.style.opacity = state.focused ? 1 : 0.5
      })()`,
    )
    .catch(() => {})
}

function createMainWindow() {
  mainWindow = new BaseWindow({
    width: 1360,
    height: 880,
    minWidth: 480,
    minHeight: 400,
    title,
    backgroundColor: chrome.background,
    // Keeps the traffic lights and drops the system title bar, whose colour
    // cannot be set; titleBar stands in for it.
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hidden' } : {}),
  })
  titleBar = new WebContentsView()
  appView = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      // The page must keep receiving mail and updating the badge while the
      // window is hidden; throttled, it would report itself as hidden and idle.
      backgroundThrottling: false,
      spellcheck: true,
    },
  })
  appView.setBackgroundColor(chrome.background)
  mainWindow.contentView.addChildView(appView)
  mainWindow.contentView.addChildView(titleBar)
  layoutViews()
  for (const event of ['resize', 'enter-full-screen', 'leave-full-screen']) {
    mainWindow.on(event, layoutViews)
  }

  void titleBar.webContents.loadFile(path.join(__dirname, 'titlebar.html'))
  // The window is named after Cookie's page, whichever page loads last. The
  // name is for the Window menu and Mission Control; the bar itself is blank.
  const nameWindow = () => mainWindow.setTitle(title)
  appView.webContents.on('page-title-updated', (event, pageTitle) => {
    title = pageTitle
    nameWindow()
  })
  titleBar.webContents.on('page-title-updated', nameWindow)
  titleBar.webContents.on('did-finish-load', () => {
    nameWindow()
    paintTitleBar()
  })
  mainWindow.on('blur', () => {
    paintTitleBar()
    // Command released in another app never reaches this one.
    setCommandDown(false)
  })
  mainWindow.on('focus', () => {
    paintTitleBar()
    // Typing goes to Cookie, not to whichever page was clicked last.
    appView.webContents.focus()
  })

  // The red button and Cmd+W hide the window; only Quit ends the app.
  mainWindow.on('close', (event) => {
    if (quitting) return
    event.preventDefault()
    hideMainWindow()
  })
  mainWindow.on('closed', () => {
    // A window does not close the pages it holds.
    appView.webContents.close()
    titleBar.webContents.close()
    mainWindow = appView = titleBar = null
  })

  // A fresh page load reports its whole unread count again; that first
  // report is where it starts counting from, not mail that just arrived.
  appView.webContents.on('did-start-navigation', (event) => {
    if (event.isMainFrame && !event.isSameDocument) lastUnread = null
  })

  // A new page starts without the shortcut hints, and without Command held.
  appView.webContents.on('dom-ready', () => {
    commandDown = false
    if (isAppUrl(appView.webContents.getURL())) {
      void appView.webContents.insertCSS(policy.shortcutHintsCss())
    }
  })

  // Handle Command-number in Cookie even when a message frame has focus.
  appView.webContents.on('before-input-event', (event, input) => {
    const held = policy.commandHeld(input)
    if (held !== null) setCommandDown(held)
    const view = policy.viewShortcut(input)
    if (!view || !isAppUrl(appView.webContents.getURL())) return
    event.preventDefault()
    appView.webContents.send('cookie:switch-view', view)
  })

  // Links out of the app belong in the real browser.
  appView.webContents.setWindowOpenHandler(({ url }) => {
    const target = policy.windowOpenTarget(url, APP_ORIGIN)
    if (target === 'browser') void shell.openExternal(url)
    return { action: target === 'app' ? 'allow' : 'deny' }
  })

  void appView.webContents.loadURL(APP_URL)
}

// Tell Cookie's page whether Command is down, so it can show the
// Command-number beside each app.
function setCommandDown(down) {
  if (down === commandDown || !appView) return
  commandDown = down
  appView.webContents.send('cookie:command-held', down)
}

// Whether a message came from Cookie's own page, not a frame inside it or
// some other page.
function isFromApp(event) {
  return (
    appView &&
    event.sender === appView.webContents &&
    event.senderFrame === appView.webContents.mainFrame &&
    isAppUrl(event.senderFrame.url)
  )
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', showMainWindow)
  app.on('activate', showMainWindow)
  app.on('before-quit', () => {
    quitting = true
  })
  app.on('will-quit', () => {
    updater?.cleanup()
  })
  ipcMain.on('cookie:set-badge', (event, count) => {
    if (isFromApp(event)) setBadge(count)
  })
  ipcMain.on('cookie:set-latest-mail', (event, report) => {
    if (isFromApp(event)) latestMail = policy.mailSummary(report)
  })
  ipcMain.on('cookie:set-chrome', (event, report) => {
    const colors = isFromApp(event) && policy.chromeColors(report)
    if (!colors) return
    chrome = colors
    paintTitleBar()
  })

  void app.whenReady().then(() => {
    // Electron grants every permission by default; only Cookie itself gets any.
    session.defaultSession.setPermissionRequestHandler(
      (webContents, permission, callback, details) => callback(isAppUrl(details.requestingUrl)),
    )
    session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) =>
      isAppUrl(requestingOrigin),
    )
    updater = createUpdater({
      app,
      dialog,
      shell,
      onStateChange: buildAppMenu,
    })
    buildAppMenu()
    createMainWindow()
    updater.startPeriodicChecks()
  })
}
