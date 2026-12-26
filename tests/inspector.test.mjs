// The preview pane against the real catalog, selection and decoders. The DOM
// is a small stand-in, so layout, painting and native focus are browser tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setImmediate as settle } from 'node:timers/promises';
import { lockedPdf } from '../bench/files.mjs';
import { Catalog } from '../sleight/core/catalog.js';
import { Selection } from '../sleight/core/selection.js';
import { failure } from '../sleight/media/view-file.js';
import { Inspector } from '../sleight/ui/inspector.js';

const live = { observers: new Set(), urls: new Set(), media: new Set() };

class Node extends EventTarget {
  children = [];
  style = {};
  dataset = {};
  clientWidth = 324;
  clientHeight = 324;
  scrollWidth = 324;
  scrollHeight = 324;
  classes = new Set();
  classList = {
    add: name => this.classes.add(name),
    toggle: (name, on) => on ? this.classes.add(name) : this.classes.delete(name),
  };
  constructor(tag) { super(); this.tag = tag; }
  adopt(nodes) { for (const node of nodes) if (node instanceof Node) node.parentElement = this; }
  setAttribute(key, value) { this[key] = value; }
  removeAttribute(key) { delete this[key]; }
  append(...nodes) { this.adopt(nodes); this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  contains(node) { return node === this || this.children.some(child => child.contains?.(node)); }
  closest(selector) {
    if (selector.split(', ').includes(this.tag)) return this;
    return this.parentElement?.closest(selector) ?? null;
  }
  querySelector(selector) {
    const tags = selector.split(', ');
    for (const child of this.children) {
      if (!(child instanceof Node)) continue;
      const found = tags.includes(child.tag) || child.className === selector.slice(1) ? child : child.querySelector(selector);
      if (found) return found;
    }
    return null;
  }
  focus() { document.activeElement = this; }
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
  showModal() { this.open = true; }
  close() { this.dispatchEvent(new Event('close')); }
  remove() { this.parentElement.children = this.parentElement.children.filter(node => node !== this); }
  pause() { this.paused = true; }
  load() { live.media.delete(this); }
  async decode() {}
  set src(url) {
    this.url = url;
    if (this.tag === 'video') live.media.add(this);
    if (this.tag !== 'img') return;
    const good = !this.alt?.startsWith('broken');
    if (good) Object.assign(this, { naturalWidth: 800, naturalHeight: 600 });
    queueMicrotask(() => this.dispatchEvent(new Event(good ? 'load' : 'error')));
  }
}

const field = { accept: '', multiple: true };
const file = (name, body = name) => new File([body], name, { lastModified: 1 });

async function fixture(t, { names = ['a.txt', 'b.txt', 'c.txt'], accept = field, mode = 'split', patch = () => ({}) } = {}) {
  const body = new Node('body');
  const frame = new Node('div');
  const [results, fresh, root, query] = ['div', 'button', 'aside', 'input'].map(tag => new Node(tag));
  frame.append(results, fresh, root);
  body.append(query, frame);
  const make = tag => new Node(tag);
  globalThis.document = {
    body, activeElement: body, createElement: make, createElementNS: (_ns, tag) => make(tag),
    getElementById: id => ({ query, panel: frame })[id] ?? new Node('p'),
    querySelector: selector => body.querySelector(selector),
  };
  globalThis.ResizeObserver = class {
    observe() { live.observers.add(this); }
    disconnect() { live.observers.delete(this); }
  };
  t.mock.method(URL, 'createObjectURL', () => {
    const url = 'blob:' + Math.random();
    live.urls.add(url);
    return url;
  });
  t.mock.method(URL, 'revokeObjectURL', url => live.urls.delete(url));
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const catalog = new Catalog(accept);
  const reads = [];
  const items = names.map((name, i) => ({
    id: 'download:' + i, source: 'download', name, type: '', size: 10, time: 1000 - i,
    async load({ maxBytes, signal }) {
      reads.push({ name, maxBytes, signal });
      return file(name);
    },
    ...patch(name, i),
  }));
  catalog.set('download', items);
  const selection = new Selection(accept.multiple);
  const tiles = new Map(items.map(item => [item.id, new Node('button')]));
  results.append(...tiles.values());
  const calls = { priority: [], revealed: [], toggled: [], current: [] };
  const app = {
    catalog, selection, session: { field: accept }, query: '',
    gallery: {
      get visibleItems() { return catalog.itemsForSource('recent', app.query); },
      thumbnail: item => app.thumbs?.(item) ?? null,
      setCurrent: item => calls.current.push(item?.id ?? null),
      prioritize: on => calls.priority.push(on),
      reveal(id, { focus } = {}) {
        if (!this.visibleItems.some(item => item.id === id)) return false;
        calls.revealed.push(id);
        if (focus) tiles.get(id).focus();
        return true;
      },
    },
    pane: { mode: null, toggle(on) { app.arrange(on ? mode : null); } },
    arrange(next) {
      if (next === app.pane.mode) return;
      app.pane.mode = next;
      app.inspector.arranged(next);
    },
    toggleInspected(item) {
      calls.toggled.push(item);
      if (item.locked) return;
      selection.toggle(catalog.choice(item));
      app.inspector.sync();
    },
    async fullSize(show) { app.inspector.pause(); return show(); },
    browse() { calls.browsed = true; },
  };
  const inspector = app.inspector = new Inspector(root, app);
  t.after(() => {
    inspector.destroy();
    delete globalThis.document;
    delete globalThis.ResizeObserver;
  });
  const { view } = inspector;
  async function tick(ms = 0) {
    t.mock.timers.tick(ms);
    await settle();
    await settle();
  }
  function key(name, { target = view.stage, ...extra } = {}) {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key: name, ...extra });
    Object.defineProperty(event, 'target', { value: target });
    root.dispatchEvent(event);
    return event.defaultPrevented;
  }
  const shown = () => view.stage.children[0]?.textContent;
  return { app, inspector, view, items, tiles, reads, calls, root, results, fresh, query, tick, key, shown };
}

