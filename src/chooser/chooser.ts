// Sleight panel: an extension-origin frame the host page cannot read.
// It shows the image on the clipboard, a pending screen capture and the
// recent downloads the field takes, and hands only the files the user picks
// to the content script over a private MessagePort.

import { acceptsFile, acceptsImages, describeAccept, formatLabel, imageOutputFor, parseAccept, type AcceptRule, type ImageOutput } from '../shared/accept.ts';
import { clampRect, displayToSource, fitSize, fullRect, moveRect, nudge, rectFromPoints, resizeRect, sourceToDisplay, type Handle, type Rect } from '../shared/crop.ts';
import { el, formatBytes, formatWhen, icon, pasteShortcut, screenshotShortcut } from '../shared/dom.ts';
import {
  categoryOf, entryExists, extLabel, MAX_ATTACH_BYTES, MissingFileError, pickEntries, readEntry, recentDownloads, TooLargeError, type DownloadEntry,
} from '../shared/downloads.ts';
import { CAPTURE_KEY, type FieldInfo, type FromChooser, type PendingCapture, type ToChooser, type ToWorker } from '../shared/messages.ts';
import { clipboardFileName, cropFileName, extensionOf, isDecodable, isImageName, mayHaveAlpha, withExtension } from '../shared/names.ts';
import { getPreview, previewKey, putPreview } from '../shared/previews.ts';
import { extensionSettingsUrl, setSiteOff } from '../shared/settings.ts';
import type { EncodeReply, ThumbReply, ThumbResult, WorkerRequest } from './encoder.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
/** Downloads shown before "Show more". */
const PAGE = 48;
/** Image downloads above this get a file icon instead of a preview. */
const MAX_PREVIEW_BYTES = 40 * 1024 * 1024;
/** Tallest the panel's body grows before it scrolls (about three rows of downloads). */
const MAX_BODY = 404;

const sessionId = location.hash.slice(1);
let port: MessagePort | null = null;
let claiming = false;
let field: FieldInfo;
let rule: AcceptRule;
/** Format for pictures Sleight makes itself (clipboard pixels, crops, captures). */
let output: ImageOutput | null = null;
/** The field takes pictures: screenshots and captures are worth offering. */
let pictures = true;
/** The clipboard column is shown (see syncClipColumn). */
let showClip = true;
let busy = false;
let fileAccess = true;

// ---------------------------------------------------------------------------
// Messaging
// ---------------------------------------------------------------------------

async function toWorker<T = unknown>(msg: ToWorker): Promise<T | undefined> {
  try { return (await chrome.runtime.sendMessage(msg)) as T; } catch { return undefined; }
}

function post(msg: FromChooser) {
  port?.postMessage(msg);
}

let attachWaiter: ((r: ToChooser & { type: 'attach-result' }) => void) | null = null;

/**
 * Size the crop preview by the page's viewport, not this frame's: the frame
 * itself is sized to fit the content, so its own height would feed back on itself.
 */
let pageViewport = 800;
function setPageViewport(height: number) {
  if (!Number.isFinite(height) || height <= 0) return;
  pageViewport = height;
  document.documentElement.style.setProperty('--page-vh', `${height / 100}px`);
  if (cropState) layoutCrop();
  reportSize();
}

function onPortMessage(msg: ToChooser) {
  if (msg.type === 'viewport') setPageViewport(msg.height);
  if (msg.type === 'attach-result') { attachWaiter?.(msg); attachWaiter = null; }
  if (msg.type === 'target-lost') setStatus('The upload field went away.', true);
  // Visible and clickable on the page from now on (tests wait for this).
  if (msg.type === 'revealed') { document.documentElement.dataset['shown'] = 'true'; document.body.classList.add('in'); }
}

window.addEventListener('message', async (e: MessageEvent) => {
  const data = e.data as { type?: string; sessionId?: string; viewportHeight?: number } | null;
  if (port || claiming || !data || data.type !== 'sleight-hello' || data.sessionId !== sessionId || !e.ports[0]) return;
  claiming = true;
  const candidate = e.ports[0];
  const res = await toWorker<{ ok: boolean; field?: FieldInfo }>({ type: 'fp:claim-session', sessionId });
  if (!res?.ok || !res.field) { candidate.close(); showExpired(); return; }
  port = candidate;
  setPageViewport(Number(data.viewportHeight));
  port.onmessage = (ev: MessageEvent<ToChooser>) => onPortMessage(ev.data);
  field = res.field;
  rule = parseAccept(field.accept);
  output = imageOutputFor(rule);
  pictures = acceptsImages(rule);
  showClip = pictures;
  void init();
});

setTimeout(() => { if (!port) showExpired(); }, 5000);

function showExpired() {
  if (port) return;
  document.body.replaceChildren(el('p', { class: 'expired', text: 'This Sleight panel is no longer active.' }));
}

// ---------------------------------------------------------------------------
// Status and sizing
// ---------------------------------------------------------------------------

let statusTimer = 0;
function setStatus(text: string, error = false, sticky = false) {
  const s = $('status');
  s.textContent = text;
  s.classList.toggle('error', error);
  // Replay the entrance for each new message.
  s.classList.remove('show');
  if (text) { void s.offsetWidth; s.classList.add('show'); }
  clearTimeout(statusTimer);
  if (text && !sticky) statusTimer = window.setTimeout(() => { if (s.textContent === text) s.textContent = ''; }, error ? 9000 : 6000);
}

/**
 * Layout height in CSS pixels (border box, as every box here is). Fractions are kept, where offsetHeight
 * rounds and rounded parts can add up short; transforms are ignored, where getBoundingClientRect would
 * measure the panel's entrance animation (a slight scale) and come up a few pixels short for good.
 */
const tall = (el: HTMLElement) => parseFloat(getComputedStyle(el).height) || el.offsetHeight;

/**
 * el's height when laid out at the full width of the area that scrolls it. A scrollbar showing now
 * (classic scrollbars, as on Windows) narrows el, and narrower tiles are shorter: sized to that, the
 * panel would come up just short once the scrollbar went, and Chrome keeps the scrollbar for good.
 */
function fullWidthHeight(el: HTMLElement, scroller: HTMLElement): number {
  if (scroller.offsetWidth - scroller.clientWidth <= 0) return tall(el);
  const was = scroller.style.overflowY;
  scroller.style.overflowY = 'hidden';
  const h = tall(el);
  scroller.style.overflowY = was;
  return h;
}

function measure(): number {
  const head = tall(document.querySelector<HTMLElement>('.head')!);
  const foot = $('foot').hidden ? 0 : tall($('foot'));
  const cropOpen = !$('crop').hidden;
  let natural: number;
  if (cropOpen) {
    // The crop view's own padding, read rather than assumed: a few pixels short and it scrolls,
    // and the scrollbar narrows it, rewraps its text and changes its height again.
    const cs = getComputedStyle($('crop'));
    natural = fullWidthHeight($('crop-inner'), $('crop')) + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  } else {
    natural = fullWidthHeight($('cols'), $('main'));
  }
  const cap = cropOpen ? Infinity : Math.max(MAX_BODY, Math.min(560, pageViewport * 0.62));
  return Math.ceil(head + Math.min(natural, cap) + foot);
}

let sizeFrame = 0;
let lastSize = 0;
let fitNext = false;
/** viewChanged: crop opened or closed. The panel may then move to stay whole in the window. */
function reportSize(viewChanged = false) {
  if (viewChanged) fitNext = true;
  if (sizeFrame || !port) return;
  sizeFrame = requestAnimationFrame(() => {
    sizeFrame = 0;
    const h = measure();
    const changed = fitNext;
    fitNext = false;
    // While crop is open every size keeps the panel whole; closing it lets the panel return to its place.
    const fit = changed || !$('crop').hidden;
    if (h !== lastSize || changed) { lastSize = h; post(fit ? { type: 'size', height: h, fit } : { type: 'size', height: h }); }
  });
}

// ---------------------------------------------------------------------------
// Selection model (multi-file fields)
// ---------------------------------------------------------------------------

interface Pickable {
  key: string;
  name: string;
  /** Bytes for attachment, read fresh. */
  resolve(): Promise<File>;
  /** The pending capture this came from (its createdAt): used up once attached. */
  capture?: number;
}

const selected = new Map<string, Pickable>();
const tilesByKey = new Map<string, HTMLButtonElement>();

function selectable(): boolean { return field.multiple; }

function toggleSelect(p: Pickable) {
  if (selected.has(p.key)) selected.delete(p.key); else selected.set(p.key, p);
  updateSelection();
}

