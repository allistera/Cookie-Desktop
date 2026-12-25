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
<a class="app-switcher-menu-item" href="/calendar">Calendar</a>
<script>
  navigator.setAppBadge(3)
  document.querySelector('.app-switcher-menu-item').addEventListener('click', (event) => {
    event.preventDefault()
    history.pushState(null, '', event.currentTarget.href)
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
