# Sleight 4.0 architecture contracts

No new runtime dependency, permission, network or storage schema.

## C1 · Identity (clipboard)

| Field | Meaning | Lifetime |
| --- | --- | --- |
| `item.id` | Opaque UI key `clipboard:<uuid>`. Assigned once in `fromFiles`. **Never changes.** Selection, focus, tiles and the inspector use only this. | Picker |
| `item.sourceName` | The file name as the clipboard supplied it, before the screenshot rename. | Picker |
| `item.clipKey` | SHA-256 hex. Undefined until verified. | Picker, history |
| `item.identity` | `clipboard:<clipKey>:<encodeURIComponent(sourceName.toWellFormed())>:<ordinal>`, exactly the 3.0 `id` format, so saved history rows still match. Undefined until verified. | Picker, `originalId` in history and pins |
| `item.pending` | `true` from publication until verification settled or was skipped. | Picker |
| `item.refreshSlot` | Automatic reads only. Replaces an older *unverified automatic* tile. Deleted on verification. | Picker |

Rules
1. Name, size and time never prove identity. They may only *delay display* of an automatic re-read.
2. Different size or type proves two files differ. Equal size and type proves nothing.
3. Two verified items with equal `identity` hold equal bytes under an equal name. Only then may one tile stand for both.
4. The survivor is the protected one (selected, focused, inspected). With no protected one it is the newest. Two protected ones both stay.
5. Verification mutates the same object. It never replaces an object in the catalog or selection by a different one with other bytes.

## C2 · Clipboard flow

```
ClipboardSession.publish(files) -> {items, settled}   explicit paste. Synchronous catalog insert, then background verify
ClipboardSession.paste(files)   -> Promise<items>     publish(files) then await settled (tests, probe)
ClipboardSession.read()                                automatic. First read publishes at once.
```
`sources/inputs.js`
- `readClipboard()` resolves to unverified items with `refreshSlot` on images. No byte reads.
- `verifyClips(items, {allowed, signal})` digests eligible images (first 16 items, 32 MiB budget, accepted type) with at most two in flight, yielding to input between reads. When the batch is done it assigns `clipKey`/`identity`/ordinals in **file order**, whatever order digests finished, and clears `pending` on all. Aborted work assigns nothing.

`core/catalog.js`
- `insertClips(batch)` returns new items. Batch goes first in given order. Verified repeats keep the existing object (3.0 behaviour).
- `refresh('clipboard', {verify})`. If `mayRepeat(items)` it awaits `verify(items)` before inserting, else inserts immediately.
- `mayRepeat(items)` true if any incoming item has the type and size of a live clipboard item.
- `reconcileClips(isProtected, selected)` after verification. Collapses verified duplicates by C1 rule 4 with **at most one** `change` event and none when nothing visible changed. Returns `[[dropped, survivor]]`. `selected` supplies chosen clipboard items that already left the bounded strip, so re-pasting one shows it as selected.
- `choice(item)` maps a history row to the live item with `identity === originalId` and equal `clipKey`.
- Remembered history rows whose type and size match a `pending` live clip stay hidden until it settles, so no tile flashes in and out.

One generation counter guards everything. Disable, destroy and supersession abort pending verification.

## C3 · Selection

`Selection` stays the only source of truth. The inspector and gallery read it, never copy it. When history row H is selected and its live twin L appears, L replaces H only if L is not itself selected.

## C4 · Geometry

- Compact panel 698 wide and `pickerHeight(viewport)` tall (596 target), fixed at open. **Late data never resizes it.** `Session.fit` is gone.
- `Session.pane(on)` posts `{type:'size', height, pane}`. The bridge accepts a finite height (clamped 260 to 695) and strict boolean `pane`. It chooses the width: 698 compact, 944 with pane, both capped by `innerWidth - 16`.
- The bridge keeps `pick.base` (compact x, y, height from the anchor). Wide and tall states derive from base by the smallest shift that fits. Returning to compact restores base exactly. Base is recomputed only on a viewport resize.
- hello and `viewport` messages carry `viewportWidth`/`width` in addition to height.
- `paneMode(innerWidth)` in `core/layout.js`: `split` from 800 px, otherwise `single`. The chooser applies it in the iframe's own `resize` event, before paint, as `#panel[data-pane]`.
- The dock at the bottom always occupies its height. `#tray` inside it is hidden without a selection, `#idle` shows guidance instead.
- The bridge mounts the iframe in parallel with `fp:open-session`, but sends `sleight-hello` only after the worker authorised the session. A refusal removes the frame and goes native.

