import test from 'node:test';
import assert from 'node:assert/strict';
import { forgetAllPins, initWorkspace, recordUsage, usageIds } from '../sleight/core/workspace.js';

const host = 'portal.example';
const pin = () => ({source: 'pinned', id: 'pinned:' + crypto.randomUUID()});
const download = number => ({source: 'download', id:'download:' + number});
const folder = (id, name) => ({source:'folder', id:'folder:' + id + '/' + name + ':1000:42'});
const rank = (ws, source, items, query = '') => ws.rankItems(items, {source, query, kind:'all'});

function setup(t, privateMode = false) {
  const listeners = new Set();
  const storage = {};
  const stats = {reads:0, writes:0};
  const local = {
    async get(key) {
      stats.reads++;
      return {[key]:structuredClone(storage[key])};
    },
    async set(values) {
      stats.writes++;
      Object.assign(storage, structuredClone(values));
      const event = Object.fromEntries(Object.entries(values).map(([key, value]) =>
        [key, {newValue:structuredClone(value)}]));
      listeners.forEach(fn => fn(event));
    },
    onChanged: {
      addListener: fn => listeners.add(fn),
      removeListener: fn => listeners.delete(fn),
    },
  };
  globalThis.chrome = {extension:{inIncognitoContext:privateMode}, storage:{local}};
  function open(site = host) {
    const app = {
      host:site,
      draw() { this.draws = (this.draws || 0) + 1; },
      applyLayout() { this.layoutUpdates = (this.layoutUpdates || 0) + 1; },
      go(tab) { this.tab = tab; },
    };
    const workspace = initWorkspace(app);
    t.after(() => workspace.destroy());
    return workspace;
  }
  return {open, stats, storage, listeners, local};
}

test('local collections filter only pins and survive concurrent renames and membership edits', async t => {
  const {open, storage} = setup(t);
  const first = open(), second = open('other.example');
  await Promise.all([first.ready,second.ready]);
  const [a,b,c] = [pin(),pin(),pin()];
  const id = await first.create('  Course    files  ', a.id);
  assert.equal(second.collections[0].name, 'Course files');
  await Promise.all([first.assign(id, b.id, true), second.rename(id, 'Lectures')]);
  first.openCollection(id);
  assert.equal(first.collectionName, 'Lectures');
  assert.equal(first.app.tab, 'pinned');
  assert.deepEqual(rank(first, 'pinned', [c,a,b], 'term'), [a,b]);
  assert.deepEqual(rank(second, 'pinned', [c,a,b]), [c,a,b]);
  assert.deepEqual(rank(first, 'recent', [c]), [c]);
  await second.assign(id, a.id, false);
  assert.deepEqual(rank(first, 'pinned', [c,a,b]), [b]);
  first.clearCollection();
  assert.deepEqual(rank(first, 'pinned', [c,a,b]), [c,a,b]);
  await assert.rejects(first.create('lectures'), /already/);
  await assert.rejects(first.rename(id, '  '), /1–40/);
  await assert.rejects(first.assign(id, 'download:5', true), /pinned/);
  first.openCollection(id);
  await second.remove(id);
  assert.equal(first.collectionName, null);
  assert.equal(JSON.stringify(storage).includes(a.id), false);
});

test('opting into site ranking and setting a layout are independent and site specific', async t => {
  const {open, stats} = setup(t);
  const first = open(), second = open('sub.' + host);
  await Promise.all([first.ready,second.ready]);
  assert.equal(first.view, null);
  assert.equal(first.enabled, false);
  assert.deepEqual(first.usageIds([download(2)]), []);
  assert.equal(await recordUsage(host, ['download:2']), false);
  assert.equal(stats.writes, 0);
  await first.setView('list');
  assert.equal(first.app.layoutUpdates, 1);
  assert.equal(first.view, 'list');
  assert.equal(second.view, null);
  assert.equal(first.enabled, false);
  await first.setEnabled(true);
  const [a,b] = [download(1),download(2)];
  const imported = {id:'local:temp', source:'local'};
  await first.record([b,b]);
  await first.record([b]);
  await first.record([a]);
  assert.equal(first.site.usage.find(row => row.id === b.id).count, 2);
  const initial = [imported, a, b];
  assert.deepEqual(rank(first,'recent',initial), [imported, b, a]);
  assert.deepEqual(rank(first,'recent',initial,'invoice'), [imported, a, b]);
  assert.deepEqual(rank(second,'recent',initial), [imported, a, b]);
  await first.clearUsage();
  assert.deepEqual(rank(first,'recent',initial), initial);
  assert.equal(first.enabled, true);
  await first.record([a]);
  await first.setEnabled(false);
  assert.deepEqual(first.site.usage, []);
  assert.equal(first.view, 'list');
  assert.equal(await recordUsage(host, ['download:100']), false);
  await first.setView(null);
  assert.equal(first.site, undefined);
});

