# Testing

| Suite | Command | Covers |
|---|---|---|
| Offline | `npm test` | 348 tests with simulated browser APIs: the bridge, sessions, clipboard and expiry, file type rules, search, selection, storage, preparation, previews, the picker's fixed size, thumbnails, private windows and the release's structure. Images and PDF pages are really rendered and checked |
| Browser | `npm run smoke` | Sleight in Chromium with a fresh profile: opening and cancelling, <kbd>Shift</kbd> bypass, `showPicker()`, Browse PC, the preview, search inside files, ordered attachment, preparing a batch, 120 files by keyboard, repeated pastes, narrow windows, saved layouts |
| More browser checks | `npm run browser` | The same kind of real browser: the clipboard, late files, previews, focus, embedded pages, capture, real downloads, folders at their limits, locked PDFs, video and very large images |

You need Node 24. Install the test tools with `npm ci`, and the browser once with `npx playwright install chromium`. CI runs the first two on each push to `main` and each pull request. Run the third one yourself before a release.

- `node tests/browser.regression.mjs clipboard geometry` runs only the groups you name.
- `SLEIGHT_PREVIOUS=/path/to/3.0/sleight` adds the update from 3.0 to that suite.

- `CHROMIUM_PATH=/path/to/chrome` tests another Chromium build that can load extensions.
- `HEADED=1` shows the window.

The browser suites use made-up pages from memory and temporary profiles, and block every other request. They don't touch your clipboard or files.

[`bench/`](../bench/README.md) has the speed benchmarks, the leak check and the screenshot tool.

## Checks by hand

The suites can't cover Windows, Edge, the system clipboard or real websites. Before relying on a new version, go through these with files that don't matter:

1. **Install and update** on Chrome and Edge. Try light and dark, reduced motion, 200% zoom and a narrow window.
2. **Downloads** with file access on and off. Move a file, then change one, and check that Sleight notices.
3. **Clipboard**: a screenshot, an image from another app, and files copied in File Explorer.
4. **Capture** an area, and cancel one. Sleight's overlay must not be in the picture.
5. **Attach several files** to a form you can discard. Check the order and the contents.
6. **Prepare**: check names, sizes and dimensions. Open a redacted image and make sure nothing shows through.
7. **Private window**: pins, folders and saved clipboard files must not appear.
