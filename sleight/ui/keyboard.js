import { byId } from './elements.js';

function moveFocus(key, target) {
  const grid = byId('files');
  const picks = [...grid.querySelectorAll('.pick')];
  const index = picks.indexOf(target);
  if (index < 0) return false;
  const columns = grid.classList.contains('rows') ? 1 :
    getComputedStyle(grid).gridTemplateColumns.split(' ').length;
  const next = {
    ArrowLeft: index - 1, ArrowRight: index + 1,
    ArrowUp: index - columns, ArrowDown: index + columns,
    Home: 0, End: picks.length - 1,
  }[key];
  if (!Number.isInteger(next)) return false;
  picks[Math.min(picks.length - 1, Math.max(0, next))].focus();
  return true;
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
    } else if (target === query && key === 'ArrowDown') {
      event.preventDefault();
      document.querySelector('.pick')?.focus();
    } else if (key === '/' && target !== query && !ctrlKey && !metaKey) {
      event.preventDefault();
      query.focus();
      query.select();
    } else if (target.matches('.pick') && moveFocus(key, target)) {
      event.preventDefault();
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
