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

// A blob URL lives exactly as long as the preview that shows it.
export function objectURL(blob, signal) {
  const url = URL.createObjectURL(blob);
  signal.addEventListener('abort', () => URL.revokeObjectURL(url), { once: true });
  return url;
}
