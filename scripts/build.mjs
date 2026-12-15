// Packages Cookie.app into out/. Run on the Mac that will use it: the app is
// signed ad hoc, which macOS accepts for apps built on the same machine.
import { packager } from '@electron/packager'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

const [outDir] = await packager({
  dir: root,
  out: path.join(root, 'out'),
  name: 'Cookie',
  platform: process.platform,
  // BUILD_ARCH lets CI produce both Mac architectures from one runner.
  arch: process.env.BUILD_ARCH || process.arch,
  overwrite: true,
  icon: path.join(root, 'build', 'icon.icns'),
  appBundleId: 'online.infinitywave.cookie.desktop',
  appCategoryType: 'public.app-category.productivity',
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

if (process.platform === 'darwin') {
  const appPath = path.join(outDir, 'Cookie.app')
  // Packaging rewrites the bundle, which invalidates Electron's own signature;
  // Apple Silicon refuses to launch an app without a valid one.
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' })
  console.log(`\nBuilt ${appPath}\nDrag it into /Applications to install.`)
} else {
  console.log(`\nBuilt ${outDir}`)
}
