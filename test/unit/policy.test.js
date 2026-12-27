const { test } = require('node:test')
const assert = require('node:assert/strict')
const {
  isAppUrl,
  viewShortcut,
  commandHeld,
  shortcutHintsCss,
  badgeCount,
  browserUserAgent,
  windowOpenTarget,
  newMailCount,
  newMailNotification,
  mailSummary,
  titleBarHeight,
  DEFAULT_CHROME,
  chromeColors,
} = require('../../lib/policy')

const ORIGIN = 'https://mail.example.com'

test('isAppUrl accepts only the app origin', () => {
  assert.equal(isAppUrl('https://mail.example.com/inbox?x=1#y', ORIGIN), true)
  assert.equal(isAppUrl('http://mail.example.com/', ORIGIN), false)
  assert.equal(isAppUrl('https://mail.example.com:8443/', ORIGIN), false)
  assert.equal(isAppUrl('https://mail.example.com.evil.test/', ORIGIN), false)
  assert.equal(isAppUrl('https://evil.test/?https://mail.example.com', ORIGIN), false)
})

test('isAppUrl rejects values that are not URLs', () => {
  for (const value of ['', 'not a url', undefined, null]) {
    assert.equal(isAppUrl(value, ORIGIN), false)
  }
})

test('Command-1 through Command-5 switch Cookie views', () => {
  const paths = ['/inbox', '/tasks', '/calendar', '/documents', '/automations']
  for (const [index, path] of paths.entries()) {
    assert.equal(viewShortcut({ type: 'keyDown', meta: true, key: String(index + 1) }), path)
  }
})

test('view shortcuts ignore other keys, modifiers, composition and repeated input', () => {
  const commandOne = { type: 'keyDown', meta: true, key: '1' }
  for (const change of [
    { key: '0' },
    { key: '6' },
    { key: 'w' },
    { meta: false },
    { control: true },
    { shift: true },
    { alt: true },
    { type: 'keyUp' },
    { isComposing: true },
    { isAutoRepeat: true },
  ]) {
    assert.equal(viewShortcut({ ...commandOne, ...change }), null)
  }
})

test('commandHeld follows Command going down and up', () => {
  assert.equal(commandHeld({ type: 'keyDown', key: 'Meta', meta: true }), true)
  assert.equal(commandHeld({ type: 'keyUp', key: 'Meta', meta: false }), false)
})

test('commandHeld treats a key without Command as Command released', () => {
  assert.equal(commandHeld({ type: 'keyDown', key: 'a', meta: false }), false)
  assert.equal(commandHeld({ type: 'keyDown', key: '2', meta: true }), null)
  assert.equal(commandHeld({ type: 'keyUp', key: 'a', meta: false }), null)
  assert.equal(commandHeld({ type: 'mouseDown' }), null)
})

test('shortcutHintsCss numbers each app as its shortcut does', () => {
  const css = shortcutHintsCss()
  for (const [index, path] of [
    '/inbox',
    '/tasks',
    '/calendar',
    '/documents',
    '/automations',
  ].entries()) {
    assert.ok(css.includes(`[href="${path}"]::after { content: "⌘${index + 1}"; }`), path)
    assert.equal(viewShortcut({ type: 'keyDown', meta: true, key: String(index + 1) }), path)
  }
  assert.match(
    css,
    /html\[data-cookie-command-held\] a\.app-switcher-menu-item::after \{ opacity: 1; \}/,
  )
  assert.ok(css.includes('.app-switcher-menu { width: max-content; min-width: 164px; }'))
  assert.ok(css.includes('a.app-switcher-menu-item .material-symbols-outlined { flex-shrink: 0; }'))
})

test('badgeCount keeps positive whole counts', () => {
  assert.equal(badgeCount(3), 3)
  assert.equal(badgeCount(4.9), 4)
})

test('badgeCount clears the badge for anything else', () => {
  for (const value of [0, -2, NaN, Infinity, '5', undefined, null]) {
    assert.equal(badgeCount(value), 0)
  }
})

test('browserUserAgent strips the app and Electron tokens', () => {
  const electron =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Cookie/0.1.0 Chrome/150.0.0.0 Electron/45.7.0 Safari/537.36'
  assert.equal(
    browserUserAgent(electron),
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36',
  )
})

test('browserUserAgent leaves a plain Chrome user agent alone', () => {
  const chrome =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36'
  assert.equal(browserUserAgent(chrome), chrome)
})

