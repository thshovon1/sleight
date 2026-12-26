import { fileType } from '../shared/files.js';

const MAX_BYTES = 1024 ** 3;
const DOWNLOAD_LIMIT = 400;
const CLIPBOARD_LIMIT = 100;
const VERIFY_COUNT = 16;
const VERIFY_BYTES = 32 * 1024 ** 2;
const VERIFY_SLOTS = 2;
const PNG_PREFIX = 'data:image/png;base64,';

function checkSize(size, name) {
  if (size > MAX_BYTES) {
    throw new Error(`“${name}” exceeds Sleight’s 1 GB limit. Use Browse PC.`);
  }
}

// Encode path components independently so #, %, and ? remain part of the name.
function localURL(path) {
  if (/^[a-z]:[\\/]/i.test(path)) {
    const [drive, ...parts] = path.split(/[\\/]+/);
    return 'file:///' + drive.toUpperCase() + '/' + parts.map(encodeURIComponent).join('/');
  }
  if (path.startsWith('\\\\')) {
    const [host, ...parts] = path.slice(2).split(/\\+/);
    if (host && parts.length && host !== '.' && host !== '?') {
      return 'file://' + [host, ...parts].map(encodeURIComponent).join('/');
    }
  }
  if (path.startsWith('/')) return 'file://' + path.split('/').map(encodeURIComponent).join('/');
  throw new Error('Invalid download path. Use Browse PC.');
}

async function loadDownload(path, item, fileSize, { maxBytes = MAX_BYTES, signal } = {}) {
  const { name, type, size, time } = item;
  if (item.locked) throw new Error('Enable file URL access in extension settings, or use Browse PC.');
  checkSize(size, name);
  if (size > maxBytes) throw new Error('Preview is too large.');
  const url = localURL(path);
  const missing = () => new Error(`Can’t read “${name}”. Check file access or use Browse PC.`);
  const response = await fetch(url, { signal }).catch(() => null);
  signal?.throwIfAborted();
  if (!response?.ok) throw missing();
  const length = Number(response.headers.get('content-length'));
  if (length > Math.min(maxBytes, MAX_BYTES)) {
    await response.body?.cancel().catch(() => {});
    checkSize(length, name);
    throw new Error('Preview is too large.');
  }
  const blob = await response.blob().catch(() => null);
  signal?.throwIfAborted();
  if (!blob) throw missing();
  checkSize(blob.size, name);
  if (blob.size > maxBytes) throw new Error('Preview is too large.');
  // Network byte counts can differ from the decoded file. Compare only to the
  // final size reported by Downloads, never to totalBytes or bytesReceived.
  if (fileSize > 0 && blob.size !== fileSize) {
    throw new Error(`“${name}” changed since it was downloaded. Choose it again with Browse PC.`);
  }
  return new File([blob], name, { type: type || blob.type, lastModified: time || Date.now() });
}

function downloadTime(entry) {
  return Date.parse(entry.endTime) || Date.parse(entry.startTime) || 0;
}

export async function downloads() {
  const incognito = Boolean(chrome.extension.inIncognitoContext);
  const [entries, access] = await Promise.all([
    chrome.downloads.search({ state: 'complete', orderBy: ['-endTime'], limit: DOWNLOAD_LIMIT }),
    chrome.extension.isAllowedFileSchemeAccess().catch(() => false),
  ]);
  const seen = new Set();
  const items = [];
  const recent = entries
    .filter(d => d.state === 'complete' && d.exists !== false && d.filename &&
      Boolean(d.incognito) === incognito)
    .map(d => ({ entry: d, time: downloadTime(d) }))
    .sort((a, b) => b.time - a.time || b.entry.id - a.entry.id);

  for (const { entry, time } of recent) {
    const path = entry.filename;
    const windows = !path.startsWith('/');
    const name = path.slice(Math.max(path.lastIndexOf('/'), windows ? path.lastIndexOf('\\') : -1) + 1);
    if (!name || /^(?:\.|~\$|unconfirmed )|\.(?:crdownload|part|partial|download|opdownload|tmp)$/i.test(name)) continue;
    const key = windows ? path.replaceAll('\\', '/').toLowerCase() : path;
    if (seen.has(key)) continue;
    seen.add(key);
    const fileSize = entry.fileSize;
    const size = fileSize > 0 ? fileSize :
      Math.max(0, entry.bytesReceived || 0, entry.totalBytes || 0);
    const item = {
      id: 'download:' + entry.id, source: 'download', downloadId: entry.id,
      name, type: fileType(name, entry.mime), size, time, incognito,
      locked: !access, networkShare: path.startsWith('\\\\'),
      load: options => loadDownload(path, item, fileSize, options),
    };
    items.push(item);
  }
  return items;
}

