import { byId } from './elements.js';
import { windowFor } from './window.js';

const navigationKeys = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);

function clips() {
  const strip = byId('quick');
  return strip.hidden ? [] : [...strip.querySelectorAll('.quick-choose')];
}

function nextFocus(key, target, lastClip) {
  const grid = byId('files');
  const results = windowFor(grid);
  const first = () => results ? results.at(0) : grid.querySelector('.pick');
  if (target === byId('query')) {
    if (key === 'ArrowDown') return clips()[0] ?? first();
    return;
  }
  const inStrip = target.matches('.quick-choose');
  if (!inStrip && !target.matches('.pick')) return;
  if (inStrip && key === 'ArrowUp') return byId('query');
  if (inStrip && key === 'ArrowDown') return first() ?? target;
  const picks = inStrip ? clips() : [...grid.querySelectorAll('.pick')];
  const local = picks.indexOf(target);
  if (local < 0) return;
  const list = inStrip ? undefined : results;
  const index = local + (list?.start ?? 0);
  const count = list?.count ?? picks.length;
  const vertical = key === 'ArrowUp' || key === 'ArrowDown';
  const columns = !vertical || grid.classList.contains('rows') ? 1 :
    getComputedStyle(grid).gridTemplateColumns.split(' ').length;
  if (key === 'ArrowUp' && index < columns) {
    const above = clips();
    return above.find(pick => pick.dataset.item === lastClip) ?? above[0] ?? byId('query');
  }
  const next = {
    ArrowLeft: index - 1, ArrowRight: index + 1,
    ArrowUp: index - columns, ArrowDown: index + columns,
    Home: 0, End: count - 1,
  }[key];
  const destination = Math.min(count - 1, Math.max(0, next));
  return list ? list.at(destination) : picks[destination];
}

function wrapTab(event) {
  const focusable = [...byId('panel').querySelectorAll('button, input, select, [tabindex]')]
    .filter(el => el.tabIndex >= 0 && !el.disabled && el.getClientRects().length);
  const first = focusable[0], last = focusable.at(-1);
  if (!first) return;
  const boundary = event.shiftKey ? first : last;
  if (document.activeElement === document.body || document.activeElement === boundary) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

export function bindKeys({ close, attach, reset }) {
  const query = byId('query');
  // Remember only an ID. Refreshing the gallery can replace all its buttons.
  let lastClip;
  document.addEventListener('keydown', event => {
    if (event.isComposing || event.defaultPrevented || document.querySelector('dialog[open]')) return;
    const { key, target, ctrlKey, metaKey } = event;
    if (key === 'Tab') return wrapTab(event);
    if (key === 'Escape') {
      event.preventDefault();
      if (query.value || byId('kind').value !== 'all') reset();
      else close();
    } else if ((ctrlKey || metaKey) && key === 'Enter') {
      event.preventDefault();
      if (!byId('tray').hidden) attach();
    } else if (key === '/' && target !== query && !ctrlKey && !metaKey) {
      event.preventDefault();
      query.focus();
      query.select();
    } else if (navigationKeys.has(key) && !event.altKey && !ctrlKey && !metaKey && !event.shiftKey) {
      const next = nextFocus(key, target, lastClip);
      if (!next) return;
      if (key === 'ArrowDown' && target.matches('.quick-choose')) lastClip = target.dataset.item;
      event.preventDefault();
      next.focus();
    }
  });
}

// Explicit paste or drop is independent of automatic clipboard reads.
export function bindImports(add) {
  const panel = byId('panel');
  const input = byId('import-files');
  input.addEventListener('change', () => {
    add([...input.files], 'local');
    input.value = '';
  });
  document.addEventListener('paste', event => {
    if (document.querySelector('dialog[open]') || !event.clipboardData?.files.length) return;
    event.preventDefault();
    add([...event.clipboardData.files], 'clipboard');
  });
  document.addEventListener('dragover', event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    if (!document.querySelector('dialog[open]')) panel.classList.add('drag');
  });
  document.addEventListener('dragleave', event => {
    if (!event.relatedTarget) panel.classList.remove('drag');
  });
  document.addEventListener('drop', event => {
    event.preventDefault();
    panel.classList.remove('drag');
    if (document.querySelector('dialog[open]')) return;
    add([...event.dataTransfer.files], 'local');
  });
}