function updateSelection() {
  for (const key of [...selected.keys()]) if (!tilesByKey.has(key)) selected.delete(key);
  for (const [key, tile] of tilesByKey) {
    if (selectable()) tile.setAttribute('aria-pressed', String(selected.has(key)));
  }
  const n = selected.size;
  document.body.classList.toggle('selecting', n > 0);
  $('sel-attach').textContent = n === 1 ? 'Attach 1 file' : `Attach ${n} files`;
  $('sel-count').textContent = n === 1 ? '1 selected' : `${n} selected`;
  $('foot-main').hidden = n === 0 || !!cropState;
  syncFoot();
}

function syncFoot() {
  $('foot').hidden = $('foot-main').hidden && $('foot-crop').hidden;
  reportSize();
}

/** Click on a pickable tile: attach at once, or toggle when building a multi-selection. */
function activate(p: Pickable, e: MouseEvent | KeyboardEvent) {
  const onCheck = e.target instanceof Element && !!e.target.closest('.check');
  if (selectable() && (onCheck || e.ctrlKey || e.metaKey || e.shiftKey || selected.size > 0)) {
    toggleSelect(p);
    return;
  }
  void attach([p]);
}

function spaceToggle(e: KeyboardEvent, p: Pickable) {
  if (e.key === ' ' && selectable()) { e.preventDefault(); toggleSelect(p); }
}

// ---------------------------------------------------------------------------
// Attaching
// ---------------------------------------------------------------------------

function setBusy(on: boolean) {
  busy = on;
  document.body.setAttribute('aria-busy', String(on));
}

function explainMismatch(file: { name: string; type: string }): string {
  return `This field takes ${describeAccept(rule)}. “${file.name}” is ${formatLabel(file)}.`;
}

// Image workers for the panel: previews and encoding happen off this thread.
// A worker decodes one picture at a time, so previews are spread over a few.
const WORKERS = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
const imagingWorkers: Array<Worker | undefined> = [];
let workerSeq = 0;
let nextWorker = 0;
const workerWaiters = new Map<number, { worker: Worker; resolve: (r: EncodeReply | ThumbReply) => void }>();
/** Longest a preview or an encode may take before it counts as failed (a huge or broken file). */
const WORKER_LIMIT_MS = { thumb: 20_000, encode: 60_000 };

type Unsent<T> = T extends unknown ? Omit<T, 'id'> : never;

function workerFor(op: WorkerRequest['op']): Worker {
  // Encoding (one at a time, on demand) always uses the first; previews take turns.
  const i = op === 'encode' ? 0 : (nextWorker++ % WORKERS);
  let w = imagingWorkers[i];
  if (!w) {
    const worker = new Worker('encoder.js');
    worker.onmessage = (e: MessageEvent<EncodeReply | ThumbReply>) => {
      workerWaiters.get(e.data.id)?.resolve(e.data);
      workerWaiters.delete(e.data.id);
    };
    // A worker that fails fails what it had in hand, and a new one takes its place.
    worker.onerror = () => {
      worker.terminate();
      if (imagingWorkers[i] === worker) imagingWorkers[i] = undefined;
      for (const [id, wait] of workerWaiters) {
        if (wait.worker === worker) { workerWaiters.delete(id); wait.resolve({ id, error: 'worker failed' }); }
      }
    };
    imagingWorkers[i] = w = worker;
  }
  return w;
}

function callWorker<R extends EncodeReply | ThumbReply>(req: Unsent<WorkerRequest>, transfer: Transferable[] = []): Promise<R> {
  const id = ++workerSeq;
  const worker = workerFor(req.op);
  return new Promise<R>((resolve) => {
    const timer = setTimeout(() => {
      if (workerWaiters.delete(id)) resolve({ id, error: 'timed out' } as R);
    }, WORKER_LIMIT_MS[req.op]);
    workerWaiters.set(id, { worker, resolve: (r) => { clearTimeout(timer); resolve(r as R); } });
    worker.postMessage({ ...req, id }, transfer);
  });
}

/** Encode part of a picture in the image worker (the bitmap passed in stays usable here). */
async function encode(src: ImageBitmap, out: ImageOutput, x: number, y: number, w: number, h: number): Promise<Blob> {
  // Cut the area out here, by drawing: a picture's EXIF rotation is already applied to src, and
  // createImageBitmap(src, x, y, w, h) would apply it a second time.
  const cut = new OffscreenCanvas(w, h);
  const cutCtx = cut.getContext('2d');
  if (!cutCtx) throw new Error('no canvas');
  cutCtx.drawImage(src, x, y, w, h, 0, 0, w, h);
  const bitmap = cut.transferToImageBitmap();
  const reply = await callWorker<EncodeReply>({ op: 'encode', bitmap, type: out.type, x: 0, y: 0, w, h }, [bitmap]);
  if ('error' in reply) throw new Error(reply.error);
  return reply.blob;
}

/**
 * A picture Sleight holds (clipboard, capture) in a format the field takes:
 * as it is when allowed, else re-encoded as PNG, JPEG or WebP.
 */
async function fitPicture(file: File): Promise<File> {
  if (acceptsFile(rule, file) || !output || !isDecodable(file.name, file.type)) return file;
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const blob = await encode(bmp, output, 0, 0, bmp.width, bmp.height);
  bmp.close();
  return new File([blob], withExtension(file.name, output.ext), { type: output.type, lastModified: file.lastModified });
}

/** Attachable now: as it is, or after re-encoding into a format the field takes. */
function pictureUsable(file: { name: string; type: string }): boolean {
  return acceptsFile(rule, file) || (output !== null && isDecodable(file.name, file.type));
}

async function attach(items: Pickable[]) {
  if (busy || !port || items.length === 0) return;
  if (!field.multiple && items.length > 1) { setStatus('This field takes one file.', true); return; }
  setBusy(true);
  // A large file takes a moment to read: say so, rather than seem stuck.
  const slow = window.setTimeout(() => setStatus(items.length === 1 ? `Reading “${items[0]!.name}”…` : `Reading ${items.length} files…`, false, true), 300);
  try {
    const files: File[] = [];
    for (const p of items) {
      try {
        files.push(await p.resolve());
      } catch (err) {
        if (err instanceof MissingFileError) {
          markMissing(p.key);
          setStatus(p.key.startsWith('clip:')
            ? `“${p.name}” can’t be read any more. It may have been moved or deleted.`
            : `“${p.name}” isn’t in your downloads folder any more. It may have been moved or deleted.`, true);
        } else if (err instanceof TooLargeError) {
          setStatus(`“${p.name}” is too large to attach from here. Use Show all files.`, true);
        } else {
          setStatus(`Couldn’t read “${p.name}”.`, true);
        }
        return;
      }
    }
    const wrong = files.find((f) => !acceptsFile(rule, f));
    clearTimeout(slow);
    if (wrong) { setStatus(explainMismatch(wrong), true); return; }
    setStatus('');
    const result = await new Promise<ToChooser & { type: 'attach-result' }>((resolve) => {
      attachWaiter = resolve;
      // The content script clears a used capture: this frame is removed as soon as the page has the file.
      const usedCapture = items.find((p) => p.capture !== undefined)?.capture;
      post({ type: 'attach', files, ...(usedCapture !== undefined ? { usedCapture } : {}) });
      setTimeout(() => { if (attachWaiter === resolve) { attachWaiter = null; resolve({ type: 'attach-result', ok: false, error: 'timeout' }); } }, 10_000);
    });
    if (result.ok) {
      setStatus(files.length === 1 ? `Attached “${files[0]!.name}”.` : `Attached ${files.length} files.`);
    } else if (result.error === 'type') {
      setStatus(explainMismatch(files[0]!), true);
    } else if (result.error !== 'target-lost') {
      setStatus('The page didn’t take the file. Use Show all files instead.', true);
    }
  } finally {
    clearTimeout(slow);
    setBusy(false);
  }
}

function markMissing(key: string) {
  const tile = tilesByKey.get(key);
  tile?.closest('.cell')?.classList.add('missing');
  selected.delete(key);
  updateSelection();
}

// ---------------------------------------------------------------------------
// Previews
// ---------------------------------------------------------------------------

/** Previews decoded at once (decoding itself runs on Chrome's image threads). */
const THUMB_JOBS = Math.max(2, Math.min(6, navigator.hardwareConcurrency || 4));
/** Previews made ahead, below the fold, while the panel is idle: the next open then has them all. */
const WARM_AHEAD = 24;
/** Preview size: covers the largest tile at 2× without being much bigger. */
const THUMB_SHORT = 320;
const THUMB_LONG = 960;

