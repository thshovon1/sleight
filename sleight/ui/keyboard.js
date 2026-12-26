import { byId } from './elements.js';
import { windowFor } from './window.js';

const navigationKeys = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);
const focusable = 'button, input, select, textarea, a[href], [tabindex]';

function clips() {
  const strip = byId('quick');
  return strip.hidden ? [] : [...strip.querySelectorAll('.quick-choose')];
}

function columnsOf(grid, results) {
  if (grid.classList.contains('rows')) return 1;
  return results?.columns ?? getComputedStyle(grid).gridTemplateColumns.split(' ').length;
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
  // Scrolling far away recycles the focused row. Its place still counts.
  const recycled = target === document.body ? results?.keep() ?? -1 : -1;
  if (!inStrip && recycled < 0 && !target.matches('.pick')) return;
  if (inStrip && key === 'ArrowUp') return byId('query');
  if (inStrip && key === 'ArrowDown') return first() ?? target;
  const picks = inStrip ? clips() : [...grid.querySelectorAll('.pick')];
  const local = picks.indexOf(target);
  if (local < 0 && recycled < 0) return;
  const list = inStrip ? undefined : results;
  const index = recycled < 0 ? local + (list?.start ?? 0) : recycled;
  const count = list?.count ?? picks.length;
  const vertical = key === 'ArrowUp' || key === 'ArrowDown';
  const columns = vertical ? columnsOf(grid, list) : 1;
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

// The result window has already scrolled its row into view. The browser
// would center it, which makes every step near an edge jump.
function moveFocus(node) {
  if (!node.matches('.pick')) node.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  node.focus({ preventScroll: true });
}

function reachable(node) {
  return node.tabIndex >= 0 && !node.disabled && !node.closest('[inert]') && node.getClientRects().length &&
    getComputedStyle(node).visibility === 'visible';
}

function wrapTab(event) {
  const controls = [...byId('panel').querySelectorAll(focusable)];
  const first = controls.find(reachable);
  const last = controls.findLast(reachable);
  if (!first) return;
  const boundary = event.shiftKey ? first : last;
  if (document.activeElement === document.body || document.activeElement === boundary) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

export function bindKeys({ close, attach, reset, dismiss }) {
  const query = byId('query');
  // Remember only an ID. Refreshing the gallery can replace all its buttons.
  let lastClip;

  // Each press undoes one step, whichever view it is in.
  function back() {
    if (dismiss()) return;
    if (query.value || byId('kind').value !== 'all') reset();
    else close();
  }

  function navigate(event) {
    const { key, target } = event;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || target.closest?.('#inspector')) return;
    const next = nextFocus(key, target, lastClip);
    if (!next) return;
    if (key === 'ArrowDown' && target.matches('.quick-choose')) lastClip = target.dataset.item;
    event.preventDefault();
    moveFocus(next);
  }

  document.addEventListener('keydown', event => {
    if (event.isComposing || event.defaultPrevented || document.querySelector('dialog[open]')) return;
    const { key, target, repeat } = event;
    const command = event.ctrlKey || event.metaKey;
    if (key === 'Tab') return wrapTab(event);
    if (key === 'Escape') {
      event.preventDefault();
      if (!repeat) back();
    } else if (key === 'Enter' && repeat) {
      // A held key clicks a button over and over. One press is one choice.
      event.preventDefault();
    } else if (key === 'Enter' && command) {
      event.preventDefault();
      if (!byId('tray').hidden) attach();
    } else if (key === '/' && target !== query && !command) {
      event.preventDefault();
      query.focus();
      query.select();
    } else if (navigationKeys.has(key)) navigate(event);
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