test('recent folder order uses opaque IDs, excluding names, clipboard, local imports and private files', async t => {
  const {open, storage} = setup(t);
  const workspace = open();
  await workspace.ready;
  await workspace.setEnabled(true);
  const a = crypto.randomUUID(), b = crypto.randomUUID();
  const first = folder(a,'private-name.png');
  const second = folder(b,'another-name.png');
  const sibling = folder(a,'other.png');
  const mixed = [first, sibling,{source:'clipboard',id:'clipboard:private-name.png'},
    {source:'local',id:'local:untitled'},{...download(777),incognito:true}];
  assert.deepEqual(usageIds(mixed), ['folder:' + a]);
  await workspace.record(mixed);
  await workspace.record([sibling]);
  await workspace.record([second]);
  assert.deepEqual(rank(workspace, 'folder', [first,sibling,second]), [second,first,sibling]);
  assert.equal(await recordUsage(host, ['file:///C:/private-name.png', first.id, 'clipboard:123']), false);
  assert.equal(await recordUsage(host + '/path', [download(2).id]), false);
  // The random folder IDs belong there and can contain any digits.
  const saved = JSON.stringify(storage).replaceAll(a, '').replaceAll(b, '');
  assert.doesNotMatch(saved, /\.png|private|777|clipboard|untitled|path/);
});

test('removing one pin or clearing all pins removes stale IDs while keeping other preferences', async t => {
  const {open, storage} = setup(t);
  const workspace = open();
  await workspace.ready;
  await workspace.setEnabled(true);
  const [a, b] = [pin(),pin()];
  const group = await workspace.create('Publication', a.id);
  await workspace.assign(group,b.id,true);
  await workspace.record([a,b,download(3)]);
  await workspace.forgetPin(a.id);
  assert.deepEqual(workspace.collections[0].pins, [b.id]);
  assert.ok(!JSON.stringify(storage).includes(a.id));
  await forgetAllPins();
  assert.deepEqual(workspace.site.usage, [{id:'download:3',count:1}]);
  assert.deepEqual(workspace.collections[0].pins, []);
  assert.equal(workspace.collections[0].name, 'Publication');
});

test('private pickers do not access workspace storage or publish identifiers', async t => {
  const {open, stats, listeners} = setup(t,true);
  const workspace = open();
  assert.equal(workspace.available, false);
  assert.deepEqual(workspace.usageIds([download(1)]), []);
  assert.equal(await recordUsage(host, ['download:42']), false);
  await forgetAllPins();
  await assert.rejects(workspace.create('Secret'), /private/);
  assert.equal(listeners.size, 0);
  assert.deepEqual(stats, {reads:0,writes:0});
});

test('bounded history preserves the last 48 IDs, disables updates after teardown and limits collection count', async t => {
  const {open, listeners} = setup(t);
  const workspace = open();
  await workspace.ready;
  await workspace.setEnabled(true);
  await workspace.record(Array.from({length:100}, (_,i) => download(i)));
  await workspace.record([download(999)]);
  assert.equal(workspace.site.usage.length,48);
  assert.equal(workspace.site.usage[0].id,'download:999');
  for (let n = 0; n < 16; n++) await workspace.create('Collection ' + n);
  await assert.rejects(workspace.create('Overflow'), /16/);
  workspace.destroy();
  assert.equal(listeners.size,0);
  const draws = workspace.app.draws;
  await recordUsage(host, ['download:1']);
  assert.equal(workspace.app.draws,draws);
});

test('the workspace dialog saves a site view, creates a collection and opens its pinned files', async t => {
  const {open} = setup(t);
  const workspace = open();
  const app = workspace.app;
  app.workspace = workspace;

  class Node extends EventTarget {
    children = [];
    attrs = {};
    classList = {toggle() {}};
    constructor(tag) { super(); this.tag = tag; }
    append(...nodes) {
      for (const node of nodes) {
        this.children.push(node);
        if (node instanceof Node) node.parent = this;
      }
    }
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
    setAttribute(key,value) { this.attrs[key] = value; }
    getAttribute(key) { return this.attrs[key]; }
    remove() { this.parent.children = this.parent.children.filter(node => node !== this); }
    showModal() { this.open = true; }
    close() { this.open = false; this.dispatchEvent(new Event('close')); }
    find(tag) {
      if (this.tag === tag || this.attrs['aria-label'] === tag) return this;
      for (const node of this.children) {
        const match = node instanceof Node && node.find(tag);
        if (match) return match;
      }
    }
  }
  globalThis.document = {
    body:new Node('body'), createElement:tag => new Node(tag), createElementNS:(_,tag) => new Node(tag),
  };
  const find = key => document.body.find(key);
  const {openWorkspace,pickCollection} = await import('../sleight/ui/workspace.js');
  const dialog = openWorkspace(app);
  await t.waitFor(() => assert.equal(find('dialog').open,true));
  const layout = find('select');
  layout.value = 'list';
  await layout.onchange();
  assert.equal(workspace.view, 'list');
  find('New collection').value = 'Syllabus';
  find('form').onsubmit(new Event('submit'));
  await t.waitFor(() => assert.ok(find('Open Syllabus')));
  find('Open Syllabus').dispatchEvent(new Event('click'));
  await dialog;
  assert.equal(workspace.collectionName, 'Syllabus');
  assert.equal(app.tab, 'pinned');
  assert.equal(document.body.children.length, 0);
  const item = {...pin(), name:'Course outline.pdf'};
  const membership = pickCollection(app,item);
  await t.waitFor(() => assert.ok(find('Syllabus')));
  const toggle = find('Syllabus');
  toggle.checked = true;
  await toggle.onchange();
  find('Close workspace').dispatchEvent(new Event('click'));
  await membership;
  assert.deepEqual(rank(workspace,'pinned',[item,pin()]), [item]);
  assert.equal(document.body.children.length, 0);
});
