import { loadPdf } from './pdf-source.js';
import { category, fileType } from '../shared/files.js';
import { control, element, openPreview, plainKey } from './quick-shell.js';

const MB = 1024 * 1024;
const TEXT_LIMIT = 128 * 1024;

const limits = { image: 40, text: 32, pdf: 32, video: 1024, audio: 1024 };

// Fit the original proportions to the current chooser, then zoom relative to fit.
function addZoom({ dialog, stage, tools, signal, zoom }, visual) {
  const steps = [1, 1.5, 2, 3, 4];
  const less = control('minus', 'Zoom out', () => resize(zoom.index - 1), '-');
  const more = control('plus', 'Zoom in', () => resize(zoom.index + 1), 'Plus');
  const reset = element('button', 'btn ghost', 'Fit');
  reset.type = 'button';
  reset.title = 'Fit to window (0)';
  reset.setAttribute('aria-keyshortcuts', '0');
  reset.addEventListener('click', () => resize(0));
  tools.append(less, reset, more);

  visual.addEventListener('dblclick', () => resize(zoom.index ? 0 : 2), { signal });
  dialog.addEventListener('keydown', event => {
    if (!plainKey(event) || !['+', '=', '-', '0'].includes(event.key)) return;
    event.preventDefault();
    resize(event.key === '0' ? 0 : zoom.index + (event.key === '-' ? -1 : 1));
  }, { signal });

  function resize(next = zoom.index) {
    if (signal.aborted) return;
    const index = Math.max(0, Math.min(next, steps.length - 1));
    zoom.index = index;
    const width = visual.naturalWidth || visual.width;
    const height = visual.naturalHeight || visual.height;
    const fit = Math.min((stage.clientWidth - 24) / width, (stage.clientHeight - 24) / height, 1);
    visual.style.width = Math.max(1, Math.floor(width * fit * steps[index])) + 'px';
    if ((index === 0 && document.activeElement === less) ||
        (index === steps.length - 1 && document.activeElement === more)) reset.focus();
    less.disabled = index === 0;
    more.disabled = index === steps.length - 1;
    reset.textContent = index ? steps[index] + '×' : 'Fit';
    stage.scrollLeft = (stage.scrollWidth - stage.clientWidth) / 2;
    stage.scrollTop = (stage.scrollHeight - stage.clientHeight) / 2;
  }

  const observer = new ResizeObserver(() => resize());
  observer.observe(stage);
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  return resize;
}

async function showMedia(file, kind, view) {
  const { stage, signal, details, message } = view;
  const image = kind === 'image';
  const source = file.slice(0, file.size, fileType(file.name, file.type));
  const url = URL.createObjectURL(source);
  const media = element(image ? 'img' : kind);
  signal.addEventListener('abort', () => {
    media.removeAttribute('src');
    if (!image) media.load();
    URL.revokeObjectURL(url);
  }, { once: true });

  if (image) {
    media.alt = file.name;
    media.draggable = false;
    // Inspect intrinsic geometry before requesting a decoded full-size bitmap.
    await new Promise((resolve, reject) => {
      media.addEventListener('load', resolve, { once: true, signal });
      media.addEventListener('error', reject, { once: true, signal });
      signal.addEventListener('abort', reject, { once: true });
      media.src = url;
    });
    if (signal.aborted) return;
    const { naturalWidth: width, naturalHeight: height } = media;
    if (!width || !height || width * height > 48_000_000 || Math.max(width, height) > 16_384) {
      media.removeAttribute('src');
      return message('This image has too many pixels to preview.');
    }
    await media.decode();
    if (signal.aborted) return;
    details.textContent += ' · ' + width + ' × ' + height;
    let visual = media;
    // Keep SVG in the inert image decoder. Do not expose its source as a navigable document.
    if (source.type === 'image/svg+xml') {
      visual = element('canvas');
      const scale = Math.min(1, 2200 / Math.max(width, height));
      visual.width = Math.max(1, Math.round(width * scale));
      visual.height = Math.max(1, Math.round(height * scale));
      visual.setAttribute('aria-label', file.name);
      visual.getContext('2d').drawImage(media, 0, 0, visual.width, visual.height);
    }
    stage.replaceChildren(visual);
    addZoom(view, visual)();
  } else {
    media.controls = true;
    media.preload = 'metadata';
    media.playsInline = true;
    media.disableRemotePlayback = true;
    media.addEventListener('error', () => message('This browser cannot play this file.'), { signal });
    media.src = url;
    stage.replaceChildren(media);
  }
}

