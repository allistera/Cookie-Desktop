// Electron ships no Web Badging API, so Cookie's own navigator.setAppBadge
// calls would be no-ops here. Supply the two methods and route them to the
// Dock; the web app needs no desktop-specific code.
const { contextBridge, ipcRenderer } = require('electron')

// Events from the main process (mailto links, notification actions, quick-add
// submissions, SPA route opens) can arrive before the page registers its
// handler; buffer them until it does.
function createBufferedChannel(channel, normalize) {
  let handler = null
  const pending = []
  const dispatch = (value) => {
    const normalized = normalize(value)
    if (normalized === null) return false
    if (handler) handler(normalized)
    else pending.push(normalized)
    return true
  }
  ipcRenderer.on(channel, (_event, value) => dispatch(value))
  return {
    on: (nextHandler) => {
      if (typeof nextHandler !== 'function') return
      handler = nextHandler
      for (const value of pending.splice(0)) nextHandler(value)
    },
    hasHandler: () => handler !== null,
    dispatch,
  }
}

const openMailtoChannel = createBufferedChannel('cookie:open-mailto', (href) =>
  typeof href === 'string' && href ? href : null,
)
const notificationActionChannel = createBufferedChannel('cookie:notification-action', (payload) =>
  payload && typeof payload.action === 'string' && typeof payload.messageId === 'string'
    ? { action: payload.action, messageId: payload.messageId }
    : null,
)
const quickAddChannel = createBufferedChannel('cookie:quick-add', (payload) =>
  payload && typeof payload.requestId === 'string'
    ? {
        requestId: payload.requestId,
        kind: payload.kind,
        title: payload.title,
        body: payload.body,
        dueToday: payload.dueToday === true,
        expiresAt: Number.isFinite(payload.expiresAt) ? payload.expiresAt : null,
      }
    : null,
)
const openPathChannel = createBufferedChannel('cookie:open-path', (targetPath) =>
  typeof targetPath === 'string' && targetPath ? targetPath : null,
)

let windowVisible = true
const windowVisibilityListeners = new Set()
ipcRenderer.on('cookie:window-visibility', (_event, visible) => {
  const next = Boolean(visible)
  if (next === windowVisible) return
  windowVisible = next
  for (const listener of windowVisibilityListeners) listener(next)
})

contextBridge.exposeInMainWorld('__cookieDesktop', {
  setBadge: (count) => ipcRenderer.send('cookie:set-badge', Number(count) || 0),
  // Cookie calls this with its newest unread mail ({ id, subject, preview },
  // or null) before the badge count that includes it, so a new-mail
  // notification can say what arrived.
  setLatestMail: (mail) =>
    ipcRenderer.send(
      'cookie:set-latest-mail',
      mail ? { id: mail.id, subject: mail.subject, preview: mail.preview } : null,
    ),
  // Cookie calls this with today's next upcoming calendar event
  // ({ id, title, date, start }, or null) for the macOS menu bar item.
  setNextEvent: (event) =>
    ipcRenderer.send(
      'cookie:set-next-event',
      event ? { id: event.id, title: event.title, date: event.date, start: event.start } : null,
    ),
  // Cookie registers this so an OS-level or in-app mailto: link can open its
  // composer. Anything that arrived first is handed over now.
  onOpenMailto: openMailtoChannel.on,
  // Cookie registers this so a click or Done / Snooze / Reply button on a
  // native notification acts on that email in the SPA.
  onNotificationAction: notificationActionChannel.on,
  // Cookie registers this to handle quick-add task/note submissions from the
  // macOS menu bar popover and responds via sendQuickAddResult. Expired
  // buffered submissions are dropped so timed-out requests never replay late.
  onQuickAdd: (handler) => {
    if (typeof handler !== 'function') return
    quickAddChannel.on((payload) => {
      if (payload.expiresAt !== null && Date.now() > payload.expiresAt) return
      handler(payload)
    })
  },
  sendQuickAddResult: (result) =>
    ipcRenderer.send('cookie:quick-add-result', result && typeof result === 'object' ? result : {}),
  // Cookie registers this so clicking a summary item or created task/note in
  // the menu bar popover navigates inside the SPA.
  onOpenPath: openPathChannel.on,
  isWindowVisible: () => windowVisible,
  onWindowVisibilityChange: (handler) => {
    if (typeof handler !== 'function') return () => {}
    windowVisibilityListeners.add(handler)
    return () => windowVisibilityListeners.delete(handler)
  },
})

