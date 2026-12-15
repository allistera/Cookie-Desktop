// The wrapper's decisions, kept free of Electron so they can be unit tested.

function isAppUrl(url, appOrigin) {
  try {
    return new URL(url).origin === appOrigin
  } catch {
    return false
  }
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

function newMailNotification(arrived, unread) {
  return {
    title: arrived === 1 ? 'New email' : `${arrived} new emails`,
    body: `${unread} unread in your inbox`,
  }
}

module.exports = {
  isAppUrl,
  badgeCount,
  browserUserAgent,
  windowOpenTarget,
  newMailCount,
  newMailNotification,
}
