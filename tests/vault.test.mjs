import test, {beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {
  saveItem, removeSaved, listSaved, clearSaved,
  rememberImages, setAutoClips,
  addFolder, listFolders, reconnectFolder, removeFolder,
} from '../sleight/sources/vault.js';
import { HISTORY_INDEX } from '../sleight/shared/prefs.js';

const MiB = 1024 ** 2;
let session, prefs;
const tables = {pins: new Map(), folders: new Map()};

// Minimal asynchronous IndexedDB surface. Keep folder handles by reference so
// tests can simulate a permission change or a file replaced after enumeration.
const db = {
  createObjectStore() {},
  transaction(table) {
    const rows = tables[table];
    const tx = {objectStore: () => ({
      put: record => ({result: rows.set(record.id, record)}),
      get: key => ({result: rows.get(key)}),
      getAll: () => ({result: [...rows.values()]}),
      delete: key => ({result: rows.delete(key)}),
      clear: () => ({result: rows.clear()}),
    })};
    queueMicrotask(() => tx.oncomplete());
    return tx;
  },
};

beforeEach(() => {
  tables.pins.clear();
  tables.folders.clear();
  globalThis.indexedDB = {open() {
    const request = {result: db};
    queueMicrotask(() => request.onsuccess());
    return request;
  }};
  session = {};
  prefs = {rememberClips: true};
  globalThis.chrome = {
    extension: {inIncognitoContext: false},
    storage: {
      local: {get: async () => ({...prefs}), set: async values => Object.assign(prefs, values)},
      session: {
        get: async keys => structuredClone(Object.fromEntries([keys].flat().map(k => [k, session[k]]))),
        set: async data => Object.assign(session, structuredClone(data)),
        remove: async keys => { for (const k of [keys].flat()) delete session[k]; },
      },
    },
  };
  globalThis.window = {};
  window.top = window;
});

function item(id, data = id) {
  const file = new File([data], id + '.txt', {type: 'text/plain', lastModified: 10});
  return {id, source: 'clipboard', size: file.size, load: async () => file};
}

function image(id, data = id) {
  const file = new File([data], id + '.png', {type:'image/png', lastModified: 101});
  return {id, source:'clipboard', clipKey:'digest:' + id, size:file.size, type:file.type, load:async () => file};
}

test('automatic history is independent of manual consent and disabled in private windows', async () => {
  const input = image('a');
  let reads = 0;
  input.load = () => { reads++; };
  assert.deepEqual(await rememberImages([input]), {skipped:0});
  assert.deepEqual(session, {});
  await setAutoClips(true);
  assert.equal(prefs.autoClips, true);
  chrome.extension.inIncognitoContext = true;
  chrome.storage = null;
  assert.deepEqual(await rememberImages([input]), {skipped:0});
  await assert.rejects(setAutoClips(false), /private/);
  assert.equal(reads, 0);
});

test('automatic saves preserve byte content and order and skip duplicate reads without extending expiry', async t => {
  prefs = {autoClips:true};
  const a = image('one', new Uint8Array([0,1,127,255]));
  const b = image('two');
  const set = t.mock.method(chrome.storage.session, 'set');
  const load = t.mock.method(a, 'load');
  assert.deepEqual(await rememberImages([a, b, a]), {skipped:0});
  const [first, second] = await listSaved('history');
  assert.deepEqual([first.clipKey, second.clipKey], [a.clipKey, b.clipKey]);
  assert.equal(first.automatic, true);
  assert.equal(session[HISTORY_INDEX].entries.length, 2);
  const restored = await first.load();
  assert.equal(restored.lastModified, 101);
  assert.deepEqual([...new Uint8Array(await restored.arrayBuffer())], [0,1,127,255]);
  t.mock.method(Date, 'now', () => first.time + 29 * 60_000);
  await rememberImages([{...a, id:'different-read'}]);
  assert.equal(load.mock.callCount(), 1);
  assert.equal(set.mock.callCount(), 1);
  assert.equal((await listSaved('history'))[0].expires, first.expires);
  Date.now.mock.mockImplementation(() => first.expires);
  await assert.rejects(first.load(), /expired/);
  assert.deepEqual(await listSaved('history'), []);
  assert.deepEqual(session, {});
});

test('automatic consent excludes text, vectors, local files, private files and oversize images', async () => {
  await setAutoClips(true);
  const hidden = image('hidden');
  let reads = 0;
  hidden.load = () => { reads++; };
  const result = await rememberImages([
    {...hidden, source:'local'}, {...hidden, incognito:true}, {...hidden, type:'text/plain'},
    {...hidden, type:'image/svg+xml'}, {...hidden, size:2*MiB+1}, {...hidden, clipKey:undefined},
    {...image('mismatch'), load:async () => new File(['mismatch'], 'data.txt', {type:'text/plain'})},
    image('yes'),
  ]);
  assert.equal(reads, 0);
  assert.equal(result.skipped, 3);
  assert.deepEqual((await listSaved('history')).map(row => row.originalId), ['yes']);
});

test('automatic batches reserve space for manual saves and evict only older automatic images', async () => {
  await setAutoClips(true);
  const manual = await saveItem(image('keep'), 'history');
  await rememberImages([image('keep'), image('old')]);
  const recent = Array.from({length:12}, (_, i) => image(String(i)));
  assert.deepEqual(await rememberImages(recent), {skipped:5});
  assert.deepEqual((await listSaved('history')).map(row => row.originalId), ['0','1','2','3','4','5','6','keep']);
  assert.deepEqual(await rememberImages([image('full', new Uint8Array(2*MiB))]), {skipped:1});
  assert.equal(await (await manual.load()).text(), 'keep');
  const [auto] = await listSaved('history');
  await setAutoClips(false);
  await assert.rejects(auto.load(), /removed/);
  assert.equal((await listSaved('history'))[0].clipKey, 'digest:keep');
  assert.deepEqual(Object.keys(session).sort(), [manual.id, HISTORY_INDEX].sort());
});

test('saving a clip manually promotes its automatic copy and preserves other enabled rows', async () => {
  await setAutoClips(true);
  const a = image('a');
  await rememberImages([a, image('b')]);
  const manual = await saveItem({...a, id:'other-read'}, 'history');
  const rows = await listSaved('history');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].id, manual.id);
  prefs.rememberClips = false;
  assert.deepEqual((await listSaved('history')).map(row => row.originalId), ['b']);
  await assert.rejects(manual.load(), /removed/);
  await clearSaved('history');
  assert.deepEqual(session, {});
});

