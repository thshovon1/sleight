# Sleight 4.0.0 release review

**Status: test build, published on GitHub.** Verified in Chromium 159 on Linux without a visible window. Not yet run in Google Chrome or Microsoft Edge on Windows. No store submission was made. [3.0.0](https://github.com/thshovon1/sleight/releases/tag/v3.0.0) is unchanged and remains available for rollback.

## Checks

| Check | 3.0.0 | 4.0.0 |
| --- | --- | --- |
| Offline tests, including canvas pixel checks | 188 of 188 | 348 of 348 |
| Browser smoke suite | 9 of 9 | 9 of 9 |
| Browser regression and source suites | not available in 3.0 | 44 of 44 |
| Pasted files usable while every digest is blocked | 0 of 8 | 8 of 8 |
| Permissions, host access, content script scope, public files | baseline | identical |
| Frames, iframes or workers left over 50 opens with previews | a worker, two seconds after one of six recorded closes | none |
| Page and picker memory from the 10th to the 50th open | level | level |
| Memory of the whole browser over the same opens | grew by 24 MiB | grew by 16 MiB |
| Same archives from two separate builds | – | yes |

Logs and raw data are in [`evidence/`](evidence/README.md). Nothing was skipped.

## Speed compared with 3.0

Both builds ran on the same computer, in the same browser, with the same generated files. They took turns, one browser at a time. Times run from a real click or key press, or from a scripted paste event, to the end of the first frame that showed a usable result.

| Milliseconds | Samples each | 3.0 median | 4.0 median | 3.0 p95 | 4.0 p95 | Goal for p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| First open in a new browser | 10 | 95.1 | 79.7 | 105 | 95.9 | – |
| Open again | 36 | 55.8 | 53.7 | 65.2 | 64.2 | ≤150 |
| Open after the background worker stopped | 36 | 60.2 | 58.1 | 64.4 | 63.8 | – |
| Click to the newest of 400 downloads | 30 | 89.2 | 88.5 | 106 | 94.3 | ≤200 |
| Click a file until Attach stands still | 30 | 273 | 63.8 | 289 | 95.7 | – |
| Attach click to the page’s change event | 30 | 9.4 | 9.6 | 11.9 | 10.8 | – |
| Paste eight images, first usable tile | 30 | 107 | 12.6 | 117 | 26.5 | ≤100 |
| Paste eight images, all usable | 30 | 107 | 12.6 | 117 | 26.5 | – |
| Click to an image already on the clipboard | 30 | 99.9 | 76.7 | 110 | 93.2 | – |
| Click to numbered selection, 400 files | 60 | 11.7 | 6.9 | 19.4 | 19.3 | ≤50 |
| Arrow key to focused row, 400 files | 300 | 12.9 | 13.1 | 18.6 | 16.0 | ≤50 |
| Search letter to filtered list, 400 files | 90 | 12.3 | 12.9 | 17.8 | 18.1 | ≤50 |
| Space to the first preview in a picker | 15 | 51.0 | 49.2 | 70.0 | 60.5 | – |
| Space to another preview | 15 | 26.9 | 36.8 | 51.5 | 38.9 | – |
| 95th percentile frame interval of a scroll, 400 files | 15 | 16.8 | 16.8 | 16.8 | 16.8 | ≤20 |

- **Clearly faster:** pasting (107 to 13 ms), finding Attach in its place after choosing a file (273 to 64 ms), an image that is already on the clipboard (100 to 77 ms) and the first open in a new browser (95 to 80 ms).
- **Level with 3.0:** opening again (56 and 54 ms), the newest download, attaching, selecting, keys, search, scrolling and the first preview. Except for the preview rows, everything was measured with the preview closed.
- **Slower:** opening another preview in the same picker (27 to 37 ms median). The panel widens for the pane, which 3.0 did not have. The slowest cases are quicker than in 3.0. With the pane open, the arrow keys change the file without closing it.
- Goals come from the project brief. A dash means that the brief set none.
- "Attach stands still" includes the test tool's own check that a button has stopped moving. In 3.0 the panel resized after the first choice. The direction is certain, the size of the gap depends on that check: on one core 3.0 took 195 ms and 4.0 81 ms.
- An earlier version of the attach measurement clicked as soon as the button stood still. It showed 4.0 at 14 ms against 10 ms. The extra time was in reading the file. The likely reason is that 4.0 was clicked about 200 ms earlier, while thumbnails were still loading, but this was not isolated. Both builds now wait 400 ms before the click. The earlier run is not included.
- Scrolling starts one second after opening. Each version then missed about one frame per scroll (20 and 16 in 15 scrolls of about 136 frames). Scrolling in the instant files appear, while the PDF reader still loads, missed 10 and 11. Two earlier runs that way missed 0 and 7 in 3.0, and 4 and 20 in 4.0, so 4.0 tends to lose a frame there.

The same scenarios limited to a single processor core, as a stand-in for a weaker computer:

| Milliseconds, one core | Samples each | 3.0 median | 4.0 median | 3.0 p95 | 4.0 p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Open again | 10 | 126 | 121 | 150 | 149 |
| Click to the newest of 400 downloads | 10 | 152 | 142 | 211 | 213 |
| Paste eight images, first usable tile | 10 | 129 | 19.1 | 173 | 29.1 |
| Arrow key to focused row, 400 files | 200 | 12.4 | 12.4 | 19.4 | 18.4 |

Pasting keeps its lead on one core. Opening, the first download, and keys are level, and the first download misses the 200 ms goal in both versions there.

- p95 is the value that 95% of samples are at or under, by nearest rank. With 10 samples it is the slowest one.
- A debugger is attached to both builds during measurement and slows both. Compare the columns with each other. They are not promises about another computer.
- The test clipboard is Chromium's private one. Reading the Windows clipboard was not measured.
- The time from a key press to light leaving the screen was not measured.

Work counts from `tools/benchmark.mjs`, in a simulated page with 400 photos: both versions keep 40 of 40 cards when an image is pasted and create nothing while a search is typed. 4.0 creates 27 elements for the pasted image instead of 23, because its tile gained a preview button.

Startup loads 28 script files, as many as 3.0, and 2 style sheets instead of 7. Together with the page that is 190 KB against 186 KB. Everything else loads on first use.

## Decisions

- **Publish first, verify afterwards.** A pasted file gets a session-only identifier tied to its File object and appears immediately. Its digest later decides whether two reads were the same picture. It never replaces the bytes behind a file you already selected.
- **The list has one size.** It is 698 by 596 pixels, or 944 wide with the preview, limited by the window. Only the full preview and the editors make the panel taller, up to 695 pixels. Below 800 pixels the preview takes the place of the list.
- **Nothing changes under a pressed mouse button.** Updates wait until the button is released, and rows on screen keep their place when newer files are inserted above.
- **The frame loads while the worker decides.** It can only help when the worker answers slowly. The recorded gain on opening again was about 2 ms, whether the worker was asleep or not. The frame reads nothing before authorisation. Starting the download query earlier would have been faster and was rejected, because only a revealed, authorised picker may read sources.
- **No bundler.** One bundled file opened about 11 ms sooner in a trial, whose data is not included. Readable modules were worth more than that.
- **Space opens the pane** instead of the full-screen Quick Look, which is now one button further. Esc closes the preview before it clears a search. While a file is previewed, Page Up and Page Down turn its pages and + - 0 zoom, also from the list. Other shortcuts are as in 3.0.

## Changed tests

All 3.0 tests are kept except the following, which described behaviour that 4.0 replaces on purpose:

- The picker's height no longer depends on the number of files, so the test for resizing now checks the fixed size.
- Clipboard identity is assigned after verification, so the screenshot test verifies before comparing.
- Dialogs load on first use, so tests wait for the dialog before reading it.
- The test that private names stay out of saved folder order forbids the digits 777. Folder IDs are random and contain them in about 1 of 100 runs, so 3.0's own suite can fail by chance. It did once here. 4.0 removes the two known IDs before the same check.
- Replacing a chosen file with one that is also chosen used to merge the two. Both now stay, because each can hold different bytes.
- A preview that cannot be read now says why, without quoting the internal error.

## Independent review

A reviewer that took no part in the build read the code against 3.0 and attacked the real extension: 13 kinds of hostile page, a stopped and a slow background worker, delayed verification, and thousands of random operations with file inserts, scrolling and clicks. It found no lost privacy, no new permission and no network request. It did find nine defects that the existing tests had missed. All are fixed. For each one we removed the fix again and confirmed that a new test fails without it.

| Severity | What a person would have seen |
| --- | --- |
| High | With the preview open, the eye on another file closed the preview |
| High | Page and zoom keys did nothing while the focus was in the file list |
| Medium | In a narrow timing window, one of two prepared copies was dropped and its original attached |
| Medium | A previewed document from the clipboard was declared unavailable after switching windows |
| Medium | In a narrow window, tabs, the type filter, the view buttons and dropped files changed a list that stayed covered |
| Low | The preview came back empty after the full preview of a file that newer ones had pushed out |
| Low | The preview button could read a file on another computer that nobody had chosen |
| Low | Widening a narrow window dropped the keyboard focus |
| Low | Escape during the first preview load cleared the search and opened the preview anyway |

The reviewer then retested the packaged build: all nine are fixed, the published tables match the raw data, and several sentences in these documents had to be corrected. It found one more low issue. After copying a changed document with the same name, the preview still offered the older copy. That is fixed too, with a test that fails without the fix. The lead checked this last fix, not the reviewer.

## Known limits

- Not tested: Google Chrome and Edge on Windows, a visible window, the real Windows clipboard, screen readers, and real websites. Screenshots use a substitute font because Segoe UI is not available here.
- An image attached in the moment before its verification finishes may be missing from Remember images.
- Pasting an image that is already listed can show it twice for a moment, until verification recognises it.
- A copied file on a network drive that stopped responding occupies one of the two verification places until the picker closes.
- In high zoom or very small windows, the preview shortens its line of file details.
- A copied document that you selected can look unselected in the list after you switch windows. The count at the bottom is right, and the file is attached. 3.0 behaves the same.
- If a page animates its own dialog with a transform, the picker can sit partly outside the window. If a page opens a dialog just after your click, that dialog covers the picker. 3.0 behaves the same.
- A page that closes its own dialog during the few milliseconds in which Sleight opens can leave the picker hidden. Clicking the field again works. 3.0 behaves the same.
- Files over 1 GB and folder uploads use the browser's own dialog, and a site's real size limit cannot be known, as before.

## Check on your own computer

1. Update in place as described in the [user guide](user-guide.md#update). Settings, pins and collections should still be there.
2. Copy a screenshot, click an upload button and attach it.
3. Copy several files in Explorer and paste them into the picker.
4. Try the sites you use most, in Chrome or Edge at your usual zoom.
