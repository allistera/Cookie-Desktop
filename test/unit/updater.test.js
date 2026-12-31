const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Readable } = require('node:stream')
const { createUpdater, downloadAndVerify, readCurrentRelease } = require('../../lib/updater')

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cookie-updater-test-'))
}

function makeFakeRelease(tag, digest) {
  return {
    tag_name: tag,
    html_url: `https://github.com/allistera/Cookie-Desktop/releases/tag/${tag}`,
    assets: [
      {
        name: 'Cookie-mac-arm64.zip',
        browser_download_url: `https://github.com/allistera/Cookie-Desktop/releases/download/${tag}/Cookie-mac-arm64.zip`,
        digest: `sha256:${digest}`,
        size: 5,
      },
    ],
  }
}

function makeBinaryResponse(
  buffer,
  url = 'https://release-assets.githubusercontent.com/asset.zip',
) {
  return {
    ok: true,
    status: 200,
    url,
    body: Readable.toWeb(Readable.from([buffer])),
  }
}

test('readCurrentRelease reads build-info.json and falls back when missing', () => {
  const dir = makeTempDir()
  try {
    assert.deepEqual(readCurrentRelease(dir, '0.1.0'), {
      version: '0.1.0',
      parts: [0, 1, 0],
      build: null,
      tag: 'v0.1.0',
    })
    fs.writeFileSync(
      path.join(dir, 'build-info.json'),
      JSON.stringify({ version: '0.1.0', build: 12, tag: 'v0.1.0-build.12' }),
    )
    assert.deepEqual(readCurrentRelease(dir, '0.1.0'), {
      version: '0.1.0',
      parts: [0, 1, 0],
      build: 12,
      tag: 'v0.1.0-build.12',
    })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('downloadAndVerify verifies sha256 and rejects bad checksums or redirects', async () => {
  const dir = makeTempDir()
  const payload = Buffer.from('cookie-update-bytes')
  const sha256 = createHash('sha256').update(payload).digest('hex')
  const asset = {
    name: 'Cookie-mac-arm64.zip',
    url: 'https://github.com/allistera/Cookie-Desktop/releases/download/v0.1.0-build.13/Cookie-mac-arm64.zip',
    sha256,
  }
  try {
    const okZip = path.join(dir, 'ok.zip')
    await downloadAndVerify(asset, okZip, async () => makeBinaryResponse(payload), 'test')
    assert.deepEqual(fs.readFileSync(okZip), payload)

    await assert.rejects(
      () =>
        downloadAndVerify(
          { ...asset, sha256: '0'.repeat(64) },
          path.join(dir, 'bad.zip'),
          async () => makeBinaryResponse(payload),
          'test',
        ),
      /SHA-256 mismatch/,
    )

    await assert.rejects(
      () =>
        downloadAndVerify(
          asset,
          path.join(dir, 'redirect.zip'),
          async () => makeBinaryResponse(payload, 'https://evil.test/Cookie.zip'),
          'test',
        ),
      /untrusted host/,
    )
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

// Sends `chunks` pieces `gapMs` apart, then ends, or goes silent if `stall`.
function makeSlowResponse(chunks, gapMs, { stall = false } = {}) {
  async function* body() {
    for (const chunk of chunks) {
      await new Promise((resolve) => setTimeout(resolve, gapMs))
      yield chunk
    }
    if (stall) await new Promise(() => {})
  }
  return {
    ok: true,
    status: 200,
    url: 'https://release-assets.githubusercontent.com/asset.zip',
    body: Readable.toWeb(Readable.from(body())),
  }
}

test('downloadAndVerify lets a slow download run on and gives up only when it stalls', async () => {
  const dir = makeTempDir()
  const chunks = Array.from({ length: 12 }, (_, i) => Buffer.from(`part-${i}`))
  const payload = Buffer.concat(chunks)
  const asset = {
    name: 'Cookie-mac-arm64.zip',
    url: 'https://github.com/allistera/Cookie-Desktop/releases/download/v0.1.0-build.13/Cookie-mac-arm64.zip',
    sha256: createHash('sha256').update(payload).digest('hex'),
  }
  const download = (name, fetchImpl) =>
    downloadAndVerify(asset, path.join(dir, name), fetchImpl, 'test', undefined, 200)
  try {
    // Takes about 600 ms in all, but is never silent for 200 ms.
    await download('slow.zip', async () => makeSlowResponse(chunks, 50))
    assert.deepEqual(fs.readFileSync(path.join(dir, 'slow.zip')), payload)

    await assert.rejects(
      () => download('stalled.zip', async () => makeSlowResponse(chunks, 1, { stall: true })),
      /download stopped/i,
    )
    await assert.rejects(
      () =>
        download(
          'silent.zip',
          (_url, { signal }) =>
            new Promise((_resolve, reject) => {
              signal.addEventListener('abort', () => reject(signal.reason))
            }),
        ),
      /download stopped/i,
    )
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('updater reports up to date on manual check when already on latest build', async () => {
  const dir = makeTempDir()
  fs.writeFileSync(
    path.join(dir, 'build-info.json'),
    JSON.stringify({ version: '0.1.0', build: 12, tag: 'v0.1.0-build.12' }),
  )
  const dialogs = []
  try {
    const updater = createUpdater({
      app: {
        isPackaged: true,
        getVersion: () => '0.1.0',
        getPath: () => path.join(dir, 'Cookie.app/Contents/MacOS/Cookie'),
        quit: () => {},
      },
      dialog: {
        showMessageBox: async (options) => {
          dialogs.push(options)
          return { response: 0 }
        },
      },
      shell: { openExternal: async () => {} },
      platform: 'darwin',
      arch: 'arm64',
      resourcesPath: dir,
      fetchImpl: async () => ({
        ok: true,
        json: async () => makeFakeRelease('v0.1.0-build.12', 'a'.repeat(64)),
      }),
    })

    await updater.checkForUpdates({ manual: true })
    assert.equal(dialogs.length, 1)
    assert.equal(dialogs[0].message, "You're up to date")
    assert.equal(updater.getState(), 'idle')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('updater stages verified update and spawns detached installer on restart', async (t) => {
  const dir = makeTempDir()
  const targetApp = path.join(dir, 'Cookie.app')
  fs.mkdirSync(path.join(targetApp, 'Contents/MacOS'), { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'build-info.json'),
    JSON.stringify({ version: '0.1.0', build: 12, tag: 'v0.1.0-build.12' }),
  )
  const payload = Buffer.from('fake-zip')
  const sha256 = createHash('sha256').update(payload).digest('hex')
  const states = []
  const spawned = []
  let quitCalled = false
  let dialogStep = 0
  // Only the release check has a limit on its total time; the download, over
  // 100 MB, takes as long as the connection needs.
  const totalLimits = t.mock.method(AbortSignal, 'timeout')

  try {
    const updater = createUpdater({
      app: {
        isPackaged: true,
        getVersion: () => '0.1.0',
        getPath: () => path.join(targetApp, 'Contents/MacOS/Cookie'),
        quit: () => {
          quitCalled = true
        },
      },
      dialog: {
        showMessageBox: async () => {
          dialogStep += 1
          return { response: 0 }
        },
      },
      shell: { openExternal: async () => {} },
      platform: 'darwin',
      arch: 'arm64',
      pid: 4242,
      resourcesPath: dir,
      fetchImpl: async (url) => {
        if (url.startsWith('https://api.github.com/')) {
          return { ok: true, json: async () => makeFakeRelease('v0.1.0-build.13', sha256) }
        }
        return makeBinaryResponse(payload)
      },
      execFileSyncImpl: (cmd, args) => {
        if (cmd === 'ditto') {
          const extractDir = args[3]
          fs.mkdirSync(path.join(extractDir, 'Cookie.app/Contents'), { recursive: true })
          return ''
        }
        if (cmd === 'plutil') return 'online.infinitywave.cookie.desktop\n'
        return ''
      },
      spawnImpl: (cmd, args, options) => {
        spawned.push({ cmd, args, options })
        return { unref: () => {} }
      },
      onStateChange: (next) => states.push(next),
    })

    await updater.checkForUpdates({ manual: true })
    assert.equal(dialogStep, 2)
    assert.equal(totalLimits.mock.callCount(), 1)
    assert.deepEqual(states, ['checking', 'prompting', 'downloading', 'ready'])
    assert.equal(updater.menuLabel(), 'Restart to Install Update…')
    assert.equal(quitCalled, true)
    assert.equal(spawned.length, 1)
    assert.equal(spawned[0].cmd, '/bin/sh')
    assert.equal(spawned[0].options.detached, true)
    assert.equal(spawned[0].args[3], '4242')
    assert.equal(spawned[0].args[5], targetApp)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('updater keeps silent background failures quiet and skips dismissed tag', async () => {
  const dir = makeTempDir()
  fs.writeFileSync(
    path.join(dir, 'build-info.json'),
    JSON.stringify({ version: '0.1.0', build: 12, tag: 'v0.1.0-build.12' }),
  )
  const dialogs = []
  let shouldFail = true
  try {
    const updater = createUpdater({
      app: {
        isPackaged: true,
        getVersion: () => '0.1.0',
        getPath: () => path.join(dir, 'Cookie.app/Contents/MacOS/Cookie'),
        quit: () => {},
      },
      dialog: {
        showMessageBox: async (options) => {
          dialogs.push(options)
          return { response: 2 } // Later
        },
      },
      shell: { openExternal: async () => {} },
      platform: 'darwin',
      arch: 'arm64',
      resourcesPath: dir,
      fetchImpl: async () => {
        if (shouldFail) throw new Error('offline')
        return { ok: true, json: async () => makeFakeRelease('v0.1.0-build.13', 'b'.repeat(64)) }
      },
    })

    await updater.checkForUpdates({ manual: false })
    assert.equal(dialogs.length, 0)

    shouldFail = false
    await updater.checkForUpdates({ manual: false })
    assert.equal(dialogs.length, 1)

    await updater.checkForUpdates({ manual: false })
    assert.equal(dialogs.length, 1)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('updater cleans up staging directory if user quits without restarting', async () => {
  const dir = makeTempDir()
  const targetApp = path.join(dir, 'Cookie.app')
  fs.mkdirSync(path.join(targetApp, 'Contents/MacOS'), { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'build-info.json'),
    JSON.stringify({ version: '0.1.0', build: 12, tag: 'v0.1.0-build.12' }),
  )
  const payload = Buffer.from('fake-zip')
  const sha256 = createHash('sha256').update(payload).digest('hex')
  let dialogCount = 0

  try {
    const updater = createUpdater({
      app: {
        isPackaged: true,
        getVersion: () => '0.1.0',
        getPath: () => path.join(targetApp, 'Contents/MacOS/Cookie'),
        quit: () => {},
      },
      dialog: {
        showMessageBox: async () => {
          dialogCount += 1
          return { response: dialogCount === 1 ? 0 : 1 } // Download, then Later
        },
      },
      shell: { openExternal: async () => {} },
      platform: 'darwin',
      arch: 'arm64',
      resourcesPath: dir,
      fetchImpl: async (url) => {
        if (url.startsWith('https://api.github.com/')) {
          return { ok: true, json: async () => makeFakeRelease('v0.1.0-build.13', sha256) }
        }
        return makeBinaryResponse(payload)
      },
      execFileSyncImpl: (cmd, args) => {
        if (cmd === 'ditto') {
          fs.mkdirSync(path.join(args[3], 'Cookie.app/Contents'), { recursive: true })
          return ''
        }
        if (cmd === 'plutil') return 'online.infinitywave.cookie.desktop\n'
        return ''
      },
    })

    await updater.checkForUpdates({ manual: true })
    assert.equal(updater.getState(), 'ready')
    assert.equal(
      fs.readdirSync(dir).some((name) => name.startsWith('.Cookie.update-')),
      true,
    )
    updater.cleanup()
    assert.equal(
      fs.readdirSync(dir).some((name) => name.startsWith('.Cookie.update-')),
      false,
    )
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('updater blocks re-entrant checks while update dialog is open and cleans up mid-download staging dir on cleanup()', async () => {
  const dir = makeTempDir()
  const targetApp = path.join(dir, 'Cookie.app')
  fs.mkdirSync(path.join(targetApp, 'Contents/MacOS'), { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'build-info.json'),
    JSON.stringify({ version: '0.1.0', build: 12, tag: 'v0.1.0-build.12' }),
  )
  let releaseDialog
  let fetchCalls = 0
  let downloadSignal = null
  let rejectDownload

  try {
    const updater = createUpdater({
      app: {
        isPackaged: true,
        getVersion: () => '0.1.0',
        getPath: () => path.join(targetApp, 'Contents/MacOS/Cookie'),
        quit: () => {},
      },
      dialog: {
        showMessageBox: () =>
          new Promise((resolve) => {
            if (!releaseDialog) {
              releaseDialog = () => resolve({ response: 0 })
            } else {
              resolve({ response: 0 })
            }
          }),
      },
      shell: { openExternal: async () => {} },
      platform: 'darwin',
      arch: 'arm64',
      resourcesPath: dir,
      fetchImpl: (url, options = {}) => {
        fetchCalls += 1
        assert.ok(options.signal, 'fetch should include an AbortSignal')
        if (url.startsWith('https://api.github.com/')) {
          return Promise.resolve({
            ok: true,
            json: async () => makeFakeRelease('v0.1.0-build.13', 'a'.repeat(64)),
          })
        }
        downloadSignal = options.signal
        return new Promise((_resolve, reject) => {
          rejectDownload = reject
          options.signal.addEventListener('abort', () => reject(new Error('Aborted')))
        })
      },
    })

    const first = updater.checkForUpdates({ manual: true })
    // Wait until the prompt dialog is open.
    while (!releaseDialog) await new Promise((r) => setTimeout(r, 5))
    assert.equal(updater.getState(), 'prompting')
    assert.equal(updater.menuEnabled(), false)

    // Re-entrant check while dialog is open must be ignored.
    await updater.checkForUpdates({ manual: true })
    assert.equal(fetchCalls, 1)

    // Proceed to download, then quit mid-download via cleanup().
    releaseDialog()
    while (!downloadSignal) await new Promise((r) => setTimeout(r, 5))
    assert.equal(
      fs.readdirSync(dir).some((name) => name.startsWith('.Cookie.update-')),
      true,
    )
    updater.cleanup()
    assert.equal(downloadSignal.aborted, true)
    assert.equal(
      fs.readdirSync(dir).some((name) => name.startsWith('.Cookie.update-')),
      false,
    )
    if (rejectDownload) await first.catch(() => {})
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
