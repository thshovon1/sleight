<div align="center">

<img src="docs/media/banner.webp" alt="Sleight. Your files, right where the upload button is. The picker shows a pasted screenshot and recent photos, with three selected." width="100%">

<br><br>

[![Download](https://img.shields.io/badge/Download-latest_release-3456db?style=for-the-badge&logo=github&logoColor=white)](https://github.com/thshovon1/sleight/releases/latest)
[![Version 3.0.0](https://img.shields.io/badge/version-3.0.0-8a6bff?style=for-the-badge)](CHANGELOG.md)
[![Chrome and Edge 123+](https://img.shields.io/badge/Chrome_and_Edge-123+-20c6d6?style=for-the-badge&logo=googlechrome&logoColor=white)](docs/user-guide.md#install)
[![MIT License](https://img.shields.io/badge/license-MIT-ff8f7a?style=for-the-badge)](LICENSE)

[![CI](https://github.com/thshovon1/sleight/actions/workflows/ci.yml/badge.svg)](https://github.com/thshovon1/sleight/actions/workflows/ci.yml)
[![Downloads](https://img.shields.io/github/downloads/thshovon1/sleight/total?style=flat-square&color=3456db)](https://github.com/thshovon1/sleight/releases)
[![Stars](https://img.shields.io/github/stars/thshovon1/sleight?style=flat-square&color=ff8f7a)](https://github.com/thshovon1/sleight/stargazers)
[![Last commit](https://img.shields.io/github/last-commit/thshovon1/sleight?style=flat-square&color=8a6bff)](https://github.com/thshovon1/sleight/commits)

**A better file picker for every website, with nothing sent anywhere.**

[Install](#-install) · [Features](#-features) · [Shortcuts](#%EF%B8%8F-shortcuts) · [Privacy](#-privacy) · [How it works](#-how-it-works) · [User guide](docs/user-guide.md) · [Development](#%EF%B8%8F-development)

<br>

<img src="docs/media/demo.webp" alt="Live demo: Add photos is clicked, Sleight opens, three photos are picked in order and attached to the page." width="92%">

<sub>Recorded with the real extension on a made-up website.</sub>

</div>

<br>

You take a screenshot or download an invoice, and a minute later a website asks you to upload it. The system dialog opens in some folder you didn't want.

**Sleight opens beside the upload button instead.** Your clipboard, recent downloads, pinned files and connected folders are already there, filtered to what the field accepts.

## ✨ Features

<table>
<tr>
<td width="50%" valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/gallery-dark.webp"><img src="docs/media/gallery-light.webp" alt="A gallery of recent photos with three selected in order and an Attach 3 photos button"></picture>
<h3>🖼️ A gallery for photos</h3>
Photo fields open as a gallery. Pick files in the order you want and rearrange them in the tray before you attach.
</td>
<td width="50%" valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/list-dark.webp"><img src="docs/media/list-light.webp" alt="A list of recent documents with thumbnails, sizes and dates"></picture>
<h3>📄 A list for documents</h3>
Document fields open as a list with sizes and dates. PDFs show their first page. You can save a layout for each site.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/search-dark.webp"><img src="docs/media/search-light.webp" alt="Searching for coast path finds a PDF and a text file by their contents"></picture>
<h3>🔎 Search the way you think</h3>
Try <code>photos under 2 MB</code> or <code>invoice from yesterday</code>. <b>Search inside files</b> finds words in PDFs and text files, on your computer.
</td>
<td width="50%" valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/quicklook-dark.webp"><img src="docs/media/quicklook-light.webp" alt="Quick Look showing a PDF page with a bar chart"></picture>
<h3>👁️ Quick Look</h3>
Press <kbd>Space</kbd> to check a file before you send it. Move through files with the arrow keys and zoom into images and PDF pages.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/prepare-dark.webp"><img src="docs/media/prepare-light.webp" alt="A photo compared before and after: 101 KB becomes 34.7 KB as WebP"></picture>
<h3>🪄 Prepare a batch</h3>
Rename, resize, convert and shrink several photos at once, or remove their location data. Compare each result with the original before you use it.
</td>
<td width="50%" valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/edit-dark.webp"><img src="docs/media/edit-light.webp" alt="The image editor with crop, pen and redact tools on a screenshot"></picture>
<h3>✂️ Crop, draw and redact</h3>
Cut a screenshot down to what matters, mark it up, or cover private details with a solid block. Your original file never changes.
</td>
</tr>
</table>

**And also**

- **Clipboard strip.** Paste several images one after another and pick from all of them. Files you copied in a file manager work too.
- **Capture area.** Drag over part of the page and attach the picture.
- **Pins and collections.** Keep copies of files you use often, such as a CV or a logo, in named groups.
- **Connected folders.** Add up to four folders that Sleight can read but never change.
- **Similar files.** Compare versions side by side and check whether two files are identical.
- **Your call.** **Browse PC** opens the normal dialog, holding <kbd>Shift</kbd> skips Sleight, and any site can be turned off.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/settings-dark.webp"><img src="docs/media/settings-light.webp" alt="Sleight's settings page with theme, file layout and motion options" width="100%"></picture>

## 📦 Install

Sleight needs desktop Chrome or Edge 123 or later. It isn't in a web store yet, so you load it yourself.

1. Download **`Sleight-3.0.0.zip`** from the [latest release](https://github.com/thshovon1/sleight/releases/latest) and extract it to a folder you'll keep.
2. Open `chrome://extensions` or `edge://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the folder that contains `manifest.json`.
4. To attach recent downloads, open Sleight's **Details** and check that **Allow access to file URLs** is on.
5. Refresh the tabs you already had open.

**Updating?** Replace the files in the same folder, press **Reload** on Sleight's card, then refresh your tabs. Keeping the folder keeps your settings and pins. The [user guide](docs/user-guide.md#update) has the details.

## ⌨️ Shortcuts

| Keys | In the picker |
|---|---|
| Arrow keys | Move between files |
| <kbd>Enter</kbd> | Choose the focused file |
| <kbd>Space</kbd> | Quick Look |
| <kbd>Ctrl</kbd>+<kbd>Enter</kbd> | Attach the selected files |
| <kbd>Ctrl</kbd>+<kbd>V</kbd> | Add what you copied |
| <kbd>/</kbd> | Jump to search |
| <kbd>Esc</kbd> | Clear the search or close |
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

Sleight is plain JavaScript with no build step. Load the [`sleight/`](sleight) folder as it is. The tests need Node 24, and packaging needs Python 3.

```bash
npm ci                            # test tools only, the extension has no npm dependencies
npm test                          # 188 offline tests
npx playwright install chromium   # once
npm run smoke                     # the browser suite, in Chromium
npm run package                   # release/Sleight-<version>.zip and its SHA-256
```

| Folder | What's inside |
|---|---|
| [`sleight/`](sleight) | The extension, exactly as it ships |
| [`tests/`](tests) | Offline tests and the browser suite |
| [`tools/`](tools) | Packaging, release notes, icons and a benchmark |
| [`docs/`](docs) | [User guide](docs/user-guide.md), [privacy](docs/privacy.md), [architecture](docs/architecture.md), [testing](docs/testing.md) |

The automated tests run on Linux with a made-up page. Windows, Edge and live websites still need the [checks by hand](docs/testing.md#checks-by-hand), so try new versions with files that don't matter first. [Known limitations](docs/known-limitations.md) are listed too.

Bug reports and ideas are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md), and report security problems privately as described in [SECURITY.md](SECURITY.md).

## 🙏 Credits

[PDF.js](https://github.com/mozilla/pdf.js) (Apache-2.0) shows PDFs and [Lucide](https://github.com/lucide-icons/lucide) (ISC) provides the icons. Both ship inside the extension, with their licenses in [`sleight/vendor`](sleight/vendor).

Sleight is released under the [MIT License](LICENSE).

<div align="center">
<br>
<a href="https://github.com/thshovon1/sleight/stargazers"><img src="https://img.shields.io/badge/Like_it%3F-Leave_a_star-3456db?style=for-the-badge&logo=github&logoColor=white" alt="Leave a star"></a>
<br><br>
<sub>Made by <a href="https://github.com/thshovon1">thshovon1</a></sub>
</div>