## C5 · Stability under the pointer

- `ui/steady.js` `Steady(root, flush)`. `held` is true from `pointerdown` until the matching click has run (or cancel/leave). `Chooser.draw` postpones painting while held and flushes afterwards.
- `Gallery.render` keeps the visible anchor (hovered, focused or, when scrolled, first visible tile) at the same offset when rows are inserted above it by adjusting `scrollTop`. When new clips land above the fold, `#fresh` offers a jump to the top.
- If the focused tile disappears, focus goes to the tile now at that position, else `#query`.

## C6 · Preview

`media/viewer.js` `createViewer({stage, tools, keys, title, details, thumbnail})`
returns `{show(item, {delay}), stop(), get item}`. Exactly one live generation: `show` aborts the previous signal, resets zoom scroll, writes title and metadata synchronously, shows the ready thumbnail or a quiet status, waits `delay`, then calls the shared `display(item, view)` decoder. `view` keeps the 3.0 shape `{dialog, stage, tools, details, message, signal, zoom}` where `dialog` is the element that receives shortcut keys. Every resource is tied to the signal.

`media/quick-shell.js` keeps the modal and its DOM (`header, stage, tools`), using the viewer. `quickLook` resolves with the last viewed item.

`ui/inspector.js` `Inspector(root, app)` is the nonmodal pane, imported on first use.
```
open(item)            show pane content for item
follow(item)          focus moved in the list; 90 ms settle before reading bytes
sync()                after catalog, query or selection changes. Missing item -> same position, else close
step(delta)           preview arrows and Up/Down inside the pane
close()               restores focus to the inspected tile
item, active
```
It never takes the chooser's busy lock, never selects by itself, never reads on hover. Its action button calls `app.toggleInspected(item)` which adds or removes without a one-click transfer.

## C7 · Gallery surface used by chooser and inspector

```
render(), updateTray(), configure(), reset(), destroy()
visibleItems                  quick then results, display order
setCurrent(item|null)         marks the inspected tile (.current), no focus change
reveal(id, {focus})           mounts a virtual row if needed, scrolls nearest, optional focus; returns boolean
focusedItem                   item of the focused tile, if any
thumbnail(item)               Blob already in memory or null
prioritize(on)                pauses speculative and heavy poster work while a demand preview loads
```
Tile keydown Space/P calls `actions.preview(item)` which toggles the pane. Focus on a tile calls `actions.focused(item)`.

## C8 · Keyboard and Escape

One physical Escape (ignore `repeat`) does one step: native dialog, pane, filters, close. Up/Down/Left/Right move focus, the pane follows. Enter clicks the focused tile. Ctrl/Cmd+Enter attaches. `/` focuses search.

## C9 · Deferred resources

`shared/styles.js` `loadStyle(url)` inserts a stylesheet once and resolves on load. On failure it removes the link so a retry works, and resolves so the view still opens with base styles. Eager CSS is `shared/base.css` and `ui/chooser.css` only. Menus, sheets, preview, inspector, editor, prepare, workspace and comparison load on use.

## Ownership (wave 2)

| Role | Files |
| --- | --- |
| 3 Bridge | `bridge/content.js`, `core/session.js`, `core/layout.js`, `sw.js`, `tests/bridge.test.mjs`, new `tests/geometry.test.mjs`, session/layout parts of `tests/upgrade.test.mjs` |
| 4 Clipboard | `sources/inputs.js`, `core/clips.js`, `sources/vault.js`, `sources/vault-history.js`, `tests/clips.test.mjs`, `tests/sources.test.mjs`, new `tests/progressive.test.mjs` |
| 5 Catalog | `core/catalog.js`, new `core/clip-merge.js`, `core/search.js`, `core/workspace.js`, `tests/catalog.test.mjs`, new `tests/reconcile.test.mjs` |
| 6 Rendering | `ui/gallery.js`, `ui/window.js`, `ui/window-tiles.js`, new `ui/steady.js`, `ui/keyboard.js`, `tests/render.test.mjs`, `tests/keyboard.test.mjs`, new `tests/steady.test.mjs`, `tools/benchmark.mjs` |
| 7 Media | `media/thumbs.js`, `media/posters.js`, `media/thumb-*.js`, `media/pdf-source.js`, `tests/media.test.mjs` (thumb parts), `tests/posters.test.mjs` |
| 8 Preview | `media/preview.js`, `media/quick-shell.js`, new `media/viewer.js`, new `ui/inspector.js`, `tests/quick.test.mjs`, new `tests/inspector.test.mjs` |
| 9 Visual | `shared/base.css`, `ui/chooser.css`, `media/preview.css`, new `ui/inspector.css` |
| 10 Accessibility | `popup.*`, `settings.*`, `ui/sheets.js`, `ui/prepare.css`, `ui/workspace.css`, `ui/similar.css`, `media/studio.css`, `tests/settings.test.mjs` |
| 11 Integration (lead) | `chooser.js`, `chooser.html`, `ui/commands.js`, `ui/elements.js`, `shared/styles.js`, `ui/prepare*.js`, `ui/workspace.js`, `ui/similar.js`, `ui/index-contents.js`, `manifest.json`, docs, packaging, `tests/chooser.test.mjs`, `tests/package.test.mjs`, `tests/browser.smoke.mjs` |
| 2 Profiling | `bench/**` only |

