// Serves a stand-in page and runs test/smoke-main.js in Electron against it.
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'

const electron = createRequire(import.meta.url)('electron')
const page = `<!doctype html><title>stand-in</title>
<style>
  body { background: #f9f8f9; color: #282a30 }
  [data-theme='dark'] body { background: #08090a; color: #f7f8f8 }
</style>
<header class="app-header"><nav aria-label="Primary"><a href="/plan">Plan</a><a href="/documents">Docs</a><a href="/automations">Automations</a></nav></header>
<a id="mailto-link" href="mailto:link@example.org?subject=Hello">Mail</a>
<button type="button" class="profile-trigger">Account</button>
<script>
  window.__lastMailto = null
  window.__notificationActions = []
  window.__quickAdds = []
  window.__openedPaths = []
  window.__cookieDesktop.onOpenMailto((href) => {
    window.__lastMailto = href
  })
  window.__cookieDesktop.onNotificationAction((payload) => {
    window.__notificationActions.push(payload)
  })
  window.__cookieDesktop.onQuickAdd((payload) => {
    window.__quickAdds.push(payload)
    const path =
      payload.kind === 'task'
        ? payload.dueToday
          ? '/tasks?project=today'
          : '/tasks?project=inbox'
        : '/documents/qa-note-1'
    window.__cookieDesktop.sendQuickAddResult({
      requestId: payload.requestId,
      ok: true,
      id: 'qa-1',
      title: payload.title,
      path,
    })
  })
  window.__cookieDesktop.onOpenPath((targetPath) => {
    window.__openedPaths.push(targetPath)
    history.pushState(null, '', targetPath)
  })
  navigator.setAppBadge(3)
  for (const link of document.querySelectorAll('.app-header nav a')) {
    link.addEventListener('click', (event) => {
      event.preventDefault()
      history.pushState(null, '', event.currentTarget.href)
    })
  }
  document.querySelector('.profile-trigger').addEventListener('click', () => {
    let menu = document.querySelector('.profile-dropdown')
    if (menu) {
      menu.remove()
      return
    }
    menu = document.createElement('div')
    menu.className = 'profile-dropdown'
    const btn = document.createElement('button')
    btn.className = 'dropdown-menu-btn'
    btn.textContent = 'Settings'
    btn.addEventListener('click', () => {
      menu.remove()
      history.pushState(null, '', '/settings/account')
    })
    menu.appendChild(btn)
    document.body.appendChild(menu)
  })
</script>`

const server = createServer((request, response) => {
  response.writeHead(200, { 'content-type': 'text/html' })
  response.end(page)
}).listen(0, '127.0.0.1', () => {
  const env = { ...process.env, COOKIE_URL: `http://127.0.0.1:${server.address().port}/` }
  const headless = process.platform === 'linux' && !process.env.DISPLAY
  const args = ['test/smoke-main.js', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])]
  const child = headless
    ? spawn('xvfb-run', ['-a', electron, ...args], { env, stdio: 'inherit' })
    : spawn(electron, args, { env, stdio: 'inherit' })
  child.on('exit', (code) => {
    server.close()
    process.exit(code ?? 1)
  })
})
