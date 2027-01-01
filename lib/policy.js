// The wrapper's decisions, kept free of Electron so they can be unit tested.

function isAppUrl(url, appOrigin) {
  try {
    return new URL(url).origin === appOrigin
  } catch {
    return false
  }
}

// Match the order of Cookie's top menu bar links: Today, Mail, Plan, Docs, Automations.
const VIEW_PATHS = ['/today', '/mail', '/plan', '/documents', '/automations']

function viewShortcut(input) {
  if (
    input.type !== 'keyDown' ||
    !input.meta ||
    input.control ||
    input.alt ||
    input.shift ||
    input.isAutoRepeat ||
    input.isComposing ||
    !/^[1-5]$/.test(input.key)
  ) {
    return null
  }
  return VIEW_PATHS[Number(input.key) - 1]
}

// Whether Command is held after this input: true or false when it changes,
// null when the input says nothing about it. Any other key arriving without
// Command means its release was missed (it went to another app).
function commandHeld(input) {
  if (input.key === 'Meta') {
    if (input.type === 'keyDown') return true
    if (input.type === 'keyUp') return false
  }
  return input.type === 'keyDown' && !input.meta ? false : null
}

// Styles that show each view's Command-number on Cookie's top menu bar while
// Command is held. Positioned below each link so the bar does not shift when
// hints appear.
function shortcutHintsCss() {
  const hints = VIEW_PATHS.map(
    (path, index) => `.app-header nav a[href="${path}"]::after { content: "⌘${index + 1}"; }`,
  )
  return [
    '.app-header nav a { position: relative; }',
    `.app-header nav a::after {
  position: absolute;
  left: 50%;
  top: calc(100% + 2px);
  transform: translateX(-50%);
  padding: 1px 6px;
  border-radius: 6px;
  background: var(--bg-card, #fff);
  border: 1px solid var(--border-color, rgba(0, 0, 0, 0.12));
  color: var(--text-secondary, #555);
  font-size: 11px;
  font-weight: 500;
  line-height: 1.4;
  white-space: nowrap;
  pointer-events: none;
  opacity: 0;
  transition: opacity 80ms;
}`,
    ...hints,
    'html[data-cookie-command-held] .app-header nav a::after { opacity: 1; }',
  ].join('\n')
}

// Whole unread count to show on the Dock; 0 clears the badge.
function badgeCount(count) {
  return Number.isFinite(count) && count > 0 ? Math.trunc(count) : 0
}

// Identity providers refuse sign-in from user agents that name an embedded
// browser, so drop everything but the Chrome this is built on.
function browserUserAgent(userAgent) {
  return userAgent.replace(/(\(KHTML, like Gecko\)) .*?(Chrome\/\S+) .*?(Safari\/)/, '$1 $2 $3')
}

const MAILTO_SCHEME = 'mailto'
// Mailto links are short; anything longer is dropped rather than handed to
// the page's composer, which bounds what a hostile page can push across.
const MAX_MAILTO_LENGTH = 32 * 1024

function isMailtoUrl(url) {
  if (typeof url !== 'string') return false
  const value = url.trim()
  if (value.length === 0 || value.length > MAX_MAILTO_LENGTH || !/^mailto:/i.test(value)) {
    return false
  }
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return false
  }
  return true
}

// The mailto: argument a second launch or development start passes in, or
// null when it carries none.
function mailtoFromArgv(argv) {
  if (!Array.isArray(argv)) return null
  const value = argv.find((arg) => typeof arg === 'string' && isMailtoUrl(arg))
  return value ? value.trim() : null
}

// What the app menu offers before and after Cookie is the default mail app.
function defaultMailMenuLabel(isDefault) {
  return isDefault ? 'Cookie Is the Default Mail App' : 'Set Cookie as Default Mail App…'
}

// Where a window the page asks for should open: 'app' keeps it in a Cookie
// window, 'browser' hands it to the default browser, 'composer' opens a new
// message in Cookie, 'nowhere' drops it. Blank windows stay in-app because
// attachment previews open one and fill it once the bytes arrive.
function windowOpenTarget(url, appOrigin) {
  if (url === 'about:blank' || isAppUrl(url, appOrigin)) return 'app'
  if (/^https?:/i.test(url)) return 'browser'
  if (/^mailto:/i.test(url)) return isMailtoUrl(url) ? 'composer' : 'nowhere'
  return 'nowhere'
}

// Cookie-Web signs in with Auth0 loginWithRedirect, so the main window must
// be allowed to visit the identity provider and then return. Production uses
// the custom domain; tenant hosts sit under auth0.com.
const IDENTITY_PROVIDER_HOST = 'auth.infinitywave.online'

function isHttpsUrl(url) {
  try {
    return new URL(url).protocol === 'https:'
  } catch {
    return false
  }
}

