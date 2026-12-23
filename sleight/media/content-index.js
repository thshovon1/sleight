import { loadPdf } from './pdf-source.js';
import { canEdit, category } from '../shared/files.js';

const MiB = 1024 ** 2;
const FILE_LIMIT = 8 * MiB;
const BATCH_LIMIT = 48 * MiB;
const MAX_FILES = 24;
const MAX_CHARS = 32768;
const PDF_PAGES = 4;

// No fallback model or server. Some browsers expose a detector but cannot
// construct it on the user's platform.
function detector() {
  if (typeof globalThis.TextDetector !== 'function') return null;
  try { return new globalThis.TextDetector(); }
  catch { return null; }
}

async function recognize(ocr, source) {
  const blocks = await ocr.detect(source);
  return blocks.map(block => block.rawValue).join(' ').slice(0, MAX_CHARS);
}

async function imageText(file, ocr, signal) {
  const image = new Image();
  const url = URL.createObjectURL(file);
  const release = () => image.removeAttribute('src');
  let cancel;
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = reject;
      cancel = () => { release(); reject(signal.reason); };
      signal.addEventListener('abort', cancel, {once:true});
      image.src = url;
    });
    signal.throwIfAborted();
    const {naturalWidth: w, naturalHeight: h} = image;
    if (!w || !h || w * h > 16_000_000 || Math.max(w,h) > 16384) return '';
    return await recognize(ocr, image);
  } finally {
    signal.removeEventListener('abort', cancel);
    image.onload = image.onerror = null;
    release();
    URL.revokeObjectURL(url);
  }
}

// Keep the scanned-page fallback bounded even for unusual PDF page sizes.
async function scannedCover(doc, pdf, ocr, signal) {
  const page = await doc.getPage(1);
  const bounds = page.getViewport({scale: 1});
  if (!(bounds.width > 0 && bounds.height > 0 && Number.isFinite(bounds.width + bounds.height))) return '';
  const scale = Math.min(2, 1800 / Math.max(bounds.width, bounds.height));
  const viewport = page.getViewport({scale});
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  try {
    await page.render({canvas, viewport, annotationMode: pdf.AnnotationMode.DISABLE}).promise;
    signal.throwIfAborted();
    return await recognize(ocr, canvas);
  } finally {
    canvas.width = canvas.height = 0;
    page.cleanup();
  }
}

async function pdfText(file, ocr, signal) {
  const {pdf, loading: task} = await loadPdf(file, signal);
  if (signal.aborted) return task.destroy().catch(() => {});
  const destroy = () => task.destroy().catch(() => {});
  signal.addEventListener('abort', destroy, {once: true});
  try {
    const doc = await task.promise;
    let text = '';
    for (let n = 1; n <= Math.min(doc.numPages, PDF_PAGES) && text.length < MAX_CHARS; n++) {
      signal.throwIfAborted();
      const page = await doc.getPage(n);
      const reader = page.streamTextContent().getReader();
      try {
        // Stop streaming as soon as the search excerpt is full.
        while (text.length < MAX_CHARS) {
          const { done, value } = await reader.read();
          if (done) break;
          signal.throwIfAborted();
          text += value.items.map(item => item.str).join(' ').slice(0, MAX_CHARS - text.length) + ' ';
        }
      } finally {
        await reader.cancel().catch(() => {});
        page.cleanup();
      }
    }
    if (ocr && !text.trim()) return await scannedCover(doc, pdf, ocr, signal);
    return text.slice(0, MAX_CHARS);
  } finally {
    signal.removeEventListener('abort', destroy);
    if (!signal.aborted) await destroy();
  }
}

async function excerpt(item, ocr, signal) {
  const file = await item.load({maxBytes: FILE_LIMIT, signal});
  signal.throwIfAborted();
  if (!file.size || file.size > FILE_LIMIT || file.size !== item.size ||
      file.name !== item.name || category(file) !== category(item)) return '';
  switch (category(item)) {
    case 'text': return (await file.slice(0, MAX_CHARS * 4).text()).slice(0, MAX_CHARS);
    case 'pdf': return pdfText(file, ocr, signal);
    case 'image': return imageText(file, ocr, signal);
    default: return '';
  }
}

// The user can stop a read even if a native decoder ignores AbortSignal.
function readWithDeadline(item, ocr, signal) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
  return new Promise((resolve, reject) => {
    const cancel = () => reject(deadline.reason);
    deadline.addEventListener('abort', cancel, {once: true});
    excerpt(item, ocr, deadline).then(resolve, reject)
      .finally(() => deadline.removeEventListener('abort', cancel));
  });
}

export async function scanContents(items, {signal, onProgress, store, current, recognizeImages = false}) {
  const ocr = recognizeImages ? detector() : null;
  const selected = [];
  let remaining = BATCH_LIMIT;
  let limited = false;
  for (const item of items) {
    if (item.locked || item.networkShare || !Number.isSafeInteger(item.size) || item.size <= 0) continue;
    const type = category(item);
    if (type !== 'text' && type !== 'pdf' && !(ocr && canEdit(item))) continue;
    if (item.size > FILE_LIMIT || item.size > remaining || selected.length >= MAX_FILES) {
      limited = true;
      continue;
    }
    selected.push(item);
    remaining -= item.size;
  }

  let indexed = 0;
  let done = 0;
  const total = selected.length;
  onProgress?.({done, total, indexed, skipped: 0});
  for (const item of selected) {
    signal.throwIfAborted();
    if (current(item)) {
      const text = await readWithDeadline(item, ocr, signal).catch(() => '');
      signal.throwIfAborted();
      if (text.trim() && current(item)) {
        store(item, text);
        indexed++;
      }
    }
    done++;
    onProgress?.({done, total, indexed, skipped: done - indexed});
  }
  return {indexed, skipped: done - indexed, total, limited, ocrSupported: !!ocr};
}
