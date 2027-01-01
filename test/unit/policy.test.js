const { test } = require('node:test')
const assert = require('node:assert/strict')
const {
  isAppUrl,
  viewShortcut,
  commandHeld,
  shortcutHintsCss,
  badgeCount,
  browserUserAgent,
  MAILTO_SCHEME,
  MAX_MAILTO_LENGTH,
  isMailtoUrl,
  mailtoFromArgv,
  defaultMailMenuLabel,
  windowOpenTarget,
  IDENTITY_PROVIDER_HOST,
  isIdentityProviderUrl,
  mainNavigationTarget,
  MAX_PENDING_QUEUE,
  enqueuePending,
  newMailCount,
  newMailNotification,
  notificationActionByIndex,
  notificationActionShouldFocus,
  mailSummary,
  nextEventSummary,
  menuBarTitle,
  menuBarTooltip,
  popoverBounds,
  quickAddInput,
  isAppRelativePath,
  titleBarHeight,
  DEFAULT_CHROME,
  chromeColors,
  isDarkColor,
  APP_BUNDLE_ID,
  isAllowedPermission,
  parseVersionParts,
  parseReleaseTag,
  parseBuildInfo,
  formatReleaseLabel,
  isNewerRelease,
  isTrustedDownloadUrl,
  selectUpdateAsset,
  releaseNotesUrl,
  appBundlePath,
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

test('Command-1 through Command-5 switch Cookie menu bar views', () => {
  const paths = ['/today', '/mail', '/plan', '/documents', '/automations']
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

test('shortcutHintsCss numbers each menu bar link as its shortcut does', () => {
  const css = shortcutHintsCss()
  for (const [index, path] of [
    '/today',
    '/mail',
    '/plan',
    '/documents',
    '/automations',
  ].entries()) {
    assert.ok(
      css.includes(`.app-header nav a[href="${path}"]::after { content: "⌘${index + 1}"; }`),
      path,
    )
    assert.equal(viewShortcut({ type: 'keyDown', meta: true, key: String(index + 1) }), path)
  }
  assert.match(css, /html\[data-cookie-command-held\] \.app-header nav a::after \{ opacity: 1; \}/)
  assert.ok(css.includes('.app-header nav a { position: relative; }'))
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

test('windowOpenTarget sends other web links to the browser', () => {
  assert.equal(windowOpenTarget('https://example.org/page', ORIGIN), 'browser')
  assert.equal(windowOpenTarget('HTTP://example.org/', ORIGIN), 'browser')
})

test('windowOpenTarget sends mailto links to the composer', () => {
  assert.equal(windowOpenTarget('mailto:someone@example.org', ORIGIN), 'composer')
  assert.equal(windowOpenTarget('MAILTO:someone@example.org?subject=Hi', ORIGIN), 'composer')
  assert.equal(
    windowOpenTarget(`mailto:${'a'.repeat(MAX_MAILTO_LENGTH)}@example.org`, ORIGIN),
    'nowhere',
  )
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

test('isIdentityProviderUrl accepts Auth0 HTTPS hosts only', () => {
  assert.equal(IDENTITY_PROVIDER_HOST, 'auth.infinitywave.online')
  assert.equal(
    isIdentityProviderUrl('https://auth.infinitywave.online/authorize?client_id=x'),
    true,
  )
  assert.equal(isIdentityProviderUrl('https://tenant.auth0.com/login'), true)
  assert.equal(isIdentityProviderUrl('https://tenant.us.auth0.com/u/login'), true)
  assert.equal(isIdentityProviderUrl('https://auth0.com/'), true)
  for (const url of [
    'http://auth.infinitywave.online/authorize',
    'https://auth.infinitywave.online.evil.test/',
    'https://evil-auth0.com/',
    'https://auth0.com.evil.test/',
    'https://mail.example.com/',
    'https://accounts.google.com/',
    'not a url',
    '',
    null,
  ]) {
    assert.equal(isIdentityProviderUrl(url), false)
  }
})

test('mainNavigationTarget keeps Cookie and Auth0 login in the main window', () => {
  assert.equal(mainNavigationTarget('https://mail.example.com/inbox', ORIGIN), 'app')
  assert.equal(mainNavigationTarget('about:blank', ORIGIN), 'app')
  assert.equal(
    mainNavigationTarget('https://auth.infinitywave.online/authorize?redirect_uri=x', ORIGIN),
    'identity',
  )
  assert.equal(mainNavigationTarget('https://tenant.auth0.com/u/login', ORIGIN), 'identity')
})

test('mainNavigationTarget lets the identity provider continue an HTTPS login redirect', () => {
  const auth0 = 'https://auth.infinitywave.online/u/login'
  assert.equal(
    mainNavigationTarget('https://accounts.google.com/o/oauth2/v2/auth', ORIGIN, auth0),
    'identity',
  )
  assert.equal(
    mainNavigationTarget('https://mail.example.com/callback?code=1', ORIGIN, auth0),
    'app',
  )
  assert.equal(mainNavigationTarget('http://accounts.google.com/', ORIGIN, auth0), 'browser')
})

test('mainNavigationTarget sends other sites to the browser and keeps mailto', () => {
  assert.equal(mainNavigationTarget('https://example.org/page', ORIGIN), 'browser')
  assert.equal(mainNavigationTarget('https://accounts.google.com/', ORIGIN), 'browser')
  assert.equal(mainNavigationTarget('mailto:someone@example.org', ORIGIN), 'composer')
  assert.equal(mainNavigationTarget('file:///etc/passwd', ORIGIN), 'nowhere')
  assert.equal(
    mainNavigationTarget('https://example.org/', ORIGIN, 'https://mail.example.com/inbox'),
    'browser',
  )
})

test('enqueuePending refuses extras once the queue is at its cap', () => {
  const queue = []
  for (let i = 0; i < MAX_PENDING_QUEUE; i += 1) {
    assert.equal(enqueuePending(queue, i), true)
  }
  assert.equal(queue.length, MAX_PENDING_QUEUE)
  assert.equal(enqueuePending(queue, 'extra'), false)
  assert.equal(queue.length, MAX_PENDING_QUEUE)
  assert.equal(queue.at(-1), MAX_PENDING_QUEUE - 1)
  assert.equal(enqueuePending(null, 'x'), false)
})

test('isMailtoUrl accepts well-formed mailto links within the length limit', () => {
  assert.equal(isMailtoUrl('mailto:someone@example.org'), true)
  assert.equal(isMailtoUrl(' MAILTO:someone@example.org?subject=Hi%20there '), true)
  assert.equal(isMailtoUrl('mailto:'), true)
  for (const value of [
    undefined,
    null,
    '',
    'https://example.org',
    'mailto',
    'mailto:someone@example.org\nBcc: evil@example.org',
    `mailto:${'a'.repeat(MAX_MAILTO_LENGTH)}@example.org`,
  ]) {
    assert.equal(isMailtoUrl(value), false)
  }
  assert.equal(MAILTO_SCHEME, 'mailto')
})

test('mailtoFromArgv finds the mailto argument and ignores the rest', () => {
  assert.equal(
    mailtoFromArgv(['Cookie', '--some-flag', 'mailto:someone@example.org?subject=Hi']),
    'mailto:someone@example.org?subject=Hi',
  )
  assert.equal(mailtoFromArgv(['Cookie', '--some-flag']), null)
  assert.equal(mailtoFromArgv(null), null)
})

test('defaultMailMenuLabel names the current default mail state', () => {
  assert.equal(defaultMailMenuLabel(false), 'Set Cookie as Default Mail App…')
  assert.equal(defaultMailMenuLabel(true), 'Cookie Is the Default Mail App')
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

test('newMailNotification shows the subject, preview and actions of the mail that arrived', () => {
  const mail = { id: 'm1', subject: 'Lunch on Friday?', preview: 'Are you free at noon' }
  const expectedActions = [
    { type: 'button', text: 'Done' },
    { type: 'button', text: 'Snooze' },
    { type: 'button', text: 'Reply' },
  ]
  assert.deepEqual(newMailNotification(1, 6, mail), {
    title: 'Lunch on Friday?',
    body: 'Are you free at noon',
    actions: expectedActions,
  })
  assert.deepEqual(newMailNotification(3, 8, mail), {
    title: 'Lunch on Friday?',
    body: 'Are you free at noon',
    actions: expectedActions,
  })
})

test('newMailNotification fills in for a missing subject or preview', () => {
  assert.deepEqual(newMailNotification(1, 6, { id: 'm1', subject: '', preview: '' }), {
    title: '(No subject)',
    body: '6 unread in your inbox',
    actions: [
      { type: 'button', text: 'Done' },
      { type: 'button', text: 'Snooze' },
      { type: 'button', text: 'Reply' },
    ],
  })
})

test('notificationActionByIndex maps Done, Snooze and Reply and chooses focus policy', () => {
  assert.equal(notificationActionByIndex(0), 'done')
  assert.equal(notificationActionByIndex(1), 'snooze')
  assert.equal(notificationActionByIndex(2), 'reply')
  assert.equal(notificationActionByIndex(-1), null)
  assert.equal(notificationActionByIndex(3), null)
  assert.equal(notificationActionShouldFocus('done'), false)
  assert.equal(notificationActionShouldFocus('snooze'), false)
  assert.equal(notificationActionShouldFocus('reply'), true)
  assert.equal(notificationActionShouldFocus('open'), true)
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

test('parseVersionParts accepts strict semver triples', () => {
  assert.deepEqual(parseVersionParts('0.1.0'), [0, 1, 0])
  assert.deepEqual(parseVersionParts(' 12.3.45 '), [12, 3, 45])
  for (const value of ['', '0.1', 'v0.1.0', '0.1.0-beta.1', null, undefined]) {
    assert.equal(parseVersionParts(value), null)
  }
})

test('parseReleaseTag parses build and plain version tags', () => {
  assert.deepEqual(parseReleaseTag('v0.1.0-build.12'), {
    version: '0.1.0',
    parts: [0, 1, 0],
    build: 12,
    tag: 'v0.1.0-build.12',
  })
  assert.deepEqual(parseReleaseTag('v1.2.3'), {
    version: '1.2.3',
    parts: [1, 2, 3],
    build: 0,
    tag: 'v1.2.3',
  })
  for (const value of ['0.1.0', 'v0.1.0-rc.1', 'nightly', '', null]) {
    assert.equal(parseReleaseTag(value), null)
  }
})

test('parseBuildInfo validates baked metadata and falls back safely', () => {
  assert.deepEqual(
    parseBuildInfo({ version: '0.1.0', build: 13, tag: 'v0.1.0-build.13' }, '0.1.0'),
    {
      version: '0.1.0',
      parts: [0, 1, 0],
      build: 13,
      tag: 'v0.1.0-build.13',
    },
  )
  assert.deepEqual(parseBuildInfo({ version: 'bad', build: 'x' }, '0.1.0'), {
    version: '0.1.0',
    parts: [0, 1, 0],
    build: null,
    tag: 'v0.1.0',
  })
})

test('formatReleaseLabel distinguishes released and local builds', () => {
  assert.equal(
    formatReleaseLabel(parseBuildInfo({ version: '0.1.0', build: 12 })),
    'v0.1.0-build.12',
  )
  assert.equal(formatReleaseLabel(parseBuildInfo(null, '0.1.0')), 'v0.1.0 (local build)')
})

test('isNewerRelease compares semver parts before build numbers', () => {
  const b12 = parseReleaseTag('v0.1.0-build.12')
  const b13 = parseReleaseTag('v0.1.0-build.13')
  const v020 = parseReleaseTag('v0.2.0-build.1')
  const local = parseBuildInfo(null, '0.1.0')
  assert.equal(isNewerRelease(b12, b13), true)
  assert.equal(isNewerRelease(b13, b12), false)
  assert.equal(isNewerRelease(b12, b12), false)
  assert.equal(isNewerRelease(b13, v020), true)
  assert.equal(isNewerRelease(v020, b13), false)
  assert.equal(isNewerRelease(local, b12), true)
})

test('isTrustedDownloadUrl permits only HTTPS GitHub hosts', () => {
  assert.equal(
    isTrustedDownloadUrl(
      'https://github.com/allistera/Cookie-Desktop/releases/download/v0.1.0-build.12/Cookie-mac-arm64.zip',
    ),
    true,
  )
  assert.equal(
    isTrustedDownloadUrl('https://release-assets.githubusercontent.com/some-asset'),
    true,
  )
  for (const url of [
    'http://github.com/allistera/Cookie-Desktop',
    'https://evilgithub.com/asset.zip',
    'https://github.com.evil.test/asset.zip',
    'file:///tmp/Cookie.zip',
    'not a url',
  ]) {
    assert.equal(isTrustedDownloadUrl(url), false)
  }
})

test('selectUpdateAsset requires matching arch, repo URL, and sha256 digest', () => {
  const digest = 'a'.repeat(64)
  const release = {
    assets: [
      {
        name: 'Cookie-mac-arm64.zip',
        browser_download_url:
          'https://github.com/allistera/Cookie-Desktop/releases/download/v0.1.0-build.13/Cookie-mac-arm64.zip',
        digest: `sha256:${digest.toUpperCase()}`,
        size: 1234,
      },
      {
        name: 'Cookie-mac-x64.zip',
        browser_download_url:
          'https://github.com/allistera/Cookie-Desktop/releases/download/v0.1.0-build.13/Cookie-mac-x64.zip',
        digest: null,
      },
    ],
  }
  assert.deepEqual(selectUpdateAsset(release, 'arm64'), {
    name: 'Cookie-mac-arm64.zip',
    url: 'https://github.com/allistera/Cookie-Desktop/releases/download/v0.1.0-build.13/Cookie-mac-arm64.zip',
    sha256: digest,
    size: 1234,
  })
  assert.equal(selectUpdateAsset(release, 'x64'), null)
  assert.equal(selectUpdateAsset({ assets: [] }, 'arm64'), null)
  assert.equal(
    selectUpdateAsset(
      {
        assets: [
          {
            name: 'Cookie-mac-arm64.zip',
            browser_download_url: 'https://evil.test/Cookie-mac-arm64.zip',
            digest: `sha256:${digest}`,
          },
        ],
      },
      'arm64',
    ),
    null,
  )
})

test('releaseNotesUrl validates the release page host and path', () => {
  assert.equal(
    releaseNotesUrl({
      html_url: 'https://github.com/allistera/Cookie-Desktop/releases/tag/v0.1.0-build.13',
    }),
    'https://github.com/allistera/Cookie-Desktop/releases/tag/v0.1.0-build.13',
  )
  assert.equal(
    releaseNotesUrl({ html_url: 'https://evil.test/releases/tag/v0.1.0-build.13' }),
    'https://github.com/allistera/Cookie-Desktop/releases/latest',
  )
})

test('appBundlePath finds the enclosing .app bundle', () => {
  assert.equal(
    appBundlePath('/Applications/Cookie.app/Contents/MacOS/Cookie'),
    '/Applications/Cookie.app',
  )
  assert.equal(
    appBundlePath('/Users/test/Apps/Cookie.app/Contents/MacOS/Cookie'),
    '/Users/test/Apps/Cookie.app',
  )
  assert.equal(appBundlePath('/usr/local/bin/electron'), null)
  assert.equal(appBundlePath(null), null)
})

test('nextEventSummary keeps tidy event fields and drops malformed reports', () => {
  assert.deepEqual(
    nextEventSummary({
      id: 'evt-1',
      title: '  Design   Review ',
      date: '2026-04-20',
      start: '14:30:00',
      extra: true,
    }),
    { id: 'evt-1', title: 'Design Review', date: '2026-04-20', start: '14:30' },
  )
  assert.deepEqual(nextEventSummary({ title: 'Standup', date: 'bad', start: '09:00' }), {
    id: '',
    title: 'Standup',
    date: '',
    start: '09:00',
  })
  for (const report of [
    null,
    undefined,
    'evt',
    {},
    { title: '', start: '09:00' },
    { title: 'Standup', start: '9am' },
  ]) {
    assert.equal(nextEventSummary(report), null)
  }
})

test('menuBarTitle formats unread count and next event compactly', () => {
  assert.equal(menuBarTitle(0, null), '')
  assert.equal(menuBarTitle(5, null), '5')
  assert.equal(menuBarTitle(0, { start: '09:30', title: 'Standup' }), '09:30 Standup')
  assert.equal(menuBarTitle(4, { start: '09:30', title: 'Standup' }), '4 · 09:30 Standup')
  assert.equal(
    menuBarTitle(2, { start: '14:00', title: 'Quarterly Architecture Review' }),
    '2 · 14:00 Quarterly Archite…',
  )
})

test('menuBarTooltip summarises unread mail and the next event', () => {
  assert.equal(menuBarTooltip(0, null), 'Cookie — 0 unread')
  assert.equal(
    menuBarTooltip(3, { start: '14:30', title: 'Design Review' }),
    'Cookie — 3 unread · Next: 14:30 Design Review',
  )
})

test('popoverBounds centres beneath the tray icon and clamps inside the work area', () => {
  const workArea = { x: 0, y: 25, width: 1440, height: 875 }
  const size = { width: 340, height: 356 }
  assert.deepEqual(popoverBounds({ x: 700, y: 0, width: 40, height: 24 }, workArea, size), {
    x: 550,
    y: 29,
    width: 340,
    height: 356,
  })
  // Near the right edge of the display, the popover clamps with an 8px margin.
  assert.deepEqual(popoverBounds({ x: 1380, y: 0, width: 50, height: 24 }, workArea, size), {
    x: 1092,
    y: 29,
    width: 340,
    height: 356,
  })
  // Near the left edge, it clamps to x + 8.
  assert.deepEqual(popoverBounds({ x: 10, y: 0, width: 20, height: 24 }, workArea, size), {
    x: 8,
    y: 29,
    width: 340,
    height: 356,
  })
})

test('quickAddInput validates task and note payloads', () => {
  assert.deepEqual(
    quickAddInput({ kind: 'task', title: '  Buy milk ', body: '2%\r\nOat', dueToday: true }),
    { kind: 'task', title: 'Buy milk', body: '2%\nOat', dueToday: true },
  )
  assert.deepEqual(
    quickAddInput({ kind: 'note', title: 'Ideas', body: 'Line 1\r\nLine 2', dueToday: true }),
    { kind: 'note', title: 'Ideas', body: 'Line 1\nLine 2', dueToday: false },
  )
  for (const invalid of [
    null,
    {},
    { kind: 'email', title: 'Hi' },
    { kind: 'task', title: '   ' },
    { kind: 'note', title: 123 },
  ]) {
    assert.equal(quickAddInput(invalid), null)
  }
})

test('isAppRelativePath permits only clean relative SPA routes', () => {
  assert.equal(isAppRelativePath('/inbox'), true)
  assert.equal(isAppRelativePath('/calendar?date=2026-04-20&event=evt-1'), true)
  assert.equal(isAppRelativePath('/documents/doc-1'), true)
  for (const bad of [
    '',
    'inbox',
    '//evil.test/inbox',
    'https://mail.example.com/inbox',
    '/inbox\nEvil',
    `/${'a'.repeat(501)}`,
    null,
  ]) {
    assert.equal(isAppRelativePath(bad), false)
  }
})

test('isDarkColor classifies hex and rgb backgrounds and returns null for unknown values', () => {
  assert.equal(isDarkColor('#08090a'), true)
  assert.equal(isDarkColor('#000'), true)
  assert.equal(isDarkColor('rgb(8, 9, 10)'), true)
  assert.equal(isDarkColor('#f9f8f9'), false)
  assert.equal(isDarkColor('#fff'), false)
  assert.equal(isDarkColor('rgba(249, 248, 249, 1)'), false)
  assert.equal(isDarkColor('transparent'), null)
  assert.equal(isDarkColor(null), null)
})

test('APP_BUNDLE_ID is shared from policy', () => {
  assert.equal(APP_BUNDLE_ID, 'online.infinitywave.cookie.desktop')
})

test('isAllowedPermission enforces an explicit allowlist on the app origin only', () => {
  assert.equal(isAllowedPermission('notifications', `${ORIGIN}/inbox`, ORIGIN), true)
  assert.equal(isAllowedPermission('clipboard-sanitized-write', `${ORIGIN}/`, ORIGIN), true)
  assert.equal(isAllowedPermission('geolocation', `${ORIGIN}/`, ORIGIN), false)
  assert.equal(isAllowedPermission('notifications', 'https://evil.example/', ORIGIN), false)
  assert.equal(isAllowedPermission('', `${ORIGIN}/`, ORIGIN), false)
})