test('opening reads one file at once, leaves focus on its tile and reports its place', async t => {
  const f = await fixture(t);
  const tile = f.tiles.get('download:1');
  tile.focus();
  f.inspector.open(f.items[1]);
  assert.equal(f.view.title.textContent, 'b.txt');
  assert.match(f.view.details.textContent, /^TXT · 10 B · /);
  assert.equal(f.view.stage['aria-busy'], 'true');
  await f.tick();
  assert.equal(f.shown(), 'b.txt');
  assert.equal(f.view.stage['aria-busy'], 'false');
  assert.deepEqual(f.reads.map(read => read.name), ['b.txt']);
  assert.equal(f.reads[0].maxBytes, 32 * 1024 ** 2);
  assert.equal(document.activeElement, tile);
  assert.equal(f.view.counter.textContent, '2 / 3');
  assert.equal(f.app.pane.mode, 'split');
  assert.equal(f.view.back.hidden, true);
  assert.equal(f.results.inert, false);
  await f.tick(350);
  assert.equal(f.view.status.textContent, 'b.txt, 2 of 3');
  assert.deepEqual(f.calls.priority, [true, false]);
  assert.equal(f.app.selection.size, 0, 'a preview is not a choice');
});

test('passing 100 files with the keyboard reads only the one it settles on', async t => {
  const names = Array.from({ length: 100 }, (_, i) => ['photo.png', 'report.pdf', 'clip.mp4', 'archive.zip', 'note.txt'][i % 5].replace('.', i + '.'));
  const f = await fixture(t, { names });
  f.app.thumbs = item => item.name.endsWith('.png') ? new Blob(['thumb']) : null;
  f.inspector.open(f.items[99]);
  await f.tick();
  f.reads.length = 0;
  for (const item of f.items) {
    f.inspector.follow(item);
    assert.equal(f.view.title.textContent, item.name, 'the name never lags behind the focus');
    if (item.name.endsWith('.png')) assert.equal(f.view.stage.children[0].className, 'preview-thumb');
    await f.tick(30);
  }
  assert.deepEqual(f.reads, []);
  await f.tick(90);
  assert.deepEqual(f.reads.map(read => read.name), ['note99.txt']);
  assert.equal(f.shown(), 'note99.txt');
  assert.equal(live.urls.size, 0, 'every skipped thumbnail released its URL');
  assert.equal(f.calls.priority.at(-1), false);
});

