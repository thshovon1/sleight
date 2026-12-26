> [!NOTE]
> Built on 10 December 2026 and kept for reference. Use the [latest release](https://github.com/thshovon1/sleight/releases/latest) unless you need this version. This tag holds the packaged extension. The TypeScript source starts at 1.4.1.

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

### Downloads

| File | What it is |
|---|---|
| `sleight-1.4.0.zip` | The extension. Unzip it, then open `chrome://extensions` or `edge://extensions`, turn on **Developer mode** and choose **Load unpacked** |

Each ZIP has a `.sha256` file to check the download against. All changes are in the [changelog](https://github.com/thshovon1/sleight/blob/main/CHANGELOG.md).
