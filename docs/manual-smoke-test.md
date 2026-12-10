# Manual smoke test (Windows 11, live sites)

The automated suite runs against a local upload test site in Chrome for Testing on Linux. This checklist covers what it can't: Windows 11 itself (download paths like `C:\Users\…`, system file icons, the Snipping Tool clipboard) and real sites. **Status: not run. Everything below is unverified** until someone fills in the results table.

Stop at the site's preview every time. Don't post, save or send anything; discard the draft.

## Setup

1. Load `release/sleight-1.4.1/` (or the extracted ZIP) with **Load unpacked**, as in the README, in Chrome 123 or later on Windows 11. Leave other tabs open: they should pick Sleight up without a reload.
2. In Chrome, download a few files from anywhere: one PNG with transparency, one portrait JPEG, one GIF, one PDF and one `.docx` or `.xlsx`.
3. In `chrome://extensions`, open Sleight's **Details** and check that **Allow access to file URLs** is on (it should be by default).

## 1. Clipboard from another app

1. In Edge (or the Snipping Tool), take a screenshot with Win+Shift+S so that it's on the clipboard.
2. In Chrome, on any site with a photo upload, click the upload button.
   - Expected: Sleight opens next to the button. The screenshot is in the **Clipboard** column. **Recent downloads** shows only your pictures, newest first, and no PDF or Office files.
3. Click the screenshot.
   - Expected: the panel closes and the site shows the screenshot in its preview.

## 1b. Files copied in File Explorer

