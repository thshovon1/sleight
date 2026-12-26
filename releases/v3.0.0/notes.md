> [!NOTE]
> Built on 17 December 2026 and kept for reference. Use the [latest release](https://github.com/thshovon1/sleight/releases/latest) unless you need this version.

Sleight now adapts to each upload field, finds files by what you type and by what's inside them, and prepares a whole batch before you attach it.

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

Tested in Chromium on Linux with a made-up page. Windows, Edge and live websites have not been checked yet, so try it with files that don't matter first.

### Downloads

| File | What it is |
|---|---|
| `Sleight-3.0.0.zip` | The extension. Unzip it, then open `chrome://extensions` or `edge://extensions`, turn on **Developer mode** and choose **Load unpacked** |
| `Sleight-3.0.0-Developer.zip` | The extension with its tests, tools and release review |

Each ZIP has a `.sha256` file to check the download against. All changes are in the [changelog](https://github.com/thshovon1/sleight/blob/main/CHANGELOG.md).
