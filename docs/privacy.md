# Privacy and permissions

**Sleight has no server, no account, no analytics and no remote code.** Its pages run under a content security policy that limits connections to the extension itself and to local files. Everything it reads stays in your browser.

## What a website can see

A site receives the files you attach, as if you had chosen them in the system dialog. The picker runs in an extension frame that the site can't look into, so your clipboard, downloads, folders and search text stay hidden. If you close the picker, the site only learns that the choice was cancelled.

If an upload field belongs to a different site than the page around it, Sleight asks you to confirm where the files are going.

## Permissions

| Permission | Why Sleight needs it |
|---|---|
| All websites (`<all_urls>`) | Notice upload buttons on any site, capture part of a page when you ask, and read a download from disk when you choose it |
| `downloads` | List this browser's recent downloads |
| `clipboardRead` | Show your clipboard when the picker opens, when you come back to it, and when you paste. Nothing watches the clipboard while the picker is closed |
| `scripting` | Start in tabs that were already open, and show the capture overlay |
| `storage` | Keep your settings, and hold a capture until you use it |

**Allow access to file URLs** is a separate switch in the browser. It lets Sleight preview and attach your recent downloads.

## What is kept on your computer

| What | How long |
|---|---|
| Settings, sites you turned off, saved layouts and image settings | Until you change them or remove Sleight |
| Pins: copies of files you pinned, up to 32 files and 128 MiB in total | Until you unpin them |
| Connected folders: read-only access to up to four folders | Until you disconnect them |
| Saved clipboard files, **only if you turn this on**, up to eight files and 2 MiB | 30 minutes, or until the browser closes |
| Thumbnails of downloaded images | Until you clear them in Settings. You can turn the cache off |
| Usage counts for ranking, **only for sites where you turn it on** | Until you turn it off. They hold no paths or clipboard contents |
| A captured area | Until it is used, discarded, or the browser closes |

Text found by **Search inside files** stays in memory and is dropped when the picker closes.

In private windows, Sleight skips pins, folders, saved clipboard files, site layouts and the thumbnail cache.

You can disconnect folders and clear pins, thumbnails and saved clipboard files in Settings.
