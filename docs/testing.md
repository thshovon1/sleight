# Testing

Sleight is tested in real Chromium with the real extension loaded, not with mocks of Chrome's APIs.

| Layer | Command | What it covers |
|---|---|---|
| Types | `npm run typecheck` | Strict TypeScript over the extension and the tests |
| Unit | `npm run test:unit` | Accept rules, file names, crop maths, download paths (Windows ones included), site matching |
| End to end | `npm run test:e2e` | About 120 scenarios in Chromium with `dist/` loaded into a fresh profile |
| Oldest Chrome | `node scripts/e2e-min.mjs <chrome>` | The same suite on any Chrome binary, headed, such as the declared minimum (123) |
| Manual | [manual-smoke-test.md](manual-smoke-test.md) | Windows 11 and live sites, which automation here can't reach |

`npm test` runs the type check, the build, the unit tests and the end-to-end suite in that order.

## The end-to-end suite

Each test gets a fresh Chrome profile with Sleight just installed, as a new user would have it, and a local upload test site (`test/site/`) on two origins, for cross-origin frames. The site records every `click`, `input`, `change` and `cancel` event and a SHA-256 of each file it receives, so tests check what the page actually got, byte for byte.

Downloads go through Chrome's real download manager into a temporary folder, under their real names. Clipboard pictures are written to Chrome's clipboard.

| Spec | Area |
|---|---|
| `attach.spec.ts` | Every kind of field, label and custom button; cross-origin frames; the system dialog fallback |
| `clipboard.spec.ts`, `copied.spec.ts` | Clipboard pictures, Ctrl+V, coming back to the panel, files copied in a file manager |
| `downloads.spec.ts` | Filtering, order, missing files, previews and their cache, large files, odd names, panel sizing |
| `crop.spec.ts` | Exact output pixels, orientation, transparency, keyboard and pointer, formats |
| `capture.spec.ts` | Capture area: viewport maths at 1x and 2x, the overlay left out |
| `dynamic.spec.ts` | Fields made in script, `showPicker()`, single-page apps, React |
| `popup.spec.ts`, `worker.spec.ts` | The per-site switch (toolbar menu and panel menu), worker restarts, sessions |
| `a11y.spec.ts` | Keyboard, focus and accessible names, light and dark, 200% zoom |
| `perf.spec.ts`, `overhead.spec.ts` | Opening times and cost on a busy page (printed, see [performance.md](performance.md)) |
| `screens.spec.ts` | Screenshots of every panel state in light and dark, plus layout rules |
| `media.spec.ts` | The README pictures (skipped unless `npm run media`) |

On Linux without a display, the runner starts a virtual X server (`xvfb-run`) by itself.

### Headed runs and copied files

Files copied in a file manager need the real system clipboard, which headless Chrome doesn't have. Those tests run only headed, on Linux with `xclip`:

```bash
SLEIGHT_HEADED=1 npm run test:e2e
```

A headed run also shows classic scrollbars, which catch panel-sizing mistakes that overlay scrollbars hide.

### Older Chrome

To run the suite on another Chrome, such as the declared minimum, pass its binary to the minimum-version runner. Chrome for Testing builds are at `storage.googleapis.com/chrome-for-testing-public/<version>/linux64/chrome-linux64.zip`. On Linux it needs `xvfb-run`, `openbox` and `xdotool`.

```bash
node scripts/e2e-min.mjs /path/to/chrome-123/chrome
```

Chrome before 125 can't click the toolbar button over CDP, so this runner loads a copy of `dist/` with a keyboard shortcut for the toolbar menu and presses it. The extension that ships is not changed.

### Environment variables

| Variable | Effect |
|---|---|
| `SLEIGHT_EXTENSION` | Test another build folder instead of `dist/`, such as an extracted release ZIP |
| `SLEIGHT_HEADED` | Show the browser windows |
| `SLEIGHT_SCREENS_DIR` | Where `screens.spec.ts` writes its screenshots (default `test-results/screens/`) |
| `SLEIGHT_MEDIA`, `SLEIGHT_MEDIA_DIR` | Make the README pictures, and where to keep the raw captures (default `.cache/media/`) |
| `CHROME_PATH` | The Chrome binary to use |

## Testing a release

Test exactly what ships by pointing the suite at the unpacked release:

```bash
npm run release
```

```bash
SLEIGHT_EXTENSION="$PWD/release/sleight-$(node -p "require('./package.json').version")" npm run test:e2e
```

## README pictures

```bash
npm run media
```

This captures the panel from the real extension (light and dark, at 2x) on a made-up help-desk page. It then composes the pictures in `docs/media/`. Use `npm run media -- --compose` to compose again without capturing.
