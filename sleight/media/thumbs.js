import { fileType } from '../shared/files.js';
import { readPreview, savePreview } from './thumb-cache.js';
export { clearPreviews, countPreviews, removeDownloadPreviews } from './thumb-cache.js';

const MAX_BYTES = 32 * 1024 * 1024;
const MAX_PIXELS = 32_000_000;
const MAX_THUMB = 256 * 1024;
const MEMORY_ENTRIES = 48;
const CONCURRENCY = 2;
const RASTER = /^image\/(jpeg|png|apng|bmp|webp|gif|avif|x-icon)$/;

function storageKey(item, cache) {
  if (!cache || item.source !== 'download' || item.incognito ||
      !Number.isInteger(item.downloadId) || !item.time || !item.size) return null;
  return ['v2', item.downloadId, item.time, item.size].join(':');
}

// Wait for metadata before requesting expensive pixel work. Always release blob URLs,
// including on cancellation or a failed image load.
async function imageFrom(blob, decode = false) {
  const image = new Image();
  image.alt = '';
  image.decoding = 'async';
  const url = URL.createObjectURL(blob);
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = reject;
      image.src = url;
    });
    if (decode) await image.decode();
    return image;
  } finally {
    image.onload = image.onerror = null;
    URL.revokeObjectURL(url);
  }
}

function createEncoder() {
  const tasks = new Map();
  let worker;
  let sequence = 0;

  function finish(id, blob) {
    const task = tasks.get(id);
    if (!task) return;
    clearTimeout(task.timer);
    tasks.delete(id);
    task.resolve(blob);
  }

  function stop() {
    worker?.terminate();
    worker = null;
    for (const id of tasks.keys()) finish(id, null);
  }

  function encode(file, width, height) {
    if (!worker) {
      worker = new Worker(new URL('./thumb-worker.js', import.meta.url));
      worker.onmessage = ({ data }) => finish(data.id, data.blob);
      worker.onerror = worker.onmessageerror = stop;
    }
    const id = ++sequence;
    return new Promise(resolve => {
      tasks.set(id, { resolve, timer: setTimeout(stop, 15_000) });
      try {
        worker.postMessage({ id, file, width, height });
      } catch {
        finish(id, null);
      }
    });
  }
  return { encode, stop };
}

async function render(item, encoder, signal) {
  const file = item.source === 'download' ? await item.load({ maxBytes: MAX_BYTES, signal }) : await item.load();
  if (signal.aborted || !file.size || file.size > MAX_BYTES || !RASTER.test(file.type || fileType(file.name))) return;
  const { naturalWidth: w, naturalHeight: h } = await imageFrom(file);
  if (signal.aborted || !w || !h || w * h > MAX_PIXELS || Math.max(w, h) > 16_384) return;
  const scale = Math.min(1, 420 / Math.max(w, h), 256 / Math.min(w, h));
  const size = n => Math.max(1, Math.round(n * scale));
  const blob = await encoder.encode(file, size(w), size(h));
  if (blob && blob.size <= MAX_THUMB) return { blob, fit: w / h > 2.4 || h / w > 2.4 };
}

export function createThumbnails({ cache = true } = {}) {
  const persist = cache && !globalThis.chrome?.extension?.inIncognitoContext;
  const encoder = createEncoder();
  const memory = new Map();
  const pending = new Map();
  const identities = new WeakMap();
  let batch = new AbortController();
  let targets = new WeakMap();
  const queue = new Map();
  let active = 0;
  let destroyed = false;

  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const target = targets.get(entry.target);
      if (!entry.isIntersecting) queue.delete(entry.target);
      else if (target) queue.set(entry.target, target);
    }
    pump();
  }, { rootMargin: '120px 0px' });

  async function loadPreview(item, key, signal) {
    const stored = key && await readPreview(key).catch(() => null);
    if (stored || signal.aborted) return stored;
    const preview = await render(item, encoder, signal);
    if (key && preview && !signal.aborted) {
      savePreview({ ...preview, key, dl: item.downloadId, used: Date.now() }).catch(() => {});
    }
    return preview;
  }

  async function paint(element, task) {
    const current = () => targets.get(element) === task && element.isConnected;
    if (!current()) return;
    const { item } = task;
    const key = storageKey(item, persist);
    // A weak identity avoids retaining large source files or confusing reused capture IDs.
    if (!key && !identities.has(item)) identities.set(item, Symbol());
    const identity = key || identities.get(item);
    let preview = memory.get(identity);
    if (!preview) {
      // A tile and its tray thumbnail can appear in the same frame. Share their work.
      const work = pending.get(identity) || loadPreview(item, key, batch.signal);
      pending.set(identity, work);
      try { preview = await work; }
      finally { if (pending.get(identity) === work) pending.delete(identity); }
      if (!preview || !current()) return;
    }
    memory.delete(identity);
    memory.set(identity, preview);
    if (memory.size > MEMORY_ENTRIES) memory.delete(memory.keys().next().value);
    const image = await imageFrom(preview.blob, true);
    if (!current()) return;
    image.className = preview.fit ? 'thumb fit' : 'thumb';
    element.replaceChildren(image);
  }

  function pump() {
    while (active < CONCURRENCY && queue.size) {
      const [element, task] = queue.entries().next().value;
      queue.delete(element);
      observer.unobserve(element);
      active++;
      // The existing icon is the fallback on unsupported, missing or corrupted files.
      paint(element, task).catch(() => {}).finally(() => {
        if (targets.get(element) === task) targets.delete(element);
        active--;
        pump();
      });
    }
  }

  function observe(element, item) {
    if (destroyed || item.locked || item.networkShare || !item.size || item.size > MAX_BYTES ||
        !RASTER.test(fileType(item.name, item.type))) return;
    targets.set(element, { item });
    observer.observe(element);
  }

  function reset() {
    observer.disconnect();
    targets = new WeakMap();
    batch.abort();
    batch = new AbortController();
    pending.clear();
    queue.clear();
  }

  function destroy() {
    destroyed = true;
    reset();
    memory.clear();
    encoder.stop();
  }

  return { observe, reset, destroy };
}
