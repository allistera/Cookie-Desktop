// Self-updater for macOS releases published on GitHub.
// Uses HTTPS downloads with SHA-256 verification and atomic bundle swap
// instead of Squirrel.Mac, which requires an Apple Developer ID signature.
const { execFile, spawn } = require('node:child_process')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { Readable, Transform } = require('node:stream')
const { pipeline } = require('node:stream/promises')
const { promisify } = require('node:util')
const policy = require('./policy')

const execFileAsync = promisify(execFile)

const { APP_BUNDLE_ID } = policy
const INITIAL_CHECK_DELAY_MS = 10_000
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

const INSTALL_SCRIPT = `
pid="$1"
staged="$2"
target="$3"
tmpdir="$4"
backup="\${target}.old"
cleanup() { rm -rf "$tmpdir"; }
trap cleanup EXIT
i=0
while kill -0 "$pid" 2>/dev/null && [ "$i" -lt 150 ]; do
  sleep 0.2
  i=$((i + 1))
done
if kill -0 "$pid" 2>/dev/null; then
  exit 1
fi
rm -rf "$backup"
if [ -e "$target" ]; then
  mv "$target" "$backup" || exit 1
fi
if mv "$staged" "$target"; then
  rm -rf "$backup"
  open -n "$target"
else
  [ -e "$backup" ] && mv "$backup" "$target"
  exit 1
fi
`

function readCurrentRelease(resourcesPath, fallbackVersion, fsImpl = fs) {
  try {
    const raw = JSON.parse(fsImpl.readFileSync(path.join(resourcesPath, 'build-info.json'), 'utf8'))
    return policy.parseBuildInfo(raw, fallbackVersion)
  } catch {
    return policy.parseBuildInfo(null, fallbackVersion)
  }
}

const FETCH_RELEASE_TIMEOUT_MS = 15_000
// The download has no limit on its total time, which depends on the connection
// (it is over 100 MB). It is given up only after this long without any data.
const DOWNLOAD_STALL_TIMEOUT_MS = 60_000

function combineSignals(controller, timeoutMs) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  if (!controller) return timeoutSignal
  return AbortSignal.any([controller.signal, timeoutSignal])
}

async function fetchLatestRelease(fetchImpl, userAgent, signal) {
  const response = await fetchImpl(policy.LATEST_RELEASE_API_URL, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': userAgent,
    },
    signal,
  })
  if (!response.ok) {
    throw new Error(`GitHub returned HTTP ${response.status} while checking for updates.`)
  }
  return response.json()
}

async function downloadAndVerify(
  asset,
  destZip,
  fetchImpl,
  userAgent,
  signal,
  stallTimeoutMs = DOWNLOAD_STALL_TIMEOUT_MS,
) {
  const stall = new AbortController()
  const stallTimer = setTimeout(() => {
    stall.abort(new Error('The download stopped before it finished. Check your connection.'))
  }, stallTimeoutMs)
  try {
    await downloadTo(destZip, asset, fetchImpl, userAgent, {
      signal: signal ? AbortSignal.any([signal, stall.signal]) : stall.signal,
      onData: () => stallTimer.refresh(),
    })
  } catch (error) {
    // An aborted stream reports only that it was aborted, not why.
    throw stall.signal.aborted ? stall.signal.reason : error
  } finally {
    clearTimeout(stallTimer)
  }
}

async function downloadTo(destZip, asset, fetchImpl, userAgent, { signal, onData }) {
  const response = await fetchImpl(asset.url, {
    headers: { 'User-Agent': userAgent },
    redirect: 'follow',
    signal,
  })
  if (!response.ok) {
    throw new Error(`Download failed with HTTP ${response.status}.`)
  }
  if (response.url && !policy.isTrustedDownloadUrl(response.url)) {
    throw new Error('Update download redirected to an untrusted host.')
  }
  if (!response.body) {
    throw new Error('Update download returned an empty body.')
  }

  const hash = createHash('sha256')
  const hasher = new Transform({
    transform(chunk, encoding, callback) {
      onData()
      hash.update(chunk)
      callback(null, chunk)
    },
  })
  await pipeline(Readable.fromWeb(response.body), hasher, fs.createWriteStream(destZip), { signal })

  const actual = hash.digest('hex')
  if (actual !== asset.sha256) {
    throw new Error('Downloaded update failed integrity verification (SHA-256 mismatch).')
  }
}

async function extractAndVerifyApp(zipPath, extractDir, execFileImpl = execFileAsync) {
  // ditto preserves bundle symlinks, permissions, and the ad-hoc signature.
  await execFileImpl('ditto', ['-x', '-k', zipPath, extractDir])
  const appPath = path.join(extractDir, 'Cookie.app')
  if (!fs.existsSync(appPath)) {
    throw new Error('Update archive did not contain Cookie.app.')
  }
  const result = await execFileImpl(
    'plutil',
    ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', path.join(appPath, 'Contents/Info.plist')],
    { encoding: 'utf8' },
  )
  const bundleId = String(typeof result === 'string' ? result : (result?.stdout ?? '')).trim()
  if (bundleId !== APP_BUNDLE_ID) {
    throw new Error(`Unexpected bundle identifier in update: ${bundleId}`)
  }
  await execFileImpl('codesign', ['--verify', '--deep', '--strict', appPath])
  return appPath
}