test('automatic saves serialize simultaneous pickers and tolerate storage failure or revoked consent', async () => {
  await setAutoClips(true);
  await Promise.all([rememberImages([image('a')]), rememberImages([image('b'),image('a')])]);
  assert.deepEqual((await listSaved('history')).map(row => row.originalId), ['b','a']);
  const before = structuredClone(session);
  chrome.storage.session.set = async () => { throw Error('quota'); };
  assert.deepEqual(await rememberImages([image('c')]), {skipped:1});
  assert.deepEqual(session, before);
  const imageD = image('d');
  assert.deepEqual(await rememberImages([{...imageD, load() {
    prefs.autoClips = false;
    return imageD.load();
  }}]), {skipped:0});
  assert.deepEqual(await listSaved('history'), []);
  assert.deepEqual(session, {});
});

test('private windows bypass all saved sources, including previously obtained clips', async () => {
  const clip = await saveItem(item('a'), 'history');
  chrome.extension.inIncognitoContext = true;
  chrome.storage = null;
  assert.deepEqual(await listFolders(), []);
  await assert.rejects(addFolder(), /private/);
  await assert.rejects(removeFolder('old'), /private/);
  await assert.rejects(clip.load(), /private/);
  for (const source of ['folder', 'history', 'pinned']) assert.deepEqual(await listSaved(source), []);
  for (const source of ['history', 'pinned']) {
    await assert.rejects(clearSaved(source), /private/);
    await assert.rejects(saveItem(item('a'), source), /private/);
  }
});

test('temporary history requires opt-in, rechecks at use, and expires after 30 minutes', async t => {
  const first = await saveItem(item('first'), 'history');
  assert.equal(await (await first.load()).text(), 'first');
  prefs.rememberClips = false;
  await assert.rejects(first.load(), /expired/);
  await assert.rejects(saveItem(item('b'), 'history'), /Enable/);
  assert.deepEqual(await listSaved('history'), []);
  assert.deepEqual(session, {});
  prefs.rememberClips = true;
  const next = await saveItem(item('next'), 'history');
  t.mock.method(Date, 'now', () => next.time + 30 * 60_000);
  await assert.rejects(next.load(), /expired/);
  assert.deepEqual(await listSaved('history'), []);
  assert.deepEqual(session, {});
});

test('temporary history evicts oldest, replaces existing sources and enforces 2 MiB budget', async () => {
  await Promise.all(Array.from({length: 10}, (_, i) => saveItem(item('f' + i), 'history')));
  const rows = await listSaved('history');
  assert.equal(rows.length, 8);
  const saved = await saveItem(item(rows[0].originalId, 'replacement'), 'history');
  assert.equal((await listSaved('history')).length, 8);
  assert.equal(await (await saved.load()).text(), 'replacement');
  await assert.rejects(rows[0].load(), /removed/);
  const full = await saveItem(item('large', new Uint8Array(2 * MiB)), 'history');
  assert.equal((await listSaved('history')).length, 1);
  assert.equal((await full.load()).size, 2 * MiB);
  assert.equal(Object.keys(session).length, 2);
  await assert.rejects(saveItem(item('over', new Uint8Array(2 * MiB + 1)), 'history'), /2 MB/);
  await removeSaved(full.id);
  assert.deepEqual(session, {});
});

test('failed session writes preserve earlier bytes and communicate how to recover', async () => {
  const first = await saveItem(item('one'), 'history');
  chrome.storage.session.set = async () => { throw new Error('quota'); };
  await assert.rejects(saveItem(item('one', 'new'), 'history'), /Session storage is full/);
  assert.equal(await (await first.load()).text(), 'one');
  await clearSaved('history');
  assert.deepEqual(session, {});
});