test('late reads, decodes and errors never paint over a newer file', async t => {
  const pending = new Map();
  const names = ['slow.txt', 'slow.png', 'fails.txt', 'last.txt'];
  const f = await fixture(t, { names, patch: name => name === 'last.txt' ? {} : {
    load: () => { const work = Promise.withResolvers(); pending.set(name, work); return work.promise; },
  } });
  for (const item of f.items) {
    f.inspector.follow(item);
    f.inspector.open(item);
  }
  await f.tick(90);
  assert.equal(f.shown(), 'last.txt');
  const details = f.view.details.textContent;
  pending.get('slow.txt').resolve(file('slow.txt'));
  pending.get('slow.png').resolve(file('slow.png'));
  pending.get('fails.txt').reject(new Error('C:\\private\\fails.txt'));
  await f.tick(500);
  assert.equal(f.shown(), 'last.txt');
  assert.equal(f.view.details.textContent, details);
  assert.equal(f.view.tools.children.length, 0);
  assert.equal(live.urls.size, 0);
});

test('choosing in the pane changes only the selection and never reloads the file', async t => {
  const f = await fixture(t, { names: ['one.png', 'two.png'] });
  f.inspector.open(f.items[0]);
  await f.tick();
  const [image] = f.view.stage.children;
  f.view.tools.children[2].click();
  assert.equal(image.style.width, '450px');
  assert.equal(f.view.action.textContent, 'Add to selection');
  f.view.action.click();
  assert.equal(f.view.action.textContent, 'Remove from selection');
  assert.ok(f.view.action.classes.has('chosen'));
  assert.deepEqual(f.app.selection.items.map(item => item.id), ['download:0']);
  f.app.selection.toggle(f.items[1]);
  f.inspector.sync();
  assert.equal(f.view.action.textContent, 'Remove from selection');
  f.view.action.click();
  assert.equal(f.view.action.textContent, 'Add to selection');
  assert.deepEqual(f.app.selection.items.map(item => item.id), ['download:1']);
  await f.tick(200);
  assert.equal(f.reads.length, 1);
  assert.equal(f.view.stage.children[0], image);
  assert.equal(image.style.width, '450px');
});

test('labels name the outcome for single, unaccepted and locked files', async t => {
  const f = await fixture(t, { names: ['a.png', 'b.webp', 'c.png'], accept: { accept: '.png', multiple: false },
    patch: name => ({ locked: name === 'c.png' }) });
  const label = item => { f.inspector.open(item); return f.view.action.textContent; };
  assert.equal(label(f.items[0]), 'Select');
  f.view.action.click();
  assert.equal(f.view.action.textContent, 'Clear selection');
  assert.equal(label(f.items[1]), 'Convert');
  assert.equal(label(f.items[2]), 'Enable access');
});

test('a search that hides the inspected file does not change what Add means', async t => {
  const f = await fixture(t);
  f.inspector.open(f.items[1]);
  await f.tick();
  f.app.query = 'c.txt';
  f.inspector.sync();
  assert.deepEqual(f.app.gallery.visibleItems.map(item => item.name), ['c.txt']);
  assert.equal(f.inspector.item, f.items[1]);
  assert.equal(f.view.title.textContent, 'b.txt');
  assert.equal(f.view.counter.hidden, true);
  f.view.action.click();
  assert.deepEqual(f.calls.toggled, [f.items[1]]);
  assert.deepEqual(f.app.selection.items, [f.items[1]]);
  await f.tick(500);
  assert.equal(f.reads.length, 1);
  assert.equal(f.shown(), 'b.txt');
});