interface ThumbJob { tile: HTMLElement; run(): Promise<void> }
const thumbQueue: ThumbJob[] = [];
let thumbsRunning = 0;
const objectUrls = new Set<string>();
/** Tiles waiting to come into view, in page order. */
const pendingThumbs = new Map<Element, ThumbJob>();
let warmed = 0;
let warmScheduled = false;

const thumbObserver = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    const job = pendingThumbs.get(entry.target);
    if (job) { pendingThumbs.delete(entry.target); thumbObserver.unobserve(entry.target); thumbQueue.push(job); }
  }
  pumpThumbs();
}, { root: null, rootMargin: '200px 0px' });

function lazyThumb(job: ThumbJob) {
  pendingThumbs.set(job.tile, job);
  thumbObserver.observe(job.tile);
}

function pumpThumbs() {
  while (thumbsRunning < THUMB_JOBS && thumbQueue.length) {
    const job = thumbQueue.shift()!;
    if (!job.tile.isConnected) continue; // its list was redrawn meanwhile
    thumbsRunning++;
    void job.run().catch(() => undefined).finally(() => { thumbsRunning--; pumpThumbs(); });
  }
  if (thumbsRunning === 0 && thumbQueue.length === 0) scheduleWarm();
}

/** With everything in view drawn, make the next few previews below the fold, one at a time, when idle. */
function scheduleWarm() {
  if (warmScheduled || warmed >= WARM_AHEAD || pendingThumbs.size === 0) return;
  warmScheduled = true;
  requestIdleCallback(() => {
    warmScheduled = false;
    if (thumbsRunning > 0 || thumbQueue.length > 0) return;
    const next = pendingThumbs.entries().next().value as [Element, ThumbJob] | undefined;
    if (!next || !next[0].isConnected) { if (next) pendingThumbs.delete(next[0]); scheduleWarm(); return; }
    pendingThumbs.delete(next[0]);
    thumbObserver.unobserve(next[0]);
    warmed++;
    thumbQueue.push(next[1]);
    pumpThumbs();
  }, { timeout: 2000 });
}

function hasTransparency(ctx: CanvasRenderingContext2D, w: number, h: number): boolean {
  const data = ctx.getImageData(0, 0, w, h).data;
  for (let i = 3; i < data.length; i += 4) if (data[i]! < 250) return true;
  return false;
}

/** Put a decoded preview into its tile: fills the tile, or fits inside it for very wide or tall pictures. */
function showPicture(tile: HTMLElement, bitmap: ImageBitmap, srcW: number, srcH: number, alpha: boolean, contain: boolean): boolean {
  if (!tile.isConnected) { bitmap.close(); return false; }
  const canvas = document.createElement('canvas');
  canvas.className = 'thumb';
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('bitmaprenderer');
  if (!ctx) { bitmap.close(); return false; }
  ctx.transferFromImageBitmap(bitmap);
  const ratio = srcW / srcH;
  tile.classList.toggle('fit', contain || ratio > 2.4 || ratio < 0.42);
  tile.classList.toggle('has-alpha', alpha);
  tile.querySelector('.glyph')?.remove();
  tile.querySelector('.thumb')?.remove();
  tile.prepend(canvas);
  return true;
}

/** Decode a picture into a preview (in the image worker); keepAs stores the preview in the cache too. */
async function drawPicture(
  tile: HTMLElement, blob: Blob, name: string, type: string, contain: boolean, keepAs?: { key: string; dl: number }, onSize?: (w: number, h: number) => void,
): Promise<boolean> {
  if (!isDecodable(name, type)) return false;
  if (type === 'image/svg+xml' || /\.svgz?$/i.test(name)) {
    // Workers can't draw SVG: let the page's image decoder show it.
    const url = URL.createObjectURL(blob);
    objectUrls.add(url);
    tile.classList.add('fit', 'has-alpha');
    tile.querySelector('.glyph')?.remove();
    tile.prepend(el('img', { class: 'thumb', attrs: { alt: '', src: url, decoding: 'async' } }));
    return true;
  }
  const reply = await callWorker<ThumbReply>({ op: 'thumb', blob, short: THUMB_SHORT, long: THUMB_LONG, alpha: mayHaveAlpha(name, type), keep: keepAs !== undefined });
  if ('error' in reply) return false;
  const r: ThumbResult = reply;
  if (keepAs && r.blob) void putPreview({ ...keepAs, blob: r.blob, srcW: r.srcW, srcH: r.srcH, alpha: r.alpha, used: Date.now() });
  const shown = showPicture(tile, r.bitmap, r.srcW, r.srcH, r.alpha, contain);
  if (shown) onSize?.(r.srcW, r.srcH);
  return shown;
}

/** Show a kept preview; false if there is none. */
async function drawKept(tile: HTMLElement, key: string): Promise<boolean> {
  const kept = await getPreview(key);
  if (!kept) return false;
  try {
    const bitmap = await createImageBitmap(kept.blob);
    return showPicture(tile, bitmap, kept.srcW, kept.srcH, kept.alpha, false);
  } catch {
    return false;
  }
}

window.addEventListener('pagehide', () => {
  for (const url of objectUrls) URL.revokeObjectURL(url);
  objectUrls.clear();
  cropState?.bitmap.close();
});

// ---------------------------------------------------------------------------
// Clipboard
// ---------------------------------------------------------------------------

/** Something on the clipboard the field can take: a picture, or a file copied in File Explorer. */
interface ClipItem {
  /** Stays the same while the clipboard holds the same thing, so a fresh read keeps the selection. */
  key: string;
  file: File;
  /** Pixels (a screenshot, a copied picture) rather than a copied file: Sleight names it, and can save it. */
  pixels: boolean;
  width: number;
  height: number;
  /** A sample of the picture's bytes (pixels only), worked out when a new read needs to compare. */
  hash?: string;
}

type ClipState =
  | { kind: 'loading' }
  | { kind: 'ready'; items: ClipItem[]; /** copied files the field can't take */ others: number; sig: string }
  | { kind: 'denied' };

let clip: ClipState = { kind: 'loading' };
/** Copied files the column shows at most (a whole folder's worth copied at once is cut short). */
const MAX_CLIP_FILES = 100;
/** Bumped by every read: a slower, older read never overwrites a newer one. */
let clipRun = 0;
/** Set while Sleight pastes into itself to read the clipboard; the paste handler leaves the files here. */
let selfPaste: File[] | null | undefined;

/**
 * Read the system clipboard the way a paste into this frame sees it: a
 * screenshot or copied picture, or the files copied in File Explorer. With the
 * clipboardRead permission Chrome allows this in an extension frame on any page,
 * whatever the page's own clipboard policy, and with or without focus. It is
 * synchronous and takes a few milliseconds (a very large screenshot, a few hundred).
 */
function pasteHere(): File[] | null {
  selfPaste = null;
  try {
    if (!document.execCommand('paste')) return null;
    return selfPaste;
  } catch {
    return null;
  } finally {
    selfPaste = undefined;
  }
}

function waitForFocus(ms: number): Promise<boolean> {
  if (document.hasFocus()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (v: boolean) => { window.removeEventListener('focus', onFocus); clearTimeout(t); resolve(v); };
    const onFocus = () => done(true);
    const t = setTimeout(() => done(document.hasFocus()), ms);
    window.addEventListener('focus', onFocus);
  });
}

/** Where Chrome refuses the paste: the Async Clipboard API, which sees pictures only, and only with focus. */
async function readPictureOnly(): Promise<File[] | null> {
  try {
    if (!(await waitForFocus(600))) window.focus();
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((t) => t.startsWith('image/'));
      if (!type) continue;
      const blob = await item.getType(type);
      return [new File([blob], `image.${type === 'image/jpeg' ? 'jpg' : type.slice(6)}`, { type, lastModified: Date.now() })];
    }
    return [];
  } catch {
    return null;
  }
}

async function readClipboard() {
  const run = ++clipRun;
  const files = (early.clipboard !== undefined ? take(early, 'clipboard') : pasteHere()) ?? await readPictureOnly();
  if (run !== clipRun) return;
  if (files) { await showClipboard(files, run); return; }
  // Keep what is shown if only a later read failed.
  if (clip.kind !== 'ready') { clip = { kind: 'denied' }; renderClip(); }
}

/** Chrome names pasted pixels "image.png" and dates them now; a copied file keeps its own name and date. */
function isPixels(f: File, now: number): boolean {
  return /^image\.(png|jpe?g|gif|webp|bmp)$/i.test(f.name) && Math.abs(now - f.lastModified) < 60_000;
}

