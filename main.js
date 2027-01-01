// Cookie Desktop: a thin window around the Cookie web app.
const {
  app,
  BaseWindow,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  screen,
  session,
  shell,
  Tray,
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
let tray = null
let menuBarWindow = null
let chrome = policy.DEFAULT_CHROME
let title = 'Cookie'
let quitting = false
let hidingFromFullScreen = false
// Unread count last reported by the current page load; null until it reports.
let lastUnread = null
let currentUnread = 0
let nextEvent = null
// Held so the notification is not garbage collected before it is clicked.
let newMailNotification = null
// The page's newest unread mail, and its id as of the last unread count: a
// different one by the next count is the mail that arrived.
let latestMail = null
let countedMailId = null
// Whether Command is down, as the page was last told.
let commandDown = false
let updater = null
// Whether Cookie's page is loaded and can receive mailto: links or
// notification actions, and any that arrived before it could.
let appViewReady = false
const pendingMailtos = []
const pendingNotificationActions = []
const pendingOpenPaths = []
const pendingQuickAdds = new Map()
let quickAddSeq = 0

const POPOVER_SIZE = { width: 340, height: 356 }
const QUICK_ADD_TIMEOUT_MS = 15000
// Clicking the tray icon while the popover is open blurs it right before the
// tray's click event arrives; suppress re-opening within this window.
const POPOVER_REOPEN_GUARD_MS = 200
let lastMenuBarBlurAt = 0

const isAppUrl = (url) => policy.isAppUrl(url, APP_ORIGIN)

function openSettings() {
  showMainWindow()
  if (!appView || !isAppUrl(appView.webContents.getURL())) return
  appView.webContents.send('cookie:open-settings')
}

function setDefaultMailApp() {
  if (!app.setAsDefaultProtocolClient(policy.MAILTO_SCHEME)) {
    dialog.showErrorBox(
      'Could Not Set Default Mail App',
      'Choose Cookie as the default email reader in Mail → Settings → General → Default email reader.',
    )
  }
  buildAppMenu()
}

let lastAppMenuKey = null

function buildAppMenu() {
  if (process.platform !== 'darwin' || !updater) return
  const defaultMail = app.isDefaultProtocolClient(policy.MAILTO_SCHEME)
  const label = updater.menuLabel()
  const enabled = updater.menuEnabled()
  const menuKey = `${defaultMail}|${label}|${enabled}`
  if (menuKey === lastAppMenuKey) return
  lastAppMenuKey = menuKey
  const template = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        {
          label,
          enabled,
          click: () => void updater.handleMenuClick(),
        },
        { type: 'separator' },
        {
          label: 'Settings…',
          accelerator: 'Command+,',
          click: openSettings,
        },
        {
          label: policy.defaultMailMenuLabel(defaultMail),
          enabled: app.isPackaged && !defaultMail,
          click: setDefaultMailApp,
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

function flushPendingMailto() {
  if (!appView || !appViewReady || !pendingMailtos.length) return
  for (const url of pendingMailtos.splice(0)) appView.webContents.send('cookie:open-mailto', url)
}

function flushPendingNotificationActions() {
  if (!appView || !appViewReady || !pendingNotificationActions.length) return
  for (const payload of pendingNotificationActions.splice(0)) {
    appView.webContents.send('cookie:notification-action', payload)
  }
}

function flushPendingOpenPaths() {
  if (!appView || !appViewReady || !pendingOpenPaths.length) return
  for (const targetPath of pendingOpenPaths.splice(0)) {
    appView.webContents.send('cookie:open-path', targetPath)
  }
}

function sendOpenPath(targetPath) {
  if (!policy.isAppRelativePath(targetPath)) return
  hideMenuBarPopover()
  if (!policy.enqueuePending(pendingOpenPaths, targetPath)) return
  if (!app.isReady()) return
  showMainWindow()
  flushPendingOpenPaths()
}

function sendMenuBarState() {
  if (!menuBarWindow || menuBarWindow.isDestroyed()) return
  menuBarWindow.webContents.send('cookie:menubar-state', {
    unread: currentUnread,
    nextEvent,
    chrome,
    isDark: policy.isDarkColor(chrome.background),
  })
}

function updateMenuBar() {
  if (tray && !tray.isDestroyed()) {
    tray.setTitle(policy.menuBarTitle(currentUnread, nextEvent))
    tray.setToolTip(policy.menuBarTooltip(currentUnread, nextEvent))
  }
  sendMenuBarState()
}

function hideMenuBarPopover() {
  if (menuBarWindow && !menuBarWindow.isDestroyed() && menuBarWindow.isVisible()) {
    menuBarWindow.hide()
  }
}

function ensureMenuBarWindow() {
  if (menuBarWindow && !menuBarWindow.isDestroyed()) return menuBarWindow
  menuBarWindow = new BrowserWindow({
    width: POPOVER_SIZE.width,
    height: POPOVER_SIZE.height,
    show: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    frame: false,
    backgroundColor: chrome.background,
    webPreferences: {
      preload: path.join(__dirname, 'menubar-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  if (process.platform === 'darwin') {
    menuBarWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  }
  menuBarWindow.on('blur', () => {
    if (menuBarWindow && !menuBarWindow.isDestroyed() && menuBarWindow.isVisible()) {
      lastMenuBarBlurAt = Date.now()
    }
    hideMenuBarPopover()
  })
  menuBarWindow.on('closed', () => {
    menuBarWindow = null
  })
  menuBarWindow.webContents.on('did-finish-load', () => {
    sendMenuBarState()
    if (menuBarWindow && !menuBarWindow.isDestroyed() && menuBarWindow.isVisible()) {
      menuBarWindow.webContents.send('cookie:menubar-shown')
    }
  })
  menuBarWindow
    .loadFile(path.join(__dirname, 'menubar.html'))
    .catch((error) => console.error('Failed to load menu bar popover:', error))
  return menuBarWindow
}

function toggleMenuBarPopover() {
  if (!tray || tray.isDestroyed()) return
  const popover = ensureMenuBarWindow()
  if (popover.isVisible()) {
    hideMenuBarPopover()
    return
  }
  if (Date.now() - lastMenuBarBlurAt < POPOVER_REOPEN_GUARD_MS) return
  const trayBounds = tray.getBounds()
  const display = screen.getDisplayMatching(trayBounds)
  const bounds = policy.popoverBounds(trayBounds, display.workArea, POPOVER_SIZE)
  popover.setBackgroundColor(chrome.background)
  popover.setBounds(bounds, false)
  sendMenuBarState()
  popover.show()
  popover.focus()
  popover.webContents.send('cookie:menubar-shown')
}

function createTray() {
  if (process.platform !== 'darwin' || tray) return
  const icon = nativeImage.createFromPath(path.join(__dirname, 'assets', 'trayTemplate.png'))
  icon.setTemplateImage(true)
  tray = new Tray(icon)
  updateMenuBar()
  tray.on('click', () => toggleMenuBarPopover())
  tray.on('right-click', () => {
    hideMenuBarPopover()
    tray.popUpContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open Cookie', click: showMainWindow },
        { label: 'Settings…', click: openSettings },
        { type: 'separator' },
        { role: 'quit' },
      ]),
    )
  })
}

function settlePendingQuickAdds(errorMessage) {
  for (const [requestId, entry] of pendingQuickAdds.entries()) {
    clearTimeout(entry.timer)
    pendingQuickAdds.delete(requestId)
    entry.resolve({ ok: false, error: errorMessage })
  }
}

function isFromMenuBar(event) {
  return Boolean(
    menuBarWindow && !menuBarWindow.isDestroyed() && event.sender === menuBarWindow.webContents,
  )
}

function handleMenuBarQuickAdd(event, rawInput) {
  if (!isFromMenuBar(event)) return { ok: false, error: 'Not allowed.' }
  const input = policy.quickAddInput(rawInput)
  if (!input) return { ok: false, error: 'Enter a title first.' }
  if (!appView || !appViewReady || !isAppUrl(appView.webContents.getURL())) {
    return { ok: false, error: 'Cookie is still loading. Try again in a moment.' }
  }
  const requestId = `qa-${++quickAddSeq}`
  const expiresAt = Date.now() + QUICK_ADD_TIMEOUT_MS
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingQuickAdds.delete(requestId)
      resolve({ ok: false, error: 'Request timed out. Please try again.' })
    }, QUICK_ADD_TIMEOUT_MS)
    pendingQuickAdds.set(requestId, { resolve, timer })
    appView.webContents.send('cookie:quick-add', { requestId, expiresAt, ...input })
  })
}

