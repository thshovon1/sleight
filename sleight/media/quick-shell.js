import { icon } from '../shared/icons.js';
import { loadStyle } from '../shared/styles.js';
import { control, element, plainKey } from './view-dom.js';
import { createViewer } from './viewer.js';

const style = new URL('./preview.css', import.meta.url).href;

function shell() {
  const dialog = element('dialog', 'preview-dialog');
  const header = element('header', 'preview-bar');
  const caption = element('div', 'preview-caption');
  const title = element('bdi');
  const details = element('small');
  caption.setAttribute('aria-live', 'polite');
  caption.setAttribute('aria-atomic', 'true');
  caption.append(title, details);
  const stage = element('div', 'preview-stage');
  stage.tabIndex = 0;
  stage.setAttribute('aria-label', 'File preview');
  const tools = element('footer', 'preview-bar preview-tools');
  const close = control('x', 'Close preview (Esc)', () => dialog.close(), 'Escape');
  close.autofocus = true;
  header.append(icon('eye', 20), caption);
  dialog.append(header, stage, tools);
  // One press closes one layer. A held key must not carry on to the next.
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape' && event.repeat) event.preventDefault();
  });
  return { dialog, header, title, details, stage, tools, close };
}

function navigation(dialog, header, step) {
  const previous = control('chevronLeft', 'Previous file (←)', () => step(-1), 'ArrowLeft');
  const next = control('chevron', 'Next file (→)', () => step(1), 'ArrowRight');
  const counter = element('output');
  const nav = element('nav', 'preview-files');
  nav.setAttribute('aria-label', 'Browse files');
  nav.append(previous, counter, next);
  header.append(nav);
  dialog.addEventListener('keydown', event => {
    if (!plainKey(event) || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    step(event.key === 'ArrowLeft' ? -1 : 1);
  });
  // aria-disabled preserves keyboard focus when arriving at either end.
  return (index, count) => {
    counter.textContent = (index + 1) + ' / ' + count;
    previous.setAttribute('aria-disabled', String(index === 0));
    next.setAttribute('aria-disabled', String(index === count - 1));
  };
}

// Keep one dialog across file changes so the keyboard and focus never pass
// through the underlying picker. Resolves to the file last on screen.
export async function openPreview(items, initial, options = {}) {
  if (!items.length || document.querySelector('.preview-dialog')) return;
  const { dialog, header, title, details, stage, tools, close } = shell();
  const viewer = createViewer({ ...options, stage, tools, keys: dialog, title, details });
  let index = initial;

  function show(position) {
    if (position < 0 || position >= items.length) return;
    index = position;
    dialog.setAttribute('aria-label', 'Preview ' + items[index].name);
    locate?.(index, items.length);
    viewer.show(items[index]);
  }
  const locate = items.length > 1 ? navigation(dialog, header, delta => show(index + delta)) : null;
  header.append(close);

  const done = Promise.withResolvers();
  dialog.addEventListener('close', done.resolve, { once: true });
  globalThis.addEventListener?.('pagehide', done.resolve, { once: true });
  // In the document from the start, so a second request finds it at once.
  document.body.append(dialog);
  try {
    await loadStyle(style);
    dialog.showModal();
    show(index);
    await done.promise;
    return items[index];
  } finally {
    viewer.stop();
    globalThis.removeEventListener?.('pagehide', done.resolve);
    dialog.remove();
  }
}