test('stepping from a hidden file continues at its old position and stops at both ends', async t => {
  const names = ['a-keep.txt', 'b.txt', 'c-keep.txt', 'd-keep.txt'];
  const f = await fixture(t, { names });
  const hide = async (item, query) => {
    f.app.query = '';
    f.inspector.open(item);
    f.app.query = query;
    f.inspector.sync();
  };
  await hide(f.items[1], 'keep');
  f.inspector.step(1);
  assert.equal(f.inspector.item.name, 'c-keep.txt');
  assert.equal(f.view.counter.textContent, '2 / 3');
  await hide(f.items[1], 'keep');
  f.inspector.step(-1);
  assert.equal(f.inspector.item.name, 'a-keep.txt');
  assert.equal(f.view.previous['aria-disabled'], 'true');
  f.view.previous.click();
  assert.equal(f.inspector.item.name, 'a-keep.txt');
  f.inspector.open(f.items[3]);
  assert.equal(f.view.next['aria-disabled'], 'true');
  f.view.next.click();
  assert.equal(f.inspector.item.name, 'd-keep.txt');
  await hide(f.items[1], 'nothing matches');
  assert.equal(f.view.previous['aria-disabled'], 'true');
  assert.equal(f.view.next['aria-disabled'], 'true');
  f.inspector.step(1);
  assert.equal(f.inspector.item.name, 'b.txt');
});

test('a refreshed listing keeps the open view, a new revision loads again', async t => {
  const f = await fixture(t, { names: ['one.png', 'two.png'] });
  f.inspector.open(f.items[0]);
  await f.tick();
  const [image] = f.view.stage.children;
  f.view.tools.children[2].click();
  const copies = f.items.map(item => ({ ...item }));
  f.app.catalog.set('download', copies);
  f.inspector.sync();
  await f.tick(500);
  assert.equal(f.inspector.item, copies[0], 'the newest object carries the current file grant');
  assert.equal(f.view.stage.children[0], image);
  assert.equal(image.style.width, '450px');
  assert.equal(f.reads.length, 1);
  f.app.catalog.set('download', [{ ...copies[0], size: 11 }, copies[1]]);
  f.inspector.sync();
  await f.tick(90);
  assert.equal(f.reads.length, 2);
  assert.notEqual(f.view.stage.children[0], image);
  assert.equal(f.view.title.textContent, 'one.png');
});

test('a chosen file that newer ones push out of its source stays open and can still be removed', async t => {
  const f = await fixture(t);
  f.inspector.open(f.items[1]);
  f.app.selection.toggle(f.items[1]);
  f.app.catalog.set('download', [f.items[0], f.items[2]]);
  f.inspector.sync();
  assert.equal(f.view.action.disabled, false);
  assert.equal(f.view.action.textContent, 'Remove from selection');
  f.app.selection.remove(f.items[1].id);
  f.inspector.sync();
  assert.equal(f.shown(), 'This file is no longer available.');
});

test('a file that leaves its source ends the preview without moving to a neighbour', async t => {
  const started = Promise.withResolvers();
  const f = await fixture(t, { patch: name => name === 'b.txt' ? {
    load: ({ signal }) => { started.resolve(signal); return new Promise(() => {}); },
  } : {} });
  f.inspector.open(f.items[1]);
  const signal = await started.promise;
  f.view.action.focus();
  f.app.catalog.set('download', [f.items[0], f.items[2]]);
  f.inspector.sync();
  f.inspector.sync();
  assert.equal(signal.aborted, true);
  assert.equal(f.shown(), 'This file is no longer available.');
  assert.equal(f.view.title.textContent, 'b.txt');
  assert.equal(f.view.action.disabled, true);
  assert.equal(f.view.expand.disabled, true);
  assert.equal(document.activeElement, f.view.stage);
  f.view.action.click();
  assert.deepEqual(f.calls.toggled, []);
  assert.equal(f.inspector.active, true);
  await f.tick(350);
  assert.equal(f.view.status.textContent, 'b.txt, This file is no longer available.');
  f.inspector.step(1);
  assert.equal(f.inspector.item.name, 'c.txt');
  assert.equal(f.view.action.disabled, false);
});