function isPicture(f: { name: string; type: string }): boolean {
  return f.type.startsWith('image/') || isImageName(f.name);
}

/** Attachable: as it is, or (a picture) after re-encoding into a format the field takes. */
function clipUsable(f: File): boolean {
  return acceptsFile(rule, f) || (isPicture(f) && output !== null && isDecodable(f.name, f.type));
}

/** A copied folder, or a file deleted since it was copied, can't be read: leave it out. */
async function readable(f: File): Promise<boolean> {
  // (A slice of nothing is never read from disk: an empty or missing file is read whole.)
  try { await (f.size ? f.slice(0, 1) : f).arrayBuffer(); return true; } catch { return false; }
}

/** Size and a sample of the bytes: enough to tell two pictures apart. */
async function sampleHash(blob: Blob): Promise<string> {
  const SPAN = 16_384;
  const parts = blob.size <= SPAN * 3 ? [blob] : [0, Math.floor(blob.size / 2), blob.size - SPAN].map((at) => blob.slice(at, at + SPAN));
  let h = 0x811c9dc5;
  for (const part of parts) {
    for (const b of new Uint8Array(await part.arrayBuffer())) h = Math.imul(h ^ b, 0x01000193);
  }
  return `${blob.size}.${(h >>> 0).toString(36)}`;
}

let pixelSeq = 0;
/**
 * Pixels get a new date on every read: the same picture as before keeps its key
 * (and so its tile, name and selection). Bytes are compared only when the sizes match.
 */
async function pixelKey(file: File): Promise<string> {
  const before = clip.kind === 'ready' ? clip.items.find((i) => i.pixels && i.file.size === file.size && i.file.type === file.type) : undefined;
  if (before && (before.hash ??= await sampleHash(before.file)) === await sampleHash(file)) return before.key;
  return `clip:p:${++pixelSeq}`;
}

/** Show what the clipboard holds now. Nothing on screen changes when it holds the same as before. */
async function showClipboard(files: File[], run: number) {
  const now = Date.now();
  const check = async (file: File) => {
    const pixels = isPixels(file, now);
    if (!pixels && !(await readable(file))) return null;
    if (!clipUsable(file)) return 'other' as const;
    const key = pixels ? await pixelKey(file) : `clip:f:${file.name}:${file.size}:${file.lastModified}`;
    return { key, file, pixels };
  };
  // A few at a time: thousands of files copied at once must not mean thousands of reads at once.
  const checks: Array<Awaited<ReturnType<typeof check>>> = [];
  const list = files.slice(0, MAX_CLIP_FILES);
  for (let i = 0; i < list.length && run === clipRun; i += 8) checks.push(...await Promise.all(list.slice(i, i + 8).map(check)));
  if (run !== clipRun) return;
  const items: ClipItem[] = [];
  let others = 0;
  for (const c of checks) {
    if (c === 'other') others++;
    else if (c && !items.some((i) => i.key === c.key)) items.push({ ...c, width: 0, height: 0 });
  }
  const sig = `${others}|${items.map((i) => i.key).join('|')}`;
  if (clip.kind === 'ready' && clip.sig === sig) return;
  for (const item of items) {
    if (!item.pixels) continue;
    const type = item.file.type || 'image/png';
    item.file = new File([item.file], clipboardFileName(new Date(now), extensionOf(item.file.name) || '.png'), { type, lastModified: now });
  }
  clip = { kind: 'ready', items, others, sig };
  renderClip();
}

/**
 * The column shows for fields that take pictures (a screenshot or a capture may
 * turn up), and for any other field while the clipboard has a file it takes.
 */
function syncClipColumn() {
  const show = pictures || (clip.kind === 'ready' && clip.items.length > 0);
  const changed = show !== showClip;
  showClip = show;
  $('clip-sec').hidden = !show;
  document.body.classList.toggle('no-clip', !show);
  if (changed) reportSize();
}

function clipPickable(item: ClipItem): Pickable {
  return {
    key: item.key,
    name: item.file.name,
    resolve: async () => {
      if (item.pixels) return fitPicture(item.file);
      if (item.file.size > MAX_ATTACH_BYTES) throw new TooLargeError(item.file.name);
      try {
        const fitted = await fitPicture(item.file);
        return fitted === item.file ? await ownCopy(item.file) : fitted;
      } catch {
        // Moved or deleted since it was copied: say so now, not when the page uploads it.
        throw new MissingFileError(item.file.name);
      }
    },
  };
}

/**
 * A copy of a copied file's bytes. Chrome lets only this frame read the file
 * the user copied: handed to the page as it is, the page's tab would crash when
 * it read it. Copied in parts, so a large file never sits whole in memory here.
 */
async function ownCopy(file: File): Promise<File> {
  const PART = 8 * 1024 * 1024;
  const parts: Blob[] = [];
  let chunks: Uint8Array<ArrayBuffer>[] = [];
  let held = 0;
  const reader = (file.stream() as ReadableStream<Uint8Array<ArrayBuffer>>).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (value) { chunks.push(value); held += value.byteLength; }
    if (held >= PART || (done && chunks.length)) { parts.push(new Blob(chunks)); chunks = []; held = 0; }
    if (done) break;
  }
  return new File(parts, file.name, { type: file.type, lastModified: file.lastModified });
}

function clipFacts(item: ClipItem): string[] {
  return [item.width ? `${item.width} × ${item.height}` : '', formatLabel(item.file), item.pixels ? '' : formatBytes(item.file.size)].filter(Boolean);
}

function clipLabel(item: ClipItem): string {
  const { file } = item;
  if (item.pixels) return `Clipboard image ${file.name}${item.width ? `, ${item.width} by ${item.height} pixels` : ''}`;
  return `Copied file ${file.name}, ${clipFacts(item).join(', ').replace(/ × /, ' by ')}`;
}

function canPreview(file: File): boolean {
  return isPicture(file) && isDecodable(file.name, file.type) && file.size <= MAX_PREVIEW_BYTES;
}

function renderClip() {
  syncClipColumn();
  const body = $('clip-body');
  const count = $('clip-count');
  for (const key of [...tilesByKey.keys()]) if (key.startsWith('clip:')) tilesByKey.delete(key);
  count.hidden = true;

  if (!showClip) {
    body.replaceChildren();
  } else if (clip.kind === 'loading') {
    body.replaceChildren(el('div', { class: 'tile clip-tile', attrs: { 'aria-busy': 'true' } }));
  } else if (clip.kind === 'denied' || clip.items.length === 0) {
    body.replaceChildren(clipEmpty());
  } else if (clip.items.length === 1) {
    body.replaceChildren(...clipSingle(clip.items[0]!));
  } else {
    count.hidden = false;
    count.textContent = String(clip.items.length);
    body.replaceChildren(clipGrid(clip.items));
  }
  updateSelection();
}

function clipEmpty(): HTMLElement {
  const lines: Node[] = [];
  if (clip.kind === 'denied') {
    lines.push(el('p', { text: 'Sleight can’t read the clipboard right now.' }),
      el('p', {}, 'Press ', el('span', { class: 'kbd', text: pasteShortcut() }), ' to paste.'));
  } else {
    const others = clip.kind === 'ready' ? clip.others : 0;
    lines.push(el('p', {
      text: others === 0 ? 'Copy files or take a screenshot, and they show up here.'
        : `The clipboard has ${others === 1 ? 'a file' : `${others} files`} this field can’t take.`,
    }));
    const shot = screenshotShortcut();
    if (shot && pictures) lines.push(el('p', {}, el('span', { class: 'kbd', text: shot }), ' takes a screenshot.'));
  }
  return el('div', { class: 'clip-empty' }, el('span', { class: 'ic' }, icon('clipboard')), ...lines);
}

