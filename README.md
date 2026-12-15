# Cookie Desktop

A thin Electron window around the Cookie web app (`https://mail.infinitywave.online`).
It exists for two things an installed browser app cannot do on macOS:

- **Closing the window keeps the app running.** The red button and `Cmd+W`
  hide the window; click the Dock icon to bring it back. `Cmd+Q` quits.
- **The Dock badge stays current while the window is closed.** The page keeps
  running in the background, and its existing `navigator.setAppBadge` calls
  are routed to the Dock. Cookie-Web needs no desktop-specific code.

Links to other sites open in the default browser.

## Build and install (on the Mac)

Needs Node 22 or newer. Set `BUILD_ARCH=x64` or `BUILD_ARCH=arm64` to build for
the other Mac architecture.

```sh
npm install
npm run build
```

This writes `out/Cookie-darwin-<arch>/Cookie.app`. Drag it into
`/Applications`. The app is signed ad hoc, so it runs on the Mac that built
it; to share it with other Macs it would need a Developer ID signature and
notarisation.

`npm start` runs it without packaging. `npm test` runs a smoke test of the
window and badge behaviour against a stand-in page.

Set `COOKIE_URL` to point the app at another deployment, for example
`COOKIE_URL=http://localhost:5173 npm start`.

## Releases

Every push to `main` runs `.github/workflows/release.yml`: it runs the smoke
test, builds `Cookie.app` for Apple Silicon and Intel, and publishes both as
zips on a GitHub release tagged `v<version>-build.<run number>`.

A downloaded build is quarantined by macOS, and the ad hoc signature does not
satisfy Gatekeeper. After moving the app to `/Applications`, clear the flag
once:

```sh
xattr -dr com.apple.quarantine /Applications/Cookie.app
```
