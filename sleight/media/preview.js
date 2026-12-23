import { category, fileType, formatSize } from '../shared/files.js';
import { icon } from '../shared/icons.js';

const MB = 1024 * 1024;
const TEXT_LIMIT = 128 * 1024;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function control(symbol, label, action) {
  const button = element('button', 'icon-btn');
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.append(icon(symbol));
  button.addEventListener('click', action);
  return button;
}

function createView(file) {
  const dialog = element('dialog', 'preview-dialog');
  dialog.setAttribute('aria-label', 'Preview ' + file.name);
  const lifetime = new AbortController();
  const header = element('header', 'preview-bar');
  const caption = element('div', 'preview-caption');
  const title = element('bdi', '', file.name);
  title.title = file.name;
  const type = fileType(file.name, file.type) || 'File';
  const details = element('small', '', formatSize(file.size) + ' · ' + type);
  const close = control('x', 'Close preview (Esc)', () => dialog.close());
  close.autofocus = true;
  caption.append(title, details);
  header.append(icon('eye', 20), caption, close);

  const stage = element('div', 'preview-stage');
  stage.tabIndex = 0;
  stage.setAttribute('aria-label', 'File preview');
  const tools = element('footer', 'preview-bar preview-tools');
  function message(text) {
    const status = element('p', 'preview-message', text);
    status.setAttribute('role', 'status');
    stage.replaceChildren(status);
    tools.replaceChildren();
  }
  message('Loading preview…');
  dialog.append(header, stage, tools);
  document.body.append(dialog);
  const done = new Promise(resolve => {
    dialog.addEventListener('close', () => {
      lifetime.abort();
      dialog.remove();
      resolve();
    }, { once: true });
  });
  dialog.showModal();
  return { stage, tools, details, message, done, signal: lifetime.signal };
}

// Fit the original proportions to the current chooser, then zoom relative to fit.
function addZoom({ stage, tools, signal }, visual) {
  const steps = [1, 1.5, 2, 3, 4];
  let index = 0;
  const less = control('minus', 'Zoom out', () => resize(index - 1));
  const more = control('plus', 'Zoom in', () => resize(index + 1));
  const reset = element('button', 'btn ghost', 'Fit');
  reset.type = 'button';
  reset.title = 'Fit to window';
  reset.addEventListener('click', () => resize(0));
  tools.append(less, reset, more);

  function resize(next = index) {
    index = Math.max(0, Math.min(next, steps.length - 1));
    const width = visual.naturalWidth || visual.width;
    const height = visual.naturalHeight || visual.height;
    const fit = Math.min((stage.clientWidth - 24) / width, (stage.clientHeight - 24) / height, 1);
    visual.style.width = Math.max(1, Math.floor(width * fit * steps[index])) + 'px';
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
  if (image && file.size > 40 * MB) return message('Preview is limited to images up to 40 MB.');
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
  if (file.size > 32 * MB) return message('Preview is limited to PDFs up to 32 MB.');
  const [pdf, data] = await Promise.all([import('../vendor/pdf.mjs'), file.arrayBuffer()]);
  if (signal.aborted) return;
  pdf.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.mjs', import.meta.url).href;
  const loading = pdf.getDocument({
    data, isEvalSupported: false, enableXfa: false, useWorkerFetch: false, useWasm: false,
    maxImageSize: 16_000_000, canvasMaxAreaInBytes: 32 * MB, verbosity: 0,
  });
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
  const prev = control('arrowLeft', 'Previous page', () => draw(current - 1));
  const next = control('arrowRight', 'Next page', () => draw(current + 1));
  const counter = element('output');
  tools.append(prev, counter, next);
  stage.replaceChildren(canvas);
  const zoom = addZoom(view, canvas);
  async function draw(number) {
    prev.disabled = next.disabled = true;
    counter.textContent = number + ' / ' + doc.numPages;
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
      zoom(0);
      rendering = page.render({ canvas, viewport, annotationMode: pdf.AnnotationMode.DISABLE });
      await rendering.promise;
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

async function display(file, view) {
  const kind = category(file);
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
  if (['image', 'video', 'audio'].includes(kind)) return showMedia(file, kind, view);
  view.message('Preview is unavailable for this file type.');
}

export async function previewFile(file) {
  if (document.querySelector('.preview-dialog')) return;
  const view = createView(file);
  display(file, view).catch(error => {
    if (view.signal.aborted) return;
    view.message(error?.name === 'PasswordException'
      ? 'This PDF is password protected.'
      : 'This file could not be previewed.');
  });
  return view.done;
}