---

# Amendments after the architecture review (these override the text above)

**A1 Survivors.** The catalog keeps a `WeakMap` dropped → survivor. `choice(item)` follows it for every source (transitively) before the history lookup. Preparing or editing a tile that was collapsed meanwhile therefore replaces the selected survivor.

**A2 Parallel mount.** Never mount inside the page's own click task. Mount in the next task. Until `ready` the layer is invisible, so: before sending hello, if `mountPoint()` is no longer the host's parent, move the host there and wait for the new load. `base` is recomputed at each step until `ready` arrives, then frozen (viewport resize excepted).

**A3 Verification lifetime.** One `AbortController` per batch, aborted only by disable or destroy. A later read or paste never aborts an earlier verification. Aborting clears `pending`. Digest concurrency (two) is shared by all batches of the picker. When an automatic read may repeat a live clip, the catalog waits for the incoming items *and* for pending live clips of the same type and size before inserting. History saves run in batch order.

**A4 Pane target.** `sync()` never picks another file. The pane keeps its item while the catalog still has it, even if a search, tab or paste hides it from the results (counter hidden, stepping continues from its old position). A refreshed object with the same id and unchanged metadata is swapped in without reloading, keeping page and zoom. If the file is gone: message "This file is no longer available", action disabled. Only a user step retargets. `catalog.current(item)` returns the live object for an id or undefined (role 5).

**A5 Anchoring.** When there is no scroll range, add a temporary bottom spacer equal to what is missing, and remove it when it is no longer needed. The clip strip is anchored horizontally too. The user counts as engaged after a real pointer move over the results since reveal, focus inside the results, or scrollTop > 0. The anchor also covers resizes (pane toggle), including lists of 40 or fewer.

**A6 Steady.** Primary button only. Release one task after a window-level `pointerup`, and on `pointercancel`, `blur` or an opened dialog.

**A7 Focus after removal.** Background removals move focus to `#query`. Only a user-caused removal moves it to the adjacent tile. Focus that the gallery restores itself never calls `actions.focused`.

**A8 Last focused.** `gallery.focusedItem` is the focused tile's item, or else the last focused one while it is still in the results. `#peek` relies on it.

**A9 Prepared cache.** `reconcileClips` always invalidates prepared views and emits exactly when the visible rows differ. A selected, focused or inspected history row is never hidden.

**A10 Interfaces in use.** `Inspector`: `open, follow, sync, step, close, arranged(mode), pause(), destroy(), active, item`. `Steady`: `held, destroy()`. `bindKeys({close, attach, reset, dismiss})`. `ClipboardSession(catalog, selection, prefs, active, notify, isFocused)`. `Session.pane(on)` returns whether an iframe resize may follow. Every `size` message carries height and pane, deduplicated on both. `openQuickLook(app, item)`, `editItem(app, item)` in `ui/commands.js`. Thumbnails: `peek(item)`, `prioritize(on)`.

**A11 Single pane.** The covered results stay laid out with `visibility:hidden` and `inert`, never `display:none`, so windowing and offsets survive. `wrapTab` skips inert and hidden nodes. Opening in single mode focuses the pane's return button. Changing to split gives focus back to the inspected tile if focus was in the pane. `ui/pane.js` waits 500 ms for the resize before it falls back.

**A12 Saving.** `originalId = item.originalId || item.identity || item.id`. Clipboard items expose `item.settled` (a promise) and `saveItem` awaits it with a bound.

**A13 Strip bound.** The eight item and 64 MiB bound for earlier images applies after reconciliation. While a batch is pending the strip may hold a few more.

**A14 C3 correction.** If a history row H and its live twin L are both selected, both stay. `replace()` must not remove L.