function isIdentityProviderUrl(url) {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:') return false
    const host = parsed.hostname.toLowerCase()
    return host === IDENTITY_PROVIDER_HOST || host === 'auth0.com' || host.endsWith('.auth0.com')
  } catch {
    return false
  }
}

// Where the main window may go. Same-origin pages and the identity provider
// stay in the window so loginWithRedirect can finish. While that sign-in is
// on the identity provider, its HTTPS redirects (including a social IdP) stay
// too. Anything else reuses the child-window policy: other sites open in the
// default browser, mailto opens the composer, and the rest is dropped.
function mainNavigationTarget(url, appOrigin, currentUrl) {
  const target = windowOpenTarget(url, appOrigin)
  if (target === 'app') return 'app'
  if (isIdentityProviderUrl(url)) return 'identity'
  if (target === 'browser' && isIdentityProviderUrl(currentUrl) && isHttpsUrl(url)) {
    return 'identity'
  }
  return target
}

// Held until Cookie can receive them. Extra items are refused so a page that
// never becomes ready cannot grow these queues without bound.
const MAX_PENDING_QUEUE = 32

function enqueuePending(queue, item, limit = MAX_PENDING_QUEUE) {
  if (!Array.isArray(queue) || queue.length >= limit) return false
  queue.push(item)
  return true
}

// How many emails arrived between two unread counts, or 0 when that is not
// news: the first count after a page load (no previous count to compare with),
// a count that fell or held, or a rise while the user is looking at the app,
// where it is their own doing (marking mail unread) or already on screen.
function newMailCount(previousUnread, unread, windowActive) {
  if (previousUnread === null || windowActive) return 0
  return Math.max(0, unread - previousUnread)
}

const EMAIL_NOTIFICATION_ACTIONS = [
  { id: 'done', type: 'button', text: 'Done' },
  { id: 'snooze', type: 'button', text: 'Snooze' },
  { id: 'reply', type: 'button', text: 'Reply' },
]

// What a new-mail notification says. Given the mail that arrived, its subject
// is the title, its preview the text under it, and Done / Snooze / Reply are
// offered as notification actions; without a named mail (an older Cookie page,
// or mail outside the loaded list) it can only count.
function newMailNotification(arrived, unread, mail = null) {
  const counted = `${unread} unread in your inbox`
  if (mail) {
    return {
      title: mail.subject || '(No subject)',
      body: mail.preview || counted,
      actions: EMAIL_NOTIFICATION_ACTIONS.map(({ type, text }) => ({ type, text })),
    }
  }
  return { title: arrived === 1 ? 'New email' : `${arrived} new emails`, body: counted }
}

function notificationActionByIndex(index) {
  if (!Number.isInteger(index) || index < 0 || index >= EMAIL_NOTIFICATION_ACTIONS.length) {
    return null
  }
  return EMAIL_NOTIFICATION_ACTIONS[index].id
}

function notificationActionShouldFocus(action) {
  return action === 'open' || action === 'reply'
}

// The page's report of its newest unread mail, cut down to what a
// notification shows, or null if it reports none.
function mailSummary(report) {
  const text = (value, limit) =>
    typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit) : ''
  const id = text(report?.id, 200)
  if (!id) return null
  return { id, subject: text(report.subject, 200), preview: text(report.preview, 500) }
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const TIME_PATTERN = /^\d{2}:\d{2}/

// The page's report of today's next upcoming calendar event, cut down to what
// the macOS menu bar and popover display, or null if there is none.
function nextEventSummary(report) {
  if (!report || typeof report !== 'object') return null
  const text = (value, limit) =>
    typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit) : ''
  const title = text(report.title, 120)
  const rawStart = typeof report.start === 'string' ? report.start.trim() : ''
  if (!title || !TIME_PATTERN.test(rawStart)) return null
  const start = rawStart.slice(0, 5)
  const rawDate = typeof report.date === 'string' ? report.date.trim() : ''
  const date = DATE_PATTERN.test(rawDate) ? rawDate : ''
  const id = text(report.id, 200)
  return { id, title, date, start }
}

const MAX_MENU_BAR_EVENT_TITLE = 18

// Compact text shown beside the menu bar icon on macOS: unread mail count
// and/or the next upcoming event, or empty (icon only) when both are absent.
function menuBarTitle(unread, nextEvent = null) {
  const count = badgeCount(unread)
  let eventLabel = ''
  if (nextEvent && typeof nextEvent.title === 'string' && typeof nextEvent.start === 'string') {
    const clean = nextEvent.title.replace(/\s+/g, ' ').trim()
    const shortTitle =
      clean.length > MAX_MENU_BAR_EVENT_TITLE
        ? `${clean.slice(0, MAX_MENU_BAR_EVENT_TITLE - 1).trimEnd()}…`
        : clean
    if (shortTitle) eventLabel = `${nextEvent.start.slice(0, 5)} ${shortTitle}`
  }
  if (count > 0 && eventLabel) return `${count} · ${eventLabel}`
  if (count > 0) return String(count)
  return eventLabel
}

