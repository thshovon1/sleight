import { loadPdf } from './pdf-source.js';
import { control, element, plainKey } from './view-dom.js';
import { addZoom } from './view-zoom.js';

const release = canvas => { canvas.width = canvas.height = 0; };

function pageView(page) {
  const { width, height } = page.getViewport({ scale: 1 });
  const scale = Math.min(2200 / Math.max(width, height), Math.sqrt(2_000_000 / (width * height)));
  if (!Number.isFinite(scale) || scale <= 0) throw new Error('Invalid page dimensions');
  return page.getViewport({ scale });
}

// Copy a finished page to the visible canvas in one step. Until then the
// thumbnail or the previous page stays, so paging never flashes a blank sheet.
async function openDocument(file, signal) {
  const { pdf, loading } = await loadPdf(file, signal);
  const canvas = element('canvas');
  let rendering;
  const close = () => {
    rendering?.cancel();
    loading.destroy().catch(() => {});
    release(canvas);
  };
  signal.addEventListener('abort', close, { once: true });
  if (signal.aborted) close();
  const doc = await loading.promise;

  async function paint(number) {
    const buffer = element('canvas');
    let page;
    try {
      page = await doc.getPage(number);
      signal.throwIfAborted();
      const viewport = pageView(page);
      buffer.width = Math.max(1, Math.floor(viewport.width));
      buffer.height = Math.max(1, Math.floor(viewport.height));
      rendering = page.render({ canvas: buffer, viewport, annotationMode: pdf.AnnotationMode.DISABLE });
      await rendering.promise;
      signal.throwIfAborted();
      canvas.width = buffer.width;
      canvas.height = buffer.height;
      canvas.getContext('2d').drawImage(buffer, 0, 0);
      canvas.setAttribute('aria-label', 'Page ' + number + ' of ' + doc.numPages);
    } finally {
      rendering = null;
      release(buffer);
      page?.cleanup();
    }
  }
  return { canvas, pages: doc.numPages, paint };
}

function addPaging({ keys, stage, tools, signal }, pages, turn) {
  const prev = control('arrowLeft', 'Previous page (Page Up)', () => open(current - 1), 'PageUp');
  const next = control('arrowRight', 'Next page (Page Down)', () => open(current + 1), 'PageDown');
  const counter = element('output');
  let current;
  tools.append(prev, counter, next);
  keys.addEventListener('keydown', event => {
    if (!plainKey(event) || !['PageUp', 'PageDown'].includes(event.key)) return;
    event.preventDefault();
    const button = event.key === 'PageUp' ? prev : next;
    if (!button.disabled) button.click();
  }, { signal });

  function settle(number, label = 'Page ' + number + ' / ' + pages) {
    current = number;
    counter.textContent = label;
    prev.disabled = number === 1;
    next.disabled = number === pages;
  }
  // A damaged page leaves the document open, with its other pages in reach.
  async function open(number) {
    if (document.activeElement === prev || document.activeElement === next) stage.focus({ preventScroll: true });
    prev.disabled = next.disabled = true;
    const failed = await turn(number).then(() => false, () => true);
    if (!signal.aborted) settle(number, failed ? 'Page ' + number + ' is unreadable' : undefined);
  }
  settle(1);
}

export async function showPdf(file, view) {
  const { canvas, pages, paint } = await openDocument(file, view.signal);
  await paint(1);
  view.fact(pages === 1 ? '1 page' : pages + ' pages');
  view.stage.replaceChildren(canvas);
  let zoom;
  if (pages > 1) addPaging(view, pages, number => paint(number).then(() => zoom()));
  zoom = addZoom(view, canvas);
}