/** One picture or file: a large tile with its details and actions. */
function clipSingle(item: ClipItem): Node[] {
  const { file } = item;
  const p = clipPickable(item);
  const tile = el('button', { class: 'tile clip-tile', type: 'button', title: file.name }, el('span', { class: 'check' }, icon('check')));
  tile.tabIndex = 0;
  const dims = el('div', { class: 'dims' });
  const describe = () => { tile.setAttribute('aria-label', clipLabel(item)); dims.textContent = clipFacts(item).join(' · '); };
  describe();
  tilesByKey.set(item.key, tile);
  tile.addEventListener('click', (e) => activate(p, e));
  tile.addEventListener('keydown', (e) => spaceToggle(e, p));
  const actions = el('div', { class: 'clip-actions' });
  if (isPicture(file) && isDecodable(file.name, file.type)) {
    const what = item.pixels ? 'clipboard image' : file.name;
    const crop = el('button', { class: 'chip-btn', type: 'button', attrs: { 'aria-label': `Crop ${what}` } }, icon('crop'), 'Crop');
    crop.addEventListener('click', () => void openCrop({ key: item.key, name: file.name, load: async () => file, origin: crop }));
    actions.append(crop);
  }
  if (item.pixels) {
    const save = el('button', { class: 'chip-btn', type: 'button', attrs: { 'aria-label': 'Save clipboard image to your downloads' } }, icon('save'), 'Save');
    save.addEventListener('click', () => saveImage(file, file.name));
    actions.append(save);
  }
  if (canPreview(file)) {
    void drawPicture(tile, file, file.name, file.type, true, undefined, (w, h) => { item.width = w; item.height = h; describe(); });
  } else {
    tile.prepend(fileGlyph(file));
  }
  return [
    el('div', { class: `cell clip-cell${selectable() ? ' selectable' : ''}` }, tile),
    el('div', { class: 'clip-meta' }, el('div', { class: 'name', text: file.name, title: file.name }), dims),
    ...(actions.childElementCount ? [actions] : []),
  ];
}

/** Several copied files: a small grid, and one button for them all where the field takes several. */
function clipGrid(items: ClipItem[]): HTMLElement {
  const grid = el('div', { class: `clip-grid${selectable() ? ' selectable' : ''}`, attrs: { role: 'group', 'aria-label': 'Clipboard' } });
  items.forEach((item, i) => grid.append(clipCell(item, i === 0)));
  grid.addEventListener('keydown', (e) => gridKeys(e, grid));
  const wrap = el('div', {}, grid);
  if (field.multiple) {
    const all = el('button', { class: 'chip-btn', type: 'button', attrs: { 'aria-label': `Attach all ${items.length} files from the clipboard` } }, icon('check'), `Attach all ${items.length}`);
    all.addEventListener('click', () => void attach(items.map(clipPickable)));
    wrap.append(el('div', { class: 'clip-actions' }, all));
  }
  return wrap;
}

function clipCell(item: ClipItem, first: boolean): HTMLElement {
  const { file } = item;
  const p = clipPickable(item);
  const tile = el('button', {
    class: 'tile', type: 'button', title: `${file.name}\n${clipFacts(item).join(' · ')}`, attrs: { 'aria-label': clipLabel(item) },
  }, el('span', { class: 'check' }, icon('check')));
  tile.tabIndex = first ? 0 : -1;
  tilesByKey.set(item.key, tile);
  const cell = el('div', { class: 'cell' }, tile);
  tile.addEventListener('click', (e) => activate(p, e));
  tile.addEventListener('keydown', (e) => spaceToggle(e, p));
  tile.addEventListener('focus', () => setRoving(cell));
  tile.prepend(fileGlyph(file));
  if (canPreview(file)) {
    cell.classList.add('pic');
    lazyThumb({ tile, run: async () => { await drawPicture(tile, file, file.name, file.type, false); } });
    const crop = el('button', { class: 'tool', type: 'button', title: 'Crop', attrs: { 'aria-label': `Crop ${file.name}` } }, icon('crop'));
    crop.tabIndex = first ? 0 : -1;
    crop.addEventListener('click', () => void openCrop({ key: item.key, name: file.name, load: async () => file, origin: crop }));
    cell.append(crop);
  }
  cell.append(el('div', { class: 'name', attrs: { 'aria-hidden': 'true' } }, ...breakable(file.name)));
  return cell;
}

// One handler for Sleight's own reads and for the user's Ctrl+V in the panel.
document.addEventListener('paste', (e: ClipboardEvent) => {
  const files = [...(e.clipboardData?.files ?? [])];
  if (selfPaste !== undefined) { e.preventDefault(); e.stopImmediatePropagation(); selfPaste = files; return; }
  if (!port || cropState) return; // pasting a number into the crop fields
  e.preventDefault();
  const run = ++clipRun;
  void showClipboard(files, run).then(() => {
    if (run !== clipRun) return;
    const none = clip.kind !== 'ready' || clip.items.length === 0;
    setStatus(!none ? '' : files.length ? 'Nothing on the clipboard fits this field.' : 'The clipboard has no picture or files to paste.');
  });
}, true);

// Copy something elsewhere and come back: the column shows it. (Nothing is read
// while the panel is closed, or while it is open but in the background.)
let leftPanel = false;
window.addEventListener('blur', () => { leftPanel = true; });
window.addEventListener('focus', () => {
  if (!port || !(leftPanel || clip.kind === 'denied')) return;
  leftPanel = false;
  void readClipboard();
});

function saveImage(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = el('a', { attrs: { href: url, download: name } });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  setStatus(`Saved “${name}” to your downloads.`);
}

// ---------------------------------------------------------------------------
// Pending screen capture
// ---------------------------------------------------------------------------

let capture: PendingCapture | null = null;

async function loadCapture() {
  if (!pictures) return;
  const got = await (take(early, 'capture') ?? chrome.storage.session.get(CAPTURE_KEY));
  capture = (got[CAPTURE_KEY] as PendingCapture | undefined) ?? null;
  renderCapture();
}

async function captureFile(c: PendingCapture): Promise<File> {
  const blob = await (await fetch(c.dataUrl)).blob();
  return new File([blob], c.name, { type: 'image/png', lastModified: c.createdAt });
}

function renderCapture() {
  const sec = $('cap-sec');
  tilesByKey.delete('cap');
  if (!capture) { sec.hidden = true; updateSelection(); return; }
  const c = capture;
  const asFile = { name: c.name, type: 'image/png' };
  const usable = pictureUsable(asFile);
  const p: Pickable = { key: 'cap', name: c.name, resolve: async () => fitPicture(await captureFile(c)), capture: c.createdAt };
  const tile = el('button', { class: 'tile cap-tile', type: 'button', title: c.name, attrs: { 'aria-label': `Captured area, ${c.width} by ${c.height} pixels` } },
    el('img', { class: 'thumb', attrs: { alt: '', src: c.dataUrl } }), el('span', { class: 'check' }, icon('check')));
  tilesByKey.set('cap', tile);
  tile.addEventListener('click', (e) => usable ? activate(p, e) : setStatus(explainMismatch(asFile), true));
  tile.addEventListener('keydown', (e) => { if (usable) spaceToggle(e, p); });
  const crop = el('button', { class: 'chip-btn', type: 'button', attrs: { 'aria-label': 'Crop captured area' } }, icon('crop'), 'Crop');
  crop.addEventListener('click', () => void openCrop({ key: 'cap', name: c.name, load: () => captureFile(c), origin: crop, capture: c.createdAt }));
  const discard = el('button', { class: 'chip-btn', type: 'button', attrs: { 'aria-label': 'Discard captured area' } }, icon('trash'), 'Discard');
  discard.addEventListener('click', () => { void toWorker({ type: 'fp:discard-capture' }); });
  $('cap-body').replaceChildren(
    el('div', { class: `cell${selectable() ? ' selectable' : ''}` }, tile),
    el('div', { class: 'clip-meta' }, el('div', { class: 'dims', text: `${c.width} × ${c.height} · PNG` })),
    el('div', { class: 'clip-actions' }, crop, discard),
  );
  sec.hidden = false;
  updateSelection();
}

// ---------------------------------------------------------------------------
// Recent downloads
// ---------------------------------------------------------------------------

type DownloadsState = { kind: 'loading' } | { kind: 'ready'; items: DownloadEntry[]; shown: number } | { kind: 'error' };
let downloads: DownloadsState = { kind: 'loading' };
let downloadsLoad = 0;

async function loadDownloads() {
  const load = ++downloadsLoad;
  let next: DownloadsState;
  try {
    const items = pickEntries(await (take(early, 'downloads') ?? recentDownloads()), rule);
    const shown = downloads.kind === 'ready' ? Math.max(PAGE, downloads.shown) : PAGE;
    next = { kind: 'ready', items, shown };
  } catch {
    next = { kind: 'error' };
  }
  if (load !== downloadsLoad) return;
  downloads = next;
  renderDownloads();
}

let reloadTimer = 0;
function reloadDownloadsSoon() {
  clearTimeout(reloadTimer);
  reloadTimer = window.setTimeout(() => void loadDownloads(), 250);
}

function dlKey(entry: DownloadEntry): string { return `dl:${entry.id}`; }

