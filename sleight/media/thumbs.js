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

function eligible(item) {
  if (item.locked || item.networkShare || !item.size) return;
  const kind = mediaKind(item);
  return kind && item.size <= limits[kind] ? kind : undefined;
}

// A name, size and date never identify a file on their own. The catalog ID with
// its revision does, so a refreshed listing keeps the work already finished.
const generation = item => item.id && [item.id, item.time, item.size, item.revision].join(':');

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
  let heavy = null;
  let demand = false;
  let destroyed = false;

  const diskKey = (item, kind) => kind === 'image' && storageKey(item, persist);
  // Weak identities prevent a cached preview from retaining its source file.
  const ownIdentity = (item, key) => key || generation(item) || identities.get(item);
  const sharedIdentity = item => item.clipKey && 'sha256:' + item.clipKey;

  // A digest can arrive after its tile was drawn. Equal digests mean equal
  // bytes, so finished work moves to the key that every copy of a clip shares.
  function identify({ item, key }) {
    const own = ownIdentity(item, key);
    const shared = sharedIdentity(item);
    if (!shared || pending.has(own)) return own;
    if (memory.has(own)) {
      if (!memory.has(shared)) memory.set(shared, memory.get(own));
      memory.delete(own);
    }
    return shared;
  }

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
    // A source can take its time to notice. The deadline has no more use.
    signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
    try {
      const preview = memory.get(identity) || await produce(first, signal);
      if (heavy === job) heavy = null;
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
      if (heavy === job) heavy = null;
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
      const { kind } = task;
      const identity = task.identity = identify(task);
      const poster = kind !== 'image' && !memory.has(identity);
      let job = pending.get(identity);
      if (!job && (active >= concurrency || (poster && (heavy || demand)))) continue;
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
        job = { identity, controller: new AbortController(), members: new Set([task]) };
        if (poster) heavy = job;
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
    if (!demand && !active && nearby.size && !idle) {
      const start = () => {
        idle = null;
        if (!destroyed && !demand && !active && !visible.size) schedule(nearby);
      };
      idle = globalThis.requestIdleCallback ? requestIdleCallback(start) : setTimeout(start, 100);
    }
  }

  // Observing again reports the current position, so a tile that scrolled away
  // in the meantime does not hold up the ones on screen.
  function postpone(job) {
    if (!job || job.controller.signal.aborted) return;
    const waiting = [...job.members];
    job.members.clear();
    pending.delete(job.identity);
    job.controller.abort();
    for (const task of waiting) {
      task.job = null;
      viewport.observe(task.element);
    }
  }

  // While a requested preview loads, only light work for visible tiles goes on.
  // A PDF poster paints on this thread and may hold it back for eight seconds,
  // so it stops at once and starts over afterwards.
  function prioritize(on) {
    if (destroyed || demand === Boolean(on)) return;
    demand = Boolean(on);
    if (demand) postpone(heavy);
    else pump();
  }

  // The finished thumbnail, if there is one. Never reads or reorders anything.
  function peek(item) {
    const kind = eligible(item);
    if (!kind) return null;
    const own = ownIdentity(item, diskKey(item, kind));
    return (memory.get(own) || memory.get(sharedIdentity(item)))?.blob ?? null;
  }

  function unobserve(element) {
    const task = targets.get(element);
    if (!task) return;
    detach(task);
    targets.delete(element);
    const { job } = task;
    if (!job) return;
    job.members.delete(task);
    if (!job.members.size) {
      if (pending.get(job.identity) === job) pending.delete(job.identity);
      job.controller.abort();
    }
  }

  function observe(element, item) {
    unobserve(element);
    const kind = eligible(item);
    if (destroyed || !kind) return;
    const key = diskKey(item, kind);
    if (!ownIdentity(item, key)) identities.set(item, Symbol());
    targets.set(element, { element, item, kind, key });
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

  return { observe, unobserve, peek, prioritize, reset, destroy };
}
