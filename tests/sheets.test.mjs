// Dialog behaviour that the native element leaves to the page: where focus
// starts and returns, held keys, arrow keys and the order review.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { setImmediate as settle } from 'node:timers/promises';
import { confirmAction, menu, pressOnce, reviewOrder, shortcutSheet } from '../sleight/ui/sheets.js';
import { Selection } from '../sleight/core/selection.js';

class Node extends EventTarget {
  children = [];
  className = '';
  constructor(tag) { super(); this.tag = tag; }
  append(...nodes) {
    for (const node of nodes) if (node instanceof Node) node.parent = this;
    this.children.push(...nodes);
  }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  setAttribute(key, value) { this[key] = value; }
  querySelectorAll(selector) {
    const matches = node => selector.startsWith('.') ? node.className.split(' ').includes(selector.slice(1)) : node.tag === selector;
    return this.children.filter(node => node instanceof Node)
      .flatMap(node => [...(matches(node) ? [node] : []), ...node.querySelectorAll(selector)]);
  }
  get isConnected() { return this === document.body || Boolean(this.parent?.isConnected); }
  get text() { return this.textContent ?? this.children.map(node => node.text ?? node).join(''); }
  remove() {
    this.parent.children = this.parent.children.filter(node => node !== this);
    this.parent = null;
  }
  focus() { document.activeElement = this; }
  click() { assert.ok(!this.disabled); this.dispatchEvent(new Event('click')); }
  key(key, extra = {}) {
    const event = Object.assign(new Event('keydown', {cancelable: true}), {key}, extra);
    this.dispatchEvent(event);
    return event;
  }
  showModal() {
    assert.ok(!this.open);
    this.open = true;
    shown.push(this);
    (this.querySelectorAll('button').find(node => node.autofocus) ?? this.querySelectorAll('button')[0]).focus();
  }
  close(value) {
    this.open = false;
    if (value !== undefined) this.returnValue = value;
    this.dispatchEvent(new Event('close'));
  }
}

let shown;
function page() {
  shown = [];
  const body = new Node('body');
  globalThis.document = {body, activeElement: body,
    createElement: tag => Object.assign(new Node(tag), tag === 'dialog' ? {returnValue: ''} : {}),
    createElementNS: (_, tag) => new Node(tag)};
  const opener = new Node('button');
  body.append(opener);
  opener.focus();
  return {body, opener};
}
const labels = dialog => dialog.querySelectorAll('button').map(node => node.title);

test('a menu starts on its first action, moves with arrows and returns focus to its opener', async () => {
  const {body, opener} = page();
  const choice = menu('report.pdf', '2 MB', [['preview', 'eye', 'Preview'], false, ['pin', 'pin', 'Pin a copy'], ['remove', 'trash', 'Remove', true]]);
  await settle();
  const [dialog] = shown;
  const options = dialog.querySelectorAll('.sheet-option');
  assert.deepEqual(options.map(node => node.title), ['Preview', 'Pin a copy', 'Remove']);
  assert.equal(document.activeElement, options[0]);
  const text = dialog.querySelectorAll('p')[0];
  assert.equal(dialog['aria-describedby'], text.id);
  const press = (key, expected, extra) => {
    dialog.key(key, extra);
    assert.equal(document.activeElement, expected, key);
  };
  press('ArrowDown', options[1]);
  press('End', options[2]);
  press('ArrowDown', options[0]);
  press('ArrowUp', options[2]);
  press('Home', options[0]);
  press('ArrowDown', options[0], {ctrlKey: true});
  dialog.querySelectorAll('button')[0].focus();
  press('ArrowUp', options[2]);
  dialog.querySelectorAll('button')[0].focus();
  press('ArrowDown', options[0]);
  // The browser drops focus to the page when it cannot restore it.
  document.activeElement = body;
  options[1].click();
  assert.equal(await choice, 'pin');
  assert.equal(document.activeElement, opener);
  assert.deepEqual(body.children, [opener]);
});