// Full hover tooltip for the menu bar item.
function menuBarTooltip(unread, nextEvent = null) {
  const count = badgeCount(unread)
  const parts = [`Cookie — ${count} unread`]
  if (nextEvent?.title && nextEvent?.start) {
    parts.push(`Next: ${nextEvent.start.slice(0, 5)} ${nextEvent.title}`)
  }
  return parts.join(' · ')
}

// Position the menu bar quick-add popover centred beneath the tray icon while
// keeping it inside the display's usable work area.
function popoverBounds(trayBounds, workArea, size) {
  const marginX = 8
  const gapY = 4
  const minX = workArea.x + marginX
  const maxX = Math.max(minX, workArea.x + workArea.width - size.width - marginX)
  const idealX = Math.round(trayBounds.x + trayBounds.width / 2 - size.width / 2)
  const x = Math.min(Math.max(idealX, minX), maxX)

  const minY = workArea.y + gapY
  const maxY = Math.max(minY, workArea.y + workArea.height - size.height - marginX)
  const idealY = Math.round(Math.max(trayBounds.y + trayBounds.height + gapY, minY))
  const y = Math.min(idealY, maxY)
  return { x, y, width: size.width, height: size.height }
}

// Validate a quick-add task or note submission from the menu bar popover.
function quickAddInput(raw) {
  if (!raw || typeof raw !== 'object') return null
  const kind = raw.kind === 'task' || raw.kind === 'note' ? raw.kind : null
  if (!kind) return null
  const title =
    typeof raw.title === 'string' ? raw.title.replace(/\s+/g, ' ').trim().slice(0, 200) : ''
  if (!title) return null
  const body =
    typeof raw.body === 'string' ? raw.body.replace(/\r\n?/g, '\n').trim().slice(0, 4000) : ''
  const dueToday = kind === 'task' && raw.dueToday === true
  return { kind, title, body, dueToday }
}

// Relative in-app route that the menu bar popover can ask Cookie to navigate to.
function isAppRelativePath(value) {
  if (typeof value !== 'string') return false
  if (value.length === 0 || value.length > 500) return false
  if (!value.startsWith('/') || value.startsWith('//')) return false
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return false
  }
  return true
}

// macOS draws its own title bar in a colour an app cannot set, so there the
// window hides it and draws this many points of its own. Full screen has no
// title bar, and other platforms keep theirs.
function titleBarHeight(platform, fullScreen) {
  return platform === 'darwin' && !fullScreen ? 28 : 0
}

// What the title bar wears until the page reports its own colours: Cookie's
// light theme.
const DEFAULT_CHROME = { background: '#f9f8f9', color: '#282a30' }

const CSS_COLOR = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,/%]+\))$/i

// The page's colours for the title bar, or null if the report is not two
// plain colours; it is written into another page's styles, so nothing else
// gets through.
function chromeColors(report) {
  const { background, color } = report ?? {}
  const plain = (value) => typeof value === 'string' && CSS_COLOR.test(value)
  return plain(background) && plain(color) ? { background, color } : null
}

// Whether a CSS hex or rgb(a) background colour is perceptually dark, or null
// if the string is not a recognised hex/rgb colour.
function isDarkColor(color) {
  if (typeof color !== 'string') return null
  const trimmed = color.trim()
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed)
  let r
  let g
  let b
  if (hex) {
    const raw = hex[1]
    if (raw.length === 3) {
      r = parseInt(raw[0] + raw[0], 16)
      g = parseInt(raw[1] + raw[1], 16)
      b = parseInt(raw[2] + raw[2], 16)
    } else {
      r = parseInt(raw.slice(0, 2), 16)
      g = parseInt(raw.slice(2, 4), 16)
      b = parseInt(raw.slice(4, 6), 16)
    }
  } else {
    const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(trimmed)
    if (!rgb) return null
    r = Number(rgb[1])
    g = Number(rgb[2])
    b = Number(rgb[3])
  }
  return (r * 299 + g * 587 + b * 114) / 1000 < 128
}

const APP_BUNDLE_ID = 'online.infinitywave.cookie.desktop'
const ALLOWED_PERMISSIONS = new Set([
  'notifications',
  'clipboard-sanitized-write',
  'clipboard-read',
  'media',
  'fullscreen',
])

