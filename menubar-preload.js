// Bridge for the macOS menu bar quick-add popover.
const { contextBridge, ipcRenderer } = require('electron')

let stateHandler = null
let latestState = null
ipcRenderer.on('cookie:menubar-state', (_event, state) => {
  latestState = state
  if (stateHandler) stateHandler(state)
})

let shownHandler = null
ipcRenderer.on('cookie:menubar-shown', () => {
  if (shownHandler) shownHandler()
})

contextBridge.exposeInMainWorld('__cookieMenuBar', {
  onState: (handler) => {
    if (typeof handler !== 'function') return
    stateHandler = handler
    if (latestState) handler(latestState)
  },
  onShown: (handler) => {
    if (typeof handler !== 'function') return
    shownHandler = handler
  },
  submitQuickAdd: (payload) => ipcRenderer.invoke('cookie:menubar-quick-add', payload),
  openPath: (targetPath) => ipcRenderer.send('cookie:menubar-open-path', targetPath),
  openApp: () => ipcRenderer.send('cookie:menubar-open-app'),
  hide: () => ipcRenderer.send('cookie:menubar-hide'),
  quit: () => ipcRenderer.send('cookie:menubar-quit'),
})
