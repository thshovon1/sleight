# Sleight 2.1.0 · Release review

Ready for unpacked testing. The build has passed 113 offline checks. Live Chrome and Edge acceptance is still open. No real website uploads were made.

## 2.1 review

- The chooser retains successive image pastes. Controller tests check that pasting alone sends nothing, selecting across pastes keeps byte order, and a single-file field accepts just one choice.
- Cross-picker tests cover opt-in, duplicate suppression, repeat paste after selection in History, expiry, clearing, and private windows. Retaining an automatic image never silently enables history for someone who had only opted into saving individual files.
- Repeated focus events share a timer. Returning to unchanged image contents leaves the existing tiles intact. Thumbnail strips adapt to small widths and use keyboard navigation. Visual layout still needs live review.
- The capture action moved into the picker menu. Compatible and incompatible fields are tested separately. The new SVG and toolbar assets were checked at all declared pixel sizes. Permissions are unchanged.

## Independent work and review

The implementation was split across more than ten agents. Separate architecture and release reviews evaluated the subsystem handoffs and integration. The table summarizes the final decisions and the corresponding checks.

| Work area | Decision and evidence |
| --- | --- |
| Architecture | Keep the private channel and existing permissions. Gate all local reads behind an authorized chooser session. |
| File matching and search | Test MIME aliases, literal filename restrictions, Unicode, local dates and stable ordering. Use a lazily created matcher in page frames. |
| Downloads and clipboard | Preserve separate files with coincident names, timestamps and sizes. Reject known changed download sizes and conflicting local file types. |
| Local storage | Keep pin snapshots separate from opt-in session clips. Generate save time and expiry from one clock. Recheck permissions and stale entries. |
| Image editing | Check rotation, crop limits, size targeting and opaque redaction before resampling, including pixel output. |
| Viewer and thumbnails | Exercise an actual PDF render, video cleanup, inactive text, bounded jobs, cancellation and sharing one resize across two views. |
| Upload bridge | Simulate direct and detached inputs, Shift bypass, cancellation, asset order, stale targets and native selection. |
| Background and capture | Test one-time tab claims and active-tab checks. Revalidate discarded and replaced captures at read time. |
| Selection | Keep the tray independent of filtering. Preserve order, block repeated submission and make duplicate handling explicit. |
| Settings and toolbar | Check startup, per-host toggles, preferences, permission notices and cleanup using isolated API fixtures. |
| Chooser integration | Simulate the production chooser, its controls and the message channel. Verify failure recovery and the manual-only empty state. |
| Final independent review | Require a full-origin comparison for embedded fields, including ports. Fix quick-row preview shortcuts, stale capture state and source-error messages. |
| Packaging | Check file references, permissions, worker paths, icons, duplicate element IDs and packaged source integrity. |

## What remains to verify

The environment lacked a Chromium executable capable of loading the unpacked extension. The optional browser suite could not launch. Browser API mocks cannot establish native user activation, clipboard support, folder permissions, screen capture fidelity, real-site acceptance, animation smoothness or visual layout. These are live test items.

1. Load the extracted extension in clean Chrome and Edge profiles. Confirm the toolbar and settings open. Try system, light, dark and reduced-motion settings.
2. Test regular file inputs, labels, dynamically created inputs, a device capture field, a folder field and an embedded form. Confirm cancellation, focus restoration and Shift bypass.
3. With file URL access off and on, test Browse PC and Add files from PC. A download with a different file size should ask for reselection. Same-length changes cannot be ruled out from size metadata.
4. Test an Explorer copy, three pasted screenshots, Windows clipboard history and an empty clipboard. Enable Remember images and reopen the picker. Try More → Capture area and cancel a second capture. Confirm the overlay is absent from the saved image. Discard in the toolbar and check a second open chooser.
5. Try a .jpeg-only field with a transparent PNG. Verify the prepared file's name, measured bytes and white background. Check redacted areas on the exported copy. Compare the original file.
6. Test multi-select, reordering, duplicate cancellation, keyboard preview and attachment on a disposable form. Verify one input/change pair and the intended order. Some sites may reorder files after receipt.
7. Check narrow, normal and high-zoom windows. Test disconnected folders, revoked permissions and private-mode isolation. Verify storage and site preferences on upgrade and rollback.

The editor, previews and thumbnail workers ship locally. The only bundled third-party runtime assets are licensed icon paths and PDF.js. No remote analytics, account service or cloud inference was added.
