<div align="center">

<img src="docs/media/banner.webp" alt="Sleight. Your files, right where the upload button is. The picker shows recent photos with two selected and a third in the preview." width="100%">

<br><br>

[![Download](https://img.shields.io/badge/Download-latest_release-3456db?style=for-the-badge&logo=github&logoColor=white)](https://github.com/thshovon1/sleight/releases/latest)
[![Version 4.0.0](https://img.shields.io/badge/version-4.0.0-8a5cf5?style=for-the-badge)](CHANGELOG.md)
[![Chrome and Edge 123+](https://img.shields.io/badge/Chrome_and_Edge-123+-1fb5cb?style=for-the-badge&logo=googlechrome&logoColor=white)](#-install)
[![MIT License](https://img.shields.io/badge/license-MIT-f07a64?style=for-the-badge)](LICENSE)

**A better file picker for every website, with nothing sent anywhere.**

[Install](#-install) · [Features](#-features) · [Speed](#-speed) · [Shortcuts](#%EF%B8%8F-shortcuts) · [Privacy](#-privacy) · [How it works](#-how-it-works) · [User guide](docs/user-guide.md) · [All versions](https://github.com/thshovon1/sleight/releases)

<br>

<img src="docs/media/demo.webp" alt="Demo: Add photos is clicked, Sleight opens, two photos are picked, a third is previewed and added, and all three are attached to the page." width="92%">

<br>

<sub>Recorded with the real extension on a made-up website.</sub>

</div>

<br>

You take a screenshot or download an invoice, and a minute later a website asks you to upload it. The system dialog opens in some folder you didn't want.

**Sleight opens beside the upload button instead.** Your clipboard, recent downloads, pinned files and connected folders are already there, filtered to what the field accepts.

## 🆕 New in 4.0

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/document-dark.webp"><img src="docs/media/document-light.webp" alt="A list of documents with a preview of a PDF report beside it" width="100%"></picture>

- **Preview beside your files.** Press <kbd>Space</kbd> or click the eye. The arrow keys move the preview, and one button adds the file.
- **Paste and go.** Pasted images appear at once and are ready to attach.
- **Nothing jumps.** The list keeps one size, so late files never move what you're about to click.
- **A new design** for the picker, toolbar menu, settings and every dialog, in dark and light.

Same permissions as 3.0, and every 3.0 feature is still there. The [changelog](CHANGELOG.md#400---2026-12-26) has the full list.

## ✨ Features

<table>
<tr>
<td width="50%" valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/gallery-dark.webp"><img src="docs/media/gallery-light.webp" alt="A gallery of recent photos with three selected in order and an Attach 3 photos button"></picture>
<h3>🖼️ A gallery for photos</h3>
Photo fields open as a gallery. Pick files in the order you want and rearrange them before you attach.
</td>
<td width="50%" valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/list-dark.webp"><img src="docs/media/list-light.webp" alt="A list of recent documents with thumbnails, dates, sizes and types"></picture>
<h3>📄 A list for documents</h3>
Document fields open as a list with dates and sizes. PDFs show their first page. You can save a layout for each site.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/clipboard-dark.webp"><img src="docs/media/clipboard-light.webp" alt="Three pasted images above the recent downloads, two of them selected"></picture>
<h3>📋 Your clipboard, collected</h3>
Paste several images one after another and pick from all of them. Files you copied in a file manager work too.
</td>
<td width="50%" valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/search-dark.webp"><img src="docs/media/search-light.webp" alt="Searching for photos under 100 KB shows six results"></picture>
<h3>🔎 Search the way you think</h3>
Try <code>photos under 2 MB</code> or <code>invoice from yesterday</code>. <b>Search inside files</b> finds words in PDFs and text files, on your computer.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/prepare-dark.webp"><img src="docs/media/prepare-light.webp" alt="A photo compared before and after: 79.4 KB becomes 37.9 KB as WebP"></picture>
<h3>🪄 Prepare a batch</h3>
Rename, resize, convert and shrink several photos at once, or remove their location data. Compare each result with the original first.
</td>
<td width="50%" valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/editor-dark.webp"><img src="docs/media/editor-light.webp" alt="The image editor with a black box over an account name in a screenshot"></picture>
<h3>✂️ Crop, draw and redact</h3>
Cut a screenshot down to what matters, mark it up, or cover private details with a solid block. Your original never changes.
</td>
</tr>
</table>

**And also**

- **Capture area.** Drag over part of the page and attach the picture.
- **Pins and collections.** Keep copies of files you use often, such as a CV or a logo, in named groups.
- **Connected folders.** Add up to four folders that Sleight can read but never change.
- **Similar files.** Compare versions side by side and check whether two files are identical.
- **Your call.** **Browse PC** opens the normal dialog, holding <kbd>Shift</kbd> skips Sleight, and any site can be turned off.

## ⚡ Speed

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/speed-dark.svg"><img src="docs/media/speed-light.svg" alt="Median times in 3.0 and 4.0. Paste eight images until the first is usable: 107 and 13 ms. Choose a file until Attach stands still: 273 and 64 ms. Open with an image already on the clipboard: 100 and 77 ms. First open in a new browser: 95 and 80 ms. Open again: 56 and 54 ms. Preview another file: 27 and 37 ms." width="100%"></picture>

Both versions ran in turns on the same Linux computer, in the same Chromium, with the same files. Your computer will give other numbers. Opening another preview takes a little longer, because the picker now makes room for the pane. The [release review](docs/release-review.md#speed-compared-with-30) has every measurement, and the [raw data](docs/evidence) is in this repository.

## 📦 Install

Sleight needs desktop Chrome or Edge 123 or later. It isn't in a web store yet, so you load it yourself.

1. Download **`Sleight-4.0.0.zip`** from the [latest release](https://github.com/thshovon1/sleight/releases/latest) and extract it to a folder you'll keep.
2. Open `chrome://extensions` or `edge://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the folder that contains `manifest.json`.
4. To attach recent downloads, open Sleight's **Details** and check that **Allow access to file URLs** is on.
5. Refresh the tabs you already had open.

**Updating?** Copy your current Sleight folder somewhere safe. Empty the original folder, extract the new ZIP into it, press **Reload** on Sleight's card and refresh your tabs. Your settings and pins stay. Don't press **Remove**, because that deletes them. To go back, put the old files into the same folder and reload. The [user guide](docs/user-guide.md#update) has the details.

## ⌨️ Shortcuts

| Keys | In the picker |
|---|---|
| Arrow keys | Move between files |
| <kbd>Enter</kbd> | Choose the focused file |
| <kbd>Space</kbd> | Open or close the preview |
| <kbd>Ctrl</kbd>+<kbd>Enter</kbd> | Attach the selected files |
| <kbd>Ctrl</kbd>+<kbd>V</kbd> | Add what you copied |
| <kbd>/</kbd> | Jump to search |
| <kbd>Page Up</kbd> <kbd>Page Down</kbd> | Turn PDF pages in the preview |
| <kbd>+</kbd> <kbd>-</kbd> <kbd>0</kbd> | Zoom in, zoom out, fit |
| <kbd>Esc</kbd> | Close the preview, clear the search, then close |
| <kbd>Shift</kbd>+click on an upload button | Open the system dialog instead |

## 🔒 Privacy

Sleight has **no server, no account and no analytics**. Files are read, searched and converted on your computer. A website receives only the files you attach, and it can't look into the picker.

| Permission | Used for |
|---|---|
| All websites | Noticing upload buttons, and capturing part of the page when you ask |
| `downloads` | Listing your recent downloads |
| `clipboardRead` | Showing your clipboard while the picker is open |
| `scripting` | Starting in open tabs, and the capture overlay |
| `storage` | Your settings, and a capture that is waiting to be used |

[docs/privacy.md](docs/privacy.md) lists what is kept and for how long.

## 🧭 How it works

```mermaid
sequenceDiagram
    actor You
    participant Site as Website
    participant Bridge as Sleight's bridge
    participant Picker as Sleight's picker
    You->>Site: Click an upload button
    Site->>Bridge: The click reaches a file field
    Bridge->>Picker: Open with a single-use session
    Note over Picker: Clipboard, downloads, pins and folders<br/>stay on this side
    You->>Picker: Pick, preview, prepare
    Picker->>Bridge: Only the chosen files, over a private port
    Bridge->>Site: Fill the field as the browser would
```

More in [docs/architecture.md](docs/architecture.md).

## 🛠️ Development

[![CI](https://github.com/thshovon1/sleight/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/thshovon1/sleight/actions/workflows/ci.yml)

Sleight is plain JavaScript with no build step. Load the [`sleight/`](sleight) folder as it is. The tests need Node 24, and packaging needs Python 3.

```bash
npm ci                            # test tools only, the extension has no npm dependencies
npm test                          # 348 offline tests
npx playwright install chromium   # once
npm run smoke                     # the main browser suite, in Chromium
npm run browser                   # the longer browser suites
npm run package                   # the release ZIPs and their SHA-256 files
```

| Folder | What's inside |
|---|---|
| [`sleight/`](sleight) | The extension, exactly as it ships |
| [`tests/`](tests) | Offline tests and the browser suites |
| [`bench/`](bench) | Browser benchmarks, the leak check and the screenshot tool |
| [`tools/`](tools) | Packaging, release notes and icons |
| [`docs/`](docs) | [User guide](docs/user-guide.md), [privacy](docs/privacy.md), [architecture](docs/architecture.md), [testing](docs/testing.md), [release review](docs/release-review.md) |

The automated tests run on Linux with made-up pages. Chrome and Edge on Windows, and live websites, still need the [checks by hand](docs/testing.md#checks-by-hand), so try a new version with files that don't matter first. [Known limitations](docs/known-limitations.md) are listed too.

Bug reports and ideas are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md), and report security problems privately as described in [SECURITY.md](SECURITY.md).

## 🙏 Credits

[PDF.js](https://github.com/mozilla/pdf.js) (Apache-2.0) shows PDFs and [Lucide](https://github.com/lucide-icons/lucide) (ISC) provides the icons. Both ship inside the extension, with their licenses in [`sleight/vendor`](sleight/vendor).

Sleight is released under the [MIT License](LICENSE).

<div align="center">
<br>
<a href="https://github.com/thshovon1/sleight/releases/latest"><img src="https://img.shields.io/badge/Get_Sleight-latest_release-3456db?style=for-the-badge&logo=github&logoColor=white" alt="Get the latest release"></a>
<br><br>
<sub>Made by <a href="https://github.com/thshovon1">thshovon1</a></sub>
</div>
