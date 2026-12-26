import { fileType } from '../shared/files.js';

const visual = type => /^(image|video)\//.test(type);

// Use the field's declared formats first. An unrestricted form should never
// flip layouts as an asynchronous source finishes loading underneath a click.
export function layoutFor(accept, filter = 'all', preference = 'auto') {
  if (preference === 'grid' || preference === 'list') return preference;
  if (filter !== 'all') return ['image', 'video'].includes(filter) ? 'grid' : 'list';
  const types = (accept || '').toLowerCase().split(',').map(value => value.trim())
    .map(value => value.startsWith('.') ? fileType('file' + value) : value)
    .filter(type => type.includes('/') && type !== '*/*');
  return types.length && !types.some(visual) ? 'list' : 'grid';
}

// The host window alone decides the panel's size. File counts and late sources
// never do, so nothing moves under a pointer. The classic page bridge cannot
// import this module and repeats these numbers. A test compares the two.
export const COMPACT_WIDTH = 698;
export const PANE_WIDTH = 944;
export const SPLIT_WIDTH = 800;
const COMPACT_HEIGHT = 596;
const TALL_HEIGHT = 695;
const MARGIN = 16;

export function pickerHeight(viewport, tall = false) {
  const available = Math.max(270, (Number(viewport) || 800) - MARGIN);
  return Math.min(tall ? TALL_HEIGHT : COMPACT_HEIGHT, available);
}

// Widen only when both panes fit. A smaller window previews in place.
export function pickerWidth(viewport, pane = false) {
  const available = (Number(viewport) || 0) - MARGIN;
  return Math.min(pane && available >= SPLIT_WIDTH ? PANE_WIDTH : COMPACT_WIDTH, available);
}

export const paneMode = width => width >= SPLIT_WIDTH ? 'split' : 'single';