async function showPdf(file, view) {
  const { stage, tools, signal, message } = view;
  const {pdf, loading} = await loadPdf(file, signal);
  if (signal.aborted) return loading.destroy().catch(() => {});
  let rendering;
  const canvas = element('canvas');
  signal.addEventListener('abort', () => {
    rendering?.cancel();
    loading.destroy().catch(() => {});
    canvas.width = canvas.height = 0;
  }, { once: true });
  const doc = await loading.promise;
  if (signal.aborted) return;

  let current = 0;
  const prev = control('arrowLeft', 'Previous page (Page Up)', () => draw(current - 1), 'PageUp');
  const next = control('arrowRight', 'Next page (Page Down)', () => draw(current + 1), 'PageDown');
  view.dialog.addEventListener('keydown', event => {
    if (!plainKey(event) || !['PageUp', 'PageDown'].includes(event.key)) return;
    event.preventDefault();
    const button = event.key === 'PageUp' ? prev : next;
    if (!button.disabled) button.click();
  }, { signal });
  const counter = element('output');
  tools.append(prev, counter, next);
  stage.replaceChildren(canvas);
  const zoom = addZoom(view, canvas);
  async function draw(number) {
    if (document.activeElement === prev || document.activeElement === next) stage.focus({preventScroll: true});
    prev.disabled = next.disabled = true;
    counter.textContent = 'Page ' + number + ' / ' + doc.numPages;
    let page;
    try {
      page = await doc.getPage(number);
      if (signal.aborted) return;
      const { width, height } = page.getViewport({ scale: 1 });
      const scale = Math.min(2200 / Math.max(width, height), Math.sqrt(2_000_000 / (width * height)));
      if (!Number.isFinite(scale) || scale <= 0) throw new Error('Invalid page dimensions');
      const viewport = page.getViewport({ scale });
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      canvas.setAttribute('aria-label', 'Page ' + number + ' of ' + doc.numPages);
      zoom();
      rendering = page.render({ canvas, viewport, annotationMode: pdf.AnnotationMode.DISABLE });
      await rendering.promise;
      if (signal.aborted) return;
      current = number;
      prev.disabled = current === 1;
      next.disabled = current === doc.numPages;
    } catch {
      if (!signal.aborted) message('This PDF page could not be displayed.');
    } finally {
      rendering = null;
      page?.cleanup();
    }
  }
  await draw(1);
}

async function display(item, view) {
  if (item.locked) return view.message('File access is off. Use Browse PC or enable file URL access.');
  const kind = category(item);
  const limit = limits[kind];
  if (!limit) return view.message('Preview is unavailable for this file type.');
  const maxBytes = limit * MB;
  const tooLarge = () => view.message('This preview is limited to ' + limit + ' MB.');
  if (item.size > maxBytes) return tooLarge();
  const file = item.load ? await item.load({maxBytes, signal: view.signal}) : item;
  if (view.signal.aborted) return;
  if (!file || category(file) !== kind) return view.message('This file changed. Choose it again.');
  if (file.size > maxBytes) return tooLarge();
  if (kind === 'pdf') return showPdf(file, view);
  if (kind === 'text') {
    const text = await file.slice(0, TEXT_LIMIT).text();
    if (view.signal.aborted) return;
    const pre = element('pre', '', text || 'Empty file');
    pre.dir = 'auto';
    view.stage.replaceChildren(pre);
    if (file.size > TEXT_LIMIT) view.tools.append('Showing the first 128 KB');
    return;
  }
  return showMedia(file, kind, view);
}

export function previewFile(file) {
  return openPreview([file], 0, display);
}

// Snapshot result order, not file contents. A change to the live gallery
// must never redirect an arrow key or trigger additional file reads.
export function quickLook(items, initialItem) {
  const order = Array.from(items);
  const start = order.findIndex(item => item === initialItem ||
    (initialItem?.id != null && item.id === initialItem.id));
  if (start < 0 && initialItem) return openPreview([initialItem], 0, display);
  return openPreview(order, Math.max(start, 0), display);
}
