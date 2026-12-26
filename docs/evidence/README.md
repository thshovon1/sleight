# Evidence

Everything here was recorded on the final 4.0.0 source and the unchanged 3.0.0 source, with one exception. `open`, `fresh`, `files`, `one-core` and `probe` ran before a last fix of a few lines in the preview pane (`ui/inspector.js`). Paths of the build computer were replaced by placeholders such as `<4.0.0>`. Nothing else was edited.

| Folder | Contents |
| --- | --- |
| `tests/` | Complete output of every offline and browser suite, for both versions where a suite exists |
| `performance/open.json`, `fresh.json` | Opening again, with a stopped background worker, and for the first time in ten new browsers |
| `performance/files.json` | 400 downloads, eight pasted images, an image already on the clipboard |
| `performance/input.json` | Selection, arrow keys, search and previews with 400 files |
| `performance/scroll.json` | Scrolling 400 files, one second after opening and at once |
| `performance/one-core.json` | The same limited to one processor core |
| `performance/probe-*.json` | The timing starter that came with the project brief, 30 rounds each |
| `performance/clipboard-gate-*.json` | Files listed while every digest is blocked |
| `performance/startup-*.json`, `dom-*.txt` | Startup files and element counts |
| `performance/leaks-*.txt` | Memory, nodes and listeners over 50 open, preview and close cycles. The 3.0 run ends with the check's own error, because a worker was still running after one close |

Each `*.json` from `bench/compare.mjs` holds every sample, the processor load around each block and the computer's details. In this data `a` is 3.0.0 and `b` is 4.0.0.

The rules the parts were built against are in [contracts.md](../contracts.md), and the conclusions are in the [release review](../release-review.md).
