import test, {beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {
  saveItem, removeSaved, listSaved, clearSaved,
  addFolder, listFolders, reconnectFolder, removeFolder,
} from '../sleight/sources/vault.js';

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
      local: {get: async () => ({...prefs})},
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
