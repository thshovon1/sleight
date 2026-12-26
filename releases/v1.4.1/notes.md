> [!NOTE]
> Built on 10 December 2026 and kept for reference. Use the [latest release](https://github.com/thshovon1/sleight/releases/latest) unless you need this version.

### Fixed

- **Crop view no longer flickers.** With classic scrollbars, as Chrome shows them on Windows, the panel measured the crop view 8 px short, so the view scrolled. The scrollbar then narrowed it, the size line rewrapped, and the panel kept switching between two heights. The panel now reads the crop view's real padding.
- **No leftover scrollbar after picking several files.** When the "Attach N files" bar appeared, the panel measured its grid while a scrollbar narrowed it, and sized itself a few pixels short. Chrome then kept the scrollbar for good. The panel now measures its content at full width.
- The panel measures its layout, not its entrance animation, so a size taken while it scales in is never a few pixels short.

### Added

- `npm run media` rebuilds the README pictures from the real extension (`test/e2e/media.spec.ts`, `scripts/make-media.mjs`).
- Regression tests for all three sizing fixes. Each one fails on 1.4.0 and passes now in a headed run with classic scrollbars.

### Downloads

| File | What it is |
|---|---|
| `sleight-1.4.1.zip` | The extension. Unzip it, then open `chrome://extensions` or `edge://extensions`, turn on **Developer mode** and choose **Load unpacked** |

Each ZIP has a `.sha256` file to check the download against. All changes are in the [changelog](https://github.com/thshovon1/sleight/blob/main/CHANGELOG.md).