function createUpdater({
  app,
  dialog,
  shell,
  platform = process.platform,
  arch = process.arch,
  pid = process.pid,
  resourcesPath = process.resourcesPath,
  fetchImpl = globalThis.fetch,
  execFileImpl,
  execFileSyncImpl,
  spawnImpl = spawn,
  fsImpl = fs,
  onStateChange = () => {},
} = {}) {
  const runExecFile =
    execFileImpl ||
    (execFileSyncImpl
      ? async (cmd, args, options) => execFileSyncImpl(cmd, args, options)
      : execFileAsync)
  const current = readCurrentRelease(resourcesPath, app.getVersion(), fsImpl)
  const userAgent = `Cookie-Desktop/${current.version}`
  let state = 'idle' // 'idle' | 'checking' | 'prompting' | 'downloading' | 'ready'
  let stagedUpdate = null // { tag, appPath, stagingDir, targetApp, notesUrl }
  let activeStagingDir = null
  let activeRequestController = null
  let skippedTag = null
  let installing = false
  let initialTimer = null
  let intervalTimer = null

  function setState(next) {
    state = next
    onStateChange(next)
  }

  function menuLabel() {
    switch (state) {
      case 'checking':
        return 'Checking for Updates…'
      case 'downloading':
        return 'Downloading Update…'
      case 'ready':
        return 'Restart to Install Update…'
      default:
        return 'Check for Updates…'
    }
  }

  function menuEnabled() {
    return state === 'idle' || state === 'ready'
  }

  function removeStagingDir(dir) {
    if (!dir) return
    try {
      fsImpl.rmSync(dir, { recursive: true, force: true })
    } catch {
      // Best-effort cleanup of the staging directory.
    }
  }

  function cleanup() {
    if (initialTimer) clearTimeout(initialTimer)
    if (intervalTimer) clearInterval(intervalTimer)
    initialTimer = intervalTimer = null
    if (activeRequestController) {
      activeRequestController.abort()
      activeRequestController = null
    }
    if (!installing && activeStagingDir) {
      removeStagingDir(activeStagingDir)
      activeStagingDir = null
    }
    if (!installing && stagedUpdate) {
      removeStagingDir(stagedUpdate.stagingDir)
      stagedUpdate = null
    }
  }

  async function showError(message, notesUrl = policy.RELEASES_PAGE_URL) {
    const { response } = await dialog.showMessageBox({
      type: 'error',
      title: 'Update Error',
      message: 'Could not update Cookie',
      detail: message,
      buttons: ['OK', 'Open Releases Page'],
      defaultId: 0,
      cancelId: 0,
    })
    if (response === 1) void shell.openExternal(notesUrl)
  }

  function scheduleInstallAndQuit(update) {
    installing = true
    const child = spawnImpl(
      '/bin/sh',
      ['-c', INSTALL_SCRIPT, '_', String(pid), update.appPath, update.targetApp, update.stagingDir],
      { detached: true, stdio: 'ignore' },
    )
    child.unref()
    app.quit()
  }

  async function promptToRestart(update) {
    const { response } = await dialog.showMessageBox({
      type: 'info',
      title: 'Update Ready',
      message: `Cookie ${update.tag} is ready to install`,
      detail: 'Restart Cookie to finish updating. Your session will be kept.',
      buttons: ['Restart and Update', 'Later'],
      defaultId: 0,
      cancelId: 1,
    })
    if (response === 0) scheduleInstallAndQuit(update)
  }

  async function downloadAndStage(candidate, asset, targetApp, notesUrl) {
    const parentDir = path.dirname(targetApp)
    // Stage alongside the installed bundle so swapping is an atomic rename.
    fsImpl.accessSync(parentDir, fsImpl.constants.W_OK)
    const stagingDir = fsImpl.mkdtempSync(path.join(parentDir, '.Cookie.update-'))
    activeStagingDir = stagingDir
    const zipPath = path.join(stagingDir, asset.name)
    const extractDir = path.join(stagingDir, 'extracted')

    setState('downloading')
    const controller = new AbortController()
    activeRequestController = controller
    try {
      fsImpl.mkdirSync(extractDir)
      await downloadAndVerify(asset, zipPath, fetchImpl, userAgent, controller.signal)
      const appPath = await extractAndVerifyApp(zipPath, extractDir, runExecFile)
      fsImpl.rmSync(zipPath, { force: true })
      if (stagedUpdate) removeStagingDir(stagedUpdate.stagingDir)
      stagedUpdate = { tag: candidate.tag, appPath, stagingDir, targetApp, notesUrl }
      activeStagingDir = null
      setState('ready')
    } catch (error) {
      activeStagingDir = null
      removeStagingDir(stagingDir)
      setState('idle')
      throw error
    } finally {
      if (activeRequestController === controller) activeRequestController = null
    }
    await promptToRestart(stagedUpdate)
  }

  async function checkForUpdates({ manual = false } = {}) {
    if (state === 'ready' && stagedUpdate) {
      if (manual) await promptToRestart(stagedUpdate)
      return
    }
    if (state !== 'idle') return

    if (platform !== 'darwin' || !app.isPackaged) {
      if (manual) {
        await dialog
          .showMessageBox({
            type: 'info',
            title: 'Updates Unavailable',
            message: 'Automatic updates are only available in the packaged macOS app.',
            detail: `Running ${policy.formatReleaseLabel(current)}.`,
            buttons: ['OK', 'Open Releases Page'],
            defaultId: 0,
            cancelId: 0,
          })
          .then(({ response }) => {
            if (response === 1) void shell.openExternal(policy.RELEASES_PAGE_URL)
          })
      }
      return
    }

    const targetApp = policy.appBundlePath(app.getPath('exe'))
    if (!targetApp) {
      if (manual) await showError('Could not locate Cookie.app to replace.')
      return
    }

    setState('checking')
    let release
    let candidate
    let notesUrl = policy.RELEASES_PAGE_URL
    const checkController = new AbortController()
    activeRequestController = checkController
    try {
      release = await fetchLatestRelease(
        fetchImpl,
        userAgent,
        combineSignals(checkController, FETCH_RELEASE_TIMEOUT_MS),
      )
      notesUrl = policy.releaseNotesUrl(release)
      candidate = policy.parseReleaseTag(release?.tag_name)
      if (!candidate) {
        throw new Error(`Latest release tag is not recognized: ${release?.tag_name || 'none'}`)
      }
    } catch (error) {
      setState('idle')
      if (manual) await showError(error.message, notesUrl)
      else console.error('Update check failed:', error.message)
      return
    } finally {
      if (activeRequestController === checkController) activeRequestController = null
    }

    if (!policy.isNewerRelease(current, candidate)) {
      if (manual) {
        setState('prompting')
        try {
          await dialog.showMessageBox({
            type: 'info',
            title: 'No Updates Available',
            message: "You're up to date",
            detail: `Cookie ${policy.formatReleaseLabel(current)} is the latest version.`,
            buttons: ['OK'],
          })
        } finally {
          setState('idle')
        }
      } else {
        setState('idle')
      }
      return
    }

    if (!manual && skippedTag === candidate.tag) {
      setState('idle')
      return
    }

    const asset = policy.selectUpdateAsset(release, arch)
    if (!asset) {
      if (manual) {
        setState('prompting')
        try {
          await showError(
            `No verified macOS (${arch}) update package was found for ${candidate.tag}.`,
            notesUrl,
          )
        } finally {
          setState('idle')
        }
      } else {
        setState('idle')
      }
      return
    }

    setState('prompting')
    let response
    try {
      ;({ response } = await dialog.showMessageBox({
        type: 'info',
        title: 'Update Available',
        message: `Cookie ${candidate.tag} is available`,
        detail: `You have ${policy.formatReleaseLabel(current)}. Download and install the update now?`,
        buttons: ['Download and Install', 'Release Notes', 'Later'],
        defaultId: 0,
        cancelId: 2,
      }))
    } catch (error) {
      setState('idle')
      throw error
    }

    if (response === 1) {
      setState('idle')
      void shell.openExternal(notesUrl)
      return
    }
    if (response !== 0) {
      skippedTag = candidate.tag
      setState('idle')
      return
    }

    try {
      await downloadAndStage(candidate, asset, targetApp, notesUrl)
    } catch (error) {
      if (state !== 'idle') setState('idle')
      const message =
        error.code === 'EACCES' || error.code === 'EPERM' || error.code === 'EROFS'
          ? `Cookie does not have permission to modify ${path.dirname(targetApp)}. Move Cookie.app into /Applications or install the update manually.`
          : error.message
      await showError(message, notesUrl)
    }
  }

  function handleMenuClick() {
    return checkForUpdates({ manual: true })
  }

  function startPeriodicChecks() {
    if (platform !== 'darwin' || !app.isPackaged || current.build === null) return
    initialTimer = setTimeout(() => {
      void checkForUpdates({ manual: false })
    }, INITIAL_CHECK_DELAY_MS)
    initialTimer.unref()
    intervalTimer = setInterval(() => {
      void checkForUpdates({ manual: false })
    }, CHECK_INTERVAL_MS)
    intervalTimer.unref()
  }

  return {
    current,
    getState: () => state,
    menuLabel,
    menuEnabled,
    checkForUpdates,
    handleMenuClick,
    startPeriodicChecks,
    cleanup,
  }
}

module.exports = {
  APP_BUNDLE_ID,
  readCurrentRelease,
  downloadAndVerify,
  extractAndVerifyApp,
  createUpdater,
}
