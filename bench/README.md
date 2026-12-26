# Browser benchmarks

Developer tools only. They need Node 24 and Playwright with its Chromium, and never run in the extension.

```bash
node bench/compare.mjs --a <3.0 folder> --b <4.0 folder> --out result.json
node bench/leaks.mjs <extension folder> --cycles 50 --out leaks.json
SCALE=2 node bench/screens.mjs <output folder> [scene ...]
```

`compare.mjs` takes `--only open,sleep,downloads,paste,clipboard,select,keys,preview,filter,scroll,scrollAtOnce`, `--rounds` and `--blocks`.
Builds alternate in blocks, each in a fresh copy of the same profile, and only one browser runs at a time.
The first open of a block is reported apart as `fresh`, and one warm-up round is discarded. For independent fresh
starts use `--only open --rounds 1 --blocks 10`. For a weaker computer, limit everything to one core with
`taskset -c 0 node bench/compare.mjs …`. Close other programs first: each block records the load average.

- **Fixtures** are synthetic. Chromium itself downloads 40 or 400 generated files once, so `chrome.downloads` and
  `file:` access are real. They are cached in the temporary folder as `sleight-bench-*` and can be deleted.
- **Times** start at the browser's trusted input event and end after the first frame in which the result was
  visible and reachable by a pointer. They exclude display latency.
- **Playwright attaches a debugger** to the picker frame and the worker, which slows both builds. Compare the builds
  with each other, not with a stopwatch.
- **The clipboard** is headless Chromium's private one. The `clipboard` scenario refuses to run with `HEADED=1`,
  because it would replace the contents of the desktop clipboard.
