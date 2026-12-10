# Performance

Sleight's rule is to cost nothing until you click an upload button, and then to feel instant.

## On every page

- **One click listener.** The content script does nothing until a click heads for a file input: no page scanning, no mutation observers, no timers.
- **A 1.6 KB page hook**, so that file fields a site opens from script reach Sleight too. It changes nothing else and reads nothing.
- **A sleeping service worker.** It wakes only for Sleight's own work (and when a tab closes, to forget that tab's panel), never for page loads in other tabs.

On a page that keeps rebuilding thousands of elements, Sleight's cost measures as noise: −2 to +11 ms of script time over 4 s in three runs, at most 0.3% of one core.

## Opening the panel

Measured by the automated suite: Chrome for Testing 158, 4-core Linux, local test site, median of three runs, one test at a time.

| | First open | Later opens (median) |
|---|---|---|
| Click to panel on screen | 88 ms | 50 ms |
| Click to every preview drawn (12 mixed downloads + clipboard) | 177 ms | 82 ms |
| Click to every preview drawn (twelve 12-megapixel photos, 4.2 MB each) | 646 ms | 95 ms |

What makes it fast:

- **Work starts early.** The panel starts reading the clipboard and Chrome's download list as soon as its frame loads, before it has been told which field it is for.
- **Decoding is off the main thread.** Pictures are decoded, rotated and shrunk in a worker, so the panel never waits for a big photo.
- **Previews are kept.** Small WebP previews (about 10 KB each) are cached, so later opens skip decoding altogether.
- **Small code.** The panel's script is about 46 KB; the scripts on every page are about 12 KB and 1.6 KB.

## Bundle sizes (1.4.1)

| File | Size | Loaded |
|---|---|---|
| `hook.js` | 1.6 KB | Every page, page world |
| `content.js` | 12.3 KB | Every page, isolated world |
| `chooser.js` | 46 KB | When the panel opens |
| `encoder.js` | 1.2 KB | Panel's image worker |
| `sw.js` | 6.9 KB | Service worker |

The whole extension ZIP is about 65 KB.

## Measuring it yourself

The timings come from `test/e2e/perf.spec.ts`, and the page-cost figures from `test/e2e/overhead.spec.ts`. Both print their numbers (`[perf]`, `[perf-photos]`, `[overhead]`). Run them one at a time for stable results:

```bash
npm run build
```

```bash
node scripts/e2e.mjs test/e2e/perf.spec.ts test/e2e/overhead.spec.ts --workers 1
```
