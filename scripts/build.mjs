// Packages Cookie.app into out/. Run on the Mac that will use it: the app is
// signed ad hoc, which macOS accepts for apps built on the same machine.
import { packager } from '@electron/packager'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const { APP_BUNDLE_ID } = createRequire(import.meta.url)('../lib/policy.js')

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const buildNumberEnv = process.env.BUILD_NUMBER?.trim()
const buildNumber = buildNumberEnv && /^\d+$/.test(buildNumberEnv) ? Number(buildNumberEnv) : null
if (buildNumberEnv && buildNumber === null) {
  throw new Error(`BUILD_NUMBER must be a positive integer, got: ${buildNumberEnv}`)
}

const buildInfoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cookie-build-info-'))
const buildInfoPath = path.join(buildInfoDir, 'build-info.json')
fs.writeFileSync(
  buildInfoPath,
  JSON.stringify(
    {
      version: pkg.version,
      build: buildNumber,
      tag: buildNumber !== null ? `v${pkg.version}-build.${buildNumber}` : `v${pkg.version}`,
    },
    null,
    2,
  ) + '\n',
)

let outDir
try {
  ;[outDir] = await packager({
    dir: root,
    out: path.join(root, 'out'),
    name: 'Cookie',
    platform: process.platform,
    // BUILD_ARCH lets CI produce both Mac architectures from one runner.
    arch: process.env.BUILD_ARCH || process.arch,
    overwrite: true,
    icon: path.join(root, 'build', 'icon.icns'),
    appBundleId: APP_BUNDLE_ID,
    appCategoryType: 'public.app-category.productivity',
    // Lets the owner choose Cookie as their default mail app, and lets macOS
    // hand mailto: links to it.
    protocols: [{ name: 'Cookie Mail', schemes: ['mailto'] }],
    appVersion: pkg.version,
    ...(buildNumber !== null ? { buildVersion: String(buildNumber) } : {}),
    extraResource: [buildInfoPath],
    // The app has no runtime dependencies, so nothing from node_modules ships.
    ignore: [
      /^\/node_modules($|\/)/,
      /^\/out($|\/)/,
      /^\/scripts($|\/)/,
      /^\/test($|\/)/,
      /^\/build($|\/)/,
      /^\/\.github($|\/)/,
      /^\/(README\.md|eslint\.config\.mjs|\.prettier.*|\.nvmrc|\.git.*)$/,
    ],
  })
} finally {
  fs.rmSync(buildInfoDir, { recursive: true, force: true })
}

if (process.platform === 'darwin') {
  const appPath = path.join(outDir, 'Cookie.app')
  // Packaging rewrites the bundle, which invalidates Electron's own signature;
  // Apple Silicon refuses to launch an app without a valid one.
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' })
  console.log(`\nBuilt ${appPath}\nDrag it into /Applications to install.`)
} else {
  console.log(`\nBuilt ${outDir}`)
}
