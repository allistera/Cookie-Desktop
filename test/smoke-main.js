// Runs the real main process against a local page and checks the behaviour
// the wrapper exists for. Started by scripts/smoke.mjs.
const { app, BaseWindow, Menu, Notification, shell, webContents } = require('electron')
const assert = require('node:assert/strict')

const badges = []
const opened = []
const notified = []
let defaultMailApp = false
app.setBadgeCount = (count) => (badges.push(count), true)
if (app.dock) app.dock.setBadge = (text) => badges.push(Number(text) || 0)
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })
app.isDefaultProtocolClient = (protocol) => protocol === 'mailto' && defaultMailApp
app.setAsDefaultProtocolClient = (protocol) => {
  if (protocol !== 'mailto') return false
  defaultMailApp = true
  return true
}
shell.openExternal = async (url) => void opened.push(url)
Notification.isSupported = () => true
Notification.prototype.show = function show() {
  notified.push({
    title: this.title,
    body: this.body,
    actions: this.actions,
    instance: this,
  })
}

require('../main.js')
if (process.platform === 'darwin') {
  app.emit('open-url', { preventDefault() {} }, 'mailto:startup@example.org?subject=Before%20load')
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(check, label) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return
    await sleep(50)
  }
  throw new Error(`Timed out waiting for ${label}`)
}

