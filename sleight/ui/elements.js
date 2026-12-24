import { icon } from '../shared/icons.js';

export const byId = id => document.getElementById(id);
export function element(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}
export function button(className, label, action, ...children) {
  const node = element('button', className, ...children);
  node.type = 'button';
  node.title = label;
  node.setAttribute('aria-label', label);
  node.addEventListener('click', action);
  return node;
}
export function tool(symbol, label, action) {
  return button('icon-btn', label, action, icon(symbol, 16));
}

let timeout;
export function notify(text, error = false) {
  const status = byId('status');
  clearTimeout(timeout);
  status.classList.toggle('error', error);
  status.textContent = text;
  if (text) timeout = setTimeout(() => { status.textContent = ''; }, error ? 7000 : 3000);
}
