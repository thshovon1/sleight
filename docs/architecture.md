# Architecture

Sleight is a Manifest V3 extension in plain JavaScript. The `sleight/` folder is loaded as it is. PDF.js and a subset of the Lucide icons ship inside it.

| Code | Job |
|---|---|
| `bridge/`, `sw.js`, `capture.js` | Notice file fields, open the picker, check sessions, hand over files, capture part of the page |
| `chooser.js` | Starts a session and connects the parts below. It holds no file logic of its own |
| `core/clips.js`, `core/clip-merge.js` | Show clipboard files at once, check them two at a time, then decide whether two reads were the same file |
| `core/catalog.js`, `core/selection.js` | One list of files and one ordered selection. Both keep the original object, so a late refresh can't swap bytes |
| `core/layout.js`, `ui/pane.js` | The panel's fixed sizes, and whether the preview is beside the list or replaces it |
| `ui/gallery.js`, `ui/window*.js`, `ui/clip-strip.js`, `ui/cards.js` | Reuse cards, draw only visible rows and keep the rows on screen in place |
| `ui/steady.js`, `ui/aim.js` | Hold changes back between press and release, and keep the file under the pointer |
| `ui/inspector*.js`, `media/viewer.js`, `media/view-*.js` | The preview pane and the full preview, which share one renderer |
| The rest of `core/` and `ui/` | Search, comparison, workspace data, keyboard focus and the dialogs |
| `sources/` | Clipboard, downloads, connected folders, pins and saved clipboard files |
| `media/` | Thumbnails, previews, the PDF reader, text extraction and image processing in workers |
| `shared/`, `popup.*`, `settings.*` | File type rules, preferences, styles, icons, the toolbar menu and settings |

## The path of a click

```mermaid
sequenceDiagram
    autonumber
    participant Page
    participant Hook as bridge/hook.js
    participant Bridge as bridge/content.js
    participant SW as sw.js
    participant Picker as chooser.html
    Page->>Bridge: click on a file field
    Page-->>Hook: or a field opened from script, or showPicker()
    Hook-->>Bridge: passes it on
    Bridge->>SW: register a session for this tab, frame and field
    Bridge->>Picker: open in a closed shadow root
    Picker->>SW: claim the session, once
    Bridge->>Picker: private message port
    Picker->>Bridge: the chosen files
    Bridge->>Bridge: check type, count and field again
    Bridge->>Page: set the files, then fire input and change
```

`hook.js` runs in the page's own world because some sites create a file field in memory and never add it to the page. When Sleight is off for a site, those calls go straight to the browser.

## Security boundaries

- **The page** receives only the chosen files, through its own field.
- **The picker** is an extension page. Only `chooser.html` can be opened by a site, at an address that changes every browser session. It reads nothing until it has claimed a session that belongs to the same tab, frame, document and origin.
- **Files** travel over a private message port. Type, count and field are checked again on arrival.
- **Embedded fields** from another origin need your confirmation. The full origin is compared, port included.
- **Extension pages** allow scripts and workers from the extension only.

## Staying quick

- The picker loads after a click, not with the page. Its frame loads while the background worker checks the session. It stays hidden and reads nothing until the session is accepted.
- Menus, dialogs, the editor, the preview and their styles load on first use.
- A long list mounts only the visible rows, plus one row on each side.
- At most two thumbnails load at a time, and one PDF or video. Computers with little memory or two cores load one at a time.
- Images are resized and converted in workers.

`npm run package` needs only Python. `node tools/benchmark.mjs [folder]` counts the elements that a paste and a search create, and can compare two versions. Times in a real browser come from [`bench/`](../bench/README.md), and the results are in the [release review](release-review.md#speed-compared-with-30). The rules that the clipboard, catalog and preview code follow are in [contracts.md](contracts.md).
