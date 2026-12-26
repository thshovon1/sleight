# Known limitations

**Files**

- The **Recent** tab lists up to 400 completed downloads from this browser profile. Files saved by other apps or browsers aren't there. Connect the folder, or use **Browse PC**.
- Files over 1 GiB can't be attached from the picker. Use **Browse PC**.
- A folder shows up to 150 files and doesn't include its subfolders.
- A download that was replaced by a different file of exactly the same size can't be detected.

**Clipboard**

- Sleight sees only what reaches the picker. It can't open the whole Windows clipboard history.
- An image copied from an app arrives as a still picture, even if it was animated.

- Pasting an image that is already listed can show it twice for a moment, until Sleight recognises it.
- An image you attach in the instant it appears may be missing from **Remember images**.

**Images and previews**

- Text and PDF previews work up to 32 MiB, and the image editor up to 40 MiB.
- **Prepare** handles images up to 24 megapixels and 16,384 pixels on a side.
- Files that the browser can't decode show a type icon.

**Selection**

- A copied document that you selected can look unselected in the list after you switch windows. The count at the bottom is right, and the file is attached.

**Websites**

- A site's own limits always win. The size hints that Sleight shows are a guide.
- Some sites reorder files after they receive them.
- Sites that use the browser's newer file system picker keep their own dialog, and folder uploads do too.
- If a page opens a dialog of its own just after your click, that dialog can cover the picker.

**Testing**

- The automated tests run in Chromium on Linux. Chrome and Edge on Windows, the Windows clipboard, screen readers and live websites haven't been checked for 4.0.0. See the [checks by hand](testing.md#checks-by-hand).
- Text recognition in images was tested only with a stand-in, because it depends on the browser.
