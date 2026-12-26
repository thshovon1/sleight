# Changelog

All notable changes to Sleight are listed here. The tags of 1.3.0 to 1.4.0 hold the packaged extension, and the source starts at 1.4.1. Packages of 1.0.0 to 1.2.0 aren't available. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [4.0.0] - 2026-12-26

### Added

- **Preview pane** beside the files. Space or the eye opens it, the arrow keys move it, and its own button adds or removes the file. In a narrow window it takes the place of the list.
- **New clipboard item** button when a copied image arrives while you are further down the list.
- Long file names keep their ending visible, so `Report … v3 final.pdf` and `Report … v4 final.pdf` stay easy to tell apart.

### Changed

- **Pasted and copied images appear at once.** You can attach them right away, and checking for duplicates happens afterwards.
- **The list has one size** from the moment it opens. Late clipboard items, downloads and selections no longer resize or move it. Only the full preview and the editors make the panel taller.
- A file that arrives while you press the mouse button no longer changes what the click chooses. The file under the pointer stays in place when others are inserted above it.
- One press of Esc closes one level: dialog, preview, filters, picker.
- Menus, dialogs, the editor and the full preview load on first use.
- New design for the picker, toolbar menu, settings and every dialog, in dark and light.
- The permissions, the storage format and all limits are the same as in 3.0.0.

## [3.0.0] - 2026-12-17

### Added

- **Adaptive layout.** Photo fields open a gallery and document fields open a list. You can save a layout for each site.
- **Quick Look.** Press Space to preview a file, use the arrow keys to move on, and zoom into images and PDF pages. PDFs and videos have thumbnails.
- **Search by phrase**, such as `photos under 2 MB` or `invoice from yesterday`. **Search inside files** reads text files and PDFs on your computer when you ask for it.
- **Review similar files** side by side and check for exact matches.
- **Prepare** renames a batch, resizes and converts images, limits their size and removes metadata. You compare the results before you use them.
- **Workspace** groups pins into collections. Ranking files by use is optional and off by default.

### Changed

- Pasting an image or typing a search reuses the cards already on screen. Long lists load only the rows you can see.
- The permissions are the same as in 2.1.0.

## [2.1.0] - 2026-12-14

### Added

- Paste several images one after another. The newest comes first, and earlier ones stay in the picker.
- **Remember images** in the toolbar keeps clipboard images for the next upload, for up to 30 minutes.
- **Capture area** is in the picker's More menu.

### Changed

- New S mark in the toolbar, the settings and the picker.

## [2.0.0] - 2026-12-14

A rewrite. Sleight now runs straight from the `sleight/` folder as plain JavaScript, with no build step.

### Added

- A wider picker with **Recent**, **Pinned** and **Folders** tabs, search, type filters, and gallery and list views.
- **Pins** keep a copy of a file you use often. **Folders** connects up to four read-only folders.
- **Previews** for images, PDFs, text and video inside the picker.
- **Image editor**: crop, resize, rotate, pen, solid redaction, PNG, JPEG or WebP output, and a size limit. It works on a copy.
- **Selection tray**: reorder or remove files before you attach them, with a warning for exact duplicates.
- Optional clipboard history for files you save, kept for up to 30 minutes.

### Changed

- Embedded fields from another site ask you to confirm the destination.
- The permissions are the same as in 1.4.1.

## [1.4.1] - 2026-12-10

### Fixed

- **Crop view no longer flickers.** With classic scrollbars, as Chrome shows them on Windows, the panel measured the crop view 8 px short, so the view scrolled. The scrollbar then narrowed it, the size line rewrapped, and the panel kept switching between two heights. The panel now reads the crop view's real padding.
- **No leftover scrollbar after picking several files.** When the "Attach N files" bar appeared, the panel measured its grid while a scrollbar narrowed it, and sized itself a few pixels short. Chrome then kept the scrollbar for good. The panel now measures its content at full width.
- The panel measures its layout, not its entrance animation, so a size taken while it scales in is never a few pixels short.

### Added

- `npm run media` rebuilds the README pictures from the real extension (`test/e2e/media.spec.ts`, `scripts/make-media.mjs`).
- Regression tests for all three sizing fixes. Each one fails on 1.4.0 and passes now in a headed run with classic scrollbars.

## [1.4.0] - 2026-12-10

### Added

- **The system clipboard, not just pictures.** Files copied in File Explorer (Ctrl+C) appear in the Clipboard column under their own names, alongside screenshots and copied images from any app.
- Several copied files show as a grid with a count; on fields that take several, **Attach all** attaches them together.
- The clipboard is read again whenever you come back to the panel, and Ctrl+V in the panel works too.
- A sticky "Reading…" status while large files are read.

### Changed

- The clipboard is read on every page, including pages and cross-origin frames whose Permissions-Policy blocks clipboard access.
- The panel starts reading the clipboard and the download list as soon as it loads, before it knows which field it is for.
- Faster to open: 88 ms first open and 50 ms after that (from 110 ms and 66 ms).
- Smaller service worker (about 7 KB). It only wakes for Sleight's own work.

### Fixed

- Attaching a large copied file no longer crashes the page's renderer: the bytes are copied in 8 MB parts first.
- Copied folders, and files moved or deleted since they were copied, are left out instead of failing on attach.

## [1.3.2] - 2026-12-10

### Added

- File pickers a site opens from script reach Sleight too, as Microsoft Teams and other chat and mail apps do. This covers file fields the site never adds to the page, and `showPicker()`. It is done by a 1.6 KB hook in the page's own world.

## [1.3.1] - 2026-12-10

### Changed

- Finished panel header: a ⋯ options menu with the per-site switch and settings, and a separate close button.

## [1.3.0] - 2026-12-10

### Changed

- **Framepick is now Sleight**, with a new "Pick a card" icon. Updating in place keeps your settings, including the sites you turned off.

## 1.2.0 - 2026-12-10

### Added

- A design system (`src/ui/tokens.css`) shared by the panel, the toolbar menu, the settings page and the capture overlay. It covers light and dark themes, and every colour pair meets WCAG AA.
- A preview cache: small previews of downloaded pictures, so later opens skip decoding.

### Changed

- Pictures are decoded and shrunk in a worker, never on the panel's main thread.

### Fixed

- Fixes from a module-by-module review, each with an edge-case test.

## 1.1.0 - 2026-12-10

### Changed

- **No setup.** It works on every site as soon as it is installed. Per-site enabling was replaced by a per-site off switch.
- New panel layout: Clipboard on the left, Recent downloads on the right, **Show all files** on top.
- When there is nothing useful to show, the system dialog opens straight away.

## 1.0.0 - 2026-12-09

### Added

- First release, as Framepick: a panel in place of the file dialog, with the clipboard image, recent downloads filtered by the field's `accept` rule, crop, and **Capture area**.

[4.0.0]: https://github.com/thshovon1/sleight/releases/tag/v4.0.0
[3.0.0]: https://github.com/thshovon1/sleight/releases/tag/v3.0.0
[2.1.0]: https://github.com/thshovon1/sleight/releases/tag/v2.1.0
[2.0.0]: https://github.com/thshovon1/sleight/releases/tag/v2.0.0
[1.4.1]: https://github.com/thshovon1/sleight/releases/tag/v1.4.1
[1.4.0]: https://github.com/thshovon1/sleight/releases/tag/v1.4.0
[1.3.2]: https://github.com/thshovon1/sleight/releases/tag/v1.3.2
[1.3.1]: https://github.com/thshovon1/sleight/releases/tag/v1.3.1
[1.3.0]: https://github.com/thshovon1/sleight/releases/tag/v1.3.0