// A copied disk file can be tied to a temporary clipboard grant. Materialize
// only the requested file before crossing into the host page’s renderer.
async function copyClipboardFile(file, type) {
  try {
    const data = await new Response(file.stream()).blob();
    return new File([data], file.name, { type, lastModified: file.lastModified });
  } catch {
    throw new Error(`Can’t read “${file.name}”. Copy the file again or use Browse PC.`);
  }
}

const isScreenshot = file => /^image\.(png|jpe?g|webp|bmp|gif)$/i.test(file.name) &&
  Math.abs(Date.now() - file.lastModified) < 60000;

function screenshotName(file) {
  const time = new Date(file.lastModified).toISOString().slice(0, 19).replace('T', ' ').replaceAll(':', '');
  return 'Screenshot ' + time + file.name.slice(file.name.lastIndexOf('.'));
}

export function fromFiles(files, source = 'local') {
  const items = [];
  for (const file of files) {
    if (source === 'clipboard' && items.length >= CLIPBOARD_LIMIT) break;
    const screenshot = source === 'clipboard' && isScreenshot(file);
    const name = screenshot ? screenshotName(file) : file.name;
    const time = file.lastModified;
    const type = fileType('', file.type) || fileType(name);
    let copy;
    items.push({
      // A different file can share a name, byte count and modification time.
      // This opaque key never changes. Only a verified digest gives a clipboard
      // image an identity that may stand for the same picture in another read.
      id: source + ':' + crypto.randomUUID(), source, name, time, type, size: file.size,
      ...(source === 'clipboard' && {sourceName: file.name, pending: type.startsWith('image/')}),
      async load({maxBytes, signal} = {}) {
        signal?.throwIfAborted();
        checkSize(file.size, name);
        if (maxBytes !== undefined && file.size > maxBytes) throw new Error('Preview is too large.');
        if (type !== fileType(name, type)) throw new Error('This file’s type and extension disagree. Check the original or use Browse PC.');
        // Bounded reads are transient previews, scans or image transforms.
        // Preserve the browser's file backing until a durable copy is needed.
        if (source === 'clipboard' && !screenshot && maxBytes === undefined) {
          copy ??= copyClipboardFile(file, type).catch(error => {
            copy = undefined;
            throw error;
          });
        }
        if (copy) {
          const result = await copy;
          signal?.throwIfAborted();
          return result;
        }
        return name === file.name && type === file.type ? file :
          new File([file], name, { type, lastModified: time });
      },
    });
  }
  return items;
}

// The synchronous paste path preserves multiple files copied in Explorer.
// Intercept only the event generated during this specific command.
function probePaste() {
  let files;
  function collect(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
    files = Array.prototype.slice.call(event.clipboardData?.files || [], 0, CLIPBOARD_LIMIT);
  }
  const listener = new AbortController();
  window.addEventListener('paste', collect, {capture: true, signal: listener.signal});
  try {
    document.execCommand('paste');
    return files;
  } catch {
    return undefined;
  } finally {
    listener.abort();
  }
}

async function readImages() {
  if (!document.hasFocus()) {
    await new Promise(resolve => {
      const timeout = setTimeout(finish, 500);
      function finish() {
        clearTimeout(timeout);
        window.removeEventListener('focus', finish);
        resolve();
      }
      window.addEventListener('focus', finish);
    });
  }
  const files = [];
  for (const entry of await navigator.clipboard.read()) {
    const type = entry.types.find(t => /^image\/(png|jpeg|webp|bmp|gif)$/.test(t));
    if (!type) continue;
    const blob = await entry.getType(type);
    const ext = type === 'image/jpeg' ? 'jpg' : type.slice(6);
    files.push(new File([blob], 'image.' + ext, { type }));
    if (files.length === CLIPBOARD_LIMIT) break;
  }
  return files;
}

