import test from 'node:test';
import assert from 'node:assert/strict';
import { Catalog } from '../sleight/core/catalog.js';
import { ClipboardSession } from '../sleight/core/clips.js';
import { Selection } from '../sleight/core/selection.js';
import { setAutoClips } from '../sleight/sources/vault.js';

const png = name => new File([name], name + '.png', { type: 'image/png', lastModified: 123 });
const names = items => items.map(item => item.name);

// Reopening the picker replaces the catalog and selection but shares browser
// session storage. All clip reads in these tests use synthetic files.
function browser(t, options = {}) {
  const prefs = { showClipboard: false, autoClips: true, rememberClips: false, ...options };
  const data = {};
  const listeners = new Set();
  function announce(changes) {
    for (const fn of listeners) fn(changes);
  }
  const session = {
    onChanged: { addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn) },
    get: async keys => structuredClone(Object.fromEntries([keys].flat().map(key => [key, data[key]]))),
    async set(entries) {
      Object.assign(data, structuredClone(entries));
      announce(Object.fromEntries(Object.keys(entries).map(key => [key, {newValue: data[key]}])));
    },
    async remove(keys) {
      const changes = {};
      for (const key of [keys].flat()) {
        changes[key] = { oldValue: data[key] };
        delete data[key];
      }
      announce(changes);
    },
  };
  globalThis.chrome = {
    extension: { inIncognitoContext: false },
    storage: { session, local: { get: async () => ({...prefs}), set: async obj => Object.assign(prefs, obj) } },
  };
  globalThis.window = new EventTarget();
  globalThis.document = { hasFocus: () => true, execCommand: () => false };
  navigator.clipboard = Object.assign(new EventTarget(), { read: async () => [] });

  function open() {
    const catalog = new Catalog({ accept: 'image/*', multiple: true });
    const selection = new Selection(true);
    const clips = new ClipboardSession(catalog, selection, {...prefs}, () => true, () => {});
    t.after(() => clips.destroy());
    const strip = () => catalog.view('recent', '', 'all').quick;
    const historySize = count => t.waitFor(() => {
      assert.equal(catalog.loading('history'), false);
      assert.equal(catalog.get('history').length, count);
    }, {interval: 5, timeout: 2000});
    return { clips, catalog, selection, strip, historySize };
  }
  return { open, prefs, data, listeners, session };
}

test('opted-in pastes reappear in a fresh picker and merge with live images without duplicate tiles', async t => {
  const {open, listeners} = browser(t);
  const first = open();
  await first.clips.paste([png('one'), png('two')]);
  await first.historySize(2);
  assert.deepEqual(names(first.strip()), ['one.png', 'two.png']);
  first.clips.destroy();
  assert.equal(listeners.size, 0);
  const next = open();
  await next.historySize(2);
  assert.deepEqual(names(next.strip()), ['one.png', 'two.png']);
  assert.equal(await (await next.strip()[0].load()).text(), 'one');
  await next.clips.paste([png('two')]);
  assert.deepEqual(names(next.strip()), ['two.png', 'one.png']);
  assert.equal(next.catalog.view('recent', '', 'all').items.length, 0);
  assert.equal(next.catalog.view('recent', '', 'image').items.length, 2);
});

test('a selected saved image stays selected when the same image is pasted again', async t => {
  const {open} = browser(t);
  const first = open();
  await first.clips.paste([png('chosen')]);
  await first.historySize(1);
  first.clips.destroy();
  const next = open();
  await next.historySize(1);
  next.selection.toggle(next.strip()[0]);
  await next.clips.paste([png('chosen')]);
  assert.equal(next.strip().length, 1);
  const [live] = next.catalog.get('clipboard');
  assert.equal(next.selection.size, 1);
  assert.equal(next.selection.has(live.id), true);
});

test('turning off automatic history removes its selections and leaves active pastes alone', async t => {
  const {open, prefs, data} = browser(t);
  const first = open();
  await first.clips.paste([png('saved')]);
  await first.historySize(1);
  first.clips.destroy();
  const next = open();
  await next.historySize(1);
  const [saved] = next.strip();
  next.selection.toggle(saved);
  await next.clips.paste([png('live')]);
  next.selection.toggle(next.strip()[0]);
  await next.historySize(2);
  await setAutoClips(false);
  next.clips.configure({...prefs});
  await next.historySize(0);
  assert.deepEqual(data, {});
  assert.deepEqual(names(next.strip()), ['live.png']);
  assert.deepEqual(names(next.selection.items), ['live.png']);
  await assert.rejects(saved.load(), /expired|removed/);
});

