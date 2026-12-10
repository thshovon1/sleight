<div align="center">

<img src="assets/icons/sleight.svg" width="96" height="96" alt="Sleight icon: three cards fanned like a magician's hand">

# Sleight

**Your clipboard and recent downloads, one click away from every upload button.**

A Chrome extension that puts what you just copied or downloaded right next to the upload button, so you stop digging through folders.

[![Version 1.4.1](https://img.shields.io/badge/version-1.4.1-2c5ae9?style=flat-square)](CHANGELOG.md)
[![Chrome 123+](https://img.shields.io/badge/Chrome-123%2B-2c5ae9?style=flat-square&logo=googlechrome&logoColor=white)](docs/user-guide.md#install)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-5b3fea?style=flat-square)](docs/architecture.md)
[![No network requests](https://img.shields.io/badge/network-none-18794e?style=flat-square)](docs/privacy.md)
[![TypeScript strict](https://img.shields.io/badge/TypeScript-strict-3178c6?style=flat-square&logo=typescript&logoColor=white)](tsconfig.json)
[![MIT License](https://img.shields.io/badge/license-MIT-565c68?style=flat-square)](LICENSE)

[Install](#install) · [User guide](docs/user-guide.md) · [Privacy](docs/privacy.md) · [How it works](docs/architecture.md) · [Changelog](CHANGELOG.md)

</div>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/hero-dark.png">
  <img src="docs/media/hero-light.png" alt="A help-desk form with Sleight's panel open under its Add files button. On the left, the Clipboard column holds a screenshot just taken. On the right, Recent downloads shows eight files: photos, a PDF, a chart, a video, a spreadsheet, a logo, notes and a ZIP.">
</picture>

## Why Sleight

You take a screenshot, or download an invoice, and a minute later a website asks you to upload it. The system dialog opens in some folder you didn't want, and you go hunting.

Sleight replaces that hunt with one click. Click any upload button and a small panel opens beside it. What you just copied is on the left and what you just downloaded is on the right, already filtered to what the field accepts. Everything else is one click away in the normal dialog.

There is nothing to set up. It works on every website as soon as it's installed, and nothing ever leaves your computer.

## Features

<table>
<tr>
<td width="50%" valign="top">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/copied-dark.png">
  <img src="docs/media/copied-light.png" alt="The panel with four files copied in File Explorer in the Clipboard column, and an Attach all 4 button.">
</picture>

**The whole system clipboard.** Win+Shift+S snips, images copied in any app, and files copied in File Explorer, under their own names. Several copied files? **Attach all** at once.

</td>
<td width="50%" valign="top">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/select-dark.png">
  <img src="docs/media/select-light.png" alt="Three downloads selected with check marks, and an Attach 3 files button in the panel's footer.">
</picture>

**Pick several.** Ctrl+click tiles, or click the circle on a tile, to gather files from your clipboard and your downloads, then attach them together.

</td>
</tr>
<tr>
<td width="50%" valign="top">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/crop-dark.png">
  <img src="docs/media/crop-light.png" alt="The crop view framing an error message in a screenshot, with X, Y, W and H fields and an Attach crop button.">
</picture>

**Crop before you attach.** Frame just the part that matters by dragging, or with exact pixel values. The original stays untouched.

</td>
<td width="50%" valign="top">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/menu-dark.png">
  <img src="docs/media/menu-light.png" alt="A PDF-only field showing just the one PDF download, with the options menu open: Don't open Sleight on helpdesk.example, and Sleight settings.">
</picture>

**Only what fits, and your call.** A PDF field shows PDFs, a photo field shows pictures. Any site can be switched back to the normal dialog in two clicks.

</td>
</tr>
</table>

### And also

- **Recent downloads**, newest first, with previews. Files moved or deleted since are marked **Missing**.
- **Capture area** from the toolbar: drag over part of a page, and the capture waits in the panel for your next upload.
- **Smart conversion.** A copied picture becomes a JPEG for a JPEG-only passport photo field.
- **Works in the hard places**: in cross-origin frames, on pages that block clipboard access, and with file pickers a site opens from script, as chat and mail apps often do.
- **Keyboard first.** Arrow keys, Enter, Space and Escape, with focus returned to the page. Light and dark themes, WCAG AA contrast.
- **Fast.** The panel is on screen within 90 ms of a click the first time, and in about 50 ms after that. On a page, Sleight does nothing until you click an upload button. See [performance](docs/performance.md).

## Install

Sleight needs desktop Chrome 123 or later. It is not on the Chrome Web Store yet.

1. Download **`sleight-1.4.1.zip`** from the [latest release](../../releases/latest) and extract it to a folder you'll keep.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the folder that contains `manifest.json`.

Tabs that are already open start using Sleight straight away. To update, replace the folder's contents and click reload on Sleight's card. The [user guide](docs/user-guide.md#install) has the details, including how to check the download's SHA-256.

## Using it

| To… | Do this |
|---|---|
| Attach your latest screenshot or copied file | Click the upload button, then the tile in **Clipboard** |
| Attach a recent download | Click the upload button, then its tile in **Recent downloads** |
| Attach several files | Ctrl+click tiles, then **Attach N files** |
| Crop a picture first | **Crop** under the clipboard image, or the crop button on a tile |
| Browse your disk instead | **Show all files** |
| Turn Sleight off for a site | **⋯** in the panel, or the switch in the toolbar menu |

Everything else is in the [user guide](docs/user-guide.md).

## Privacy

Sleight makes **no network requests**: no servers, no analytics, no remote code. The panel runs in an extension frame the website cannot read, so a site sees only the file you pick. The clipboard is read only while the panel is open and is never stored.

| Permission | Used for |
|---|---|
| All sites | Noticing upload clicks on every website, and reading the download you attach |
| `downloads` | Listing recent downloads, and saving crops |
| `clipboardRead` | Showing your clipboard while the panel is open |
| `scripting` | Starting in tabs already open at install, and the capture overlay |
| `storage` | Remembering sites you turned off, and a pending capture |

See [privacy and permissions](docs/privacy.md) for exactly what is kept, and for how long.

## Development

Sleight is strict TypeScript with no runtime dependencies, bundled by esbuild. It needs Node.js 22.6 or later.

```bash
npm ci
```

```bash
npm test
```

```bash
npm run release
```

`npm test` type-checks, builds, and runs the unit tests and the end-to-end suite in real Chromium. `npm run release` writes `release/sleight-<version>/`, a reproducible ZIP, and its SHA-256. To try your build, load `dist/` with **Load unpacked**.

```
src/
├── background/sw.ts      service worker: sessions, capture, per-site off list
├── content/              upload-click handling, page hook, capture overlay
├── chooser/              the panel and its image worker
├── popup/  settings/     toolbar menu and settings page
├── shared/               accept rules, names, downloads, preview cache, crop maths
└── ui/tokens.css         the design system
test/                     unit tests, Playwright suite, upload test site, fixtures
scripts/                  build, package, icons, fixtures, test runners, README pictures
```

Read [how it works](docs/architecture.md) and [testing](docs/testing.md) before a larger change.

## Status

Sleight's automated tests run on Linux, in Chrome 123 and 158. Windows 11 and live sites still need the [manual smoke test](docs/manual-smoke-test.md), and there are a few [known limitations](docs/known-limitations.md) worth reading before you rely on it.

## Contributing

Bug reports, ideas and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) first, and report security issues privately as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
