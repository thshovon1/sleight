# Privacy and permissions

**Sleight makes no network requests of its own.** It has no servers, no analytics, no remote fonts and no remote code. Its pages forbid everything else with a strict content security policy (`default-src 'self'`). Everything it reads stays in your browser, and a site receives only the file you pick.

## What a website can see

The panel runs in an extension frame, a page of Sleight's own origin placed over the site. The site cannot read into it, so it can't see your clipboard, your downloads list or the previews. When you pick a file, that one file is handed to the site's file field, exactly as if you had chosen it in the system dialog. If you close the panel, the site hears that the pick was cancelled.

## Permissions

| Permission | Why Sleight needs it |
|---|---|
| Site access: all sites (`<all_urls>`) | Notice upload-button clicks on every website, so the panel can open without any setup. This includes a small script in the page itself that passes on file pickers a site opens from script. It also lets Sleight read the downloaded file you attach (`file://`). |
| `downloads` | List your recent downloads, and save crops and clipboard images to your downloads when you click **Save**. |
| `clipboardRead` | Show what's on your clipboard while the panel is open: when it opens, each time you come back to it, and when you press Ctrl+V in it. Never while the panel is closed. |
| `scripting` | Start Sleight in tabs that were already open when you installed it, and show the **Capture area** overlay. |
| `storage` | Remember the sites where you turned Sleight off, and keep a pending capture until it is used. |

## What Sleight keeps on your computer

| What | Where | For how long |
|---|---|---|
| Sites you turned Sleight off for | `chrome.storage.local` | Until you turn them back on, or remove Sleight |
| A pending **Capture area** picture | `chrome.storage.session` (memory) | Until it is used or discarded, or the browser closes |
| Small previews of downloaded pictures, about 10 KB each, at most 800 | Sleight's own IndexedDB | Until the download leaves Chrome's list, you click **Clear previews**, or you remove Sleight |

Previews are never kept for incognito downloads. A download you remove from Chrome's download list, or clear with **Clear browsing data**, takes its preview with it. **Clear previews** on the settings page removes them all.

The clipboard is never stored. It is read while the panel is open and dropped when the panel closes.

## Allow access to file URLs

Chrome turns this on by default for extensions loaded with **Load unpacked**. It is what lets Sleight attach files from your downloads. If it is off, the panel says so and offers a button that opens Sleight's card in `chrome://extensions`, where you can switch it back on. The clipboard, copied files included, and **Show all files** keep working either way.

## Reporting a privacy problem

If you find a way for a website to read anything through Sleight beyond the file you picked, please report it privately as described in [SECURITY.md](../SECURITY.md).
