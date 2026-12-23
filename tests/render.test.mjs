import test from 'node:test';
import assert from 'node:assert/strict';
import { Gallery } from '../sleight/ui/gallery.js';
import { Catalog } from '../sleight/core/catalog.js';
import { Selection } from '../sleight/core/selection.js';
import { rowWindow, windowFor } from '../sleight/ui/window.js';
import { bindKeys } from '../sleight/ui/keyboard.js';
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

// The fixture maintains actual node identities and simulates only row geometry.
// These tests count work and check keyboard/selection logic, not browser latency.
class Node extends EventTarget {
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
  constructor(tag) { super(); this.tag = tag; }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  getAttribute(key) { return this.attrs[key]; }
  append(...nodes) {
    for (const child of nodes) if (child instanceof Node) this.insertBefore(child, null);
  }
  insertBefore(node, ref) {
    node.remove();
    this.children.splice(ref ? this.children.indexOf(ref) : this.children.length, 0, node);
    node.parentElement = this;
  }
  remove() {
    if (!this.parentElement) return;
    const siblings = this.parentElement.children;
    siblings.splice(siblings.indexOf(this), 1);
    this.parentElement = null;
    if (this.querySelectorAll('button').includes(document.activeElement)) document.activeElement = null;
  }
  replaceChildren(...nodes) {
    for (const child of [...this.children]) child.remove();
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
  focus() { document.activeElement = this; }
  getBoundingClientRect() { return {height: this.parentElement?.classList.has('rows') ? 64 : 122}; }
}

function fixture(t, measured = false) {
  const ids = 'files scroll quick grid list tabs load-more notice query kind review stack tray count total attach';
  const nodes = Object.fromEntries(ids.split(' ').map(id => [id, new Node(id)]));
  nodes.attach.append(new Node('span'));
  new Node('div').append(nodes.kind);
  nodes.query.value = '';
  nodes.kind.value = 'all';
  nodes.scroll.scrollTop = 0;
  nodes.scroll.clientHeight = measured ? 276 : 0;
  nodes.scroll.getBoundingClientRect = () => ({top: 0});
  nodes.files.getBoundingClientRect = () => ({top: 12 - nodes.scroll.scrollTop});
  const stats = {created:0, observed:0, released:0, disconnected:0};
  function create(tag) { stats.created++; return new Node(tag); }
  let key;
  globalThis.document = {
    getElementById: id => nodes[id],
    createElement: create, createElementNS: (_, tag) => create(tag),
    querySelector: () => null, addEventListener(type, fn) { if (type === 'keydown') key = fn; },
  };
  globalThis.chrome = {extension:{inIncognitoContext:false}};
  globalThis.IntersectionObserver = class {
    constructor(callback, options) { this.viewport = !options; }
    observe() { if (this.viewport) stats.observed++; }
    unobserve() { stats.released++; }
    disconnect() { stats.disconnected++; }
  };
  globalThis.getComputedStyle = node => ({
    display: node.classList.contains('rows') ? 'block' : 'grid',
    gridTemplateColumns: '140px 140px 140px 140px', rowGap: '16px',
  });
  globalThis.requestAnimationFrame = fn => setImmediate(fn);
  globalThis.cancelAnimationFrame = clearImmediate;
  const selection = new Selection(true);
  const catalog = new Catalog({accept:'', multiple:true});
  const prefs = {view:'grid',cachePreviews:false};
  let picked;
  const gallery = new Gallery(catalog, selection, {
    source: () => 'recent', pick: item => { picked = item; },
  }, prefs);
  const files = Array.from({length:400}, (_, index) => ({
    id: 'sample-' + index, source:'download', type:'image/jpeg', size:1024 + index,
    name:'Field photo ' + index + '.jpg', time:1_700_000_000_000 - index,
  }));
  catalog.set('download', files);
  gallery.render();
  bindKeys({});
  t.after(() => gallery.destroy());
  return { nodes, stats, files, prefs, gallery, catalog, selection, picked: () => picked,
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
  assert.notEqual(nodes.files.querySelector('.pick'), first);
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
});

test('scroll keeps overlapping rows, the full ordering, and keyboard access to the final file', async t => {
  const { nodes, files, prefs, gallery, press, stats } = fixture(t, true);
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