test('pin snapshots survive source loss, reject stale revisions and enforce size/count limits', async () => {
  const original = item('draft', 'version 1');
  const pin = await saveItem(original, 'pinned');
  original.load = () => { throw Error('gone'); };
  assert.equal(await (await pin.load()).text(), 'version 1');
  const changed = await saveItem(item('draft', 'version 2'), 'pinned');
  assert.equal(pin.id, changed.id);
  await assert.rejects(pin.load(), /updated/);
  for (let i = 0; i < 31; i++) await saveItem(item('file' + i), 'pinned');
  await assert.rejects(saveItem(item('overflow'), 'pinned'), /32 pins/);
  await assert.rejects(saveItem({...original, size: 32 * MiB + 1}, 'pinned'), /32 MB/);
  await removeSaved(changed.id);
  await assert.rejects(changed.load(), /removed/);
  await clearSaved('pinned');
  assert.deepEqual(await listSaved('pinned'), []);
});

test('folders require user permission, skip subfolders, and revalidate stale file handles', async () => {
  let permission = 'granted', modified = 10, prompts = 0;
  const folder = {
    name: 'Documents',
    isSameEntry: async other => folder === other,
    queryPermission: async () => permission,
    requestPermission: async options => {
      assert.equal(options.mode, 'read');
      prompts++;
      return permission = 'granted';
    },
    async *values() {
      yield {kind: 'directory', name: 'Subfolder'};
      yield {kind: 'file', name: '.hidden'};
      yield {kind: 'file', name: 'paper.pdf', queryPermission: this.queryPermission,
        getFile: async () => new File(['PDF'], 'paper.pdf', {lastModified: modified})};
    },
  };
  window.showDirectoryPicker = async options => {
    assert.equal(options.mode, 'read');
    return folder;
  };
  const {id} = await addFolder();
  assert.equal((await addFolder()).id, id);
  assert.equal((await listFolders()).length, 1);
  const files = await listSaved('folder');
  assert.equal(files.length, 1);
  assert.equal((await files[0].load()).type, 'application/pdf');
  permission = 'prompt';
  assert.deepEqual(await listSaved('folder'), []);
  await assert.rejects(files[0].load(), /Reconnect/);
  assert.equal(prompts, 0);
  await reconnectFolder(id);
  assert.equal(prompts, 1);
  modified++;
  await assert.rejects(files[0].load(), /changed/);
  await removeFolder(id);
  await assert.rejects(files[0].load(), /Reconnect/);
});

test('folder picker cancellation is a no-op and embedded pages cannot request access', async () => {
  window.showDirectoryPicker = async () => { throw new DOMException('', 'AbortError'); };
  assert.equal(await addFolder(), null);
  window.top = {};
  await assert.rejects(addFolder(), /Settings/);
  await assert.rejects(reconnectFolder('old'), /Settings/);
});

test('saving a clipboard image waits for its identity, then updates the earlier pin', async () => {
  const pending = id => ({...image(id), pending:true, clipKey:undefined});
  const settle = item => {
    item.clipKey = 'digest';
    item.identity = 'clipboard:digest:image.png:0';
    item.pending = false;
  };
  const first = pending('clipboard:first');
  settle(first);
  const pin = await saveItem(first, 'pinned');
  const second = pending('clipboard:second');
  const hold = Promise.withResolvers();
  second.settled = hold.promise;
  const saving = saveItem(second, 'pinned');
  await new Promise(setImmediate);
  assert.equal((await listSaved('pinned'))[0].revision, pin.revision);
  settle(second);
  hold.resolve();
  assert.equal((await saving).id, pin.id);
  const [row, ...others] = await listSaved('pinned');
  assert.deepEqual(others, []);
  assert.notEqual(row.revision, pin.revision);
  assert.equal(row.originalId, 'clipboard:digest:image.png:0');
  assert.equal('identity' in row, false);
});

test('a verification that never ends cannot block a save', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const stuck = {...image('clipboard:stuck'), pending:true, clipKey:undefined, settled:new Promise(() => {})};
  const saving = saveItem(stuck, 'pinned');
  await new Promise(setImmediate);
  t.mock.timers.tick(3000);
  assert.equal((await saving).originalId, 'clipboard:stuck');
});

test('rows saved by 3.0 and images identified by 4.0 share one copy', async () => {
  prefs.autoClips = true;
  const released = image('clipboard:digest:image.png:0');
  await saveItem(released, 'pinned');
  await saveItem(released, 'history');
  const current = {...released, id:'clipboard:0f3c', identity:released.id};
  await saveItem(current, 'pinned');
  await saveItem({...current, clipKey:undefined}, 'history');
  await rememberImages([{...image('new'), id:'clipboard:77aa', identity:'clipboard:new:image.png:0'}]);
  assert.deepEqual((await listSaved('pinned')).map(row => row.originalId), [released.id]);
  assert.deepEqual((await listSaved('history')).map(row => row.originalId), ['clipboard:new:image.png:0', released.id]);
  const [saved] = await listSaved('history');
  assert.equal((await saveItem(saved, 'pinned')).originalId, 'clipboard:new:image.png:0');
});
