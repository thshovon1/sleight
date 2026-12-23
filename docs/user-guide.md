# User guide

- [Install](#install)
- [Update](#update)
- [Attach files](#attach-files)
- [Clipboard and capture](#clipboard-and-capture)
- [Find a file](#find-a-file)
- [Check and compare](#check-and-compare)
- [Prepare copies](#prepare-copies)
- [Pins, collections and folders](#pins-collections-and-folders)
- [Skip or turn off Sleight](#skip-or-turn-off-sleight)
- [Keyboard](#keyboard)

## Install

Sleight needs desktop Chrome or Microsoft Edge, version 123 or later.

1. Download `Sleight-<version>.zip` from the [latest release](https://github.com/thshovon1/sleight/releases/latest) and extract it to a permanent folder. The browser loads Sleight from there each time it starts.
2. Open `chrome://extensions` or `edge://extensions` and turn on **Developer mode**.
3. Choose **Load unpacked** and select the folder that contains `manifest.json`.
4. Open Sleight's **Details** and check that **Allow access to file URLs** is on. Sleight needs it to preview and attach recent downloads. **Browse PC** and dropped files work without it.
5. Refresh the tabs you already had open.

If you have another copy of Sleight, turn it off so that two pickers don't open.

To check the download, compare its SHA-256 with the `.sha256` file next to it in the release:

```powershell
Get-FileHash .\Sleight-3.0.0.zip -Algorithm SHA256
```

## Update

1. Back up Sleight's folder.
2. Replace its contents with the new files, so that `manifest.json` stays at the same path. This keeps your settings and pins.
3. Click **Reload** on Sleight's card, then refresh your tabs.

If photo fields still open as a list, set **Settings → Appearance → File layout** to **Auto**.

## Attach files

Click a site's upload button. Photo fields open a gallery and document fields open a list. The view buttons change the layout for this picker.

- **One file:** click it. It can attach at once. Turn off **One-click attachment** in Settings to review first.
- **Several files:** click them in the order you want. Drag the first thumbnails in the tray, or click the selected count, to reorder or remove files. Then choose **Attach**.
- **Files from elsewhere:** drop them into the picker, or choose **More → Add files from PC**.

A site may start uploading as soon as it receives a file.

## Clipboard and capture

Images and files you copied appear at the top when the picker opens. While it is open, press <kbd>Ctrl</kbd>+<kbd>V</kbd> to add more. The newest comes first. On Windows, <kbd>Win</kbd>+<kbd>V</kbd> pastes older items if clipboard history is on.

**Remember images**, in the toolbar menu, keeps clipboard images for your next upload. Up to eight files and 2 MiB are kept, for 30 minutes or until the browser closes.

**More → Capture area** lets you drag a rectangle over the page. <kbd>Enter</kbd> takes the whole visible page and <kbd>Esc</kbd> cancels. It is offered for fields that accept images.

## Find a file

Type a name, or a phrase such as:

- `invoice from yesterday`
- `images under 2 MB`
- `type:pdf`

**More → Search inside files** also looks at the text of up to 24 files that match the current tab and type filter: text files, and the first four pages of PDFs. The text is forgotten when you close the picker or clear the **File text included** chip.

If your browser can recognise text in images, that appears as a separate choice for each search.

## Check and compare

Press <kbd>Space</kbd> on a file for **Quick Look**. <kbd>←</kbd> and <kbd>→</kbd> change the file, <kbd>Page Up</kbd> and <kbd>Page Down</kbd> change the PDF page, <kbd>+</kbd> and <kbd>-</kbd> zoom, and <kbd>0</kbd> fits the preview.

**More → Review similar files** shows numbered copies next to each other. **Check for exact matches** compares files of the same size. Nothing is deleted or attached.

## Prepare copies

Select files and choose **Prepare**. You can:

- rename a batch (`Trip-01`, `Trip-02` and so on);
- resize photos, or convert them to PNG, JPEG or WebP;
- set a maximum size in KB (1 KB is 1,000 bytes);
- remove embedded metadata, including GPS.

Choose **Preview changes** to compare each copy with its original, then **Use copies**. The originals stay as they are. Converting an image can reduce detail and flatten an animation. JPEG puts white behind transparent areas.

For a single image, **Edit** has crop, pen, solid redaction, rotation and size controls. Check redacted areas in the result before you attach it.

## Pins, collections and folders

- **Pin a copy** from a file's menu to keep it in the **Pinned** tab.
- **More → Workspace & collections** groups pins, saves a layout for the site, and can put files you use often first. That ranking is off by default, and turning it off deletes its counts.
- **Folders** shows up to four folders that you connect in Settings. Sleight can read them but not change them.

## Skip or turn off Sleight

- **Browse PC** closes Sleight and opens the system dialog.
- Hold <kbd>Shift</kbd> while you click an upload button to skip Sleight once.
- Use the switch in the toolbar menu to turn Sleight off for a site. Settings lists these sites.

## Keyboard

| Key | In the picker |
|---|---|
| Arrow keys, <kbd>Home</kbd>, <kbd>End</kbd> | Move between files |
| <kbd>Enter</kbd> | Choose the focused file |
| <kbd>Space</kbd> | Quick Look |
| <kbd>Ctrl</kbd>+<kbd>Enter</kbd> | Attach the selection |
| <kbd>Ctrl</kbd>+<kbd>V</kbd> | Add what you copied |
| <kbd>/</kbd> | Jump to search |
| <kbd>Esc</kbd> | Clear the search or close |

You can give **Capture an area of this page** a shortcut at `chrome://extensions/shortcuts`.