function entryPickable(entry: DownloadEntry): Pickable {
  return { key: dlKey(entry), name: entry.name, resolve: () => readEntry(entry) };
}

/** Previews already drawn, by tile key, while the list is drawn again (a new download came in). */
let reusable: Map<string, HTMLElement> | null = null;

function renderDownloads() {
  const body = $('dl-body');
  const notice = $('dl-notice');
  reusable = new Map();
  for (const t of body.querySelectorAll<HTMLElement>('.tile[data-key]')) {
    if (t.querySelector('.thumb')) reusable.set(t.dataset['key']!, t);
    if (pendingThumbs.delete(t)) thumbObserver.unobserve(t);
  }
  const focusedKey = (document.activeElement as HTMLElement | null)?.dataset?.['key'];
  for (const key of [...tilesByKey.keys()]) if (key.startsWith('dl:')) tilesByKey.delete(key);
  $('dl-note').textContent = selectable() && downloads.kind === 'ready' && downloads.items.length > 1 ? 'Ctrl+click to pick several' : '';
  const count = $('dl-count');
  count.hidden = downloads.kind !== 'ready' || downloads.items.length === 0;
  count.textContent = downloads.kind === 'ready' ? String(downloads.items.length) : '';

  if (!fileAccess && downloads.kind === 'ready' && downloads.items.length > 0) {
    const allow = el('button', { class: 'btn', type: 'button', text: 'Open Sleight’s Chrome settings' });
    allow.addEventListener('click', () => { void chrome.tabs.create({ url: extensionSettingsUrl() }); post({ type: 'close' }); });
    notice.replaceChildren(el('div', { class: 'notice' },
      el('p', {}, 'Chrome is stopping Sleight from opening your downloads. Turn on ', el('strong', { text: 'Allow access to file URLs' }), ' for Sleight.'),
      allow));
  } else {
    notice.replaceChildren();
  }

  if (downloads.kind === 'loading') {
    const grid = el('div', { class: 'grid skeleton', attrs: { 'aria-busy': 'true', 'aria-label': 'Loading recent downloads' } });
    for (let i = 0; i < 4; i++) grid.append(el('div', { class: 'cell' }, el('div', { class: 'tile' }), el('div', { class: 'name' })));
    body.replaceChildren(grid);
  } else if (downloads.kind === 'error') {
    body.replaceChildren(el('p', { class: 'quiet' }, icon('warn'), 'Sleight couldn’t read Chrome’s download list.'));
  } else if (downloads.items.length === 0) {
    const kinds = describeAccept(rule);
    const plain = kinds.replace(/\bany /g, ''); // "any image" → "Image files you download"
    const what = rule.kind === 'generic' ? 'Files you download' : `${plain.charAt(0).toUpperCase()}${plain.slice(1)} files you download`;
    body.replaceChildren(el('p', { class: 'quiet' }, icon('download'), `${what} show up here, newest first.`));
  } else {
    body.replaceChildren(renderGrid(downloads));
  }
  reusable = null;
  if (focusedKey?.startsWith('dl:')) tilesByKey.get(focusedKey)?.focus({ preventScroll: true });
  updateSelection();
}

function renderGrid(state: { items: DownloadEntry[]; shown: number }): HTMLElement {
  const grid = el('div', { class: `grid${selectable() ? ' selectable' : ''}`, attrs: { role: 'group', 'aria-label': 'Recent downloads' } });
  state.items.slice(0, state.shown).forEach((entry, i) => grid.append(makeCell(entry, i === 0)));
  grid.addEventListener('keydown', (e) => gridKeys(e, grid));
  const wrap = el('div', {}, grid);
  if (state.items.length > state.shown) {
    const more = el('button', { class: 'btn', type: 'button', text: 'Show more' });
    more.addEventListener('click', () => {
      const start = state.shown;
      state.shown += PAGE;
      for (const entry of state.items.slice(start, state.shown)) grid.append(makeCell(entry, false));
      if (state.items.length <= state.shown) more.parentElement?.remove();
      (grid.children[start]?.querySelector('.tile') as HTMLElement | null)?.focus();
      updateSelection();
    });
    wrap.append(el('div', { class: 'more' }, more));
  }
  return wrap;
}

function fileGlyph(entry: { name: string; type: string }): HTMLElement {
  return el('span', { class: 'glyph', attrs: { 'data-cat': categoryOf(entry), 'aria-hidden': 'true' } },
    icon('file'), el('span', { class: 'ext', text: extLabel(entry.name) }));
}

/** Chrome's own icon for the file type where the system has one (Windows, macOS). */
async function systemIcon(entry: DownloadEntry, glyph: HTMLElement) {
  try {
    const url = await chrome.downloads.getFileIcon(entry.id, { size: 32 });
    if (!url || !glyph.isConnected) return;
    glyph.querySelector('svg')?.replaceWith(el('img', { class: 'sys', attrs: { src: url, alt: '', width: '32', height: '32' } }));
  } catch { /* keep Sleight's glyph */ }
}

function makeCell(entry: DownloadEntry, first: boolean): HTMLElement {
  const p = entryPickable(entry);
  const key = dlKey(entry);
  const when = entry.time ? formatWhen(entry.time) : '';
  const facts = [formatLabel(entry), entry.size ? formatBytes(entry.size) : '', when].filter(Boolean).join(', ');
  const tile = el('button', {
    class: 'tile', type: 'button', title: `${entry.name}\n${facts.replace(/, /g, ' · ')}`,
    attrs: { 'aria-label': `${entry.name}, ${facts}`, 'data-key': key },
  }, el('span', { class: 'check' }, icon('check')));
  tile.tabIndex = first ? 0 : -1;
  tilesByKey.set(key, tile);
  const cell = el('div', { class: `cell${fileAccess ? '' : ' locked'}` }, tile);
  tile.addEventListener('click', (e) => {
    if (!fileAccess) { setStatus('Turn on Allow access to file URLs for Sleight to use your downloads.', true); return; }
    if (cell.classList.contains('missing')) { setStatus(`“${entry.name}” isn’t in your downloads folder any more.`, true); return; }
    activate(p, e);
  });
  tile.addEventListener('keydown', (e) => { if (fileAccess) spaceToggle(e, p); });
  tile.addEventListener('focus', () => setRoving(cell));

  const glyph = fileGlyph(entry);
  const picture = categoryOf(entry) === 'image' && isDecodable(entry.name, entry.type);
  if (picture) cell.classList.add('pic');
  const pk = previewKey(entry);
  tile.dataset['pk'] = pk;
  const before = reusable?.get(key);
  const drawn = before?.dataset['pk'] === pk ? before.querySelector('.thumb') : null;
  if (drawn && before) {
    // The same file, drawn a moment ago: keep its preview instead of drawing it again.
    tile.prepend(drawn);
    for (const c of ['fit', 'has-alpha']) tile.classList.toggle(c, before.classList.contains(c));
    if (before.closest('.cell')?.classList.contains('missing')) cell.classList.add('missing');
  } else if (picture && fileAccess && entry.size <= MAX_PREVIEW_BYTES) {
    tile.prepend(glyph);
    lazyThumb({
      tile,
      run: async () => {
        const key = entry.incognito ? undefined : pk;
        if (key !== undefined && await drawKept(tile, key)) {
          // Kept from an earlier open: still check the file is there, without reading it.
          if (!(await entryExists(entry))) cell.classList.add('missing');
          return;
        }
        try {
          const file = await readEntry(entry);
          const keep = key === undefined ? undefined : { key, dl: entry.id };
          if (!(await drawPicture(tile, file, entry.name, entry.type, false, keep))) void systemIcon(entry, glyph);
        } catch (err) {
          if (err instanceof MissingFileError) cell.classList.add('missing');
        }
      },
    });
  } else {
    tile.prepend(glyph);
    void systemIcon(entry, glyph);
  }
  if (picture && fileAccess) {
    const crop = el('button', { class: 'tool', type: 'button', title: 'Crop', attrs: { 'aria-label': `Crop ${entry.name}` } }, icon('crop'));
    crop.tabIndex = first ? 0 : -1;
    crop.addEventListener('click', () => void openCrop({ key, name: entry.name, load: () => readEntry(entry), origin: crop }));
    cell.append(crop);
  }
  cell.append(el('div', { class: 'name', attrs: { 'aria-hidden': 'true' } }, ...breakable(entry.name)));
  return cell;
}

