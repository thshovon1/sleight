# Known limitations

- **Recent downloads are Chrome's own.** The list is this Chrome profile's download history. Files downloaded in Edge, or saved by other apps, aren't in it; use **Show all files** for those. The clipboard is system-wide, so anything you copy, from any app, does show up.
- **Copied pictures arrive as PNG.** When you copy a picture's pixels (Copy image, a snip), Chrome's clipboard only provides PNG, so a copied GIF arrives as a still PNG. A picture *file* copied in File Explorer keeps its original bytes, format and animation, as downloads do.
- **Copied files.** The column shows the first 100 files of a large copy. A copied folder is left out (folder pickers are left alone too), and so is a file moved or deleted since you copied it.
- **Some pickers are left alone.**
  - Sites that open Chrome's newer file-system picker (`showOpenFilePicker()`) keep their own dialog. Mostly editors use it, to save your changes back to the file you opened, and a copy from Sleight couldn't be saved back.
  - File fields inside a closed shadow root keep their own dialog too, because Sleight can't see them.
  - Folder pickers are left alone on purpose.
  - Fields the site makes in script and never adds to the page (common in chat and mail apps), and `showPicker()` calls, *do* open Sleight.
- **Very large files.** Downloads and copied files over 1 GB aren't attached from the panel. Use **Show all files**, which hands the file over without reading it into memory.
- **File icons.** For files that aren't pictures, Sleight asks Chrome for the system's file icon. Where there isn't one (as on Linux), it draws its own icon with the file extension. The Windows icons have not been seen in testing.
- **Chrome 123 is the floor.** It is the oldest version tested. Chrome 121 and earlier showed a clipboard permission prompt over the panel.
- **An untested fallback.** If Chrome doesn't pass a click's user activation through to the page, the system dialog can't be opened for you. Sleight then asks you to click the site's button once more, and that click goes straight to the normal dialog. In testing Chrome always passed the activation, so this path has never run.
- **Windows and live sites are unverified.** Automated tests run on Linux against Chrome for Testing 158 and 123. That includes the code that turns Windows download paths (`C:\…`, `\\server\share\…`) into file URLs, which has unit tests only. Files copied in a file manager were tested the Linux way (a file list on the X clipboard); Chrome reads File Explorer's list through its own Windows code, which hasn't been run here. Windows 11 and live sites such as Facebook, Reddit, Gmail and Microsoft Teams have not been checked: see the [manual smoke test](manual-smoke-test.md).
- **Not on the Chrome Web Store yet.** Install it with **Load unpacked**, as the [user guide](user-guide.md#install) describes.
