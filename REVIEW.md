# Sleight 3.0.0 release review

**Status** — Unpacked test build. The 2.1.0 archives remain available for rollback. No store submission or public deployment was performed.

## Verification

All 188 offline Node tests passed with zero skipped, including the optional canvas tests. Coverage includes the chooser and page bridge with simulated browser APIs, field changes, clipboard identity and expiry, cross-origin confirmation, file type matching, local content search, keyboard navigation, selection order, batch export, storage, drag reordering, thumbnail scheduling, private windows and release structure.

The suite renders synthetic PDF pages with the bundled reader, extracts embedded text and checks encoded image pixels and bytes. Browser-provided image recognition is simulated. Tests exercise consent and the unavailable path. A real recognition engine was not tested.

The provided Playwright smoke suite could not launch in the build environment. Playwright's Chromium binary was absent and the system chromium launcher pointed to a missing executable. Native file dialogs, layout, browser focus and real website compatibility require live validation.

## Rendering comparison

Run `node tools/benchmark.mjs` on this build and pass an unpacked 2.1.0 directory as a positional argument for the baseline. The script starts with 400 synthetic JPEG entries in a mock DOM. Both versions mount 40 cards in this measurement-free environment. The paste and search runs start independently. Every filename matches all five search edits.

| Measurement | 2.1.0 | 3.0.0 |
| --- | ---: | ---: |
| Original cards retained after one paste | 0 of 40 | 40 of 40 |
| Elements created during one paste | 945 | 23 |
| Elements created typing the five letters of “photo” | 4,600 | 0 |

These are element creation counts. They exclude layout, painting, thumbnail decoding, OS clipboard access and extension startup. They do not establish browser speed, frame rate or memory usage. Separate simulated-geometry tests check row reuse, scroll offsets and keyboard navigation through 400 results.

## Review decisions

- Background clipboard reads cannot transfer a prior selection or indexed excerpt to an unverified replacement that happens to share metadata. Bounded reads avoid materializing an entire copied disk file.
- A batch validates its results before modifying the catalog. A single update applies prepared copies in selection order. Unchanged items, original files and capture cleanup tokens are preserved. Colliding converted filenames get numbered suffixes.
- File-size hints use explicit byte attributes or unambiguous size expressions. An oversized document can be canceled or attached after warning. Smaller copies are offered only for supported images.
- Text extraction, image recognition, and comparison of file contents each need a user action. Indexed text stays in memory for the current picker. Search filters restrict the accessible source and type. Recognition is opt-in for each scan.
- Site ranking is off by default. Only a valid attachment handoff from the original bridge can record usage. Counts use opaque download, folder and pin identifiers. The extension requests the same permissions as 2.1.0.

## Browser release checklist

1. Install fresh and update in place on Chrome and Edge. Check Auto, explicit site views, light and dark themes, reduced motion, keyboard access, 125–200% zoom and narrow windows.
2. Run the included browser smoke suite. Verify native Shift bypass, Browse PC, dynamic input handling, ordered attachment, preview keys, long-list scrolling, repeated paste, preparation, search and workspace persistence.
3. Exercise file URL access both off and on. Test disconnected folders, revoked permissions, a changed download, a same-size replacement and private-window isolation. A same-length change cannot be detected from size alone.
4. Paste Explorer files and screenshots. Check remembered images across picks, expiry, clearing history, the unchanged system clipboard and capture cancellation. Check the results before attaching.
5. Use a harmless multi-file form to confirm exactly one input/change pair, selection order and bytes for originals and copies. Test embedded destinations and a form with a server-enforced limit. Some websites customize their upload controls or reorder received files.
6. Try a JPEG-only field with a transparent PNG. Verify the output name, byte count, white background and dimensions. Review any redaction in the actual output. Recheck PDF paging, unsupported video codecs and the optional recognition path on your device.
