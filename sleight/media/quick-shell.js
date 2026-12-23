import { fileType, formatSize } from '../shared/files.js';
import { icon } from '../shared/icons.js';

export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function control(symbol, label, action, shortcut) {
  const button = element('button', 'icon-btn');
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  if (shortcut) button.setAttribute('aria-keyshortcuts', shortcut);
  button.append(icon(symbol));
  button.addEventListener('click', action);
  return button;
}

export function plainKey(event) {
  return !event.defaultPrevented && !event.isComposing && !event.altKey && !event.ctrlKey &&
    !event.metaKey && (!event.shiftKey || event.key === '+') &&
    !event.target?.closest?.('video, audio, input, textarea, select');
}

// Keep one dialog across file changes so the keyboard and focus never pass
// through the underlying picker. Each file owns an independent abort signal.
export async function openPreview(items, initial, render) {
  if (!items.length || document.querySelector('.preview-dialog')) return;
  const dialog = element('dialog', 'preview-dialog');
  const header = element('header', 'preview-bar');
  const caption = element('div', 'preview-caption');
  const title = element('bdi');
  const details = element('small');
  caption.setAttribute('aria-live', 'polite');
  caption.setAttribute('aria-atomic', 'true');
  caption.append(title, details);
  const close = control('x', 'Close preview (Esc)', () => dialog.close(), 'Escape');
  close.autofocus = true;
  header.append(icon('eye', 20), caption);

  const stage = element('div', 'preview-stage');
  stage.tabIndex = 0;
  stage.setAttribute('aria-label', 'File preview');
  const tools = element('footer', 'preview-bar preview-tools');
  const zoom = { index: 0 };
  let current;
  let index = initial;
  const previous = control('chevronLeft', 'Previous file (←)', () => show(index - 1), 'ArrowLeft');
  const next = control('chevron', 'Next file (→)', () => show(index + 1), 'ArrowRight');
  const counter = element('output');
  if (items.length > 1) {
    const nav = element('nav', 'preview-files');
    nav.setAttribute('aria-label', 'Browse files');
    nav.append(previous, counter, next);
    header.append(nav);
    dialog.addEventListener('keydown', event => {
      if (!plainKey(event) || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      show(index + (event.key === 'ArrowLeft' ? -1 : 1));
    });
  }
  header.append(close);
  dialog.append(header, stage, tools);

  function show(position) {
    if (position < 0 || position >= items.length) return;
    current?.abort();
    current = new AbortController();
    const { signal } = current;
    index = position;
    const item = items[index];
    title.textContent = title.title = item.name;
    details.textContent = formatSize(item.size) + ' · ' + (fileType(item.name, item.type) || 'File');
    dialog.setAttribute('aria-label', 'Preview ' + item.name);
    counter.textContent = (index + 1) + ' / ' + items.length;
    // aria-disabled preserves keyboard focus when arriving at either end.
    previous.setAttribute('aria-disabled', String(index === 0));
    next.setAttribute('aria-disabled', String(index === items.length - 1));
    if (tools.contains?.(document.activeElement)) stage.focus({ preventScroll: true });
    stage.scrollLeft = stage.scrollTop = 0;

    function message(text) {
      if (signal.aborted) return;
      const status = element('p', 'preview-message', text);
      status.setAttribute('role', 'status');
      stage.replaceChildren(status);
      tools.replaceChildren();
    }
    message('Loading preview…');
    render(item, { dialog, stage, tools, details, message, signal, zoom }).catch(error => {
      if (error?.name === 'PasswordException') message('This PDF is password protected.');
      else if (error?.name === 'NotAllowedError') message('Access was denied. Choose the file again with Browse PC.');
      else message('This file could not be previewed.');
    });
  }

  const done = Promise.withResolvers();
  dialog.addEventListener('close', done.resolve, { once: true });
  globalThis.addEventListener?.('pagehide', done.resolve, { once: true });
  document.body.append(dialog);
  try {
    dialog.showModal();
    show(initial);
    await done.promise;
  } finally {
    current?.abort();
    globalThis.removeEventListener?.('pagehide', done.resolve);
    dialog.remove();
  }
}