function isAllowedPermission(permission, url, appOrigin) {
  return (
    typeof permission === 'string' &&
    ALLOWED_PERMISSIONS.has(permission) &&
    isAppUrl(url, appOrigin)
  )
}

const RELEASE_REPO = 'allistera/Cookie-Desktop'
const LATEST_RELEASE_API_URL = `https://api.github.com/repos/${RELEASE_REPO}/releases/latest`
const RELEASES_PAGE_URL = `https://github.com/${RELEASE_REPO}/releases/latest`
const UPDATE_ASSET_PREFIX = `https://github.com/${RELEASE_REPO}/releases/download/`
const RELEASE_PAGE_PREFIX = `https://github.com/${RELEASE_REPO}/releases/`
const RELEASE_TAG_PATTERN = /^v(\d+)\.(\d+)\.(\d+)(?:-build\.(\d+))?$/
const SHA256_DIGEST_PATTERN = /^sha256:([0-9a-f]{64})$/i
const APP_BUNDLE_PATTERN = /^(.*\.app)\/Contents\/MacOS\/[^/]+$/

function parseVersionParts(version) {
  if (typeof version !== 'string') return null
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim())
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

function parseReleaseTag(tag) {
  if (typeof tag !== 'string') return null
  const trimmed = tag.trim()
  const match = RELEASE_TAG_PATTERN.exec(trimmed)
  if (!match) return null
  return {
    version: `${match[1]}.${match[2]}.${match[3]}`,
    parts: [Number(match[1]), Number(match[2]), Number(match[3])],
    build: match[4] === undefined ? 0 : Number(match[4]),
    tag: trimmed,
  }
}

function parseBuildInfo(raw, fallbackVersion = '0.0.0') {
  const version =
    typeof raw?.version === 'string' && parseVersionParts(raw.version)
      ? raw.version.trim()
      : fallbackVersion
  const parts = parseVersionParts(version) || [0, 0, 0]
  const build =
    typeof raw?.build === 'number' && Number.isInteger(raw.build) && raw.build > 0
      ? raw.build
      : null
  const tag =
    typeof raw?.tag === 'string' && parseReleaseTag(raw.tag)
      ? raw.tag.trim()
      : build !== null
        ? `v${version}-build.${build}`
        : `v${version}`
  return { version, parts, build, tag }
}

function formatReleaseLabel(info) {
  if (!info) return 'unknown'
  return info.build !== null ? info.tag : `v${info.version} (local build)`
}

function isNewerRelease(current, candidate) {
  if (!current || !candidate) return false
  for (let i = 0; i < 3; i++) {
    if (candidate.parts[i] !== current.parts[i]) return candidate.parts[i] > current.parts[i]
  }
  return candidate.build > (current.build ?? 0)
}

function isTrustedDownloadUrl(url) {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:') return false
    return parsed.hostname === 'github.com' || parsed.hostname.endsWith('.githubusercontent.com')
  } catch {
    return false
  }
}

function selectUpdateAsset(release, arch) {
  if (!release || !Array.isArray(release.assets) || !arch) return null
  const expectedName = `Cookie-mac-${arch}.zip`
  const asset = release.assets.find((item) => item && item.name === expectedName)
  if (!asset || typeof asset.browser_download_url !== 'string') return null
  if (!asset.browser_download_url.startsWith(UPDATE_ASSET_PREFIX)) return null
  if (!isTrustedDownloadUrl(asset.browser_download_url)) return null
  const digestMatch =
    typeof asset.digest === 'string' ? SHA256_DIGEST_PATTERN.exec(asset.digest.trim()) : null
  if (!digestMatch) return null
  return {
    name: expectedName,
    url: asset.browser_download_url,
    sha256: digestMatch[1].toLowerCase(),
    size: Number.isFinite(asset.size) && asset.size > 0 ? Math.trunc(asset.size) : 0,
  }
}

function releaseNotesUrl(release) {
  return typeof release?.html_url === 'string' && release.html_url.startsWith(RELEASE_PAGE_PREFIX)
    ? release.html_url
    : RELEASES_PAGE_URL
}

function appBundlePath(exePath) {
  if (typeof exePath !== 'string') return null
  const match = APP_BUNDLE_PATTERN.exec(exePath)
  return match ? match[1] : null
}

module.exports = {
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
  EMAIL_NOTIFICATION_ACTIONS,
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
  ALLOWED_PERMISSIONS,
  isAllowedPermission,
  RELEASE_REPO,
  LATEST_RELEASE_API_URL,
  RELEASES_PAGE_URL,
  parseVersionParts,
  parseReleaseTag,
  parseBuildInfo,
  formatReleaseLabel,
  isNewerRelease,
  isTrustedDownloadUrl,
  selectUpdateAsset,
  releaseNotesUrl,
  appBundlePath,
}
