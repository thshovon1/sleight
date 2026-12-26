import test from 'node:test';
import assert from 'node:assert/strict';
import { Gallery } from '../sleight/ui/gallery.js';
import { Catalog } from '../sleight/core/catalog.js';
import { Selection } from '../sleight/core/selection.js';
import { rowWindow, windowFor } from '../sleight/ui/window.js';
import { bindKeys } from '../sleight/ui/keyboard.js';
import { splitName } from '../sleight/ui/cards.js';
import { setImmediate as settle } from 'node:timers/promises';

test('grid and list virtualization retain full height and include the visible rows', () => {
  for (const columns of [1, 2, 3, 4]) {
    const count = 403;
    const stride = columns === 1 ? 68 : 159.25;
    const rows = Math.ceil(count / columns);
    const height = 252;
    for (const offset of [-20, 0, 250, 1641.34, rows * stride - height]) {
      const { start, end, top, bottom } = rowWindow(count, { columns, stride, height }, offset);
      assert.equal(start % columns, 0);
      assert.equal(top + Math.ceil((end - start) / columns) * stride + bottom, rows * stride);
      assert.ok(start <= Math.floor(Math.max(0, offset) / stride) * columns);
      assert.ok(end >= Math.min(count, Math.ceil((offset + height) / stride) * columns));
      assert.ok(end - start <= (Math.ceil(height / stride) + 3) * columns);
    }
  }
});

// The fixture keeps real node identities and simulates row geometry, scrolling
// and clamping. It checks work counts, positions and logic, not latency.
const PAD = 12;
const GAP = 16;
const CLIP = 150;

