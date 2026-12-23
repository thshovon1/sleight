# Known limitations

**Files**

- The **Recent** tab lists up to 400 completed downloads from this browser profile. Files saved by other apps or browsers aren't there. Connect the folder, or use **Browse PC**.
- Files over 1 GiB can't be attached from the picker. Use **Browse PC**.
- A folder shows up to 150 files and doesn't include its subfolders.
- A download that was replaced by a different file of exactly the same size can't be detected.

**Clipboard**

- Sleight sees only what reaches the picker. It can't open the whole Windows clipboard history.
- An image copied from an app arrives as a still picture, even if it was animated.

**Images and previews**

- Text and PDF previews work up to 32 MiB, and the image editor up to 40 MiB.
- **Prepare** handles images up to 24 megapixels and 16,384 pixels on a side.
- Files that the browser can't decode show a type icon.

**Keyboard**

- The picker grows for a moment when a long list opens. Pressing End or an arrow key in that instant can lose the focus. Press Tab or click a file to carry on.

**Websites**

- A site's own limits always win. The size hints that Sleight shows are a guide.
- Some sites reorder files after they receive them.
- Sites that use the browser's newer file system picker keep their own dialog, and folder uploads do too.

**Testing**

- The automated tests run in Chromium on Linux. Windows, Edge and live websites haven't been checked for 3.0.0. See the [checks by hand](testing.md#checks-by-hand).
- Text recognition in images was tested only with a stand-in, because it depends on the browser.
