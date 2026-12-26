import { formatSize } from '../shared/files.js';
import { icon } from '../shared/icons.js';
import { loadStyle } from '../shared/styles.js';
import { button, element, tool } from './elements.js';

// Dialogs built in other modules use the same surface. Await it before showing.
export const sheetStyle = () => loadStyle(new URL('./sheets.css', import.meta.url).href);

// The key that opened a dialog, or closed the one above it, can still be held.
// Its repeats must not answer a question or leave a second level.
export function pressOnce(dialog) {
  dialog.addEventListener('keydown', event => {
    if (event.repeat && (event.key === 'Enter' || event.key === 'Escape')) event.preventDefault();
  });
}

let opening = false;
let sequence = 0;

// One native modal owns focus and Escape for the lifetime of each action menu.
function sheet(title, text) {
  const dialog = element('dialog', 'sheet');
  dialog.setAttribute('aria-label', title);
  const heading = element('h2', '', title);
  heading.title = title;
  const close = tool('x', 'Close', () => dialog.close());
  const body = element('div', 'sheet-body');
  if (text) {
    const details = element('p', '', text);
    details.id = 'sheet-text-' + ++sequence;
    dialog.setAttribute('aria-describedby', details.id);
    body.append(details);
  }
  dialog.append(element('div', 'sheet-head', heading, close), body);
  pressOnce(dialog);
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close();
  });

  async function show() {
    // A second request while the styles load is a repeated click.
    if (opening) return '';
    opening = true;
    try { await sheetStyle(); }
    finally { opening = false; }
    const opener = document.activeElement;
    document.body.append(dialog);
    const done = new Promise(resolve => dialog.addEventListener('close', () => {
      dialog.remove();
      // The browser restores focus itself, unless the opener was inert then.
      if (document.activeElement === document.body && opener?.isConnected) opener.focus({preventScroll: true});
      resolve(dialog.returnValue);
    }, { once: true }));
    dialog.showModal();
    return done;
  }
  return { dialog, body, show };
}

const steps = {ArrowUp: -1, ArrowDown: 1};

function moveThrough(dialog, event) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const options = [...dialog.querySelectorAll('.sheet-option')];
  const step = steps[event.key];
  let next = {Home: 0, End: options.length - 1}[event.key];
  if (step) {
    // From the close button, Down starts at the top and Up at the bottom.
    const index = Math.max(options.indexOf(document.activeElement), step < 0 ? 0 : -1);
    next = (index + step + options.length) % options.length;
  }
  if (next === undefined) return;
  event.preventDefault();
  options[next]?.focus();
}

export async function menu(title, details, options) {
  const { dialog, body, show } = sheet(title, details);
  const rows = options.filter(Boolean).map(([id, symbol, label, danger]) =>
    button('sheet-option' + (danger ? ' danger' : ''), label, () => dialog.close(id), icon(symbol), label));
  if (rows.length) rows[0].autofocus = true;
  body.append(...rows);
  dialog.addEventListener('keydown', event => moveThrough(dialog, event));
  return show();
}

// Start on Cancel. Agreeing always takes a deliberate second key or a click.
export async function confirmAction(title, text, label) {
  const { dialog, body, show } = sheet(title, text);
  const cancel = button('btn ghost cancel', 'Cancel', () => dialog.close(), 'Cancel');
  cancel.autofocus = true;
  body.append(button('btn primary', label, () => dialog.close('accept'), label), cancel);
  return (await show()) === 'accept';
}

// Rows are [keys, meaning], for example [['Ctrl', 'V'], 'Add another image'].
export async function shortcutSheet(title, text, rows) {
  const { body, show } = sheet(title, text);
  body.append(element('dl', 'sheet-keys', ...rows.map(([keys, meaning]) => element('div', '',
    element('dt', '', meaning), element('dd', '', ...keys.map(key => element('kbd', '', key)))))));
  await show();
}

export async function reviewOrder(selection, update) {
  const { dialog, body, show } = sheet('Selected files');
  const list = element('ol', 'order-list');
  const status = element('p', 'sr-only');
  status.setAttribute('role', 'status');
  body.append(list, status, button('btn primary', 'Done', () => dialog.close(), 'Done'));

  const draw = (focus, control) => {
    if (!selection.size) return dialog.close();
    const rows = selection.items.map((item, index) => {
      function change(direction) {
        if (direction === 0) selection.remove(item.id);
        else selection.move(item.id, direction);
        update();
        status.textContent = direction === 0 ? item.name + ' removed' :
          item.name + ', position ' + (index + direction + 1) + ' of ' + selection.size;
        draw(Math.min(index + direction, selection.size - 1), direction);
      }
      const title = element('bdi', 'order-title', item.name);
      title.title = item.name;
      title.id = 'order-title-' + index;
      const up = tool('arrowUp', 'Move earlier', () => change(-1));
      const down = tool('down', 'Move later', () => change(1));
      for (const move of [up, down]) move.setAttribute('aria-describedby', title.id);
      up.disabled = index === 0;
      down.disabled = index === selection.size - 1;
      return element('li', 'order-row', element('span', 'order-number', String(index + 1)), title,
        element('small', '', formatSize(item.size)), up, down, tool('x', 'Remove ' + item.name, () => change(0)));
    });
    list.replaceChildren(...rows);
    const controls = [...(rows[focus ?? 0]?.querySelectorAll('button') ?? [])];
    if (focus === undefined) {
      const first = controls.find(node => !node.disabled);
      if (first) first.autofocus = true;
      return;
    }
    const target = controls[control === -1 ? 0 : control === 1 ? 1 : 2];
    (target.disabled ? controls[2] : target).focus();
  };
  draw();
  await show();
}
