# Sleight 3.0.0

Sleight is a desktop Chromium extension for choosing documents, photos and clipboard files at an upload field. It runs from the `sleight` folder without an npm install. See `sleight/START-HERE.txt` for installation, updates and keyboard shortcuts. This is an unpacked test release for Chrome and Microsoft Edge.

## What's new

- **Adaptive picker.** Photo fields open a gallery. Document fields open a list with two-line names and size and date information. Auto follows the field and type filter. A manual view applies to the open picker. Workspace saves an override per receiving hostname. Previously stored Grid or List preferences still work.
- **Clipboard and tray.** Paste multiple images, select them in order and reorder them in the tray. The count opens the full keyboard-accessible list. The primary action describes the selected file types. Capture remains in More for compatible fields.
- **Quick Look.** Press Space to preview a focused file, use the arrow keys to switch, and zoom images and PDF pages. Supported PDFs and videos also have first-page and first-frame thumbnails. Files the browser cannot decode keep a type icon.
- **Search.** Try `invoice from yesterday`, `photos under 2 MB`, `type:png` or `PDF about machine learning`. The normal path searches metadata. More → Search inside files requests a temporary local scan of eligible text and PDF files. Image recognition is a separate choice only where the browser exposes TextDetector. No external AI, downloaded model, login, telemetry or API key is required.
- **Review similar files.** Look at numbered browser copies together and optionally compare same-size files by SHA-256. Selection stays under user control. No automatic deletion or attachment occurs during review.
- **Prepare.** Rename a batch and make image copies with measured size limits, scaling, conversion and metadata removal. Review originals and results before applying. The single-image editor retains crop, rotate, pen and opaque redaction tools. Prepare settings are opt-in per receiving origin.
- **Workspace.** Create named collections of pinned copies. Opt into ranking for one hostname to prioritize frequently used pins and downloads and recently used folders. Turn it off to remove those counts. The order is calculated from local counts and recency.

## Permission and data boundaries

The manifest retains the 2.1 permission set. It requests downloads, clipboardRead, storage, scripting and broad host access. It uses the file URL access toggle to open actual browser downloads. Browse PC uses the site's native picker. The user can also disable individual sources or exclude a site.

Only the chooser HTML is public. A single-use session bound to a tab, frame, document and receiving origin is checked before reading picker data. A private message port transfers selected files to the isolated bridge. An embedded cross-origin field adds a destination confirmation. File type, count and field identity are checked again at transfer. A website can begin uploading immediately and applies its own rules.

Normal file selection preserves the original bytes. Explicit image re-encoding can flatten animation, remove metadata and reduce quality or dimensions. Max KB uses decimal kilobytes. Recognized field size hints are advisory. The extension cannot determine all site limits or verify server acceptance.

## Components

| Code | Responsibility |
| --- | --- |
| `bridge/`, `sw.js`, `capture.js` | Field lifecycle, native fallback, authorization, file transfer, region capture and session cleanup |
| `chooser.js`, `core/` | Session coordination, adaptive layout, clip identity, search, comparison, ordered selection and workspace data |
| `ui/gallery.js`, `ui/window*.js`, `ui/keyboard.js` | Card reuse, scrolling, keyboard focus and numbered selections |
| Other `ui/` modules | Accessible dialogs and user actions for editing, search, comparison, preparation and collections |
| `sources/` | Clipboard, downloads, authorized folders, pins and temporary clipboard history |
| `media/` | Preview jobs, bundled PDF reader, text extraction, image and video processing and worker cleanup |
| `shared/`, popup and settings | File rules, local preferences, visual styles, toolbar controls and glyphs |

## Limits and storage

| Area | Current limits |
| --- | --- |
| Recent | Up to 400 completed browser downloads. Larger result sets mount visible rows and one row of overscan on either side. A 40-item fallback supports environments without layout measurements. |
| Thumbnails | At most two concurrent jobs, one heavy PDF or video at a time. Memory holds 48 previews, reduced to 16 and one job on constrained devices. Optional persistent cache for regular downloaded images only, capped at 384 entries on writes. |
| Clipboard | The current batch can include 100 files. Earlier images fill spare slots within an eight-item, 64 MiB open-picker budget. The first 16 files share a 32 MiB image identity budget. The selection is independent. |
| Saved clips | Automatic and manual history are separately opt-in, sharing eight files and 2 MiB. Entries expire after 30 minutes or session end. They are purged on history access, with a timer while open. |
| Pins and folders | Up to 32 snapshots, 32 MiB each and 128 MiB combined. Four read-only folders, each limited to 150 direct files from the first 450 entries scanned. No recursion. |
| Search and comparison | Each explicit scan considers up to 24 eligible files, 8 MiB per file and 48 MiB total. Search keeps up to 32,768 characters per excerpt and 48 excerpts in the open picker. Text search reads up to four PDF pages. Optional recognition tries the first page when no text is found. |
| Attachment | The selected-file duplicate warning checks same-size files up to 32 MiB each. The normal file size ceiling is 1 GiB. Browse PC is available for larger files. |
| Media | PDF and text preview up to 32 MiB, showing the first 128 KiB of text. Image input up to 40 MiB. Preparation limits images to 24 megapixels and 16,384 pixels per side. |
| Workspace | Up to 16 collections, 64 site profiles and 48 opaque usage identifiers per opted-in host. No paths or clipboard data in ranking. Private pickers skip saved sources, site profiles, remembered preparation options and disk thumbnail caching. |

## Development

Use Node 24 for the offline tests and Python 3 for packaging. Optional test dependency `@napi-rs/canvas` 0.1.100 enables real pixel checks. Playwright 1.62.1 with an extension-capable Chromium binary enables the separate smoke suite. The tests install no dependencies. The extension itself uses none of these development tools at runtime.

Run from the developer ZIP's extracted directory.

    node --test tests/*.test.mjs
    node tools/benchmark.mjs
    node tests/browser.smoke.mjs sleight
    python3 tools/package.py

On Windows shells without glob expansion use Node's built-in test discovery with `node --test`. Set `CHROMIUM_PATH` to a compatible browser executable if necessary. Set `HEADED=1` to display the browser. The smoke suite uses an isolated temporary profile, generated files and an in-memory form. HTTP requests outside that fixture are blocked in the suite.

Run `node tools/match.mjs` after changing shared file type rules. It regenerates the classic content script matcher. Run `node tools/icons.cjs` with the canvas dependency to export the S monogram. The optional `node tools/shared.cjs` regenerates the glyph subset with Lucide 1.8.0 installed. PDF.js 5.6.205 and its worker ship locally. Third-party licenses are in `sleight/vendor`.

See REVIEW.md for the test scope, benchmark and pending browser checks.