test('windowOpenTarget keeps blank and same-origin windows in the app', () => {
  assert.equal(windowOpenTarget('about:blank', ORIGIN), 'app')
  assert.equal(windowOpenTarget('https://mail.example.com/tasks/4', ORIGIN), 'app')
})

test('windowOpenTarget sends other web and mail links to the browser', () => {
  assert.equal(windowOpenTarget('https://example.org/page', ORIGIN), 'browser')
  assert.equal(windowOpenTarget('HTTP://example.org/', ORIGIN), 'browser')
  assert.equal(windowOpenTarget('mailto:someone@example.org', ORIGIN), 'browser')
})

test('windowOpenTarget drops schemes that could run code or read files', () => {
  for (const url of [
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/html,x',
    'smb://host/share',
  ]) {
    assert.equal(windowOpenTarget(url, ORIGIN), 'nowhere')
  }
})

test('newMailCount reports how far the unread count rose in the background', () => {
  assert.equal(newMailCount(2, 3, false), 1)
  assert.equal(newMailCount(0, 4, false), 4)
})

test('newMailCount ignores the first count after a page load', () => {
  assert.equal(newMailCount(null, 12, false), 0)
})

test('newMailCount ignores counts that fall or hold', () => {
  assert.equal(newMailCount(5, 2, false), 0)
  assert.equal(newMailCount(5, 5, false), 0)
})

test('newMailCount ignores a rise while the user is in the app', () => {
  assert.equal(newMailCount(2, 3, true), 0)
})

test('newMailNotification words one and several emails differently', () => {
  assert.deepEqual(newMailNotification(1, 6), {
    title: 'New email',
    body: '6 unread in your inbox',
  })
  assert.deepEqual(newMailNotification(3, 8), {
    title: '3 new emails',
    body: '8 unread in your inbox',
  })
})

test('titleBarHeight draws a title bar only on a windowed Mac', () => {
  assert.equal(titleBarHeight('darwin', false), 28)
  assert.equal(titleBarHeight('darwin', true), 0)
  assert.equal(titleBarHeight('linux', false), 0)
  assert.equal(titleBarHeight('win32', false), 0)
})

test('chromeColors accepts the colours a page computes', () => {
  const dark = { background: 'rgb(8, 9, 10)', color: 'rgba(247, 248, 248, 0.9)' }
  assert.deepEqual(chromeColors(dark), dark)
  assert.deepEqual(chromeColors(DEFAULT_CHROME), DEFAULT_CHROME)
  assert.deepEqual(chromeColors({ ...dark, extra: 'dropped' }), dark)
})

test('chromeColors rejects anything that is not two plain colours', () => {
  for (const report of [
    undefined,
    null,
    'rgb(0, 0, 0)',
    {},
    { background: '#fff' },
    { background: '#fff', color: 7 },
    { background: 'url(https://evil.test/x.png)', color: '#000' },
    { background: '#fff; position: fixed', color: '#000' },
    { background: 'red', color: '#000' },
  ]) {
    assert.equal(chromeColors(report), null)
  }
})

test('newMailNotification shows the subject and preview of the mail that arrived', () => {
  const mail = { id: 'm1', subject: 'Lunch on Friday?', preview: 'Are you free at noon' }
  assert.deepEqual(newMailNotification(1, 6, mail), {
    title: 'Lunch on Friday?',
    body: 'Are you free at noon',
  })
  assert.deepEqual(newMailNotification(3, 8, mail), {
    title: 'Lunch on Friday?',
    body: 'Are you free at noon',
  })
})

test('newMailNotification fills in for a missing subject or preview', () => {
  assert.deepEqual(newMailNotification(1, 6, { id: 'm1', subject: '', preview: '' }), {
    title: '(No subject)',
    body: '6 unread in your inbox',
  })
})

test('mailSummary keeps only tidy text of a reasonable length', () => {
  assert.deepEqual(mailSummary({ id: 'm1', subject: '  Hello\n there ', preview: 'Hi', x: 1 }), {
    id: 'm1',
    subject: 'Hello there',
    preview: 'Hi',
  })
  const long = mailSummary({ id: 'm1', subject: 'a'.repeat(900), preview: 'b'.repeat(900) })
  assert.equal(long.subject.length, 200)
  assert.equal(long.preview.length, 500)
  assert.deepEqual(mailSummary({ id: 'm1', subject: 7 }), { id: 'm1', subject: '', preview: '' })
})

test('mailSummary is null when the page reports no mail', () => {
  for (const report of [undefined, null, {}, { subject: 'No id' }, { id: 7 }, 'm1']) {
    assert.equal(mailSummary(report), null)
  }
})
