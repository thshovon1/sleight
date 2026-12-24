# How Sleight works

Sleight is a Manifest V3 extension written in strict TypeScript, with no runtime dependencies. It has five parts, each bundled separately by esbuild into `dist/`.

| Part | Source | Runs in | Job |
|---|---|---|---|
| Page hook | `src/content/hook.ts` | Every page and frame, in the page's own world, at `document_start` | Passes on file pickers a site opens from script |
| Content script | `src/content/content.ts` | Every page and frame, in Chrome's isolated world | Notices upload clicks, places the panel, attaches the picked file |
| Panel | `src/chooser/` | An extension frame inside the page | Reads the clipboard and downloads, shows them, hands over the pick |
| Service worker | `src/background/sw.ts` | Extension background | Sessions, screen capture, the per-site off list |
| Toolbar menu, settings | `src/popup/`, `src/settings/` | Extension pages | The per-site switch, **Capture area**, the off list, **Clear previews** |

Shared code lives in `src/shared/`, and the design system (colours, type, radii, motion) in `src/ui/tokens.css`.

## Opening the panel

```mermaid
sequenceDiagram
    autonumber
    actor You
    participant Page as Web page
    participant CS as Content script
    participant SW as Service worker
    participant Panel as Panel (extension frame)

    You->>Page: click an upload button
    Page->>CS: click reaches a file input (capture phase)
    CS->>CS: off for this site? folder picker? then leave it alone
    CS->>SW: fp:open-session {sessionId, field}
    SW-->>CS: ok
    CS->>Panel: create the frame (chooser.html, with the session id)
    Note over Panel: starts reading the clipboard and downloads at once
    Panel->>SW: fp:claim-session
    SW-->>Panel: field: accept rule, multiple, site
    CS->>Panel: sleight-hello + a private MessagePort
    Panel-->>CS: size, ready
    You->>Panel: pick a file
    Panel-->>CS: attach [File]
    CS->>Page: input.files = picked, then input and change events
```

1. **The click.** The content script listens for clicks in the capture phase, and does nothing else until one heads for a `<input type="file">`. It stops the system dialog and keeps the click's user activation, in case the system dialog is needed after all.
2. **The session.** The content script makes a random 128-bit session id and registers it with the service worker together with a description of the field: its `accept` rule, whether it takes several files, and the site. Sessions live in `chrome.storage.session`, so a worker restart loses nothing.
3. **The frame.** A `<sleight-chooser>` element with a closed shadow root holds the panel's `<iframe>`. The page cannot reach into it. The frame's URL is a web-accessible resource with `use_dynamic_url`, so pages can't probe for it. The panel then claims its session from the service worker, which hands over the field's description. A session can be claimed once, from the same tab, within a minute.
4. **The channel.** The content script then sends the frame a `MessagePort`. From here on the panel and the content script talk only over that private port: sizes, "ready", the picked files, "show the system dialog", "close".
5. **Attaching.** The picked files arrive as `File` objects. The content script puts them on the input with a `DataTransfer` and fires `input` and `change`, as Chrome does after the system dialog.

If the panel has nothing useful to show, it asks for the system dialog straight away, while the user's click still counts. The same happens if the panel cannot come up within three seconds.

## Pickers opened from script

Some sites (chat and mail apps such as Microsoft Teams) never put their file input in the page. They create one in memory and call `click()` on it, or call `showPicker()`. Neither passes through the page where the content script listens.

The page hook (`hook.ts`, 1.6 KB) runs in the page's own world before the page's scripts and wraps those two methods. For a detached input, it parks the input in a hidden `<sleight-holder>` while the click runs, so the click travels through the page like any other. If the content script takes it, the input stays there until the panel closes; otherwise it leaves at once and the system dialog opens as before. The hook keeps no state and reads no page data. When Sleight is off for a site, every call goes straight to Chrome's own methods.

## Reading the clipboard

The panel reads the **system** clipboard, not just images:

1. With the `clipboardRead` permission, an extension page may run `document.execCommand('paste')`. The panel does that in its own frame and catches the resulting `paste` event. Its `DataTransfer` holds what any app put on the clipboard:
   - a bitmap (a Win+Shift+S snip, Copy image) arrives as a PNG;
   - files copied in File Explorer (CF_HDROP on Windows, a URI list on Linux) arrive as real `File`s with their own names.
2. This runs in Sleight's frame, so the page's Permissions-Policy doesn't apply. It works inside cross-origin frames too, and doesn't need the page to have focus.
3. If that path yields nothing, the panel falls back to `navigator.clipboard.read()`, which sees pictures only.

Copied files are checked before they are offered. Folders and files moved or deleted since the copy are left out. A file can be read by the panel's frame only, so it is copied into memory, in 8 MB parts, before it is handed to the page. Files over 1 GB are left to **Show all files**.

The clipboard is read when the panel opens, whenever you come back to it after it lost focus, and on Ctrl+V. It is never read while the panel is closed, and never stored.

## Recent downloads and previews

The panel lists `chrome.downloads` entries, newest first, filtered by the field's `accept` rule (`src/shared/accept.ts`). It reads a picked download from disk through its `file://` URL, at the moment you pick it, so a file changed on disk arrives as it is now.

Picture previews are made in a worker (`src/chooser/encoder.ts`). It decodes, honours EXIF orientation, shrinks and encodes off the panel's main thread. Previews are kept as small WebP images in Sleight's own IndexedDB (`src/shared/previews.ts`), keyed by path, size and download time. A changed file gets a new preview. The cache holds at most 800 previews and drops the least recently shown first. Incognito downloads are never cached, and erasing a download from Chrome's list erases its preview.

## Screen capture

**Capture area** injects `src/content/capture.ts` into the top frame on request. The overlay removes itself and the page repaints before the service worker calls `chrome.tabs.captureVisibleTab`, so a capture never contains Sleight's own interface. The result waits in `chrome.storage.session` until it is attached or discarded.

## Sizing and placement

The panel reports the height its content needs. The content script places it below the field, or above when there's no room, and keeps the anchored edge steady as the view changes (crop opening, the selection bar appearing). The panel measures layout sizes, not painted ones, so its entrance animation never skews a measurement. It measures at full width, so a passing scrollbar cannot leave it a few pixels short.

## Security boundaries

- **The page** only ever receives the files the user picked, through its own file input.
- **The panel** is a separate origin. The page cannot read its DOM, its clipboard data or the downloads list.
- **Messages** between the content script and the panel go over a `MessagePort` handed to that frame alone. Service worker messages validate the session id format and refuse duplicates.
- **Extension pages** run under `default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'`.
- **No network.** Nothing in Sleight talks to a server.

## Build

`scripts/build.mjs` bundles each entry point as an IIFE for Chrome 123 and copies the HTML, CSS, icons and manifest into `dist/`, stamping the version from `package.json`. `scripts/package.mjs` writes a reproducible ZIP, with fixed timestamps and order, and its SHA-256.
