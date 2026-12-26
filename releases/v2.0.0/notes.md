> [!NOTE]
> Built on 14 December 2026 and kept for reference. Use the [latest release](https://github.com/thshovon1/sleight/releases/latest) unless you need this version.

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

### Downloads

| File | What it is |
|---|---|
| `Sleight-2.0.0.zip` | The extension. Unzip it, then open `chrome://extensions` or `edge://extensions`, turn on **Developer mode** and choose **Load unpacked** |
| `Sleight-2.0.0-Developer.zip` | The extension with its tests, tools and release review |

Each ZIP has a `.sha256` file to check the download against. All changes are in the [changelog](https://github.com/thshovon1/sleight/blob/main/CHANGELOG.md).