test('a question starts on Cancel, and a held key can neither accept nor dismiss it', async () => {
  page();
  const answer = confirmAction('Confirm destination', 'Embedded on another site.', 'Attach files');
  await settle();
  const [dialog] = shown;
  assert.equal(document.activeElement.title, 'Cancel');
  assert.deepEqual(labels(dialog), ['Close', 'Attach files', 'Cancel']);
  for (const key of ['Enter', 'Escape']) {
    assert.equal(dialog.key(key, {repeat: true}).defaultPrevented, true, 'held ' + key);
    assert.equal(dialog.key(key).defaultPrevented, false, 'new ' + key);
  }
  assert.equal(dialog.key('ArrowDown', {repeat: true}).defaultPrevented, false);
  document.activeElement.click();
  assert.equal(await answer, false);

  const accepted = confirmAction('Remove?', 'Deletes the copy.', 'Remove copy');
  await settle();
  shown[1].querySelectorAll('button').find(node => node.title === 'Remove copy').click();
  assert.equal(await accepted, true);
});

test('other dialogs can adopt the same held key rule', () => {
  page();
  const dialog = new Node('dialog');
  pressOnce(dialog);
  assert.equal(dialog.key('Enter', {repeat: true}).defaultPrevented, true);
  assert.equal(dialog.key('Tab', {repeat: true}).defaultPrevented, false);
});

test('a repeated request while styles load opens one dialog', async t => {
  const {body} = page();
  const links = [];
  document.head = {append: node => links.push(node)};
  t.after(() => { delete document.head; });
  const first = menu('Sleight', '', [['a', 'check', 'First']]);
  const second = menu('Sleight', '', [['b', 'check', 'Second']]);
  assert.equal(await second, '');
  assert.equal(shown.length, 0);
  assert.equal(links.length, 1);
  assert.match(links[0].href, /\/ui\/sheets\.css$/);
  links[0].dispatchEvent(new Event('load'));
  await settle();
  assert.equal(shown.length, 1);
  assert.equal(body.children.filter(node => node.tag === 'dialog').length, 1);
  shown[0].close('a');
  assert.equal(await first, 'a');
});

test('order review announces every move, keeps focus with the row and closes when empty', async () => {
  page();
  const selection = new Selection(true);
  for (const [index, name] of ['a.pdf', 'b.pdf', 'c.pdf'].entries()) {
    selection.toggle({id: 'local:' + index, name, size: 10, type: 'application/pdf', source: 'local'});
  }
  let updates = 0;
  const done = reviewOrder(selection, () => { updates++; });
  await settle();
  const [dialog] = shown;
  const status = dialog.querySelectorAll('p').find(node => node.role === 'status');
  const named = title => dialog.querySelectorAll('button').filter(node => node.title === title);
  assert.equal(document.activeElement, named('Move later')[0], 'start on the first usable control');
  const row = dialog.querySelectorAll('li')[0];
  assert.equal(named('Move later')[0]['aria-describedby'], row.querySelectorAll('bdi')[0].id);
  named('Move later')[0].click();
  assert.deepEqual(selection.items.map(item => item.name), ['b.pdf', 'a.pdf', 'c.pdf']);
  assert.equal(status.textContent, 'a.pdf, position 2 of 3');
  assert.equal(document.activeElement, named('Move later')[1]);
  named('Move later')[1].click();
  assert.equal(document.activeElement.title, 'Remove a.pdf', 'the last row cannot move later');
  document.activeElement.click();
  assert.equal(status.textContent, 'a.pdf removed');
  assert.equal(document.activeElement.title, 'Remove c.pdf');
  named('Remove c.pdf')[0].click();
  named('Remove b.pdf')[0].click();
  await done;
  assert.equal(selection.size, 0);
  assert.equal(updates, 5);
});