/** A file name that may wrap after dots, dashes, underscores and spaces rather than mid-word. */
function breakable(name: string): Node[] {
  const out: Node[] = [];
  for (const part of name.split(/(?<=[._\-–—(])/)) {
    if (out.length) out.push(document.createElement('wbr'));
    out.push(document.createTextNode(part));
  }
  return out;
}

function setRoving(cell: Element) {
  const grid = cell.parentElement;
  if (!grid) return;
  for (const c of grid.children) {
    const on = c === cell;
    for (const b of c.querySelectorAll<HTMLElement>('.tile, .tool')) b.tabIndex = on ? 0 : -1;
  }
}

function gridKeys(e: KeyboardEvent, grid: HTMLElement) {
  const target = e.target as HTMLElement;
  if (!target.classList.contains('tile')) return;
  const cells = [...grid.children] as HTMLElement[];
  const i = cells.indexOf(target.closest('.cell') as HTMLElement);
  const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').length || 4;
  const moves: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols };
  let j: number | null = null;
  if (e.key in moves) j = i + moves[e.key]!;
  else if (e.key === 'Home') j = 0;
  else if (e.key === 'End') j = cells.length - 1;
  if (j === null) return;
  e.preventDefault();
  j = Math.max(0, Math.min(cells.length - 1, j));
  (cells[j]?.querySelector('.tile') as HTMLElement | null)?.focus();
}

// ---------------------------------------------------------------------------
// Crop editor
// ---------------------------------------------------------------------------

interface CropSource { key: string; name: string; load(): Promise<Blob>; origin: HTMLElement; /** createdAt of a pending capture */ capture?: number }
interface CropState { src: CropSource; bitmap: ImageBitmap; W: number; H: number; rect: Rect; dispW: number; dispH: number }
let cropState: CropState | null = null;

async function openCrop(src: CropSource) {
  if (busy) return;
  let blob: Blob;
  try {
    blob = await src.load();
  } catch (err) {
    if (err instanceof MissingFileError) { markMissing(src.key); setStatus(`“${src.name}” isn’t in your downloads folder any more.`, true); }
    else setStatus(`Couldn’t open “${src.name}”.`, true);
    return;
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    setStatus(`Sleight can’t open “${src.name}” for cropping.`, true);
    return;
  }
  closeMenu();
  cropState = { src, bitmap, W: bitmap.width, H: bitmap.height, rect: fullRect(bitmap.width, bitmap.height), dispW: 0, dispH: 0 };
  $('main').hidden = true;
  $('foot-main').hidden = true;
  $('crop').hidden = false;
  $('foot-crop').hidden = false;
  $('crop-name').textContent = src.name;
  $('crop-name').title = src.name;
  setStatus('');
  const warn = $('crop-warn');
  warn.hidden = output !== null;
  warn.textContent = output ? '' : `This field takes ${describeAccept(rule)}. Sleight saves crops as PNG, JPEG or WebP, so this one can’t be attached here. You can still save it.`;
  $<HTMLButtonElement>('crop-attach').disabled = output === null;
  syncFoot();
  layoutCrop();
  if (output?.type === 'image/jpeg' && mayHaveAlpha(src.name, blob.type)) {
    const canvas = $<HTMLCanvasElement>('crop-canvas');
    if (hasTransparency(canvas.getContext('2d')!, canvas.width, canvas.height)) {
      warn.hidden = false;
      warn.textContent = 'This field takes JPEG, so transparent areas will turn white.';
    }
  }
  $('crop-rect').focus();
  reportSize(true);
}

function layoutCrop() {
  const c = cropState;
  if (!c) return;
  const stage = $('crop-stage');
  const maxW = Math.max(80, stage.clientWidth - 16);
  const maxH = Math.max(140, Math.min(300, pageViewport * 0.4));
  const fit = fitSize(c.W, c.H, maxW, maxH);
  c.dispW = fit.w; c.dispH = fit.h;
  const canvas = $<HTMLCanvasElement>('crop-canvas');
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(fit.w * dpr));
  canvas.height = Math.max(1, Math.round(fit.h * dpr));
  canvas.style.width = `${fit.w}px`;
  canvas.style.height = `${fit.h}px`;
  const wrap = $('crop-wrap');
  wrap.style.width = `${fit.w}px`;
  wrap.style.height = `${fit.h}px`;
  wrap.classList.toggle('checker', mayHaveAlpha(c.src.name, ''));
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(c.bitmap, 0, 0, canvas.width, canvas.height);
  drawCropRect();
}

function outputLabel(): string {
  return output?.type === 'image/jpeg' ? 'JPEG' : output?.type === 'image/webp' ? 'WebP' : 'PNG';
}

function drawCropRect() {
  const c = cropState;
  if (!c) return;
  const r = sourceToDisplay(c.rect, c.dispW, c.dispH, c.W, c.H);
  const box = $('crop-rect');
  box.style.left = `${r.x}px`; box.style.top = `${r.y}px`;
  box.style.width = `${r.w}px`; box.style.height = `${r.h}px`;
  const set = (id: string, v: number, max: number) => {
    const input = $<HTMLInputElement>(id);
    if (document.activeElement !== input) input.value = String(v);
    input.max = String(max);
  };
  set('cx', c.rect.x, c.W - 1); set('cy', c.rect.y, c.H - 1); set('cw', c.rect.w, c.W); set('ch', c.rect.h, c.H);
  $('crop-out').textContent = `${c.rect.w} × ${c.rect.h} px · ${outputLabel()} · from ${c.W} × ${c.H}`;
  box.setAttribute('aria-valuetext', `${c.rect.w} by ${c.rect.h} pixels at ${c.rect.x}, ${c.rect.y}`);
}

function closeCrop() {
  const c = cropState;
  cropState = null;
  $('crop').hidden = true;
  $('foot-crop').hidden = true;
  $('main').hidden = false;
  if (c) { c.bitmap.close(); if (c.src.origin.isConnected) c.src.origin.focus(); }
  updateSelection();
  reportSize(true);
}

async function exportCrop(c: CropState, out: ImageOutput): Promise<File> {
  const { x, y, w, h } = c.rect;
  const blob = await encode(c.bitmap, out, x, y, w, h);
  return new File([blob], cropFileName(c.src.name, out.ext), { type: out.type, lastModified: Date.now() });
}

function setupCrop() {
  const wrap = $('crop-wrap');
  const box = $('crop-rect');
  let drag: { mode: 'move' | 'new' | Handle; sx: number; sy: number; start: Rect; ax: number; ay: number } | null = null;

  wrap.addEventListener('pointerdown', (e) => {
    const c = cropState;
    if (!c || e.button !== 0) return;
    e.preventDefault();
    const t = e.target as HTMLElement;
    const b = wrap.getBoundingClientRect();
    const pt = displayToSource(e.clientX - b.left, e.clientY - b.top, b.width, b.height, c.W, c.H);
    const handle = t.dataset['h'] as Handle | undefined;
    drag = { mode: handle ?? (t === box ? 'move' : 'new'), sx: e.clientX, sy: e.clientY, start: { ...c.rect }, ax: pt.x, ay: pt.y };
    wrap.setPointerCapture(e.pointerId);
    box.focus({ preventScroll: true });
  });
  wrap.addEventListener('pointermove', (e) => {
    const c = cropState;
    if (!c || !drag) return;
    const b = wrap.getBoundingClientRect();
    const dx = ((e.clientX - drag.sx) * c.W) / b.width;
    const dy = ((e.clientY - drag.sy) * c.H) / b.height;
    if (drag.mode === 'move') c.rect = moveRect(drag.start, dx, dy, c.W, c.H);
    else if (drag.mode === 'new') {
      const pt = displayToSource(e.clientX - b.left, e.clientY - b.top, b.width, b.height, c.W, c.H);
      c.rect = rectFromPoints(drag.ax, drag.ay, pt.x, pt.y, c.W, c.H);
    } else c.rect = resizeRect(drag.start, drag.mode, dx, dy, c.W, c.H);
    drawCropRect();
  });
  const end = () => { drag = null; };
  wrap.addEventListener('pointerup', end);
  wrap.addEventListener('pointercancel', end);

  box.addEventListener('keydown', (e) => {
    const c = cropState;
    if (!c) return;
    const next = nudge(c.rect, e.key, { shift: e.shiftKey, alt: e.altKey }, c.W, c.H);
    if (!next) return;
    e.preventDefault();
    c.rect = next;
    drawCropRect();
  });

  for (const id of ['cx', 'cy', 'cw', 'ch']) {
    $<HTMLInputElement>(id).addEventListener('input', () => {
      const c = cropState;
      if (!c) return;
      const v = (k: string) => Number($<HTMLInputElement>(k).value);
      const r = { x: v('cx'), y: v('cy'), w: v('cw'), h: v('ch') };
      if (Object.values(r).some((n) => !Number.isFinite(n))) return;
      c.rect = clampRect(r, c.W, c.H);
      drawCropRect();
    });
    $<HTMLInputElement>(id).addEventListener('change', drawCropRect);
  }

  $('crop-cancel').addEventListener('click', closeCrop);
  $('crop-reset').addEventListener('click', () => { if (cropState) { cropState.rect = fullRect(cropState.W, cropState.H); drawCropRect(); } });
  // One export at a time: a double click saves or attaches once.
  let exporting = false;
  const exportThen = async (out: ImageOutput | null, use: (file: File, c: CropState) => Promise<void> | void) => {
    const c = cropState;
    if (!c || !out || exporting || busy) return;
    exporting = true;
    try {
      let file: File;
      try { file = await exportCrop(c, out); } catch { setStatus('Sleight couldn’t make that crop. Try a smaller area.', true); return; }
      await use(file, c);
    } finally {
      exporting = false;
    }
  };
  $('crop-save').addEventListener('click', () => void exportThen(output ?? { type: 'image/png', ext: '.png' }, (file) => saveImage(file, file.name)));
  $('crop-attach').addEventListener('click', () => void exportThen(output, (file, c) =>
    attach([{ key: 'crop', name: file.name, resolve: async () => file, ...(c.src.capture !== undefined ? { capture: c.src.capture } : {}) }])));
  window.addEventListener('resize', () => { if (cropState) layoutCrop(); });
}