// A task boundary, so queued input and paint run before the next file read.
function breathe() {
  if (globalThis.scheduler?.yield) return scheduler.yield();
  return new Promise(resolve => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
}

// Bound work on large Explorer selections. Other files stay lazy and selectable.
function verifiable(items, allowed) {
  let budget = VERIFY_BYTES;
  return items.slice(0, VERIFY_COUNT).filter(item => {
    if (!item.type.startsWith('image/') || !allowed(item) || !item.size || item.size > budget) return false;
    budget -= item.size;
    return true;
  });
}

async function digestClip(item) {
  const file = await item.load();
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

// Every batch in the picker shares these slots, in the order it arrived, so
// overlapping pastes never hold more than two whole files in memory.
let hashing = 0;
const waiting = [];
async function inSlot(task) {
  if (hashing < VERIFY_SLOTS) hashing++;
  else await new Promise(resolve => waiting.push(resolve));
  try {
    return await task();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else hashing--;
  }
}

// Synthetic screenshot filenames and timestamps change on every read. A full
// digest lets a paste and an automatic read refer to the same picture. The
// items are already usable, so this runs behind them. Digests may finish in any
// order. Identities are assigned together, in file order, so equal members of
// one batch always get the same ordinals. Cancelled work assigns no identity.
export async function verifyClips(items, { allowed = () => true, signal } = {}) {
  const settle = () => { for (const item of items) item.pending = false; };
  const digests = new Map();
  signal?.addEventListener('abort', settle, { once: true });
  await Promise.all(verifiable(items, allowed).map(item => inSlot(async () => {
    await breathe();
    if (signal?.aborted) return;
    // An unreadable image stays available. It only has no identity.
    const digest = await digestClip(item).catch(() => null);
    if (digest) digests.set(item, digest);
  })));
  signal?.removeEventListener('abort', settle);
  settle();
  if (signal?.aborted) return;

  const occurrences = new Map();
  for (const item of items) {
    const clipKey = digests.get(item);
    if (!clipKey) continue;
    const key = 'clipboard:' + clipKey + ':' + encodeURIComponent(item.sourceName.toWellFormed());
    const ordinal = occurrences.get(key) || 0;
    occurrences.set(key, ordinal + 1);
    item.clipKey = clipKey;
    item.identity = key + ':' + ordinal;
    delete item.refreshSlot;
  }
}

export async function readClipboard() {
  const files = probePaste() ?? await readImages().catch(() => {
    throw new Error('Clipboard access unavailable. Press Ctrl+V to paste files.');
  });
  const items = fromFiles(files, 'clipboard');
  // Repeated focus events may present the same unverified image. Its slot
  // only replaces an old automatic tile, never its selection or search data.
  for (const [i, item] of items.entries()) {
    if (!item.type.startsWith('image/')) continue;
    const time = isScreenshot(files[i]) ? 0 : item.time;
    item.refreshSlot = [item.type, item.size, time, item.sourceName].join(':');
  }
  return items;
}

export async function readCapture() {
  const incognito = Boolean(chrome.extension.inIncognitoContext);
  const key = incognito ? 'capturePrivate' : 'capture';
  const record = (await chrome.storage.session.get(key))[key];
  if (typeof record?.dataUrl !== 'string' || !record.dataUrl.startsWith(PNG_PREFIX) ||
      !Number.isFinite(record.createdAt) || !record.name) return null;
  if (record.incognito !== undefined && record.incognito !== incognito) return null;
  const { dataUrl, name, createdAt, width, height } = record;
  const padding = dataUrl.endsWith('==') ? 2 : dataUrl.endsWith('=') ? 1 : 0;
  const size = (dataUrl.length - PNG_PREFIX.length) * 0.75 - padding;
  return {
    id: 'capture:' + createdAt, source: 'capture', name, type: 'image/png',
    size, time: createdAt, createdAt, width, height, incognito,
    async load() {
      const latest = (await chrome.storage.session.get(key))[key];
      if (latest?.createdAt !== createdAt || latest.name !== name) {
        throw new Error('This capture was replaced or discarded. Refresh the picker to continue.');
      }
      const encoded = latest.dataUrl.slice(PNG_PREFIX.length);
      const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(encoded) :
        Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
      return new File([bytes], name, { type: 'image/png', lastModified: createdAt });
    },
  };
}
