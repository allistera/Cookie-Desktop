// The wrapper's decisions, kept free of Electron so they can be unit tested.

function isAppUrl(url, appOrigin) {
  try {
    return new URL(url).origin === appOrigin
  } catch {
    return false
  }
}

// Match the order of Cookie's app switcher, regardless of sidebar layout.
const VIEW_PATHS = ['/inbox', '/tasks', '/calendar', '/documents', '/automations']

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

// Styles that show each app's Command-number beside it in Cookie's app
// switcher while Command is held. The hint always takes its room, only
// hidden, so the menu does not change width when it appears.
function shortcutHintsCss() {
  const hints = VIEW_PATHS.map(
    (path, index) =>
      `a.app-switcher-menu-item[href="${path}"]::after { content: "⌘${index + 1}"; }`,
  )
  return [
    '.app-switcher-menu { width: max-content; min-width: 164px; }',
    'a.app-switcher-menu-item { white-space: nowrap; }',
    'a.app-switcher-menu-item .material-symbols-outlined { flex-shrink: 0; }',
    `a.app-switcher-menu-item::after {
  flex-shrink: 0;
  margin-left: auto;
  padding-left: 24px;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 400;
  opacity: 0;
  transition: opacity 80ms;
}`,
    ...hints,
    'html[data-cookie-command-held] a.app-switcher-menu-item::after { opacity: 1; }',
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

// Where a window the page asks for should open: 'app' keeps it in a Cookie
// window, 'browser' hands it to the default browser, 'nowhere' drops it.
// Blank windows stay in-app because attachment previews open one and fill it
// once the bytes arrive.
function windowOpenTarget(url, appOrigin) {
  if (url === 'about:blank' || isAppUrl(url, appOrigin)) return 'app'
  if (/^(https?|mailto):/i.test(url)) return 'browser'
  return 'nowhere'
}

// How many emails arrived between two unread counts, or 0 when that is not
// news: the first count after a page load (no previous count to compare with),
// a count that fell or held, or a rise while the user is looking at the app,
// where it is their own doing (marking mail unread) or already on screen.
function newMailCount(previousUnread, unread, windowActive) {
  if (previousUnread === null || windowActive) return 0
  return Math.max(0, unread - previousUnread)
}

// What a new-mail notification says. Given the mail that arrived, its subject
// is the title and its preview the text under it; without one (an older
// Cookie page, or mail outside the loaded list) it can only count.
function newMailNotification(arrived, unread, mail = null) {
  const counted = `${unread} unread in your inbox`
  if (mail) return { title: mail.subject || '(No subject)', body: mail.preview || counted }
  return { title: arrived === 1 ? 'New email' : `${arrived} new emails`, body: counted }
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

module.exports = {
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
}