test('one pane takes the focus, covers the results and gives both back', async t => {
  const f = await fixture(t, { mode: 'single' });
  const tile = f.tiles.get('download:1');
  tile.focus();
  f.inspector.open(f.items[1]);
  await f.tick();
  assert.equal(document.activeElement, f.view.back);
  assert.equal(f.view.back.hidden, false);
  assert.equal(f.view.exit.hidden, true);
  assert.equal(f.results.inert, true);
  assert.equal(f.fresh.inert, true);
  assert.equal(f.root.inert, undefined);
  f.inspector.step(1);
  f.view.back.click();
  assert.equal(document.activeElement, f.tiles.get('download:2'), 'focus returns to the file last inspected');
  assert.equal(f.results.inert, false);
  assert.equal(f.fresh.inert, false);
  assert.equal(f.inspector.active, false);
  // The inspected file is no longer listed, so there is no tile to return to.
  f.inspector.open(f.items[0]);
  await f.tick();
  f.app.query = 'c.txt';
  f.inspector.sync();
  f.inspector.close();
  assert.equal(document.activeElement, f.query);
});

test('a resize between the layouts moves only focus that would be lost', async t => {
  const f = await fixture(t);
  const tile = f.tiles.get('download:0');
  tile.focus();
  f.inspector.open(f.items[0]);
  await f.tick();
  f.app.arrange('single');
  assert.equal(document.activeElement, f.view.back);
  f.app.arrange('split');
  assert.equal(document.activeElement, tile);
  assert.equal(f.results.inert, false);
  f.query.focus();
  f.app.arrange('single');
  assert.equal(document.activeElement, f.query, 'a search in progress keeps its caret');
  assert.equal(f.results.inert, true);
  f.app.arrange('split');
  assert.equal(document.activeElement, f.query);
  f.inspector.close();
  assert.equal(document.activeElement, f.query);
});

test('keys in the pane browse files, scroll what overflows and ignore a held press', async t => {
  const f = await fixture(t);
  f.inspector.open(f.items[0]);
  await f.tick();
  const { stage, next } = f.view;
  assert.equal(f.key('ArrowDown'), true);
  assert.equal(f.inspector.item.name, 'b.txt');
  assert.equal(f.key('ArrowLeft'), true);
  assert.equal(f.inspector.item.name, 'a.txt');
  stage.scrollHeight = 900;
  assert.equal(f.key('ArrowDown'), false, 'a long text scrolls');
  assert.equal(f.key('ArrowRight'), true);
  assert.equal(f.key('ArrowDown', { target: next }), true, 'a button has nothing to scroll');
  assert.equal(f.inspector.item.name, 'c.txt');
  stage.scrollHeight = 324;
  const video = new Node('video');
  assert.equal(f.key('ArrowLeft', { target: video }), false);
  assert.equal(f.key(' ', { target: video }), false);
  assert.equal(f.key('ArrowUp', { ctrlKey: true }), false);
  assert.equal(f.key(' ', { target: next }), false, 'Space still presses a button');
  for (const held of [' ', 'Enter']) assert.equal(f.key(held, { target: next, repeat: true }), true);
  assert.equal(f.key(' ', { repeat: true }), true);
  assert.equal(f.inspector.active, true);
  assert.equal(f.key(' '), true);
  assert.equal(f.inspector.active, false);
});

