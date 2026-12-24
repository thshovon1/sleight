import test from 'node:test';
import assert from 'node:assert/strict';
import { bindKeys } from '../sleight/ui/keyboard.js';

function fixture(t) {
  let handler;
  const actions = [];
  const control = (item, selector) => ({
    dataset: { item }, matches: s => s === selector,
    focus() { document.activeElement = this; },
  });
  const region = (selector, count) => ({
    buttons: Array.from({ length: count }, (_, i) => control(selector + i, selector)),
    querySelectorAll(s) { return s === selector ? this.buttons : []; },
    querySelector(s) { return this.querySelectorAll(s)[0]; },
    classList: { contains: name => name === 'rows' && files.rows },
  });
  const quick = region('.quick-choose', 3);
  const files = region('.pick', 7);
  const query = control('search');
  query.select = () => actions.push('select');
  const nodes = { quick, files, query, kind: { value: 'all' }, tray: { hidden: false } };
  globalThis.document = {
    getElementById: id => nodes[id],
    querySelector: s => s === 'dialog[open]' && document.dialog,
    addEventListener(name, action) { if (name === 'keydown') handler = action; },
  };
  globalThis.getComputedStyle = () => ({ gridTemplateColumns: '90px 90px 90px' });
  t.after(() => { delete globalThis.document; delete globalThis.getComputedStyle; });
  bindKeys({ reset: () => actions.push('reset'), close: () => actions.push('close'),
    attach: () => actions.push('attach') });
  query.focus();
  function press(key, modifiers = {}) {
    let prevented = false;
    handler({ key, target: document.activeElement, preventDefault() { prevented = true; }, ...modifiers });
    return prevented;
  }
  function move(key, to) {
    assert.equal(press(key), true);
    assert.equal(document.activeElement, to);
  }
  return { quick, files, query, actions, press, move, control };
}

test('arrow keys traverse clipboard images, the grid and search without jumping past edges', t => {
  const { quick, files, query, move, control } = fixture(t);
  const [a, b, c] = quick.buttons;
  move('ArrowDown', a);
  move('ArrowLeft', a);
  move('End', c);
  move('ArrowRight', c);
  move('Home', a);
  move('ArrowRight', b);
  move('ArrowDown', files.buttons[0]);
  move('ArrowDown', files.buttons[3]);
  move('ArrowUp', files.buttons[0]);
  move('ArrowRight', files.buttons[1]);
  // A gallery refresh can insert new clips and replace every button.
  const replacement = control(b.dataset.item, '.quick-choose');
  quick.buttons = [c, a, replacement];
  move('ArrowUp', replacement);
  move('ArrowUp', query);
  move('ArrowDown', c);
});

test('list mode, a hidden strip, and an empty file grid stay navigable', t => {
  const { quick, files, query, move } = fixture(t);
  quick.hidden = true;
  files.rows = true;
  move('ArrowDown', files.buttons[0]);
  move('ArrowDown', files.buttons[1]);
  move('ArrowUp', files.buttons[0]);
  move('ArrowUp', query);
  quick.hidden = false;
  files.buttons = [];
  move('ArrowDown', quick.buttons[0]);
  move('ArrowDown', quick.buttons[0]);
  move('ArrowUp', query);
});

test('picker navigation preserves native controls, modal focus, preview and other shortcuts', t => {
  const { query, actions, move, press, quick, control } = fixture(t);
  assert.equal(press('Home'), false);
  move('ArrowDown', quick.buttons[0]);
  assert.equal(press(' '), false);
  assert.equal(press('Enter'), false);
  assert.equal(press('ArrowLeft', { altKey: true }), false);
  document.dialog = true;
  assert.equal(press('ArrowUp'), false);
  document.dialog = false;
  assert.equal(press('Enter', { ctrlKey: true }), true);
  control('filter').focus();
  assert.equal(press('ArrowDown'), false);
  move('/', query);
  query.value = 'screenshot';
  press('Escape');
  query.value = '';
  press('Escape');
  assert.deepEqual(actions, ['attach', 'select', 'reset', 'close']);
});
