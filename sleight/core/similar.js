import { digestKey } from './selection.js';

const MiB = 1024 ** 2;
const FILE_LIMIT = 8 * MiB;
const BATCH_LIMIT = 48 * MiB;
const MAX_FILES = 24;

// Plan from the current result set. Keep each size bucket together so a
// budget boundary never leaves a single file with nothing to compare.
export function comparisonPlan(items) {
  const sizes = new Map();
  if (globalThis.crypto?.subtle) {
    for (const item of items) {
      const {size} = item;
      if (item.locked || item.networkShare || !Number.isSafeInteger(size) ||
          size < 1 || size > FILE_LIMIT) continue;
      if (!sizes.has(size)) sizes.set(size, []);
      sizes.get(size).push(item);
    }
  }
  const candidates = [];
  let remaining = BATCH_LIMIT;
  let limited = false;
  for (const [size, group] of sizes) {
    if (group.length < 2) continue;
    const count = Math.min(group.length, MAX_FILES - candidates.length, Math.floor(remaining / size));
    if (count < group.length) limited = true;
    if (count < 2) continue;
    candidates.push(...group.slice(0, count));
    remaining -= size * count;
  }
  return {
    count: candidates.length,
    limited,
    compare: options => compare(candidates, options),
  };
}

// This path runs only after the user explicitly requests a content check.
// Keep digests in memory for the duration of one comparison, never in storage.
async function compare(items, {signal, onProgress, current = () => true}) {
  const matches = new Map();
  let checked = 0;
  signal.throwIfAborted();
  for (const [index, item] of items.entries()) {
    signal.throwIfAborted();
    onProgress?.(index + 1, items.length);
    if (!current(item)) continue;
    try {
      const file = await item.load({maxBytes: item.size, signal});
      signal.throwIfAborted();
      if (file.name !== item.name || file.size !== item.size) continue;
      const key = await digestKey(file, signal);
      signal.throwIfAborted();
      if (!matches.has(key)) matches.set(key, []);
      matches.get(key).push(item);
      checked++;
    } catch {
      // A stale or unreadable file can't provide evidence for a match.
      signal.throwIfAborted();
    }
  }
  const groups = [...matches.values()].map(group => group.filter(current)).filter(group => group.length > 1);
  return {groups, checked, skipped: items.length - checked};
}
