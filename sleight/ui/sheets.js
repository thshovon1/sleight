import { formatSize } from '../shared/files.js';
import { icon } from '../shared/icons.js';
import { button, element, tool } from './elements.js';

// One native modal owns focus and Escape for the lifetime of each action menu.
function sheet(title) {
  const dialog = element('dialog', 'sheet');
  dialog.setAttribute('aria-label', title);
  const heading = element('h2', '', title);
  heading.title = title;
  const close = tool('x', 'Close', () => dialog.close());
  const body = element('div');
  dialog.append(element('div', 'sheet-head', heading, close), body);
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close();
  });
  document.body.append(dialog);
  function show() {
    const done = new Promise(resolve => dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(dialog.returnValue);
    }, { once: true }));
    dialog.showModal();
    return done;
  }
  return { dialog, body, show };
}

export async function menu(title, details, options) {
  const { dialog, body, show } = sheet(title);
  if (details) body.append(element('p', '', details));
  for (const [id, symbol, label, danger] of options.filter(Boolean)) {
    body.append(button('sheet-option' + (danger ? ' danger' : ''), label,
      () => dialog.close(id), icon(symbol), label));
  }
  return show();
}

export async function confirmAction(title, text, label) {
  const { dialog, body, show } = sheet(title);
  body.append(element('p', '', text),
    button('btn primary', label, () => dialog.close('accept'), label),
    button('btn ghost cancel', 'Cancel', () => dialog.close(), 'Cancel'));
  return (await show()) === 'accept';
}

export async function reviewOrder(selection, update) {
  const { dialog, body, show } = sheet('Selected files');
  const draw = (focus, control) => {
    if (!selection.size) return dialog.close();
    const rows = selection.items.map((item, index) => {
      function change(direction) {
        if (direction === 0) selection.remove(item.id);
        else selection.move(item.id, direction);
        update();
        draw(Math.min(index + direction, selection.size - 1), direction);
      }
      const title = element('bdi', 'order-title', item.name);
      title.title = item.name;
      const up = tool('arrowUp', 'Move earlier', () => change(-1));
      const down = tool('down', 'Move later', () => change(1));
      up.disabled = index === 0;
      down.disabled = index === selection.size - 1;
      return element('div', 'order-row', String(index + 1), title, element('small', '', formatSize(item.size)),
        up, down, tool('x', 'Remove ' + item.name, () => change(0)));
    });
    body.replaceChildren(...rows, button('btn primary', 'Done', () => dialog.close(), 'Done'));
    if (rows[focus]) {
      const buttons = rows[focus].querySelectorAll('button');
      const target = buttons[control === -1 ? 0 : control === 1 ? 1 : 2];
      (target.disabled ? buttons[2] : target).focus();
    }
  };
  draw();
  await show();
}
