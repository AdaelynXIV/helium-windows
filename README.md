# Foxium

A Chromium browser for Windows that can also run Firefox add-ons.

This is a personal project. I mostly use it to play around with Chromium,
[Helium](https://github.com/imputnet/helium) and Firefox extensions and see
what sticks. It's built on top of Helium, so you get everything Helium
already does, plus my own changes. Feel free to try it, but don't expect
polish or support.

## Download

Grab the installer from the [latest release](../../releases/latest)
(`foxium-<version>_x64-installer.exe`). Windows will warn you because it's
not signed: More info → Run anyway.

It installs next to Helium instead of replacing it, and copies your Helium
profile the first time you open it. After that it keeps itself up to date.

## What's in it

- Firefox add-ons from addons.mozilla.org. The "Download Firefox" button
  turns into "Add to Foxium".
- A Chrome / Firefox filter for your extensions (menu, extensions page,
  toolbar).
- The fox button next to the extensions button:
  - mute words or accounts on YouTube, Reddit and X, for good or just for a
    day/week/month
  - YouTube: skip sponsors ([SponsorBlock](https://sponsor.ajay.app/)), hide
    Shorts, autoplay off, dislikes back
    ([Return YouTube Dislike](https://returnyoutubedislike.com/))
  - X: hide ads, hide Who to follow and trends, start on Following
  - dark mode per site, picture-in-picture when you switch tabs
  - backup/restore for all of the above

Some add-ons won't work, mostly ones that need Firefox-only APIs. Themes
don't work either.

## Versions

Foxium has its own version numbers (1.3.0 and so on). The release title
says which Helium version it's built on. When Helium updates, Foxium picks
it up within a day or so.

## Building

Same as upstream: see
[helium-windows](https://github.com/imputnet/helium-windows#building).
Foxium's own bits live in [`firefox/`](firefox/), with some notes in
[firefox/README.md](firefox/README.md).

## Credits and license

Built on [Helium](https://github.com/imputnet/helium) and
[helium-windows](https://github.com/imputnet/helium-windows) by imput, which
are based on [ungoogled-chromium](https://github.com/ungoogled-software/ungoogled-chromium).
Not affiliated with any of them.

GPL-3.0, see [LICENSE](LICENSE). Code taken from other projects keeps its
own license (for example ungoogled-chromium's
[BSD 3-Clause license](LICENSE.ungoogled_chromium), and Mozilla's
webextension-polyfill under MPL-2.0).