test('a private picker accepts manual pastes without reading or writing saved clips', async t => {
  const {open, session, data} = browser(t);
  chrome.extension.inIncognitoContext = true;
  const read = t.mock.method(session, 'get');
  const write = t.mock.method(session, 'set');
  const picker = open();
  await picker.clips.paste([png('private')]);
  await picker.clips.refreshHistory();
  assert.deepEqual(names(picker.strip()), ['private.png']);
  assert.equal(read.mock.callCount(), 0);
  assert.equal(write.mock.callCount(), 0);
  assert.deepEqual(data, {});
});

test('rapid pastes keep their order across an empty read and a clipboard access failure', async t => {
  const {open, data} = browser(t, {autoClips: false, showClipboard: true});
  const picker = open();
  await Promise.all(['one','two','three'].map(name => picker.clips.paste([png(name)])));
  const expected = ['three.png', 'two.png', 'one.png'];
  assert.deepEqual(names(picker.strip()), expected);
  await picker.clips.read();
  assert.deepEqual(names(picker.strip()), expected);
  navigator.clipboard.read = async () => { throw Error('Denied'); };
  await picker.clips.read();
  assert.ok(picker.catalog.error('clipboard'));
  assert.deepEqual(names(picker.strip()), expected);
  assert.deepEqual(data, {});
});

test('a picker left open drops expired images from the strip and attachment selection', async t => {
  const {open, data} = browser(t);
  const first = open();
  await first.clips.paste([png('old')]);
  await first.historySize(1);
  first.clips.destroy();
  const next = open();
  await next.historySize(1);
  const [saved] = next.strip();
  next.selection.toggle(saved);
  t.mock.method(Date, 'now', () => saved.time + 30 * 60_000);
  await next.clips.refreshHistory();
  await next.historySize(0);
  assert.deepEqual(next.strip(), []);
  assert.equal(next.selection.size, 0);
  assert.deepEqual(data, {});
  await assert.rejects(saved.load(), /expired|removed/);
});

test('refocus and image changes coalesce and stop after picker dismissal', async t => {
  const {open} = browser(t, {showClipboard: true, autoClips: false});
  let reads = 0;
  navigator.clipboard.read = async () => {
    reads++;
    return [{types:['image/png'], getType: async () => png('same')}];
  };
  const picker = open();
  let paints = 0;
  picker.catalog.addEventListener('change', () => { paints++; });
  const imageChange = () => Object.assign(new Event('clipboardchange'), {types:['image/png']});
  t.mock.timers.enable({apis:['setTimeout']});
  window.dispatchEvent(new Event('focus'));
  navigator.clipboard.dispatchEvent(imageChange());
  t.mock.timers.tick(120);
  await t.waitFor(() => assert.equal(picker.strip().length, 1));
  assert.equal(reads, 1);
  await picker.clips.read();
  assert.equal(reads, 2);
  assert.equal(paints, 1, 'a repeat image must not rebuild an unchanged grid');
  document.hidden = true;
  window.dispatchEvent(new Event('focus'));
  t.mock.timers.tick(120);
  document.hidden = false;
  window.dispatchEvent(new Event('focus'));
  picker.clips.destroy();
  navigator.clipboard.dispatchEvent(imageChange());
  t.mock.timers.tick(500);
  assert.equal(reads, 2);
});

test('the active strip bounds earlier images but preserves an entire Explorer batch and the tray', async t => {
  const {open} = browser(t, {autoClips:false});
  const picker = open();
  const [first] = await picker.clips.paste([png('old')]);
  picker.selection.toggle(first);
  for (let i = 0; i < 9; i++) await picker.clips.paste([png(String(i))]);
  assert.equal(picker.strip().length, 8);
  assert.equal(picker.selection.has(first.id), true);
  const batch = Array.from({length: 13}, (_, i) => png('batch-' + i));
  await picker.clips.paste(batch);
  const {quick, items} = picker.catalog.view('recent', '', 'all');
  assert.deepEqual(new Set(names([...quick,...items])), new Set(names(batch)));
  assert.equal(picker.catalog.view('recent', '', 'image').items.length, 13);
  assert.equal(await (await picker.selection.items[0].load()).text(), 'old');
});

