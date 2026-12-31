# Cookie Desktop

The Cookie web app (`https://mail.infinitywave.online`) as a Mac app. The
Electron window adds these features:

- **Switch views with the keyboard.** Press `Cmd+1` for Today, `Cmd+2`
  for Mail, `Cmd+3` for Plan, `Cmd+4` for Docs or `Cmd+5` for Automations, the
  order of the menu bar. Hold `Cmd` to see each link's number beneath it.
- **Open Settings from the menu bar.** Choose **Cookie → Settings…** or press
  `Cmd+,`.
- **Closing the window keeps the app running.** The red button and `Cmd+W`
  hide the window; click the Dock icon to bring it back. `Cmd+Q` quits.
- **The Dock badge stays current while the window is closed.** The page keeps
  running in the background, and its existing `navigator.setAppBadge` calls
  are routed to the Dock.

- **Menu bar item with quick add.** The macOS menu bar shows the unread mail
  count and today's next calendar event beside Cookie's icon. Click it to see
  both summaries and quickly add a task (Inbox or Due today) or a note without
  opening the main window.

- **New mail raises a notification.** When the unread count rises while the
  window is closed or in the background, macOS shows the new email's subject
  with its preview underneath; clicking it opens the window. Nothing is shown while you are
  in the app. Turn it off in System Settings → Notifications → Cookie.

- **Self-updating.** Packaged macOS releases check GitHub Releases on launch
  (and every 6 hours), or immediately from **Cookie → Check for Updates…**.
  Downloads are verified against GitHub's SHA-256 digest and ad-hoc code
  signature, then swapped into place on restart while keeping your login.

- **Default mail app.** Choose **Cookie → Set Cookie as Default Mail App…** (or
  pick Cookie in Mail → Settings → General → Default email reader). Clicking a
  `mailto:` link then opens Cookie's composer with its recipients, subject and
  body filled in. Links clicked inside Cookie open the composer directly, both
  here and in Cookie-Web in a browser.

Links to other sites open in the default browser.

## Install a release

1. Download the zip for your Mac from the
   [latest release](https://github.com/allistera/Cookie-Desktop/releases/latest):
   `Cookie-mac-arm64.zip` for Apple Silicon, `Cookie-mac-x64.zip` for Intel.
2. Unzip it and drag `Cookie.app` into `/Applications`.
3. Clear the download quarantine once. The app is signed ad hoc rather than
   with an Apple Developer ID, so macOS refuses to open a downloaded copy
   until you do:

   ```sh
   xattr -dr com.apple.quarantine /Applications/Cookie.app
   ```

4. Open Cookie and log in. To keep it in the Dock, right-click its icon and
   choose Options → Keep in Dock.

Once installed from a release that includes the updater, Cookie updates itself
from **Cookie → Check for Updates…** or on its periodic background check.
Older builds without the updater need one manual replacement from the latest
release; your login is kept.

## Run from source

Needs Node 22 or newer (CI uses the version in `.nvmrc`).

```sh
npm install
npm start
```

`npm start` opens the app straight from this folder, with no packaging step.
To point it at another deployment, such as a local Cookie-Web dev server, set
`COOKIE_URL`:

```sh
COOKIE_URL=http://localhost:5173 npm start
```

## Build the app yourself

```sh
npm run build
```

This writes `out/Cookie-darwin-<arch>/Cookie.app` for the Mac you run it on.
A copy built locally is not quarantined, so it opens without the `xattr`
step. Set `BUILD_ARCH=x64` or `BUILD_ARCH=arm64` to build for the other Mac
architecture.

## Checks

| Command                | What it does                                                  |
| ---------------------- | ------------------------------------------------------------- |
| `npm run lint`         | ESLint                                                        |
| `npm run format:check` | Prettier, without writing (`npm run format` to fix)           |
| `npm run test:unit`    | Unit tests for shortcuts, URLs, badges and user-agent rules   |
| `npm run test:smoke`   | Runs the real app against a stand-in page (headless on Linux) |
| `npm test`             | Unit tests, then the smoke test                               |

## How it is laid out

- `main.js` creates the window and macOS menu bar tray, and owns hide-on-close,
  the Dock badge, the menu bar quick-add popover, the default mail app
  registration, `mailto:` hand-off, and where links open.
- `preload.js` supplies `navigator.setAppBadge` and `clearAppBadge` to the
  page, which Electron does not ship, takes the page's newest unread mail
  and next calendar event, relays quick-add submissions and in-app navigation,
  delivers `mailto:` and notification actions to the page, and reports the
  page's colours.
- `menubar.html`, `menubar.js`, and `menubar-preload.js` implement the macOS
  menu bar quick-add popover for tasks and notes.
- `assets/trayTemplate.png` and `assets/trayTemplate@2x.png` provide the
  monochrome template icon for the macOS menu bar.
- `titlebar.html` is the title bar the window draws on macOS in place of the
  system one, so it can take the page's colours in light and dark themes. It
  shows no title.
- `lib/policy.js` holds the decisions with no Electron in them, so they can
  be unit tested.
- `lib/updater.js` checks GitHub Releases, verifies the downloaded zip's
  SHA-256 digest and bundle signature, and swaps `Cookie.app` on restart.
  A download may take as long as the connection needs; it is given up only
  after 60 seconds without any data.

## Releases

Pull requests run `.github/workflows/ci.yml`. Every push to `main` runs
`.github/workflows/release.yml`: it repeats the checks, builds `Cookie.app`
for Apple Silicon and Intel, and publishes both zips on a GitHub release
tagged `v<version>-build.<run number>`.