app.whenReady().then(async () => {
  try {
    await until(() => BaseWindow.getAllWindows().length === 1, 'the main window')
    const [win] = BaseWindow.getAllWindows()
    const pageAt = (pattern) =>
      webContents.getAllWebContents().find((c) => pattern.test(c.getURL()))
    await until(() => pageAt(/^http:/) && pageAt(/titlebar\.html$/), 'both pages')
    const page = pageAt(/^http:/)
    const run = (code) => page.executeJavaScript(code, true)
    const titleBar = (code) => pageAt(/titlebar\.html$/).executeJavaScript(code, true)

    // The title bar wears the page's colours, shows no name, and follows a theme change.
    const painted = () =>
      titleBar('document.body.style.background + " " + document.body.style.color')
    await until(
      async () => (await painted()) === 'rgb(249, 248, 249) rgb(40, 42, 48)',
      'the title bar',
    )
    await until(() => win.getTitle() === 'stand-in', 'the window title')
    assert.equal(await titleBar('document.body.textContent.trim()'), '')
    await run("document.documentElement.dataset.theme = 'dark'")
    await until(
      async () => (await painted()) === 'rgb(8, 9, 10) rgb(247, 248, 248)',
      'the dark title bar',
    )
    // A fade on <html> itself is followed to the colour it settles on.
    await run(`
      document.body.style.background = 'transparent'
      document.documentElement.style.transition = 'background-color 100ms'
      document.documentElement.style.backgroundColor = 'rgb(1, 2, 3)'
    `)
    await until(
      async () => (await painted()) === 'rgb(1, 2, 3) rgb(247, 248, 248)',
      'the title bar after a fade on <html>',
    ).catch(async (error) => {
      console.error('smoke diagnostic:', {
        painted: await painted(),
        htmlBg: await run('getComputedStyle(document.documentElement).backgroundColor'),
        bodyBg: await run('getComputedStyle(document.body).backgroundColor'),
        visibility: await run('document.visibilityState'),
      })
      throw error
    })

    await until(() => badges.at(-1) === 3, 'the page to set the badge to 3')
    await run('navigator.clearAppBadge()')
    await until(() => badges.at(-1) === 0, 'the badge to clear')

    assert.doesNotMatch(await run('navigator.userAgent'), /Electron|Cookie/)

    // Holding Command shows each app's shortcut beside it; letting go hides it.
    page.focus()
    const hint = () =>
      run(`(() => {
        const style = getComputedStyle(document.querySelector('.app-switcher-menu-item'), '::after')
        return style.content + ' ' + style.opacity
      })()`)
    await until(async () => (await hint()) === '"⌘3" 0', 'the hidden shortcut hint')
    page.sendInputEvent({ type: 'keyDown', keyCode: 'Meta', modifiers: ['meta'] })
    await until(async () => (await hint()) === '"⌘3" 1', 'the hint while Command is held')
    page.sendInputEvent({ type: 'keyUp', keyCode: 'Meta' })
    await until(async () => (await hint()) === '"⌘3" 0', 'the hint after Command is let go')

    // The shortcut activates the switcher's in-page navigation.
    for (const type of ['keyDown', 'keyUp']) {
      page.sendInputEvent({ type, keyCode: '3', modifiers: ['meta'] })
    }
    await until(() => new URL(page.getURL()).pathname === '/calendar', 'Cmd+3 to open Calendar')
    assert.equal(await run('document.documentElement.dataset.theme'), 'dark')

    // Menu Bar Settings opens Cookie's Settings view without reloading.
    if (process.platform === 'darwin') {
      const appSubmenu = () => Menu.getApplicationMenu()?.items[0]?.submenu?.items ?? []
      const settingsItem = appSubmenu().find((item) => item.label === 'Settings…')
      assert.ok(settingsItem, 'Settings… item should exist in the app menu')
      assert.equal(settingsItem.accelerator, 'Command+,')
      settingsItem.click()

      const defaultMailItem = () =>
        appSubmenu().find((item) => item.label.includes('Default Mail App'))
      assert.equal(defaultMailItem()?.label, 'Set Cookie as Default Mail App…')
      assert.equal(defaultMailItem()?.enabled, true)
      defaultMailItem().click()
      await until(() => defaultMailApp, 'Cookie to be set as the default mail app')
      await until(
        () => defaultMailItem()?.label === 'Cookie Is the Default Mail App',
        'the menu to show Cookie as the default mail app',
      )
      assert.equal(defaultMailItem()?.enabled, false)
    } else {
      page.send('cookie:open-settings')
    }
    await until(
      () => new URL(page.getURL()).pathname === '/settings/account',
      'Settings menu item to open Settings',
    )
    assert.equal(await run('document.documentElement.dataset.theme'), 'dark')

    await run("window.open('https://example.com/', '_blank', 'noopener')")
    await until(() => opened.includes('https://example.com/'), 'the external link hand-off')
    assert.equal(BaseWindow.getAllWindows().length, 1)

    // mailto: links reach the composer instead of another mail client,
    // whether the page opened a window, navigated, or the OS delivered one.
    if (process.platform === 'darwin') {
      await until(
        async () =>
          (await run('window.__lastMailto')) === 'mailto:startup@example.org?subject=Before%20load',
        'a mailto link delivered before the page loaded',
      )
    }
    await run("window.open('mailto:compose@example.org?subject=Hi', '_blank')")
    await until(
      async () => (await run('window.__lastMailto')) === 'mailto:compose@example.org?subject=Hi',
      'a window.open mailto link to open the composer',
    )
    assert.equal(BaseWindow.getAllWindows().length, 1)
    await run("document.getElementById('mailto-link').click()")
    await until(
      async () => (await run('window.__lastMailto')) === 'mailto:link@example.org?subject=Hello',
      'a mailto link click to open the composer',
    )
    if (process.platform === 'darwin') {
      app.emit(
        'open-url',
        { preventDefault() {} },
        'mailto:os@example.org?cc=other@example.org&subject=From%20the%20OS&body=Hello%0AWorld',
      )
      await until(
        async () =>
          (await run('window.__lastMailto')) ===
          'mailto:os@example.org?cc=other@example.org&subject=From%20the%20OS&body=Hello%0AWorld',
        'an OS mailto link to open the composer',
      )
    }
    assert.equal(
      opened.some((url) => url.startsWith('mailto:')),
      false,
    )

    win.close()
    await sleep(300)
    assert.equal(win.isDestroyed(), false, 'closing must not destroy the window')
    assert.equal(win.isVisible(), false, 'closing must hide the window')

    // The page keeps working while hidden.
    assert.equal(await run('document.visibilityState'), 'visible')
    await run('navigator.setAppBadge(7)')
    await until(() => badges.at(-1) === 7, 'a badge update while hidden')

    // The page's first count and the fall to zero were not news; this rise is.
    assert.deepEqual(
      notified.map(({ title, body }) => ({ title, body })),
      [{ title: '7 new emails', body: '7 unread in your inbox' }],
    )

    // Told which mail arrived, the next notification shows it with Done, Snooze and Reply actions.
    await run(
      "window.__cookieDesktop.setLatestMail({ id: 'm1', subject: 'Lunch?', preview: 'Free at noon' })",
    )
    await run('navigator.setAppBadge(8)')
    await until(() => notified.length === 2, 'the notification for a named mail')
    assert.equal(notified[1].title, 'Lunch?')
    assert.equal(notified[1].body, 'Free at noon')
    assert.deepEqual(notified[1].actions, [
      { type: 'button', text: 'Done' },
      { type: 'button', text: 'Snooze' },
      { type: 'button', text: 'Reply' },
    ])

    // Done and Snooze deliver the action to the page without showing the hidden window;
    // Reply brings the window forward and delivers the action.
    notified[1].instance.emit('action', {}, 0)
    await until(
      async () => (await run('window.__notificationActions.length')) === 1,
      'the Done notification action',
    )
    assert.deepEqual(await run('window.__notificationActions[0]'), {
      action: 'done',
      messageId: 'm1',
    })
    assert.equal(win.isVisible(), false, 'Done must not steal focus')

    notified[1].instance.emit('action', {}, 1)
    await until(
      async () => (await run('window.__notificationActions.length')) === 2,
      'the Snooze notification action',
    )
    assert.deepEqual(await run('window.__notificationActions[1]'), {
      action: 'snooze',
      messageId: 'm1',
    })
    assert.equal(win.isVisible(), false, 'Snooze must not steal focus')

    notified[1].instance.emit('action', {}, 2)
    await until(
      async () => (await run('window.__notificationActions.length')) === 3,
      'the Reply notification action',
    )
    assert.deepEqual(await run('window.__notificationActions[2]'), {
      action: 'reply',
      messageId: 'm1',
    })
    await until(() => win.isVisible(), 'Reply to reopen the window')

    // Hide again so the next badge rise is announced as backgrounded mail.
    win.close()
    await sleep(300)

    // The same mail is not announced as new a second time.
    await run('navigator.setAppBadge(9)')
    await until(() => notified.length === 3, 'the notification for an unnamed mail')
    assert.equal(notified[2].title, 'New email')
    assert.equal(notified[2].body, '9 unread in your inbox')

    // A reload reports the page's whole count again. It is higher than the
    // last count here, and still must not be taken for new mail.
    await run('navigator.setAppBadge(1)')
    await until(() => badges.at(-1) === 1, 'the badge to fall')
    page.reload()
    await until(() => badges.at(-1) === 3, 'the reloaded page to set the badge')
    assert.equal(notified.length, 3)

    app.emit('activate')
    await until(() => win.isVisible(), 'the window to reopen')

    console.log('SMOKE PASS')
    app.exit(0)
  } catch (error) {
    console.error('SMOKE FAIL', error)
    app.exit(1)
  }
})