1. In File Explorer, select one PDF and one photo and press Ctrl+C.
2. On a site whose upload takes any file and several at once (Gmail's attachment button works), click the upload button.
   - Expected: the **Clipboard** column shows both files under their own names, with a count of 2, a preview for the photo and a PDF icon for the PDF, and an **Attach all 2** button.
3. Click **Attach all 2**.
   - Expected: both files are attached, with their own names and sizes.
4. Open the panel again and leave it open. In File Explorer, copy a different photo. Click back on the panel.
   - Expected: the column now shows the new photo.
5. Copy a folder in File Explorer and open the panel.
   - Expected: the folder isn't offered.

## 2. Facebook: photo post

1. Go to facebook.com. Open **Create post**, then **Photo/video**.
   - Expected: Sleight opens, with no setup and no prompt. If Facebook's control isn't backed by a file input that Sleight can see, Windows' own dialog opens instead. Record this as "native (expected fallback)", not as a failure.
2. Click a downloaded picture.
   - Expected: Facebook shows it in the post preview.
3. Open **Photo/video** again, click **Crop** under the clipboard image, drag a smaller frame, then **Attach crop**.
   - Expected: the cropped image appears in the preview.
4. Open it once more and click **Show all files**.
   - Expected: Windows' file dialog opens **once**. Cancel it: the preview is unchanged.
5. Discard the post.

## 3. Reddit: image post

1. Go to reddit.com, choose **Create Post**, then the **Images & Video** tab, then click the upload area.
   - Expected: Sleight opens, or the native dialog if the control can't be seen.
2. Pick the GIF from **Recent downloads**.
   - Expected: Reddit's preview shows it, still animated.
3. Discard the post.

## 4. Gmail: attachment (any file)

1. In Gmail, start a new message and click the paperclip (**Attach files**).
   - Expected: Sleight opens (or Windows' dialog, if Gmail's button isn't backed by a file input Sleight can see: record that as "native (expected fallback)"). **Recent downloads** shows all your downloads, including the PDF and the Office file. Office and PDF tiles show Windows' file icons or Sleight's icon with the extension. No tile shows a selection circle until you point at it.
   - The header's right side reads as one row: **Show all files**, the **⋯** button in the same outline and height, a thin divider, then **×**, evenly spaced and sharp at 100% and 125% display scaling.
2. Ctrl+click the PDF and one picture, then click **Attach 2 files**.
   - Expected: after the first Ctrl+click every tile shows its circle. Both files are attached, with their original names.
3. Discard the draft.

## 4b. Microsoft Teams (web): attachment from a menu

Up to 1.3.1, Sleight didn't open on Teams, most likely because Teams opens its picker from script. 1.3.2 handles fields opened that way; this checks it on the real site. If Windows' dialog still opens, record that, and whether the **Upload from this device** item is the one you clicked.

1. At teams.cloud.microsoft, open a chat, click the paperclip (**Attach file**) and choose **Upload from this device**.
   - Expected: Sleight opens next to the paperclip, not Windows' dialog. **Recent downloads** lists all your downloads, and **Clipboard** shows what you last copied (a snip, or files copied in File Explorer).
2. Click the PDF.
   - Expected: Teams shows the PDF attached to the message you're writing. Remove it before sending.
3. Open it again and press Escape.
   - Expected: nothing is attached, and the paperclip works again straight away.
4. Open it again and click **Show all files**.
   - Expected: Windows' dialog opens once; a file chosen there is attached as usual.

## 5. PDF field

1. Copy some text (not a file), then, on any form with a PDF-only upload (for example a CV field that accepts `.pdf`), click the field.
   - Expected: Sleight opens and shows only your PDFs, with no clipboard column. Clicking one attaches it.
2. In File Explorer, copy a PDF, then click the field again.
   - Expected: the clipboard column appears, with that PDF.
3. Copy some text again. Delete or move your downloaded PDFs (or use a profile with none), then click the field again.
   - Expected: Windows' file dialog opens exactly once. Sleight does not appear.

## 6. Turn off for a site

1. On any site, click the Sleight toolbar button and switch the site off.
2. Click an upload button on that site.
   - Expected: Windows' file dialog opens. Sleight does not appear.
3. Open Sleight's settings (**Settings** in the toolbar menu) and click **Turn on** next to the site.
   - Expected: the next upload click on that site opens Sleight again.

## 7. Capture area

1. On any page, click the toolbar button, then **Capture area**, and drag over part of the page.
2. In another tab, click an image upload.
   - Expected: the capture is listed under **Captured area**. Attaching it uses it up.

## 8. Previews and EXIF photos

1. Take a portrait photo with a phone (one that stores its rotation in EXIF), download it in Chrome (for example from your own email), then open an image upload.
   - Expected: the photo's tile is upright on the first open and on every later one.
2. Close the panel and open it again.
   - Expected: every preview is there at once, without the grey shimmer.
3. In Chrome's download list (`chrome://downloads`), choose **Remove from list** on one picture. Then open Sleight's settings.
   - Expected: the **Previews** count has gone down by one. **Clear previews** empties it.

## Results

| # | Check | Chrome version | Result | Notes |
|---|---|---|---|---|
| 1 | Edge screenshot → clipboard column → preview | | not run | |
| 1b | Explorer copy: two files, Attach all; refresh on return; folder left out | | not run | |
| 2 | Facebook download → preview | | not run | |
| 2.3 | Facebook crop → preview | | not run | |
| 2.4 | Facebook Show all files opens once | | not run | |
| 3 | Reddit GIF stays animated | | not run | |
| 4 | Gmail: any-file list, two files attached | | not run | |
| 4b | Teams: Sleight from the paperclip menu; Escape; Show all files | | not run | |
| 5 | PDF field: PDFs only; copied PDF shows; native when none | | not run | |
| 6 | Site off → native; Turn on restores | | not run | |
| 7 | Capture area → next upload | | not run | |
| 8 | EXIF photo upright; previews instant; Remove from list / Clear previews | | not run | |

## If Sleight doesn't open on a site

This shows how the site opens its file picker, which says whether Sleight can take it over.

1. On the site, press F12, open the **Console** tab, and paste the snippet below (Chrome may ask you to type `allow pasting` first). Press Enter.
2. Click the site's upload button as usual, then close whatever opens.
3. Note the lines that start with `[upload check]`.

```js
(() => {
  const log = (m) => console.log('%c[upload check] ' + m, 'color:#2c5ae9;font-weight:bold');
  const click = HTMLElement.prototype.click;
  HTMLElement.prototype.click = function () {
    if (this instanceof HTMLInputElement && this.type === 'file') log(`input.click(), field in the page: ${this.isConnected}`);
    return click.call(this);
  };
  const show = HTMLInputElement.prototype.showPicker;
  HTMLInputElement.prototype.showPicker = function () {
    if (this.type === 'file') log(`input.showPicker(), field in the page: ${this.isConnected}`);
    return show.call(this);
  };
  if (window.showOpenFilePicker) {
    const open = window.showOpenFilePicker;
    window.showOpenFilePicker = function (...a) { log('showOpenFilePicker() (left to the site on purpose)'); return open.apply(this, a); };
  }
  addEventListener('click', (e) => {
    const t = e.composedPath()[0];
    if (t instanceof HTMLInputElement && t.type === 'file') log('a click reached a file field in the page');
  }, true);
  log('ready: click the upload button now');
})();
```

- No `[upload check]` line at all: the button lives in a frame. Pick that frame in the drop-down at the top left of the Console (it says **top**), paste again, and retry.
- `showOpenFilePicker()`: the site uses Chrome's file-system picker, which Sleight leaves alone.
- Any other line: Sleight should have opened. Record the lines and the site.