// ---------------------------------------------------------------------------
// Options menu
// ---------------------------------------------------------------------------

/** The site the user is on: for a frame from another site, the page around it. */
function siteName(): string {
  if (field.site) return field.site;
  try { return new URL(field.origin).hostname; } catch { return 'this site'; }
}

function openMenu() {
  const menu = $('menu');
  menu.hidden = false;
  $('menu-btn').setAttribute('aria-expanded', 'true');
  menu.querySelector<HTMLElement>('.menu-item')?.focus();
}

function closeMenu(focusButton = false) {
  const menu = $('menu');
  if (menu.hidden) return;
  menu.hidden = true;
  $('menu-btn').setAttribute('aria-expanded', 'false');
  if (focusButton) $('menu-btn').focus();
}

function setupMenu() {
  $('site-off').replaceChildren(icon('globe'), el('span', { text: `Don’t open Sleight on ${siteName()}` }));
  $('open-settings').prepend(icon('gear'));
  $('menu-btn').addEventListener('click', () => ($('menu').hidden ? openMenu() : closeMenu(true)));
  $('site-off').addEventListener('click', async () => {
    // The user still wants to upload something: hand over to the system dialog, then switch off.
    post({ type: 'native' });
    await setSiteOff(siteName(), true);
  });
  $('open-settings').addEventListener('click', () => {
    void toWorker({ type: 'fp:open-settings' });
    post({ type: 'close' });
  });
  $('menu').addEventListener('keydown', (e) => {
    const items = [...$('menu').querySelectorAll<HTMLElement>('.menu-item')];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const j = (i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
      items[j]?.focus();
    } else if (e.key === 'Tab') {
      closeMenu();
    }
  });
  document.addEventListener('pointerdown', (e) => {
    if (!(e.target as Element).closest('.menu-wrap')) closeMenu();
  });
}

// ---------------------------------------------------------------------------
// Frame-level wiring
// ---------------------------------------------------------------------------

function focusables(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('button, input, [tabindex]')].filter((n) =>
    n.tabIndex >= 0 && !(n as HTMLButtonElement).disabled && n.offsetParent !== null && !n.closest('[hidden]'));
}

function setupKeys() {
  document.body.classList.add('quiet-focus');
  const loud = () => document.body.classList.remove('quiet-focus');
  document.addEventListener('keydown', (e) => { if (!['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) loud(); }, { capture: true });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (!$('menu').hidden) closeMenu(true);
      else if (cropState) closeCrop();
      else post({ type: 'close' });
      return;
    }
    if (e.key === 'Tab') {
      const list = focusables();
      if (list.length === 0) return;
      const first = list[0]!, last = list[list.length - 1]!;
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey && (active === first || !active || active === document.body)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    }
  });
}

function targetParts(): string[] {
  const parts = [field.label || siteName()];
  if (rule.kind !== 'generic') parts.push(describeAccept(rule));
  if (field.multiple) parts.push('several files');
  return parts;
}

function describeTarget(): string {
  return targetParts().join(' · ');
}

function initialFocus() {
  const first = document.querySelector<HTMLElement>('#clip-body button.tile[tabindex="0"]') ?? tilesByKey.get('cap') ?? document.querySelector<HTMLElement>('.grid button.tile[tabindex="0"]');
  (first ?? $('browse')).focus();
}

/** Whether the panel has anything to pick; if not, the system dialog opens instead. */
function hasSomething(): boolean {
  const clipUsable = clip.kind === 'ready' && clip.items.length > 0;
  const capUsable = capture !== null && pictureUsable({ name: capture.name, type: 'image/png' });
  const dl = downloads.kind === 'ready' && downloads.items.length > 0;
  return clipUsable || capUsable || dl;
}

async function init() {
  const [what, ...details] = targetParts();
  $('target').replaceChildren(el('span', { class: 't', text: what ?? '' }), ...(details.length ? [el('span', { class: 's', text: ` · ${details.join(' · ')}` })] : []));
  $('target').title = describeTarget();
  $('browse').append(icon('folder'), 'Show all files');
  $('menu-btn').append(icon('more'));
  $('close').append(icon('close'));
  $('close').addEventListener('click', () => post({ type: 'close' }));
  $('browse').addEventListener('click', () => post({ type: 'native' }));
  $('sel-clear').addEventListener('click', () => { selected.clear(); updateSelection(); });
  $('sel-attach').addEventListener('click', () => void attach([...selected.values()]));
  setupKeys();
  setupCrop();
  setupMenu();

  chrome.storage.session.onChanged.addListener((changes) => {
    if (changes[CAPTURE_KEY]) void loadCapture();
  });
  // New downloads appear while the panel is open (a Save from here included).
  chrome.downloads.onChanged.addListener((delta) => { if (delta.state?.current === 'complete' || delta.exists || delta.filename) reloadDownloadsSoon(); });
  chrome.downloads.onErased.addListener(reloadDownloadsSoon);

  const ro = new ResizeObserver(() => reportSize());
  for (const id of ['cols', 'crop-inner', 'foot']) ro.observe($(id));

  fileAccess = await (take(early, 'access') ?? chrome.extension.isAllowedFileSchemeAccess().catch(() => false));
  renderClip();
  renderDownloads();

  // Show the panel once its first content is in (or after a short wait), at
  // its final size, with focus on the first thing worth picking. With nothing
  // to offer at all, open the system dialog instead, as if Sleight weren't there.
  let decided = false;
  const decide = (loaded: boolean) => {
    if (decided) return;
    decided = true;
    if (loaded && !hasSomething()) { post({ type: 'native' }); return; }
    lastSize = measure();
    post({ type: 'size', height: lastSize });
    post({ type: 'ready' });
    initialFocus();
  };
  // The downloads and capture lookups start first, so they run while the clipboard is read (synchronously).
  void Promise.allSettled([loadDownloads(), loadCapture(), readClipboard()]).then(() => decide(true));
  setTimeout(() => decide(false), 800);
}

// ---------------------------------------------------------------------------
// Started as soon as the panel loads
// ---------------------------------------------------------------------------

// None of this depends on the field, so it runs while the panel waits to hear
// which field it is for. Each result is used once, by the first load; later
// loads (a new download, coming back to the panel) ask again.
interface Early {
  downloads?: Promise<chrome.downloads.DownloadItem[]>;
  access?: Promise<boolean>;
  capture?: Promise<Record<string, unknown>>;
  /** The clipboard as read now: null if Chrome refused the read, undefined once used. */
  clipboard?: File[] | null;
}
const early: Early = {
  downloads: recentDownloads(),
  access: chrome.extension.isAllowedFileSchemeAccess().catch(() => false),
  capture: chrome.storage.session.get(CAPTURE_KEY),
  clipboard: pasteHere(),
};
// An early lookup that fails fails its load, as a late one would; never as an unhandled rejection.
early.downloads?.catch(() => undefined);
early.capture?.catch(() => undefined);

function take<K extends keyof Early>(from: Early, key: K): Early[K] {
  const v = from[key];
  delete from[key];
  return v;
}
