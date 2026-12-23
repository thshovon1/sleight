# Sleight 2.1.0

Sleight is a local file chooser for Chromium desktop browsers. This is an unpacked test release. The complete extension is in the sleight directory, with no build or package installation needed for normal use. See sleight/START-HERE.txt for setup and controls.

## Changes in 2.1

- Paste successive images into a single picker. The newest appears first. Use the arrow keys to navigate the strip, Space to preview and Enter to choose. Additional files appear in the grid. Selected files retain their order while filtering.
- Enable **Remember images** in the toolbar to keep eligible clipboard images for the next upload. The picker reads the current clipboard on open, on return to focus and on supported image change events. It does no closed-picker monitoring. Windows clipboard history can be used manually through Win+V.
- The new two-color S mark is shared by the toolbar, settings and picker. The picker’s More menu includes **Capture area** for compatible fields. The assignable shortcut is still available.

## Scope

The chooser combines recent browser downloads, pasted files, images copied to the clipboard, region captures, direct local imports, pinned snapshots and optional connected folders. Search works within the current source. A compact clipboard strip collapses when empty. Multi-file fields require an explicit attachment step. The selected-count button opens reordering and removal controls.

The editor works on copies. It supports crop, precise coordinates, resizing, rotation, a pen, opaque redaction, undo, PNG/JPEG/WebP output and a measured file size cap. Set Max KB manually for a site limit. Quality or resolution may decrease. Check the dimensions before using the copy. An animated source may become a still image. Regular, unedited attachments preserve the original bytes and metadata.

The panel filters on the field's declared accept rules and offers compatible image conversion on request. A site can enforce further restrictions. Similar filenames get date-based hints. Exact duplicate warnings compare SHA-256 digests of equal-sized selected files up to 32 MiB each. Neither mechanism silently removes files. Local OCR and behavioral ranking are outside this release.

## Architecture

| Area | Responsibility |
| --- | --- |
| bridge/hook.js | A small page-world adapter for detached inputs and showPicker. |
| bridge/content.js | Field lifecycle, closed shadow host, fallback, destination revalidation and file transfer. |
| sw.js and capture.js | Single-use tab-bound session claims, toolbar actions, guarded region capture and session cleanup. |
| chooser.js and core | Session, catalog, ordered selection, duplicate detection and UI coordination. |
| ui and shared | Responsive views, keyboard navigation, command dialogs, preferences, file rules and icons. |
| sources | User-authorized folders, download and clipboard readers, snapshot pins and temporary clips. |
| media | Lazy thumbnails, in-panel previews and worker-based image editing. |
| popup and settings | Toolbar controls, accessibility, permission guidance, storage and site exceptions. |

A private message port carries selected File objects to the isolated bridge. The public chooser must claim its parent session before fetching preferences or sources. An embedded field with a different origin gets a destination confirmation. Permission scope matches 1.4.1. Keep broad site access and clipboard access in mind when deciding where to enable the extension.

## Resource budgets

- Recent downloads queries at most 400 completed browser entries. The gallery renders 40 results at a time. An actual Downloads folder is a separate source and requires a folder grant where supported.
- At most two thumbnail jobs run concurrently. The in-memory cache holds 48 entries. Regular download previews may persist in IndexedDB with a 384-entry bound on writes. The PDF renderer is imported only for a PDF preview.
- Pins are snapshots limited to 32 files, 32 MiB each and 128 MiB combined. An open picker retains up to eight current and earlier image clips within a 64 MiB budget, always preserving the latest batch of up to 100 files. The tray retains selected files independently. Clip identity uses SHA-256 on up to 32 MiB among the first 16 files in a batch. Unhashed images remain selectable without automatic saving.
- Manual history and automatic image history have independent consent switches. They share eight browser-session entries and 2 MiB total. Automatic entries cannot displace manual ones. Saved copies expire after 30 minutes or session end. The open picker reconciles expiry on a timer and on history changes. Other expired records are removed on the next history access. Private pickers bypass saved sources.
- Up to four read-only folders are supported, each with at most 150 direct files from the first 450 entries scanned. No recursion. Reauthorize in Settings when needed.
- PDF and text previews accept files up to 32 MiB. Text shows the first 128 KiB. The image editor supports up to 40 MiB and 24 megapixels, with a maximum side of 16,384 pixels. Max KB uses 1,000 bytes per KB. Large or unsupported files can use Browse PC.

## Development and tests

Use Node 24. The application has no runtime npm requirement. The optional test dependency @napi-rs/canvas 0.1.100 enables pixel checks. Playwright 1.62.1 plus an extension-capable Chromium installation enable the browser suite. No browser installation or dependency downloads are performed by the tests.

Run the following from this directory.

    node --test tests/*.test.mjs
    node tests/browser.smoke.mjs sleight
    python3 tools/package.py

For Playwright, CHROMIUM_PATH may point to a compatible local Chromium executable. HEADED=1 shows the window. The suite uses a temporary browser profile, a form fixture fulfilled in memory and generated test files. All HTTP requests from the fixture are intercepted. It does not post files to websites.

Run node tools/icons.cjs with @napi-rs/canvas installed to export the manifest PNGs from sleight/icons/glyph.svg. After changing shared/files.js run node tools/match.mjs. This generates the same accept rules for classic isolated scripts. The package test compares both matchers. To regenerate the optional glyph subset with Lucide 1.8.0 installed, run node tools/shared.cjs. The bundled PDF.js 5.6.205 files are the minified legacy ESM build and worker. Their licenses and Lucide's license are in sleight/vendor.

## Verification

See REVIEW.md for the integration decisions, test boundaries and outstanding live checks. The product is supplied for local testing. It has no store signature or automatic update channel.
