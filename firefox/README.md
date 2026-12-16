# Foxium

Foxium builds Helium for Windows with support for Firefox add-ons, as a
separate app that installs next to Helium. (It was first called "Helium with
Firefox Support", which is still the name of its install and profile folders.)

## What it adds

- **Firefox add-ons.** On addons.mozilla.org, an extension's "Download Firefox"
  button becomes "Add to Helium". The add-on is fetched in the background,
  converted into a Chromium extension and installed after the usual permission
  prompt. Nothing shows up in the downloads list.
- **Chrome/Firefox switch.** The Extensions page, the extensions (puzzle piece)
  menu and the pinned extension icons next to the address bar can show all
  extensions, only Chrome extensions or only Firefox add-ons. The page and menu
  link to the matching store.
- **Separate app.** It installs as *Foxium*, with its own
  install folder, profile and Start menu entry, so it doesn't replace Helium.
- **Your Helium data.** On first launch it copies Helium's profile: passwords,
  extensions, bookmarks and settings. If Helium is open, it asks you to close
  it first. After that, the two browsers are independent.
- **No "download Firefox" banner** on addons.mozilla.org.
- **Foxium settings.** A built-in extension (`firefox/chromium/components/foxium`,
  loaded like Helium's built-in uBlock Origin) adds a button next to the
  extensions button, pinned once on first run. It has muted words and
  accounts (optionally temporary) for YouTube, Reddit and X, YouTube and X
  clean-ups (SponsorBlock, Shorts, autoplay, dislike counts; ads,
  suggestions, the Following tab), dark mode per site, automatic
  picture-in-picture, and backups of its settings. Hidden items are only marked with an attribute and hidden by a
  stylesheet, so the sites' own scripts keep working.
- **Updates.** Every day, a workflow merges new upstream Helium for Windows
  changes and builds them. Each build of `main` is published as the latest
  release, and installed copies update themselves from it.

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
- `firefox/version.txt`: the fork's own version, shown on releases and in the
  update prompt. Bump the minor part for the fork's own changes.
- `firefox/revision.txt`: added to the build version (see
  `scripts/fork_version.py`); bump it with every fork release.

Keeping these apart from upstream's files means that merging upstream changes
rarely conflicts.

## Update signing

Updates are verified with an Ed25519 key, since the installers have no
code-signing certificate:

- the public key, base64-encoded, in the repository variable
  `WINSPARKLE_ED_KEY`, which is compiled into each build;
- the private key, base64-encoded, in the repository secret
  `WINSPARKLE_PRIVATE_KEY`, which signs each release's `appcast.xml`.

Without them, builds still work but don't update themselves, and no release is
published.