test('each unavailable file gives its reason, a way on, and no needless read', async t => {
  const cases = {
    'locked.png': [/access is off/, { locked: true }, null],
    'archive.zip': [/unavailable for this file type/, {}, null],
    'huge.pdf': [/limited to 32 MB/, { size: 33 * 1024 ** 2 }, null],
    'moved.txt': [/could not be read/, { load: async () => { throw new Error('C:\\private'); } }, 'Browse PC'],
    'denied.txt': [/Access was denied/, { load: async () => { throw new DOMException('', 'NotAllowedError'); } }, 'Browse PC'],
    'swapped.txt': [/file changed/, { load: async () => file('swapped.zip') }, 'Browse PC'],
    'broken.png': [/damaged/, {}, null],
  };
  const f = await fixture(t, { names: Object.keys(cases), patch: name => cases[name][1] });
  for (const item of f.items) {
    const [text, , action] = cases[item.name];
    f.inspector.open(item);
    await f.tick();
    await f.tick(350);
    const [message] = f.view.stage.children;
    assert.match(message.textContent, text, item.name);
    assert.doesNotMatch(message.textContent, /private/);
    assert.equal(message.role, undefined, 'the pane announces once, through its own status line');
    assert.match(f.view.status.textContent, text);
    assert.equal(message.children[0]?.textContent ?? null, action);
  }
  assert.deepEqual(f.reads.map(read => read.name), ['broken.png']);
  assert.equal(failure({ name: 'a.pdf' }, { name: 'PasswordException' })[1], 'This PDF is password protected.');
  f.inspector.open(f.items[3]);
  await f.tick();
  f.view.stage.children[0].children[0].click();
  assert.equal(f.calls.browsed, true);
});

test('focus passing a network file never contacts its computer', async t => {
  const f = await fixture(t, { patch: name => ({ networkShare: name === 'b.txt' }) });
  f.inspector.open(f.items[0]);
  await f.tick();
  f.inspector.step(1);
  await f.tick(500);
  assert.match(f.shown(), /another computer/);
  assert.deepEqual(f.reads.map(read => read.name), ['a.txt']);
  const [load] = f.view.stage.children[0].children;
  load.focus();
  load.click();
  assert.equal(document.activeElement, f.view.stage, 'the pressed button is gone, the keyboard is not');
  await f.tick();
  assert.equal(f.shown(), 'b.txt');
});

test('a file that nobody named is shown without contacting its computer', async t => {
  const f = await fixture(t, { patch: () => ({ networkShare: true }) });
  f.inspector.open(f.items[0], { remote: false });
  await f.tick(500);
  assert.match(f.shown(), /another computer/);
  assert.deepEqual(f.reads, []);
  f.inspector.open(f.items[1]);
  await f.tick();
  assert.deepEqual(f.reads.map(read => read.name), ['b.txt']);
});

test('dialogs pause playback in place, repeated use and teardown leave nothing behind', async t => {
  const f = await fixture(t, { names: ['clip.mp4', 'one.png', 'note.txt'] });
  f.app.thumbs = () => new Blob(['thumb']);
  f.inspector.open(f.items[0]);
  await f.tick();
  const [video] = f.view.stage.children;
  assert.equal(video.autoplay, undefined);
  assert.ok(live.urls.has(video.poster));
  f.inspector.pause();
  assert.equal(video.paused, true);
  assert.equal(f.view.stage.children[0], video);
  for (let i = 0; i < 50; i++) {
    f.inspector.open(f.items[i % 3]);
    await f.tick();
    assert.ok(live.observers.size <= 1);
    assert.ok(live.media.size <= 1);
    f.inspector.follow(f.items[(i + 1) % 3]);
    f.inspector.close();
    assert.equal(live.observers.size, 0);
    assert.equal(live.media.size, 0);
    assert.equal(live.urls.size, 0);
    assert.equal(f.view.stage.children.length, 0);
    assert.equal(f.calls.priority.at(-1), false);
    assert.equal(f.calls.current.at(-1), null);
  }
  const count = f.reads.length;
  f.inspector.open(f.items[1]);
  f.inspector.destroy();
  await f.tick(1000);
  assert.equal(f.reads.length, count + 1);
  assert.ok(f.reads.every(read => read.signal.aborted));
  assert.equal(live.urls.size, 0);
  assert.equal(live.observers.size, 0);
  assert.equal(f.root.children.length, 0);
  assert.equal(f.key('ArrowDown'), false);
});