// Route Cmd+1..5 through Cookie's SPA router bridge when available so switching
// views works regardless of header DOM layout; fall back to clicking the link
// for older Cookie builds that have not registered onOpenPath.
ipcRenderer.on('cookie:switch-view', (_event, path) => {
  if (typeof path === 'string' && path && openPathChannel.hasHandler()) {
    openPathChannel.dispatch(path)
    return
  }
  const link =
    document.querySelector(`.app-header nav a[href="${path}"]`) ||
    document.querySelector(`a.app-switcher-menu-item[href="${path}"]`)
  link?.click()
})

// Open Settings via Cookie's SPA router bridge when available, falling back to
// clicking the profile menu item for older builds without onOpenPath.
ipcRenderer.on('cookie:open-settings', () => {
  if (location.pathname.startsWith('/settings')) return
  if (openPathChannel.hasHandler()) {
    openPathChannel.dispatch('/settings/account')
    return
  }
  const settingsButton = () => document.querySelector('.profile-dropdown .dropdown-menu-btn')
  const existing = settingsButton()
  if (existing) {
    existing.click()
    return
  }
  const trigger = document.querySelector('.profile-trigger')
  if (!trigger) return
  trigger.click()
  setTimeout(() => settingsButton()?.click(), 0)
})

// While Command is held, the app switcher shows each app's Command-number;
// the styles that do it come from the main process.
ipcRenderer.on('cookie:command-held', (_event, held) => {
  document.documentElement.toggleAttribute('data-cookie-command-held', held === true)
})

// The window draws its own title bar and paints it like the page, so tell it
// what the page looks like: now, and whenever the theme changes.
let lastChromeKey = ''
function reportChrome() {
  if (!document.body) return
  const opaque = (color) => !/^rgba\(.*,\s*0\)$|^transparent$/.test(color)
  const body = getComputedStyle(document.body)
  const background = [body, getComputedStyle(document.documentElement)]
    .map((style) => style.backgroundColor)
    .find(opaque)
  if (!background) return
  const color = body.color
  const key = `${background}|${color}`
  if (key === lastChromeKey) return
  lastChromeKey = key
  ipcRenderer.send('cookie:set-chrome', { background, color })
}

window.addEventListener('DOMContentLoaded', () => {
  reportChrome()
  const themed = { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] }
  const observer = new MutationObserver(reportChrome)
  observer.observe(document.documentElement, themed)
  observer.observe(document.body, themed)
  // The page fades between themes; the colour to match is where it settles.
  // Listen on <html>: its own transitions never pass through <body>.
  document.documentElement.addEventListener('transitionend', (event) => {
    if (
      (event.target === document.body || event.target === document.documentElement) &&
      (event.propertyName === 'background-color' || event.propertyName === 'color')
    ) {
      reportChrome()
    }
  })
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', reportChrome)
})
window.addEventListener('load', reportChrome)

contextBridge.executeInMainWorld({
  func: () => {
    const bridge = window.__cookieDesktop
    const define = (name, value) =>
      Object.defineProperty(Navigator.prototype, name, {
        value,
        configurable: true,
        writable: true,
      })
    define('setAppBadge', (count) => {
      // The spec treats a missing count as "flag only"; show it as one.
      bridge.setBadge(count === undefined ? 1 : count)
      return Promise.resolve()
    })
    define('clearAppBadge', () => {
      bridge.setBadge(0)
      return Promise.resolve()
    })
  },
})