class Node extends EventTarget {
  // Both lists are live, as in a browser. Only the first one has text in it.
  childNodes = [];
  children = [];
  dataset = {};
  attrs = {};
  className = '';
  classList = Object.assign(new Set(), {
    toggle(key, on) { if (on) this.add(key); else this.delete(key); },
    remove(key) { this.delete(key); },
    contains(key) { return this.has(key); },
  });
  style = {};
  #left = 0;
  #text = '';
  constructor(tag, text = '') { super(); this.tag = tag; this.#text = text; }
  get textContent() { return this.#text + this.childNodes.map(child => child.textContent).join(''); }
  set textContent(text) { this.childNodes = []; this.children = []; this.#text = String(text); }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  getAttribute(key) { return this.attrs[key]; }
  removeAttribute(key) { delete this.attrs[key]; }
  append(...nodes) {
    for (const child of nodes) this.insertBefore(child instanceof Node ? child : new Node('#text', String(child)), null);
  }
  insertBefore(node, ref) {
    node.remove();
    for (const list of node.tag === '#text' ? [this.childNodes] : [this.childNodes, this.children]) {
      list.splice(ref ? list.indexOf(ref) : list.length, 0, node);
    }
    node.parentElement = this;
  }
  contains(node) {
    while (node && node !== this) node = node.parentElement;
    return Boolean(node);
  }
  remove() {
    if (!this.parentElement) return;
    for (const list of [this.parentElement.childNodes, this.parentElement.children]) {
      if (list.includes(this)) list.splice(list.indexOf(this), 1);
    }
    this.parentElement = null;
    if (this.contains(document.activeElement)) document.activeElement = document.body;
  }
  replaceChildren(...nodes) {
    for (const child of [...this.childNodes]) child.remove();
    this.#text = '';
    this.append(...nodes);
  }
  matches(selector) {
    return selector.startsWith('.') ? this.className.split(' ').includes(selector.slice(1)) : this.tag === selector;
  }
  querySelectorAll(selector) {
    return this.children.flatMap(child =>
      [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0]; }
  closest(selector) { return this.matches(selector) ? this : this.parentElement?.closest(selector); }
  focus() {
    if (document.activeElement === this) return;
    document.activeElement = this;
    document.focused(this);
  }
  get scrollWidth() { return 6 + this.children.length * CLIP + (parseFloat(this.style.paddingRight) || 0); }
  get clientWidth() { return document.width; }
  get scrollLeft() { return Math.min(this.#left, Math.max(0, this.scrollWidth - this.clientWidth)); }
  set scrollLeft(value) { this.#left = Math.max(0, Math.min(value, this.scrollWidth - this.clientWidth)); }
  getBoundingClientRect() { return document.box(this); }
}

function send(target, type, from) {
  const event = new Event(type);
  if (from) Object.defineProperty(event, 'target', { value: from });
  target.dispatchEvent(event);
}

function fixture(t, { height = 0, count = 400, observe = false } = {}) {
  const ids = 'files scroll quick grid list tabs load-more notice query kind review stack tray count total attach ' +
    'fresh idle files-title';
  const nodes = Object.fromEntries(ids.split(' ').map(id => [id, new Node(id)]));
  const { scroll, quick, notice, files: grid } = nodes;
  const title = nodes['files-title'];
  const view = { height, columns: 4, width: 650 };
  const stats = { created:0, observed:0, released:0, disconnected:0, measured:0 };
  const create = tag => { stats.created++; return new Node(tag); };
  const resizers = [];
  let key;
  globalThis.document = {
    get width() { return view.width; },
    body: new Node('body'), getElementById: id => nodes[id],
    createElement: create, createElementNS: (_, tag) => create(tag),
    querySelector: () => null, addEventListener(type, fn) { if (type === 'keydown') key = fn; },
    focused: node => { if (scroll.contains(node)) send(scroll, 'focusin', node); },
    box: node => { stats.measured++; return box(node); },
  };
  document.activeElement = document.body;
  scroll.append(notice, quick, title, grid, nodes['load-more']);
  for (const node of [notice, quick, title, nodes.fresh, nodes.tray]) node.hidden = true;
  nodes.attach.append(new Node('span'));
  nodes.fresh.append(new Node('span'));
  new Node('div').append(nodes.kind);
  nodes.query.value = '';
  nodes.kind.value = 'all';

  const stride = () => grid.classList.has('rows') ? 64 : 122 + GAP;
  const columns = () => grid.classList.has('rows') ? 1 : view.columns;
  const quickTop = () => PAD + (notice.hidden ? 0 : 40);
  const quickHeight = () => quick.hidden ? 0 : quick.querySelector('.clip') ? 160 : 80;
  const origin = () => quickTop() + quickHeight() + (title.hidden ? 0 : 30);
  const pad = side => parseFloat(grid.style[side]) || 0;
  const entries = () => grid.querySelectorAll('.entry');
  const cell = index => index + (parseFloat(entries()[0]?.style.gridColumnStart) || 1) - 1;
  const content = () => origin() + pad('paddingTop') + pad('paddingBottom') +
    Math.ceil((entries().length && cell(entries().length)) / columns()) * stride();
  let top = 0;
  const limit = () => Math.max(0, content() - view.height);
  Object.defineProperties(scroll, {
    clientHeight: { get: () => view.height },
    scrollHeight: { get: () => Math.max(view.height, content()) },
    scrollTop: { get: () => view.height ? Math.min(top, limit()) : 0, set(value) { top = Math.max(0, Math.min(value, limit())); } },
  });
  function box(node) {
    const at = (top, height, left = 0, width = 600) => ({ top, bottom: top + height, height, left, right: left + width });
    if (node === scroll) return at(0, view.height);
    if (node === grid) return at(origin() - scroll.scrollTop, content() - origin());
    if (node.className === 'quick-row') return at(quickTop() - scroll.scrollTop, 80);
    if (node.className === 'clip-strip') return at(quickTop() + 30 - scroll.scrollTop, 130, 0, view.width);
    if (node.className === 'clip') {
      const strip = node.parentElement;
      return at(quickTop() + 30 - scroll.scrollTop, 130, 3 + strip.children.indexOf(node) * CLIP - strip.scrollLeft, 140);
    }
    assert.equal(node.className, 'entry', 'unexpected measurement of ' + node.className);
    const place = cell(entries().indexOf(node));
    return at(origin() + pad('paddingTop') + Math.floor(place / columns()) * stride() - scroll.scrollTop,
      stride() - (columns() > 1 ? GAP : 0), place % columns() * 150, 140);
  }

  globalThis.chrome = {extension:{inIncognitoContext:false}};
  globalThis.IntersectionObserver = class {
    constructor(callback, options) { this.viewport = !options; }
    observe() { if (this.viewport) stats.observed++; }
    unobserve() { stats.released++; }
    disconnect() { stats.disconnected++; }
  };
  if (observe) globalThis.ResizeObserver = class {
    constructor(callback) { resizers.push(callback); }
    observe() {}
    disconnect() {}
  };
  globalThis.getComputedStyle = node => ({
    display: node.classList.contains('rows') ? 'block' : 'grid', paddingRight: node.style.paddingRight || '3px',
    gridTemplateColumns: Array(view.columns).fill('140px').join(' '), rowGap: GAP + 'px',
  });
  globalThis.requestAnimationFrame = fn => setImmediate(fn);
  globalThis.cancelAnimationFrame = clearImmediate;
  const selection = new Selection(true);
  const catalog = new Catalog({accept:'', multiple:true});
  const prefs = {view:'grid',cachePreviews:false};
  let picked;
  const followed = [];
  const previewed = [];
  const gallery = new Gallery(catalog, selection, {
    source: () => 'recent', pick: item => { picked = item; }, focused: item => followed.push(item.id),
    preview: item => previewed.push(item.id), options: item => previewed.push('menu ' + item.id),
  }, prefs);
  const files = Array.from({length:count}, (_, index) => ({
    id: 'sample-' + index, source:'download', type:'image/jpeg', size:1024 + index,
    name:'Field photo ' + index + '.jpg', time:1_700_000_000_000 - index,
  }));
  catalog.set('download', files);
  gallery.render();
  bindKeys({ dismiss: () => false, close() {}, reset() {}, attach() {} });
  t.after(() => { gallery.destroy(); delete globalThis.ResizeObserver; });
  const clip = name => ({ ...files[0], id:'clip-' + name, name: name + '.png', type:'image/png', source:'clipboard' });
  // Moves the pointer onto a tile the way a person does.
  function point(node, move = true) {
    send(scroll, 'pointerover', node);
    if (move) send(scroll, 'pointermove', node);
  }
  const pick = id => [...quick.querySelectorAll('.quick-choose'), ...grid.querySelectorAll('.pick')]
    .find(node => node.dataset.item === id);
  return { nodes, stats, files, prefs, view, gallery, catalog, selection, followed, previewed, clip, point,
    picked: () => picked,
    pick,
    tile: id => pick(id) && box(pick(id).parentElement),
    arrive(...clips) { catalog.insertClips(clips); gallery.render(); },
    resize() { for (const callback of resizers) callback(); },
    async scrollTo(value) { scroll.scrollTop = value; send(scroll, 'scroll'); await settle(); await settle(); },
    press: value => key({key:value, target:document.activeElement, preventDefault(){}}) };
}

test('a paste, five search edits and a metadata refresh preserve 40 unchanged card nodes', t => {
  const { nodes, stats, files, catalog, gallery, picked } = fixture(t);
  const before = [...nodes.files.children];
  assert.equal(before.length, 40);
  assert.equal(stats.observed, 40);
  const first = before[0].querySelector('.pick');
  first.focus();
  catalog.insertClips([{...files[0], id:'paste', name:'leaf.gif', type:'image/gif', source:'clipboard'}]);
  gallery.render();
  assert.equal(stats.observed, 41);
  assert.equal(document.activeElement, first);
  const afterPaste = stats.created;
  for (const text of ['p','ph','pho','phot','photo']) {
    nodes.query.value = text;
    gallery.render();
    assert.ok(before.every((node, i) => nodes.files.children[i] === node));
  }
  assert.equal(stats.created, afterPaste);
  assert.equal(stats.disconnected, 0);
  const fresh = files.map(item => ({...item}));
  catalog.set('download', fresh);
  gallery.render();
  assert.equal(nodes.files.querySelector('.pick'), first);
  first.dispatchEvent(new Event('click'));
  assert.equal(picked(), fresh[0]);
  catalog.set('download', [{...fresh[0],locked:true}, ...fresh.slice(1)]);
  gallery.render();
  const locked = nodes.files.querySelector('.pick');
  assert.notEqual(locked, first);
  assert.match(locked.querySelector('.detail').textContent, /^Allow file access/);
  assert.match(locked.getAttribute('aria-label'), /Allow file access$/);
  assert.equal(document.activeElement, locked, 'a rebuilt tile keeps the keyboard focus');
  assert.equal(nodes.files.children[1], before[1]);
});

test('selection numbers and names stay in sync across reordering and clipboard insertions', t => {
  const {nodes, files, catalog, gallery, selection} = fixture(t);
  const [a, b, c] = files.slice(0, 3).map(file => ({ ...file, id:'clip-' + file.id, source:'clipboard' }));
  catalog.insertClips([a, b]);
  gallery.render();
  const [first, second] = nodes.quick.querySelectorAll('.quick-choose');
  selection.toggle(b);
  selection.toggle(a);
  gallery.updateTray();
  assert.equal(first.querySelector('.check').textContent, '2');
  assert.equal(second.querySelector('.check').textContent, '1');
  assert.equal(nodes.attach.querySelector('span').textContent, 'Attach 2 photos');
  const [from, to] = nodes.stack.children;
  const dataTransfer = {clearData(){}, setData(type, data){assert.equal(data, '1');}};
  for (const [name, target] of [['dragstart',from],['dragover',to],['drop',to]]) {
    const event = new Event(name,{cancelable:true});
    Object.defineProperties(event, {target:{value:target}, dataTransfer:{value:dataTransfer}});
    nodes.stack.dispatchEvent(event);
  }
  assert.deepEqual(selection.items, [a,b]);
  catalog.insertClips([c]);
  gallery.render();
  assert.equal(first.querySelector('.check').textContent, '1');
  assert.equal(nodes.quick.querySelectorAll('.quick-choose')[1], first);
  assert.equal(nodes.quick.querySelectorAll('.quick-choose')[2], second);
  assert.equal(gallery.visibleItems.length, 403);
  selection.clear();
  selection.toggle({id:'paper', name:'Paper.pdf', type:'application/pdf', size:1024});
  gallery.updateTray();
  assert.equal(nodes.attach.querySelector('span').textContent, 'Attach PDF');
  assert.equal(nodes.tray.hidden, false);
  assert.equal(nodes.idle.hidden, true);
  selection.toggle({id:'notes', name:'Notes.txt', type:'text/plain', size:10});
  gallery.updateTray();
  assert.equal(nodes.attach.querySelector('span').textContent, 'Attach 2 files');
  selection.clear();
  gallery.updateTray();
  assert.equal(nodes.tray.hidden, true);
  assert.equal(nodes.idle.hidden, false);
});

test('scroll keeps overlapping rows, the full ordering, and keyboard access to the final file', async t => {
  const { nodes, files, prefs, gallery, press, stats } = fixture(t, { height: 276 });
  const view = windowFor(nodes.files);
  assert.ok(view.end <= 16);
  assert.ok(nodes['load-more'].hidden);
  const overlap = nodes.files.children[4];
  const before = stats.observed;
  nodes.scroll.scrollTop = 2 * 138 + 12;
  nodes.scroll.dispatchEvent(new Event('scroll'));
  await settle();
  assert.equal(view.start, 4);
  assert.equal(nodes.files.children[0], overlap);
  assert.ok(stats.observed - before <= 8);
  nodes.files.querySelector('.pick').focus();
  press('ArrowUp');
  assert.equal(document.activeElement.dataset.item, files[0].id);
  press('End');
  assert.equal(document.activeElement.dataset.item, files.at(-1).id);
  assert.equal(view.end, 400);
  press('Home');
  assert.equal(document.activeElement.dataset.item, files[0].id);
  gallery.configure({...prefs,view:'list'});
  gallery.render();
  assert.ok(nodes.files.children.length <= 8);
  press('ArrowDown');
  assert.equal(document.activeElement.dataset.item, files[1].id);
  press('End');
  assert.equal(document.activeElement.dataset.item, files.at(-1).id);
  assert.equal(gallery.visibleItems.at(-1), files.at(-1));
});

test('new clips lead an untouched list, even under a resting pointer', t => {
  const { nodes, files, arrive, clip, point, pick } = fixture(t, { height: 276 });
  // The browser reports the covered tile without any move by the person.
  point(pick(files[2].id), false);
  arrive(clip('a'));
  arrive(clip('b'));
  assert.equal(nodes.scroll.scrollTop, 0);
  assert.equal(nodes.fresh.hidden, true);
  assert.equal(nodes.quick.querySelector('.quick-choose').dataset.item, 'clip-b');
});

test('a tile under the pointer keeps its place while the clipboard grows above it', async t => {
  const f = fixture(t, { height: 276 });
  const { nodes, files, arrive, clip, point, pick, tile } = f;
  await f.scrollTo(3 * 138);
  const id = files[17].id;
  point(pick(id));
  const node = pick(id);
  const before = tile(id);
  arrive(clip('a'));
  assert.deepEqual(tile(id), before);
  arrive(clip('b'), clip('c'));
  assert.deepEqual(tile(id), before);
  assert.equal(pick(id), node);
  assert.equal(nodes.fresh.hidden, false);
  assert.equal(nodes.fresh.textContent, '3 new clipboard items');
  arrive(clip('b'), clip('c'));
  assert.equal(nodes.fresh.textContent, '3 new clipboard items', 'a repeated read announced nothing new');
  nodes.fresh.onclick();
  assert.equal(nodes.scroll.scrollTop, 0);
  assert.equal(nodes.fresh.hidden, true);
  assert.equal(document.activeElement.dataset.item, 'clip-b');
  assert.deepEqual(f.followed, [], 'placing focus must not move the preview');
});

test('scrolling back to the top retires the offer to jump there', async t => {
  const f = fixture(t, { height: 276 });
  await f.scrollTo(1400);
  const first = f.nodes.files.querySelectorAll('.pick').find(node => f.tile(node.dataset.item).bottom > 0).dataset.item;
  const before = f.tile(first);
  f.arrive(f.clip('a'));
  assert.deepEqual(f.tile(first), before, 'a scrolled list holds its first visible row');
  assert.equal(f.nodes.fresh.hidden, false);
  await f.scrollTo(200);
  assert.equal(f.nodes.fresh.hidden, false);
  await f.scrollTo(0);
  assert.equal(f.nodes.fresh.hidden, true);
});

test('a short page gets temporary room below and gives it back', async t => {
  const f = fixture(t, { height: 276, count: 2 });
  const { nodes, files, point, pick, tile, arrive, clip } = f;
  point(pick(files[1].id));
  const before = tile(files[1].id);
  arrive(clip('a'));
  arrive(clip('b'));
  assert.deepEqual(tile(files[1].id), before);
  assert.ok(parseFloat(nodes.files.style.paddingBottom) > 0);
  await f.scrollTo(0);
  await f.scrollTo(0);
  assert.equal(nodes.files.style.paddingBottom, '');
  assert.equal(nodes.quick.querySelectorAll('.quick-choose').length, 2);
});

test('a download inserted above moves the tile in use neither down nor sideways', async t => {
  const f = fixture(t, { height: 276 });
  const { nodes, files, catalog, gallery, point, pick, tile, prefs } = f;
  const id = files[6].id;
  point(pick(id));
  const before = tile(id);
  const added = n => Array.from({ length: n }, (_, i) => ({ ...files[0], id: 'new-' + n + '-' + i, name: 'new.jpg' }));
  catalog.set('download', [...added(1), ...files]);
  gallery.render();
  assert.deepEqual(tile(id), before);
  assert.ok(nodes.files.querySelector('.entry'));
  catalog.set('download', [...added(6), ...files]);
  gallery.render();
  assert.deepEqual(tile(id), before);
  // The next file takes the cell when the tile in use is gone.
  catalog.set('download', [...added(6), ...files.filter(file => file.id !== id)]);
  gallery.render();
  assert.deepEqual(tile(files[7].id), before);
  await f.scrollTo(0);
  assert.equal(nodes.files.querySelector('.pick').dataset.item, 'new-6-0', 'every new file stays reachable');
  gallery.reset();
  gallery.render();
  assert.ok(nodes.files.querySelectorAll('.entry').every(node => !node.style.gridColumnStart));
  point(pick(files[0].id));
  gallery.configure({ ...prefs, view: 'list' });
  gallery.reset();
  gallery.render();
  assert.equal(tile('new-6-1').left, 0);
});

test('clips keep their horizontal place under the pointer and start with the newest otherwise', t => {
  const f = fixture(t, { height: 276 });
  const { nodes, gallery, arrive, clip, point, pick, tile } = f;
  const strip = () => nodes.quick.querySelector('.clip-strip');
  arrive(...'abcdef'.split('').map(clip));
  point(pick('clip-b'));
  const { left, top } = tile('clip-b');
  arrive(clip('g'));
  assert.equal(tile('clip-b').left, left);
  assert.equal(tile('clip-b').top, top);
  assert.equal(nodes.fresh.hidden, false);
  gallery.reset();
  arrive(clip('h'));
  assert.equal(strip().scrollLeft, 0);
  assert.equal(nodes.fresh.hidden, true);
});

test('one clip turning into a strip leaves the pointer on the same file', t => {
  const f = fixture(t, { height: 276, count: 2 });
  f.arrive(f.clip('a'));
  f.point(f.pick('clip-a'));
  const { left, top } = f.tile('clip-a');
  f.arrive(f.clip('b'));
  const after = f.tile('clip-a');
  assert.ok(Math.abs(after.left - left) <= 3 && after.top === top, JSON.stringify(after));
  assert.equal(f.nodes.fresh.hidden, false);
});

test('a chosen clip never hides the newest one while all of them fit', t => {
  const f = fixture(t, { height: 276 });
  const first = f.clip('a');
  f.arrive(first);
  f.selection.toggle(first);
  f.gallery.updateTray();
  f.arrive(f.clip('b'));
  assert.equal(f.nodes.quick.querySelector('.clip-strip').scrollLeft, 0);
  assert.equal(f.nodes.fresh.hidden, true);
});

test('background removals move focus to search, requested ones to the neighbor', t => {
  const f = fixture(t, { height: 276 });
  const { nodes, files, catalog, gallery, pick } = f;
  pick(files[3].id).focus();
  assert.equal(gallery.focusedItem, files[3]);
  assert.deepEqual(f.followed, [files[3].id]);
  gallery.leaving(files[3]);
  catalog.set('download', files.filter(file => file !== files[3]));
  gallery.render();
  assert.equal(document.activeElement, pick(files[4].id));
  catalog.set('download', files.slice(6));
  gallery.render();
  assert.equal(document.activeElement, nodes.query);
  assert.deepEqual(f.followed, [files[3].id], 'the preview followed focus nobody moved');
  // Focus outside the results is never touched.
  nodes.kind.focus();
  catalog.set('download', files.slice(9));
  gallery.render();
  assert.equal(document.activeElement, nodes.kind);
});

test('the last focused file stays the place to preview after focus moves to a button', t => {
  const { nodes, files, catalog, gallery, pick } = fixture(t, { height: 276 });
  assert.equal(gallery.focusedItem, undefined);
  pick(files[5].id).focus();
  nodes.grid.focus();
  assert.equal(gallery.focusedItem, files[5]);
  catalog.set('download', files.slice(6));
  gallery.render();
  assert.equal(gallery.focusedItem, undefined);
});

test('focus survives a recycled row, and the arrows continue from there', async t => {
  const f = fixture(t, { height: 276 });
  const { files, pick, nodes, press } = f;
  pick(files[1].id).focus();
  await f.scrollTo(40 * 138);
  assert.equal(document.activeElement, document.body);
  await f.scrollTo(0);
  assert.equal(document.activeElement, pick(files[1].id));
  assert.deepEqual(f.followed, [files[1].id]);
  await f.scrollTo(40 * 138);
  press('ArrowRight');
  assert.equal(document.activeElement.dataset.item, files[2].id);
  await f.scrollTo(40 * 138);
  nodes.query.focus();
  await f.scrollTo(0);
  assert.equal(document.activeElement, nodes.query, 'a returning row took focus from the search');
});

test('the inspected tile is marked apart from chosen and focused ones, through recycling', async t => {
  const f = fixture(t, { height: 276 });
  const { files, gallery, selection, pick } = f;
  const focus = document.activeElement;
  gallery.setCurrent(files[2]);
  selection.toggle(files[1]);
  gallery.updateTray();
  const state = id => [pick(id).parentElement.classList.contains('current'), pick(id).getAttribute('aria-current'),
    pick(id).getAttribute('aria-pressed')];
  assert.deepEqual(state(files[2].id), [true, 'true', 'false']);
  assert.deepEqual(state(files[1].id), [false, undefined, 'true']);
  assert.equal(document.activeElement, focus);
  await f.scrollTo(40 * 138);
  await f.scrollTo(0);
  assert.deepEqual(state(files[2].id), [true, 'true', 'false']);
  gallery.setCurrent(null);
  assert.deepEqual(state(files[2].id), [false, undefined, 'false']);
});

test('reveal mounts a distant row with the least scrolling', t => {
  const f = fixture(t, { height: 276 });
  const { nodes, files, gallery, tile } = f;
  assert.equal(gallery.reveal('missing'), false);
  assert.equal(gallery.reveal(files[2].id), true);
  assert.equal(nodes.scroll.scrollTop, 0);
  assert.equal(gallery.reveal(files[202].id, { focus: true }), true);
  assert.equal(document.activeElement.dataset.item, files[202].id);
  const { top, bottom } = tile(files[202].id);
  assert.ok(top >= 0 && bottom <= 276);
  const { scrollTop } = nodes.scroll;
  assert.equal(gallery.reveal(files[201].id), true);
  assert.equal(nodes.scroll.scrollTop, scrollTop);
  assert.deepEqual(f.followed, []);
});

for (const count of [30, 400]) {
  test('a new column count keeps the inspected tile where it was, with ' + count + ' files', async t => {
    const f = fixture(t, { height: 276, count, observe: true });
    const { nodes, files, view, gallery, tile } = f;
    f.resize();
    gallery.reveal(files[22].id);
    await settle();
    gallery.setCurrent(files[22]);
    const { top } = tile(files[22].id);
    view.columns = 3;
    f.resize();
    assert.equal(tile(files[22].id).top, top);
    view.columns = 4;
    f.resize();
    assert.equal(tile(files[22].id).top, top);
    // A covered viewport reports no height. That is not a new layout.
    const mounted = [...nodes.files.children];
    view.height = 0;
    f.resize();
    gallery.render();
    assert.ok(nodes.files.children.length <= mounted.length);
    view.height = 276;
    f.resize();
    assert.equal(tile(files[22].id).top, top);
  });
}

test('a column change at the top scrolls only as far as the inspected tile needs', t => {
  const f = fixture(t, { height: 276, observe: true });
  f.resize();
  f.gallery.setCurrent(f.files[1]);
  f.view.columns = 3;
  f.resize();
  assert.equal(f.nodes.scroll.scrollTop, 0);
  f.view.columns = 4;
  f.resize();
  f.gallery.setCurrent(f.files[7]);
  f.view.columns = 2;
  f.resize();
  const { top, bottom } = f.tile(f.files[7].id);
  assert.ok(top >= 0 && bottom <= 276, 'the inspected tile left the view');
});

test('typing measures no layout once the rows are known', t => {
  const { nodes, stats, gallery, resize } = fixture(t, { height: 276, observe: true });
  resize();
  stats.measured = 0;
  for (const text of ['p', 'ph', 'photo 1', 'photo 12', '']) {
    nodes.query.value = text;
    gallery.reset();
    gallery.render();
  }
  assert.equal(stats.measured, 0);
});

test('section titles appear only where they say something, and an empty state is built once', t => {
  const { nodes, stats, files, catalog, gallery, arrive, clip } = fixture(t, { count: 12 });
  const title = nodes['files-title'];
  assert.equal(title.hidden, true);
  arrive(clip('a'));
  assert.deepEqual([title.hidden, title.textContent], [false, 'Downloads']);
  catalog.set('local', [{ ...files[0], id: 'local', source: 'local', name: 'Contract.jpg' }]);
  gallery.render();
  assert.equal(title.textContent, 'Files');
  nodes.query.value = 'contract';
  gallery.render();
  assert.equal(title.textContent, '1 result');
  nodes.query.value = 'field';
  gallery.render();
  assert.equal(title.textContent, '12 results');
  nodes.query.value = 'nothing like this';
  gallery.render();
  assert.equal(title.hidden, true);
  const { created } = stats;
  const button = nodes.files.querySelector('button');
  assert.equal(button.title, 'Clear filters');
  gallery.render();
  assert.equal(stats.created, created);
  assert.equal(nodes.files.querySelector('button'), button);
});

test('a long name shortens in the middle, between whole characters, and stays complete', t => {
  const cases = {
    'report.pdf': ['report.pdf', ''],
    'Quarterly research summary (1).pdf': ['Quarterly research summary', ' (1).pdf'],
    'Field notes for the department — revised.pdf': ['Field notes for the department ', '— revised.pdf'],
    'IMG20261224183559102934.jpeg': ['IMG20261224183', '559102934.jpeg'],
    'a name without any extension at all': ['a name without any extension', ' at all'],
  };
  for (const [name, parts] of Object.entries(cases)) {
    const actual = splitName(name);
    assert.equal(actual.join(''), name);
    if (name.startsWith('IMG')) assert.match(actual[1], /^\d{8}\.jpeg$/);
    else assert.deepEqual(actual, parts);
  }
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  for (const name of ['বাংলাদেশেরমুক্তিযুদ্ধেরইতিহাসসংক্ষিপ্ত.pdf', '👩‍👩‍👧‍👦👩‍👩‍👧‍👦👩‍👩‍👧‍👦👩‍👩‍👧‍👦👩‍👩‍👧‍👦.png', 'Ångström'.normalize('NFD').repeat(5) + '.txt']) {
    const [stem, tail] = splitName(name);
    assert.equal(stem + tail, name);
    assert.ok(tail);
    assert.deepEqual([...segmenter.segment(stem), ...segmenter.segment(tail)].map(part => part.segment),
      [...segmenter.segment(name)].map(part => part.segment));
  }
  // A cut inside a joined word would redraw its letters.
  assert.deepEqual(splitName('الخطةالاستراتيجيةالجديدة.pdf'), ['الخطةالاستراتيجيةالجديدة', '.pdf']);
  const { nodes, files, catalog, gallery } = fixture(t, { count: 1 });
  const name = 'Field notes for the department — revised.pdf';
  catalog.set('download', [{ ...files[0], name, type: 'application/pdf' }]);
  gallery.render();
  const label = nodes.files.querySelector('.filename');
  assert.equal(label.textContent, name);
  assert.equal(label.querySelector('.tail').textContent, '— revised.pdf');
});

test('the focused tile keeps its place too, but only while it is in view', async t => {
  const f = fixture(t, { height: 276 });
  const { files, pick, tile, arrive, clip } = f;
  pick(files[5].id).focus();
  const before = tile(files[5].id);
  arrive(clip('a'));
  assert.deepEqual(tile(files[5].id), before);
  assert.equal(document.activeElement, pick(files[5].id));
  assert.equal(f.nodes.fresh.hidden, false);
  await f.scrollTo(6 * 138);
  const visible = f.nodes.files.querySelectorAll('.pick').find(node => tile(node.dataset.item).bottom > 0).dataset.item;
  const place = tile(visible);
  arrive(clip('b'));
  assert.deepEqual(tile(visible), place);
});

test('a pane that narrows the results keeps the inspected clip in the strip', t => {
  const f = fixture(t, { height: 276, observe: true });
  const clips = 'abcdef'.split('').map(f.clip);
  f.arrive(...clips);
  f.resize();
  f.gallery.setCurrent(clips[3]);
  const strip = f.nodes.quick.querySelector('.clip-strip');
  assert.equal(strip.scrollLeft, 0);
  f.view.width = 320;
  f.resize();
  const { left, right } = f.tile('clip-d');
  assert.ok(left >= 0 && right <= 320, 'the inspected clip left the strip');
});

test('Space and P preview a tile once per press, and its menu opens from the keyboard or mouse', t => {
  const f = fixture(t, { count: 2 });
  const pick = f.pick(f.files[1].id);
  const press = (key, state = {}) => {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key, ...state });
    pick.dispatchEvent(event);
    return event.defaultPrevented;
  };
  assert.equal(press(' '), true);
  assert.equal(press(' ', { repeat: true }), true, 'a repeat must not click the button either');
  assert.equal(press('P'), true);
  assert.equal(press('p', { ctrlKey: true }), false);
  assert.equal(press('Enter'), false);
  const { id } = f.files[1];
  assert.deepEqual(f.previewed, [id, id]);
  const menu = new Event('contextmenu', { cancelable: true });
  pick.dispatchEvent(menu);
  assert.equal(menu.defaultPrevented, true);
  assert.equal(f.previewed.at(-1), 'menu ' + id);
});
