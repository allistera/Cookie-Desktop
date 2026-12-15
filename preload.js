// Electron ships no Web Badging API, so Cookie's own navigator.setAppBadge
// calls would be no-ops here. Supply the two methods and route them to the
// Dock; the web app needs no desktop-specific code.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('__cookieDesktop', {
  setBadge: (count) => ipcRenderer.send('cookie:set-badge', Number(count) || 0),
})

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