test('only the matching original shares selection with its History tile', async t => {
  const {open} = browser(t);
  const picker = open();
  const [first, second] = await picker.clips.paste([png('same'), png('same')]);
  await picker.historySize(1);
  assert.notEqual(first.id, second.id);
  const [saved] = picker.catalog.view('history', '', 'all').items;
  picker.selection.toggle(first);
  assert.equal(picker.selection.has(picker.catalog.choice(saved).id), true);
  assert.equal(picker.selection.has(picker.catalog.choice(second).id), false);
  picker.selection.toggle(picker.catalog.choice(saved));
  assert.equal(picker.selection.size, 0);
});

test('a field that rejects images does not read their bytes for recognition or storage', async t => {
  const {open, data} = browser(t);
  const picker = open();
  picker.catalog.field.accept = '.txt';
  picker.catalog.output = null;
  const file = png('private');
  const copy = t.mock.method(file, 'stream');
  await picker.clips.paste([file]);
  await picker.historySize(0);
  assert.equal(copy.mock.callCount(), 0);
  assert.deepEqual(picker.strip(), []);
  assert.deepEqual(data, {});
});

function automaticCopy(files) {
  document.execCommand = () => {
    const event = new Event('paste', {cancelable: true});
    event.clipboardData = {files};
    window.dispatchEvent(event);
    return true;
  };
}

test('a changed clipboard file with identical metadata inherits neither selection nor indexed text', async t => {
  const {open} = browser(t, {showClipboard:true, autoClips:false});
  const {catalog, selection, clips} = open();
  catalog.field.accept = '.txt';
  catalog.output = null;
  const note = text => new File([text], 'same.txt', {type:'text/plain', lastModified: 700});
  automaticCopy([note('old')]);
  await clips.read();
  const [first] = catalog.get('clipboard');
  selection.toggle(first);
  assert.equal((await catalog.indexContents('recent')).indexed, 1);
  assert.equal(catalog.view('recent', 'old').items[0], first);
  automaticCopy([note('new')]);
  await clips.read();
  await clips.read();
  const [current] = catalog.get('clipboard');
  assert.equal(catalog.get('clipboard').length, 1);
  assert.notEqual(current.id, first.id);
  assert.equal(selection.has(current.id), false);
  assert.equal(await (await selection.items[0].load()).text(), 'old');
  assert.equal(catalog.view('recent', 'old').items.length, 0);
  assert.equal((await catalog.indexContents('recent')).indexed, 1);
  assert.equal(catalog.view('recent', 'new').items[0], current);
});

test('unverified automatic images replace their old tiles on refocus without sharing identity', async t => {
  const {open} = browser(t, {showClipboard:true, autoClips:false});
  const {catalog, selection, clips} = open();
  const picture = png('file');
  const stream = t.mock.method(picture, 'stream', () => {throw new Error('Unavailable');});
  automaticCopy([picture, picture]);
  await clips.read();
  const [first] = catalog.get('clipboard');
  selection.toggle(first);
  assert.equal(first.clipKey, undefined);
  await clips.read();
  const rows = catalog.get('clipboard');
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0].id, rows[1].id);
  assert.ok(rows.every(item => !selection.has(item.id)));
  assert.equal(stream.mock.callCount(), 4);
});

test('oversized automatic images do not trigger identity reads or duplicate tiles', async t => {
  const {open} = browser(t, {showClipboard:true, autoClips:false});
  const {catalog, clips} = open();
  const picture = png('big');
  Object.defineProperty(picture, 'size', {value: 33 * 1024 ** 2});
  const stream = t.mock.method(picture, 'stream');
  automaticCopy([picture]);
  await clips.read();
  await clips.read();
  assert.equal(catalog.get('clipboard').length, 1);
  assert.equal(stream.mock.callCount(), 0);
});