test('the shortcut reference lists keys as text, without buttons that do nothing', async () => {
  page();
  const done = shortcutSheet('Keyboard shortcuts', 'Hold Shift to browse.', [[['Ctrl', 'V'], 'Add another image'], [['Space'], 'Open the preview']]);
  await settle();
  const [dialog] = shown;
  assert.deepEqual(labels(dialog), ['Close']);
  assert.deepEqual(dialog.querySelectorAll('dt').map(node => node.text), ['Add another image', 'Open the preview']);
  assert.deepEqual(dialog.querySelectorAll('kbd').map(node => node.text), ['Ctrl', 'V', 'Space']);
  dialog.close();
  await done;
});

// Contrast is computed from the real tokens, so a palette change that hurts
// legibility fails here instead of in a screenshot.
const css = path => readFileSync(new URL('../sleight/' + path, import.meta.url), 'utf8');
const tokens = Object.fromEntries([...css('shared/base.css').matchAll(/--([\w-]+):\s*(?:light-dark\((#\w+),\s*(#\w+)\)|(#\w+))/g)]
  .map(([, name, light, dark, both]) => [name, [light ?? both, dark ?? both]]));
const channel = value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
function luminance(hex) {
  const full = hex.length === 4 ? [...hex.slice(1)].map(digit => digit + digit).join('') : hex.slice(1);
  const [r, g, b] = [0, 2, 4].map(i => channel(parseInt(full.slice(i, i + 2), 16) / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(a, b) {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

test('text, fields and focus rings keep their contrast in both themes', () => {
  const text = [
    ['text', 'bg'], ['text', 'surface'], ['text', 'raised'], ['text', 'soft'], ['text', 'hover'],
    ['muted', 'bg'], ['muted', 'surface'], ['muted', 'raised'], ['muted', 'hover'], ['muted', 'soft'],
    ['subtle', 'bg'], ['subtle', 'surface'], ['ink', 'bg'], ['ink', 'surface'], ['ink', 'soft'],
    ['danger', 'bg'], ['danger', 'surface'], ['danger', 'raised'], ['success', 'bg'], ['success', 'surface'],
    ['on-primary', 'primary'],
  ];
  const control = tokens.control ? 'control' : 'subtle';
  const shapes = [['accent', 'bg'], ['accent', 'surface'], ['accent', 'raised'], [control, 'bg'], [control, 'surface']];
  for (const [pairs, minimum] of [[text, 4.5], [shapes, 3]]) {
    for (const [front, back] of pairs) {
      for (const [index, theme] of ['light', 'dark'].entries()) {
        const value = ratio(tokens[front][index], tokens[back][index]);
        assert.ok(value >= minimum, `${front} on ${back} in ${theme} is ${value.toFixed(2)}, needs ${minimum}`);
      }
    }
  }
});

test('secondary surfaces use only shared colours and restrained effects', () => {
  const sheets = ['popup.css', 'settings.css', 'media/studio.css',
    ...readdirSync(new URL('../sleight/ui/', import.meta.url)).filter(name => /^(sheets|prepare|workspace|similar)\.css$/.test(name)).map(name => 'ui/' + name)];
  assert.equal(sheets.length, 7);
  for (const path of sheets) {
    const source = css(path).replace(/\/\*.*?\*\//gs, '');
    // The editor's checkerboard is the one pattern with a meaning of its own.
    const plain = source.replace(/repeating-conic-gradient\([^;]+;/, '');
    assert.doesNotMatch(plain, /#[0-9a-f]{3,8}\b|gradient\(|backdrop-filter|\bfilter:|text-shadow/i, path);
    for (const [, duration] of source.matchAll(/(?:transition|animation):[^;}]*?(\.?\d+)s/g)) {
      assert.ok(Number(duration) <= 0.16, path + ' animates for ' + duration + 's');
    }
    assert.doesNotMatch(source, /outline:\s*(?:none|0)\b/, path);
    for (const [, name] of source.matchAll(/var\(--([\w-]+)/g)) assert.ok(tokens[name] || ['control', 'ease', 'radius', 'shadow'].includes(name), path + ' --' + name);
  }
});
