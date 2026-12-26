import test from 'node:test';
import assert from 'node:assert/strict';
import { bindKeys } from '../sleight/ui/keyboard.js';
import { ResultWindow } from '../sleight/ui/window.js';

function fixture(t, { pane = false } = {}) {
  let handler;
  const actions = [];
  const control = (item, selector, { inside, ...state } = {}) => ({
    dataset: { item }, matches: s => s === selector,
    focus() { document.activeElement = this; },
    closest: s => s === inside ? {} : null,
    tabIndex: 0, visibility: 'visible', getClientRects: () => [{}], ...state,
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
  const panel = { controls: [], querySelectorAll() { return this.controls; } };
  const nodes = { quick, files, query, panel, kind: { value: 'all' }, tray: { hidden: false } };
  globalThis.document = {
    body: control('body'),
    getElementById: id => nodes[id],
    querySelector: s => s === 'dialog[open]' && document.dialog,
    addEventListener(name, action) { if (name === 'keydown') handler = action; },
  };
  globalThis.getComputedStyle = node => ({ gridTemplateColumns: '90px 90px 90px', visibility: node.visibility });
  t.after(() => { delete globalThis.document; delete globalThis.getComputedStyle; });
  const preview = { open: pane };
  bindKeys({ reset: () => actions.push('reset'), close: () => actions.push('close'),
    attach: () => actions.push('attach'),
    dismiss() {
      if (!preview.open) return false;
      preview.open = false;
      actions.push('dismiss');
      return true;
    } });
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
  return { quick, files, query, nodes, actions, press, move, control };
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

test('each Escape undoes one step: dialog, preview, filters, then the picker', t => {
  const { query, nodes, actions, press } = fixture(t, { pane: true });
  query.value = 'report';
  nodes.kind.value = 'pdf';
  document.dialog = true;
  assert.equal(press('Escape'), false, 'the dialog handles its own Escape');
  document.dialog = false;
  assert.equal(press('Escape'), true);
  assert.equal(press('Escape', { repeat: true }), true);
  assert.equal(press('Escape', { repeat: true }), true);
  assert.deepEqual(actions, ['dismiss'], 'one long press is one step');
  press('Escape');
  query.value = '';
  press('Escape');
  nodes.kind.value = 'all';
  press('Escape', { isComposing: true });
  press('Escape', { defaultPrevented: true });
  assert.deepEqual(actions, ['dismiss', 'reset', 'reset']);
  press('Escape');
  assert.deepEqual(actions, ['dismiss', 'reset', 'reset', 'close']);
});

test('a held Enter acts once', t => {
  const { quick, nodes, actions, move, press } = fixture(t);
  move('ArrowDown', quick.buttons[0]);
  assert.equal(press('Enter'), false, 'the first press reaches the button');
  assert.equal(press('Enter', { repeat: true }), true);
  press('Enter', { ctrlKey: true });
  press('Enter', { ctrlKey: true, repeat: true });
  assert.deepEqual(actions, ['attach']);
  nodes.tray.hidden = true;
  press('Enter', { metaKey: true });
  assert.deepEqual(actions, ['attach']);
});

test('keys inside the preview leave the list alone, except the global shortcuts', t => {
  const { query, actions, control, press, move } = fixture(t, { pane: true });
  const stage = control('stage', '.preview-stage', { inside: '#inspector' });
  stage.focus();
  for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']) {
    assert.equal(press(key), false, key);
    assert.equal(document.activeElement, stage);
  }
  press('Enter', { ctrlKey: true });
  move('/', query);
  stage.focus();
  press('Escape');
  assert.deepEqual(actions, ['attach', 'select', 'dismiss']);
});

test('Tab wraps around the panel and the pane, past everything that cannot be reached', t => {
  const { nodes, control, press } = fixture(t);
  const [close, pick, action] = ['close', 'pick', 'action'].map(name => control(name));
  nodes.panel.controls = [
    control('covered', '', { inside: '[inert]' }), control('disabled', '', { disabled: true }), close, pick, action,
    control('invisible', '', { visibility: 'hidden' }), control('collapsed', '', { getClientRects: () => [] }),
    control('skipped', '', { tabIndex: -1 }),
  ];
  action.focus();
  assert.equal(press('Tab'), true);
  assert.equal(document.activeElement, close);
  assert.equal(press('Tab', { shiftKey: true }), true);
  assert.equal(document.activeElement, action);
  pick.focus();
  assert.equal(press('Tab'), false, 'the browser moves focus in between');
  document.body.focus();
  press('Tab');
  assert.equal(document.activeElement, close);
  nodes.panel.controls = [];
  assert.equal(press('Tab'), false);
});

test('arrows continue from a focused row that scrolled out of the document', t => {
  const { files, press, move } = fixture(t);
  files.replaceChildren = () => {};
  const viewport = new EventTarget();
  let last = 4;
  const results = new ResultWindow(viewport, files, {}, { paint() {}, keep: () => last, above: [] });
  t.after(() => { globalThis.cancelAnimationFrame = () => {}; results.destroy(); });
  results.update(7);
  document.body.focus();
  move('ArrowRight', files.buttons[5]);
  document.body.focus();
  move('ArrowUp', files.buttons[1]);
  last = -1;
  document.body.focus();
  assert.equal(press('ArrowDown'), false);
  assert.equal(document.activeElement, document.body);
});
