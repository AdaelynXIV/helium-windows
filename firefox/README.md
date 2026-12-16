# Foxium

Notes on how the fork works. It used to be called "Helium with Firefox
Support", and the install and profile folders still use that name so existing
installs keep their data.

## What's in it

- Firefox add-ons: on addons.mozilla.org the "Download Firefox" button turns
  into "Add to Foxium". The .xpi is downloaded in the background, converted to
  a Chromium extension and installed after the normal permission prompt. It
  doesn't show up in downloads.
- Chrome/Firefox filter on the Extensions page, in the puzzle-piece menu and
  for pinned icons. The page and menu also link to the matching store.
- Separate app: own install folder, profile and Start menu entry.
- First launch copies Helium's profile (passwords, extensions, bookmarks,
  settings). If Helium is running it asks you to close it first.
- The "download Firefox" banner on addons.mozilla.org is hidden.
- The Foxium button is a built-in extension in
  `firefox/chromium/components/foxium`, loaded the same way as Helium's
  built-in uBlock Origin and pinned once on first run. Hidden posts just get
  an attribute plus a stylesheet rule, so the sites' own scripts aren't
  touched.
- Updates: a daily workflow merges upstream Helium for Windows and builds it.
  Every build of `main` becomes the latest release, and installs update from
  there.

## How Firefox add-ons are converted

Firefox and Chromium both implement the WebExtensions API, so most add-ons
only need their manifest translated and a `browser.*` namespace provided,
which comes from Mozilla's
[webextension-polyfill](https://github.com/mozilla/webextension-polyfill)
(MPL-2.0). What doesn't carry over:

- Firefox-only APIs such as `contextualIdentities`, `theme`, `dns` and
  `webRequest.filterResponseData()`.
- In Manifest V3 add-ons, background scripts run in a service worker, without
  the DOM. Sidebars become side panels; Manifest V2 add-ons have none.
- Themes, dictionaries and language packs.

`.xpi` files from other sites are only installed if the `ExtensionInstallSources`
policy allows the site.

## Layout

- `firefox/patches/`: patches applied after Helium's and Helium for Windows',
  listed in `firefox/patches/series`.
- `firefox/chromium/`: files added to the Chromium source tree.
- `firefox/version.txt`: Foxium's version, used for releases and the update
  prompt. Bump the minor number for Foxium changes; the daily sync bumps the
  patch number.
- `firefox/revision.txt`: added to the build version (see
  `scripts/fork_version.py`). Bump it with every release.

Keeping these apart from upstream's files means that merging upstream changes
rarely conflicts.

## Update signing

The installers aren't code-signed, so updates are checked with an Ed25519
key instead. The public key is in `firefox/update_public_key.txt` and gets
compiled in. The private key is the `WINSPARKLE_PRIVATE_KEY` repo secret and
signs `appcast.xml` for each release. Without the secret, builds still work
but no release is published.
