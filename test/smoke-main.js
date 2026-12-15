// Runs the real main process against a local page and checks the behaviour
// the wrapper exists for. Started by scripts/smoke.mjs.
const { app, BrowserWindow, shell } = require('electron')
const assert = require('node:assert/strict')

const badges = []
const opened = []
app.setBadgeCount = (count) => (badges.push(count), true)
if (app.dock) app.dock.setBadge = (text) => badges.push(Number(text) || 0)
shell.openExternal = async (url) => void opened.push(url)

require('../main.js')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(check, label) {
  for (let i = 0; i < 100; i++) {
    if (check()) return
    await sleep(50)
  }
  throw new Error(`Timed out waiting for ${label}`)
}

app.whenReady().then(async () => {
  try {
    await until(() => BrowserWindow.getAllWindows().length === 1, 'the main window')
    const [win] = BrowserWindow.getAllWindows()
    const run = (code) => win.webContents.executeJavaScript(code, true)

    await until(() => badges.at(-1) === 3, 'the page to set the badge to 3')
    await run('navigator.clearAppBadge()')
    await until(() => badges.at(-1) === 0, 'the badge to clear')

    assert.doesNotMatch(await run('navigator.userAgent'), /Electron|Cookie/)

    await run("window.open('https://example.com/', '_blank', 'noopener')")
    await until(() => opened.includes('https://example.com/'), 'the external link hand-off')
    assert.equal(BrowserWindow.getAllWindows().length, 1)

    win.close()
    await sleep(300)
    assert.equal(win.isDestroyed(), false, 'closing must not destroy the window')
    assert.equal(win.isVisible(), false, 'closing must hide the window')

    // The page keeps working while hidden.
    assert.equal(await run('document.visibilityState'), 'visible')
    await run('navigator.setAppBadge(7)')
    await until(() => badges.at(-1) === 7, 'a badge update while hidden')

    app.emit('activate')
    await until(() => win.isVisible(), 'the window to reopen')

    console.log('SMOKE PASS')
    app.exit(0)
  } catch (error) {
    console.error('SMOKE FAIL', error)
    app.exit(1)
  }
})