function sendNotificationAction(payload) {
  if (!payload?.messageId || !payload?.action) return
  if (!policy.enqueuePending(pendingNotificationActions, payload)) return
  if (!app.isReady()) return
  flushPendingNotificationActions()
}

function handleMailtoUrl(url) {
  if (!policy.isMailtoUrl(url)) return
  if (!policy.enqueuePending(pendingMailtos, url.trim())) return
  if (!app.isReady()) return
  showMainWindow()
  flushPendingMailto()
}

function showMainWindow() {
  hidingFromFullScreen = false
  if (!mainWindow || mainWindow.isDestroyed()) return createMainWindow()
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function hideMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  // Hiding a full-screen window leaves its empty Space behind on macOS.
  if (mainWindow.isFullScreen()) {
    if (hidingFromFullScreen) return
    hidingFromFullScreen = true
    mainWindow.once('leave-full-screen', () => {
      if (!hidingFromFullScreen || !mainWindow || mainWindow.isDestroyed()) return
      hidingFromFullScreen = false
      mainWindow.hide()
    })
    mainWindow.setFullScreen(false)
  } else {
    mainWindow.hide()
  }
}

function setBadge(count) {
  const unread = policy.badgeCount(count)
  currentUnread = unread
  if (process.platform === 'darwin') app.dock.setBadge(unread > 0 ? String(unread) : '')
  else app.setBadgeCount(unread)
  updateMenuBar()

  const windowActive = Boolean(
    mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && mainWindow.isFocused(),
  )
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
  newMailNotification.on('click', () => {
    showMainWindow()
    if (mail?.id) sendNotificationAction({ action: 'open', messageId: mail.id })
  })
  if (mail?.id) {
    newMailNotification.on('action', (_event, index) => {
      const action = policy.notificationActionByIndex(index)
      if (!action) return
      if (policy.notificationActionShouldFocus(action)) showMainWindow()
      sendNotificationAction({ action, messageId: mail.id })
    })
  }
  // macOS refuses notifications from an app it does not consider signed.
  newMailNotification.on('failed', (event, error) =>
    console.error('New-mail notification failed:', error),
  )
  newMailNotification.show()
}

