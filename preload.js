// Electron ships no Web Badging API, so Cookie's own navigator.setAppBadge
// calls would be no-ops here. Supply the two methods and route them to the
// Dock; the web app needs no desktop-specific code.
const { contextBridge, ipcRenderer } = require('electron')

// mailto links and notification actions can arrive before the page has
// registered its handlers; hold them until it does.
let openMailtoHandler = null
const pendingOpenMailto = []
ipcRenderer.on('cookie:open-mailto', (_event, href) => {
  if (typeof href !== 'string' || !href) return
  if (openMailtoHandler) openMailtoHandler(href)
  else pendingOpenMailto.push(href)
})

let notificationActionHandler = null
const pendingNotificationActions = []
ipcRenderer.on('cookie:notification-action', (_event, payload) => {
  if (!payload || typeof payload.action !== 'string' || typeof payload.messageId !== 'string') {
    return
  }
  const next = { action: payload.action, messageId: payload.messageId }
  if (notificationActionHandler) notificationActionHandler(next)
  else pendingNotificationActions.push(next)
})

let quickAddHandler = null
const pendingQuickAdds = []
ipcRenderer.on('cookie:quick-add', (_event, payload) => {
  if (!payload || typeof payload.requestId !== 'string') return
  const next = {
    requestId: payload.requestId,
    kind: payload.kind,
    title: payload.title,
    body: payload.body,
    dueToday: payload.dueToday === true,
  }
  if (quickAddHandler) quickAddHandler(next)
  else pendingQuickAdds.push(next)
})

let openPathHandler = null
const pendingOpenPaths = []
ipcRenderer.on('cookie:open-path', (_event, targetPath) => {
  if (typeof targetPath !== 'string' || !targetPath) return
  if (openPathHandler) openPathHandler(targetPath)
  else pendingOpenPaths.push(targetPath)
})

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
  onOpenMailto: (handler) => {
    if (typeof handler !== 'function') return
    openMailtoHandler = handler
    for (const href of pendingOpenMailto.splice(0)) handler(href)
  },
  // Cookie registers this so a click or Done / Snooze / Reply button on a
  // native notification acts on that email in the SPA.
  onNotificationAction: (handler) => {
    if (typeof handler !== 'function') return
    notificationActionHandler = handler
    for (const payload of pendingNotificationActions.splice(0)) handler(payload)
  },
  // Cookie registers this to handle quick-add task/note submissions from the
  // macOS menu bar popover and responds via sendQuickAddResult.
  onQuickAdd: (handler) => {
    if (typeof handler !== 'function') return
    quickAddHandler = handler
    for (const payload of pendingQuickAdds.splice(0)) handler(payload)
  },
  sendQuickAddResult: (result) =>
    ipcRenderer.send('cookie:quick-add-result', result && typeof result === 'object' ? result : {}),
  // Cookie registers this so clicking a summary item or created task/note in
  // the menu bar popover navigates inside the SPA.
  onOpenPath: (handler) => {
    if (typeof handler !== 'function') return
    openPathHandler = handler
    for (const targetPath of pendingOpenPaths.splice(0)) handler(targetPath)
  },
  isWindowVisible: () => windowVisible,
  onWindowVisibilityChange: (handler) => {
    if (typeof handler !== 'function') return () => {}
    windowVisibilityListeners.add(handler)
    return () => windowVisibilityListeners.delete(handler)
  },
})

// Use Cookie's own router links so switching views keeps the page loaded
// and runs the same navigation guards as a click in the menu bar.
ipcRenderer.on('cookie:switch-view', (_event, path) => {
  const link =
    document.querySelector(`.app-header nav a[href="${path}"]`) ||
    document.querySelector(`a.app-switcher-menu-item[href="${path}"]`)
  link?.click()
})

// Open Settings via Cookie's own profile menu so navigation stays in the SPA
// and runs the same router guards as a click.
ipcRenderer.on('cookie:open-settings', () => {
  if (location.pathname.startsWith('/settings')) return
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