test('the full preview is the only decoded copy, and the pane continues where it ended', async t => {
  const f = await fixture(t, { names: ['one.png', 'two.png'] });
  f.inspector.open(f.items[0]);
  await f.tick();
  f.view.expand.click();
  await t.waitFor(() => assert.ok(document.querySelector('.preview-dialog')?.open));
  await f.tick();
  const dialog = document.querySelector('.preview-dialog');
  assert.equal(f.view.stage.children.length, 0);
  assert.equal(live.observers.size, 1);
  f.inspector.sync();
  assert.equal(f.reads.length, 2);
  dialog.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: 'ArrowRight' }));
  await f.tick();
  dialog.close();
  await f.tick();
  assert.equal(document.querySelector('.preview-dialog'), null);
  assert.equal(f.inspector.item.name, 'two.png');
  assert.equal(f.view.title.textContent, 'two.png');
  assert.equal(f.calls.revealed.at(-1), 'download:1');
  assert.equal(live.observers.size, 1);
});

test('the full preview returns to a chosen file that newer ones pushed out meanwhile', async t => {
  const f = await fixture(t, { names: ['one.png', 'two.png'] });
  f.inspector.open(f.items[0]);
  f.app.selection.toggle(f.items[0]);
  await f.tick();
  f.view.expand.click();
  await t.waitFor(() => assert.ok(document.querySelector('.preview-dialog')?.open));
  await f.tick();
  f.app.catalog.set('download', [f.items[1]]);
  document.querySelector('.preview-dialog').close();
  await f.tick();
  assert.equal(f.inspector.item.name, 'one.png');
  assert.equal(f.view.stage.children[0]?.alt, 'one.png', 'the pane came back empty');
  assert.equal(f.view.action.textContent, 'Remove from selection');
});

test('a clip on screen keeps its bytes when a new read replaces it', async t => {
  const f = await fixture(t);
  const [clip, reread] = ['first', 'again'].map(id => ({ ...f.items[0], id: 'clipboard:' + id, source: 'clipboard' }));
  f.app.catalog.set('clipboard', [clip]);
  f.inspector.open(clip);
  await f.tick();
  f.app.catalog.set('clipboard', [reread]);
  f.inspector.sync();
  assert.equal(f.shown(), 'a.txt');
  assert.equal(f.view.action.disabled, false);
  f.view.action.click();
  assert.deepEqual(f.app.selection.items, [clip], 'the file on screen is the one that is added');
});

test('a copied document that changed takes the older copy off the screen', async t => {
  const f = await fixture(t);
  const copy = (id, patch) => ({ ...f.items[0], id: 'clipboard:' + id, source: 'clipboard', ...patch });
  const clip = copy('first');
  const newer = { size: clip.size + 5, time: clip.time + 1000 };
  f.app.catalog.set('clipboard', [clip]);
  f.inspector.open(clip);
  await f.tick();
  f.app.catalog.set('clipboard', [copy('other', newer), copy('again')]);
  f.inspector.sync();
  assert.equal(f.view.action.disabled, false, 'another file may share the name');
  f.app.catalog.set('clipboard', [copy('changed', newer)]);
  f.inspector.sync();
  assert.match(f.shown(), /no longer available/);
  assert.equal(f.view.action.disabled, true);
});

test('password protected and damaged PDFs are told apart by the bundled engine', async t => {
  let canvas;
  try { canvas = createRequire(import.meta.url)('@napi-rs/canvas'); }
  catch { return t.skip('Optional @napi-rs/canvas unavailable'); }
  const added = ['DOMMatrix', 'Path2D', 'ImageData'];
  for (const name of added) globalThis[name] = canvas[name];
  t.after(() => { for (const name of added) delete globalThis[name]; });
  const f = await fixture(t, { names: ['secret.pdf', 'cut.pdf'],
    patch: name => ({ load: async () => file(name, name === 'secret.pdf' ? lockedPdf() : lockedPdf().subarray(0, 40)) }) });
  for (const [index, reason] of [/password protected/, /damaged/].entries()) {
    f.inspector.open(f.items[index]);
    for (let turn = 0; turn < 400 && !reason.test(f.shown()); turn++) await settle();
    assert.match(f.shown(), reason);
  }
});
