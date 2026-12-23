import { fileType } from '../shared/files.js';
import { readPreview, savePreview } from './thumb-cache.js';
export { clearPreviews, countPreviews, removeDownloadPreviews } from './thumb-cache.js';

const MB = 1024 ** 2;
const limits = { image: 32 * MB, pdf: 12 * MB, video: 32 * MB };
const MAX_PIXELS = 32_000_000;
const MAX_THUMB = 256 * 1024;
const RASTER = /^image\/(jpeg|png|apng|bmp|webp|gif|avif|x-icon)$/;

function mediaKind(file) {
  const type = fileType(file.name, file.type);
  const hint = fileType('', file.type);
  if (hint && type !== hint) return;
  if (RASTER.test(type)) return 'image';
  if (type === 'application/pdf') return 'pdf';
  if (type.startsWith('video/')) return 'video';
}

function storageKey(item, cache) {
  if (!cache || item.source !== 'download' || item.incognito ||
      !Number.isInteger(item.downloadId) || !item.time || !item.size) return null;
  return ['v2', item.downloadId, item.time, item.size].join(':');
}

// Wait for metadata before requesting expensive pixel work. Always release blob URLs,
// including on cancellation or a failed image load.
async function imageFrom(blob, signal, decode = false) {
  signal.throwIfAborted();
  const image = new Image();
  image.alt = '';
  image.draggable = false;
  image.decoding = 'async';
  const url = URL.createObjectURL(blob);
  let cancel;
  try {
    await new Promise((resolve, reject) => {
      cancel = () => {
        image.removeAttribute?.('src');
        reject(signal.reason);
      };
      signal.addEventListener('abort', cancel, { once: true });
      image.onload = resolve;
      image.onerror = reject;
      image.src = url;
    });
    if (decode) await image.decode();
    return image;
  } finally {
    signal.removeEventListener('abort', cancel);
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

async function raster(file, encoder, signal) {
  const { naturalWidth: w, naturalHeight: h } = await imageFrom(file, signal);
  if (signal.aborted || !w || !h || w * h > MAX_PIXELS || Math.max(w, h) > 16_384) return;
  const scale = Math.min(1, 420 / Math.max(w, h), 256 / Math.min(w, h));
  const size = n => Math.max(1, Math.round(n * scale));
  const blob = await encoder.encode(file, size(w), size(h));
  if (blob) return { blob, fit: w / h > 2.4 || h / w > 2.4 };
}

export function createThumbnails({ cache = true } = {}) {
  const persist = cache && !globalThis.chrome?.extension?.inIncognitoContext;
  const limited = navigator.deviceMemory <= 2 || navigator.hardwareConcurrency <= 2;
  const concurrency = limited ? 1 : 2;
  const capacity = limited ? 16 : 48;
  const encoder = createEncoder();
  const memory = new Map();
  const identities = new WeakMap();
  const pending = new Map();
  const visible = new Set();
  const nearby = new Set();
  let targets = new WeakMap();
  let pdf, idle;
  let active = 0;
  let heavy = false;
  let destroyed = false;

  // Never prefetch non-image sources. Margins on the scroll container let
  // adjacent rows begin loading only after actual visible work has settled.
  function visibility(entries, queue) {
    for (const entry of entries) {
      const task = targets.get(entry.target);
      if (!task || task.job) continue;
      if (entry.isIntersecting) queue.add(task);
      else queue.delete(task);
    }
    pump();
  }
  const ahead = limited ? null : new IntersectionObserver(entries => visibility(entries, nearby), {
    root: globalThis.document?.getElementById?.('scroll'), rootMargin: '120px 0px',
  });
  const viewport = new IntersectionObserver(entries => visibility(entries, visible));

  async function produce({ item, kind, key }, signal) {
    if (key) {
      const stored = await readPreview(key).catch(() => null);
      if (stored?.blob?.size && stored.blob.size <= MAX_THUMB) return stored;
    }
    signal.throwIfAborted();
    const maxBytes = limits[kind];
    const file = await item.load({ maxBytes, signal });
    if (signal.aborted || !file.size || file.size > maxBytes || mediaKind(file) !== kind) return;
    if (kind === 'image') return raster(file, encoder, signal);
    const { createPdfPosters, videoPoster } = await import('./posters.js');
    signal.throwIfAborted();
    if (kind === 'pdf') {
      pdf ??= createPdfPosters();
      return { blob: await pdf.render(file, signal), fit: true };
    }
    return { blob: await videoPoster(file, signal) };
  }

  // A tile and the selection tray share one fetch, decode and resize. Their
  // own image elements remain independent and may be recycled separately.
  async function run(first, job) {
    const { identity, kind, key, item } = first;
    const { controller, members } = job;
    const { signal } = controller;
    const timer = setTimeout(() => controller.abort(), kind === 'image' ? 16_000 : 8_000);
    try {
      const preview = memory.get(identity) || await produce(first, signal);
      if (signal.aborted || !preview?.blob?.size || preview.blob.size > MAX_THUMB) return;
      if (key && !preview.key && !memory.has(identity)) {
        savePreview({ ...preview, key, dl: item.downloadId, used: Date.now() }).catch(() => {});
      }
      memory.delete(identity);
      memory.set(identity, preview);
      if (memory.size > capacity) memory.delete(memory.keys().next().value);
      for (const task of members) {
        const { element } = task;
        if (!element.isConnected) continue;
        const image = await imageFrom(preview.blob, signal, true);
        if (signal.aborted || targets.get(element) !== task || !element.isConnected) continue;
        image.className = 'thumb' + (preview.fit ? ' fit' : '') + (kind === 'image' ? '' : ' ' + kind + '-cover');
        element.replaceChildren(image);
      }
    } catch {
      // Unsupported, expired or malformed media keep their file icon.
    } finally {
      clearTimeout(timer);
      if (pending.get(identity) === job) pending.delete(identity);
      for (const task of members) {
        if (targets.get(task.element) === task) targets.delete(task.element);
      }
      if (kind !== 'image') heavy = false;
      active--;
      pump();
    }
  }

  function detach(task) {
    visible.delete(task);
    nearby.delete(task);
    viewport.unobserve?.(task.element);
    ahead?.unobserve?.(task.element);
  }

  function schedule(queue) {
    for (const task of queue) {
      const { identity, kind } = task;
      let job = pending.get(identity);
      if (!job && (active >= concurrency || (heavy && kind !== 'image'))) continue;
      detach(task);
      if (!task.element.isConnected) {
        targets.delete(task.element);
        continue;
      }
      if (job) {
        job.members.add(task);
        task.job = job;
      } else {
        active++;
        if (kind !== 'image') heavy = true;
        job = { controller: new AbortController(), members: new Set([task]) };
        pending.set(identity, job);
        task.job = job;
        run(task, job);
      }
      if (queue === nearby) return;
    }
  }

  function pump() {
    if (destroyed) return;
    schedule(visible);
    if (!active && nearby.size && !idle) {
      const start = () => {
        idle = null;
        if (!destroyed && !active && !visible.size) schedule(nearby);
      };
      idle = globalThis.requestIdleCallback ? requestIdleCallback(start) : setTimeout(start, 100);
    }
  }

  function unobserve(element) {
    const task = targets.get(element);
    if (!task) return;
    detach(task);
    targets.delete(element);
    const { job, identity } = task;
    if (!job) return;
    job.members.delete(task);
    if (!job.members.size) {
      pending.delete(identity);
      job.controller.abort();
    }
  }

  function observe(element, item) {
    unobserve(element);
    if (destroyed || item.locked || item.networkShare || !item.size) return;
    const kind = mediaKind(item);
    if (!kind || item.size > limits[kind]) return;
    const key = kind === 'image' && storageKey(item, persist);
    // Weak identities prevent a cached preview from retaining its source file.
    if (!key && !identities.has(item)) identities.set(item, Symbol());
    targets.set(element, { element, item, kind, key, identity: key || identities.get(item) });
    if (kind === 'image') ahead?.observe(element);
    viewport.observe(element);
  }

  function reset() {
    viewport.disconnect();
    ahead?.disconnect();
    if (idle) {
      if (globalThis.cancelIdleCallback) cancelIdleCallback(idle);
      else clearTimeout(idle);
      idle = null;
    }
    targets = new WeakMap();
    for (const job of pending.values()) job.controller.abort();
    pending.clear();
    visible.clear();
    nearby.clear();
  }

  function destroy() {
    destroyed = true;
    reset();
    memory.clear();
    encoder.stop();
    pdf?.stop();
  }

  return { observe, unobserve, reset, destroy };
}
