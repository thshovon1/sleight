# User guide

- [Install](#install)
- [Update](#update)
- [Everyday use](#everyday-use)
- [Clipboard](#clipboard)
- [Recent downloads](#recent-downloads)
- [Several files](#several-files)
- [Crop](#crop)
- [Capture area](#capture-area)
- [Turn Sleight off for a site](#turn-sleight-off-for-a-site)
- [Keyboard](#keyboard)

## Install

Sleight needs desktop Chrome 123 or later. It was designed for Windows 11 and works wherever desktop Chrome does.

1. Download `sleight-<version>.zip` from the [latest release](../../../releases/latest).
2. Extract it to a folder you'll keep, for example `C:\Users\<you>\Extensions\sleight`. In File Explorer: right-click the ZIP, then **Extract All…**. Chrome loads the extension from this folder each time it starts, so don't delete the folder.
3. In Chrome, open `chrome://extensions`.
4. Turn on **Developer mode** (top right).
5. Click **Load unpacked** and select the folder that directly contains `manifest.json`.
6. Optional: click the puzzle-piece icon in the toolbar and pin **Sleight**.

Tabs that were already open start using Sleight straight away; there's no need to reload them.

To check the download, compare the ZIP's SHA-256 with the `.sha256` file published next to it:

```powershell
Get-FileHash .\sleight-<version>.zip -Algorithm SHA256
```

## Update

Replace the contents of the folder Chrome loads Sleight from with the new files. Then click the reload arrow on Sleight's card in `chrome://extensions`. Your settings stay, including the sites you turned off.

This also works when updating from **Framepick**, Sleight's earlier name: the card then says Sleight. Removing the old card and loading a new folder works too, but removing an extension deletes its settings, so you would turn those sites off again.

## Everyday use

Click a site's upload button as usual. Sleight opens beside it:

- **Clipboard** (left): what is on your system clipboard right now.
- **Recent downloads** (right): files Chrome downloaded, newest first, showing only the types the field accepts.
- **Show all files** (top): the normal file dialog.

Click a tile to attach that file. If you close the panel without picking, the site hears that the pick was cancelled, as it does when you close the system dialog.

If there is nothing useful to show, the normal file dialog opens straight away. An example is a CV field that wants a PDF when there's no PDF on your clipboard or in your downloads.

## Clipboard

Take a screenshot (Win+Shift+S), copy an image in any app, or copy files in File Explorer (Ctrl+C), then click the upload button. They're in the left column, ready to attach:

- A picture appears under a name like `Screenshot 2026-12-10 093015.png`.
- A copied file keeps its own name.
- Several copied files show as a small grid. On fields that take several, **Attach all** attaches them in one go.
- A copied picture is converted for fields that only take a particular format, such as a JPEG-only passport photo.

Sleight reads the clipboard when the panel opens and again each time you come back to it. You can leave the panel open, copy something in another window, and return. Pressing Ctrl+V in the panel works too.

It works on every page, including pages and embedded frames that block websites from reading the clipboard. The page itself never sees your clipboard: only the file you pick.

## Recent downloads

These are your Chrome downloads, filtered by what the field takes:

- a photo field shows only images;
- a PDF field shows only PDFs;
- a field that takes any file shows everything.

Files that were moved or deleted are marked **Missing**. A download that finishes while the panel is open joins the list.

## Several files

On fields that take more than one file, select tiles in any of these ways:

- Ctrl+click them.
- Click the circle that appears when you point at a tile.
- Press Space.

Then click **Attach**. Once one file is selected, every tile shows its circle, and a plain click adds to the selection.

## Crop

Use **Crop** under the clipboard image, or the crop button on a picture's tile.

- Drag the frame or its handles, or type X, Y, W and H.
- Arrow keys move the frame, Alt+arrows resize it, and Shift steps 10 px.
- **Attach crop** puts the crop in the field.
- **Save image…** saves it to your downloads.

The original is not changed.

## Capture area

In the toolbar menu, choose **Capture area**, then drag over part of the page. Enter captures the whole view and Escape cancels.

The capture waits in Sleight's panel, in any tab, until it is used or discarded. You can give **Capture an area of this page** a keyboard shortcut at `chrome://extensions/shortcuts`.

## Turn Sleight off for a site

Use the switch in the toolbar menu, or the **⋯** button in the panel and then **Don't open Sleight on <site>**. That site then gets the normal file dialog, including upload widgets from other sites embedded in it. The settings page lists these sites, each with a **Turn on** button.

## Keyboard

| Key | In the panel |
|---|---|
| Arrow keys | Move through the tiles |
| Enter | Attach the focused file |
| Space | Select or deselect (fields that take several) |
| Tab / Shift+Tab | Move between the parts of the panel |
| Ctrl+V | Read the clipboard again |
| Escape | Close the panel and return focus to the page |

When the panel opens, focus is on the clipboard (or the newest download).
