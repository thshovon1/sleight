import { openPreview } from './quick-shell.js';

export function previewFile(file) {
  return openPreview([file], 0);
}

// Snapshot result order, not file contents. A change to the live gallery
// must never redirect an arrow key or trigger additional file reads.
// Optional thumbnail(item) and busy(on) come from the gallery behind it.
export function quickLook(items, initialItem, options) {
  const order = Array.from(items);
  const start = order.findIndex(item => item === initialItem ||
    (initialItem?.id != null && item.id === initialItem.id));
  if (start < 0 && initialItem) return openPreview([initialItem], 0, options);
  return openPreview(order, Math.max(start, 0), options);
}