function layoutViews() {
  if (!mainWindow || mainWindow.isDestroyed() || !titleBar || !appView) return
  const { width, height } = mainWindow.getContentBounds()
  const bar = policy.titleBarHeight(process.platform, mainWindow.isFullScreen())
  titleBar.setBounds({ x: 0, y: 0, width, height: bar })
  appView.setBounds({ x: 0, y: bar, width, height: height - bar })
}

function paintTitleBar() {
  if (!mainWindow || mainWindow.isDestroyed() || !titleBar || titleBar.webContents.isDestroyed()) {
    return
  }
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
  appViewReady = false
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

  titleBar.webContents
    .loadFile(path.join(__dirname, 'titlebar.html'))
    .catch((error) => console.error('Failed to load title bar:', error))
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
    // Command released in another app never reaches this one.
    setCommandDown(false)
  })
  mainWindow.on('focus', () => {
    // Typing goes to Cookie, not to whichever page was clicked last.
    appView.webContents.focus()
    // The default mail app may have been changed in Mail's settings.
    buildAppMenu()
  })
  const sendWindowVisibility = () => {
    if (!mainWindow || !appView || appView.webContents.isDestroyed()) return
    const visible = mainWindow.isVisible() && !mainWindow.isMinimized()
    appView.webContents.send('cookie:window-visibility', visible)
  }
  for (const event of ['show', 'hide', 'minimize', 'restore']) {
    mainWindow.on(event, sendWindowVisibility)
  }

  // The red button and Cmd+W hide the window; only Quit ends the app.
  mainWindow.on('close', (event) => {
    if (quitting) return
    event.preventDefault()
    hideMainWindow()
  })
  mainWindow.on('closed', () => {
    // A window does not close the pages it holds.
    hidingFromFullScreen = false
    if (appView?.webContents && !appView.webContents.isDestroyed()) appView.webContents.close()
    if (titleBar?.webContents && !titleBar.webContents.isDestroyed()) titleBar.webContents.close()
    appViewReady = false
    mainWindow = appView = titleBar = null
  })

  // A committed full page navigation reports its whole unread count again;
  // that first report is where it starts counting from, not mail that just
  // arrived. Using did-navigate (not did-start-navigation) ensures aborted
  // navigations or file downloads never wedge appViewReady at false.
  appView.webContents.on('did-navigate', (_event, url) => {
    if (policy.isMailtoUrl(url)) return
    lastUnread = null
    currentUnread = 0
    latestMail = null
    countedMailId = null
    nextEvent = null
    appViewReady = false
    if (process.platform === 'darwin') app.dock.setBadge('')
    else app.setBadgeCount(0)
    settlePendingQuickAdds('Cookie reloaded. Please try again.')
    updateMenuBar()
  })

  // A new page starts without the shortcut hints, and without Command held.
  appView.webContents.on('dom-ready', () => {
    commandDown = false
    if (isAppUrl(appView.webContents.getURL())) {
      void appView.webContents.insertCSS(policy.shortcutHintsCss())
      appViewReady = true
      sendWindowVisibility()
      flushPendingMailto()
      flushPendingNotificationActions()
      flushPendingOpenPaths()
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

  // Links out of the app belong in the real browser; mailto links open
  // Cookie's composer instead of another mail client. Child popups (such as
  // attachment previews) must not inherit the privileged preload script.
  appView.webContents.setWindowOpenHandler(({ url }) => {
    const target = policy.windowOpenTarget(url, APP_ORIGIN)
    if (target === 'composer') handleMailtoUrl(url)
    else if (target === 'browser') void shell.openExternal(url)
    if (target !== 'app') return { action: 'deny' }
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        webPreferences: {
          preload: undefined,
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
        },
      },
    }
  })
  appView.webContents.on('did-create-window', (childWindow) => {
    childWindow.webContents.setWindowOpenHandler(({ url }) => {
      const target = policy.windowOpenTarget(url, APP_ORIGIN)
      if (target === 'composer') handleMailtoUrl(url)
      else if (target === 'browser') void shell.openExternal(url)
      return { action: 'deny' }
    })
    childWindow.webContents.on('will-navigate', (event, url) => {
      const target = policy.windowOpenTarget(url, APP_ORIGIN)
      if (target === 'app') return
      event.preventDefault()
      if (target === 'composer') handleMailtoUrl(url)
      else if (target === 'browser') void shell.openExternal(url)
    })
  })

  // The main window stays on Cookie, except for Auth0 loginWithRedirect.
  // Other sites open in the default browser, matching child windows; mailto
  // still opens the composer.
  const guardMainFrameNavigation = (event, url) => {
    // Mailto stays on will-frame-navigate, which already opens the composer
    // for a main-frame or subframe link.
    if (policy.isMailtoUrl(url)) return
    const currentUrl =
      appView && !appView.webContents.isDestroyed() ? appView.webContents.getURL() : ''
    const target = policy.mainNavigationTarget(url, APP_ORIGIN, currentUrl)
    if (target === 'app' || target === 'identity') return
    event.preventDefault()
    if (target === 'browser') void shell.openExternal(url)
  }
  appView.webContents.on('will-navigate', (event) => {
    guardMainFrameNavigation(event, event.url)
  })
  appView.webContents.on('will-redirect', (event) => {
    if (event.isMainFrame) guardMainFrameNavigation(event, event.url)
  })

  // A mailto link that navigates instead of opening a window (a link without
  // target, or a page setting location.href) opens the composer too.
  appView.webContents.on('will-frame-navigate', (event) => {
    if (!policy.isMailtoUrl(event.url)) return
    event.preventDefault()
    handleMailtoUrl(event.url)
  })

  appView.webContents
    .loadURL(APP_URL)
    .catch((error) => console.error('Failed to load Cookie:', error))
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
  // macOS delivers a mailto: link as an Apple Event, often before the app is
  // ready; listen now so a cold start does not miss it.
  app.on('open-url', (event, url) => {
    event.preventDefault()
    handleMailtoUrl(url)
  })
  app.on('second-instance', (_event, argv) => {
    const mailto = policy.mailtoFromArgv(argv)
    if (mailto) handleMailtoUrl(mailto)
    else showMainWindow()
  })
  app.on('activate', showMainWindow)
  app.on('before-quit', () => {
    quitting = true
    settlePendingQuickAdds('Cookie is quitting.')
    if (menuBarWindow && !menuBarWindow.isDestroyed()) menuBarWindow.destroy()
    if (tray && !tray.isDestroyed()) tray.destroy()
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
  ipcMain.on('cookie:set-next-event', (event, report) => {
    if (!isFromApp(event)) return
    nextEvent = policy.nextEventSummary(report)
    updateMenuBar()
  })
  ipcMain.on('cookie:quick-add-result', (event, result) => {
    if (!isFromApp(event)) return
    const requestId = typeof result?.requestId === 'string' ? result.requestId : ''
    const entry = pendingQuickAdds.get(requestId)
    if (!entry) return
    clearTimeout(entry.timer)
    pendingQuickAdds.delete(requestId)
    entry.resolve({
      ok: result.ok === true,
      id: typeof result.id === 'string' ? result.id : '',
      title: typeof result.title === 'string' ? result.title : '',
      path: policy.isAppRelativePath(result.path) ? result.path : '',
      error: typeof result.error === 'string' ? result.error : '',
    })
  })
  ipcMain.handle('cookie:menubar-quick-add', handleMenuBarQuickAdd)
  ipcMain.on('cookie:menubar-open-path', (event, targetPath) => {
    if (isFromMenuBar(event)) sendOpenPath(targetPath)
  })
  ipcMain.on('cookie:menubar-open-app', (event) => {
    if (!isFromMenuBar(event)) return
    hideMenuBarPopover()
    showMainWindow()
  })
  ipcMain.on('cookie:menubar-hide', (event) => {
    if (isFromMenuBar(event)) hideMenuBarPopover()
  })
  ipcMain.on('cookie:menubar-quit', (event) => {
    if (isFromMenuBar(event)) app.quit()
  })
  ipcMain.on('cookie:set-chrome', (event, report) => {
    const colors = isFromApp(event) && policy.chromeColors(report)
    if (!colors) return
    chrome = colors
    paintTitleBar()
    if (menuBarWindow && !menuBarWindow.isDestroyed()) {
      menuBarWindow.setBackgroundColor(chrome.background)
    }
    sendMenuBarState()
  })

  void app.whenReady().then(() => {
    // Electron grants every permission by default; restrict grants to an
    // explicit allowlist on Cookie's own origin.
    session.defaultSession.setPermissionRequestHandler(
      (webContents, permission, callback, details) =>
        callback(policy.isAllowedPermission(permission, details.requestingUrl, APP_ORIGIN)),
    )
    session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) =>
      policy.isAllowedPermission(permission, requestingOrigin, APP_ORIGIN),
    )
    updater = createUpdater({
      app,
      dialog,
      shell,
      onStateChange: buildAppMenu,
    })
    buildAppMenu()
    createMainWindow()
    createTray()
    const startupMailto = policy.mailtoFromArgv(process.argv)
    if (startupMailto) handleMailtoUrl(startupMailto)
    updater.startPeriodicChecks()
  })
}
