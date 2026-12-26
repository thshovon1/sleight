import test from 'node:test';
import assert from 'node:assert/strict';
import { downloads, readClipboard, fromFiles, readCapture, verifyClips } from '../sleight/sources/inputs.js';

const download = (id, filename, props) => ({
  id, filename, state: 'complete', fileSize: 4, endTime: '2026-01-01T10:00:00Z', ...props,
});

function setupDownloads(rows, { access = true, incognito = false } = {}) {
  globalThis.chrome = {
    extension: { inIncognitoContext: incognito, isAllowedFileSchemeAccess: async () => access },
    downloads: {
      async search(criteria) {
        assert.deepEqual(criteria, { state: 'complete', orderBy: ['-endTime'], limit: 400 });
        return rows;
      },
    },
  };
}

test('400 entries remain lazy and newest first', async t => {
  const rows = Array.from({length: 400}, (_, i) => download(i, '/folder/' + i + '.png'));
  setupDownloads(rows);
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('test'));
  const items = await downloads();
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(items[0].id, 'download:399');
  assert.equal(items.length, 400);
  assert.equal((await items[0].load()).type, 'image/png');
  assert.equal(fetch.mock.callCount(), 1);
});

test('dedupes Windows paths, skips stale/unfinished downloads and isolates private windows', async () => {
  const rows = [
    download(1, 'c:\\Folder\\one.PDF'),
    download(2, 'C:/folder/one.pdf'),
    download(3, '/home/tmp.png', { exists: false }),
    download(4, '/home/partial.pdf', { state: 'in_progress' }),
    download(5, '/home/regular.csv', { endTime: '2025-06-01T12:00:00Z' }),
    download(6, '/home/.hidden'),
    download(7, '/home/old.crdownload'),
    download(8, '/home/private.png', { incognito: true }),
  ];
  setupDownloads(rows);
  assert.deepEqual((await downloads()).map(item => item.downloadId), [2, 5]);
  setupDownloads(rows, { incognito: true });
  assert.deepEqual((await downloads()).map(item => item.downloadId), [8]);
});

test('safe local URLs and filenames, including Windows network shares', async t => {
  setupDownloads([
    download(3, 'd:\\Downloads\\A #1%.jpg'),
    download(2, '/tmp/图?.csv'),
    download(1, '\\\\office\\share\\my files\\test.pdf'),
  ]);
  const urls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(url);
    return new Response('test');
  });
  const items = await downloads();
  for (const item of items) {
    assert.equal((await item.load()).name, item.name);
    assert.equal(item.path, undefined);
  }
  assert.equal(items[2].networkShare, true);
  assert.deepEqual(urls, [
    'file:///D:/Downloads/A%20%231%25.jpg',
    'file:///tmp/%E5%9B%BE%3F.csv',
    'file://office/share/my%20files/test.pdf',
  ]);
});

test('file access denial, invalid path, missing and oversized downloads fail safely', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Missing'); });
  const item = download(1, '/folder/poster.png');
  setupDownloads([item], { access: false });
  const [locked] = await downloads();
  assert.equal(locked.locked, true);
  await assert.rejects(locked.load(), /file URL/);
  setupDownloads([download(3, 'https://invalid/sample.png'), download(2, '/big.dat', {fileSize: 2 ** 31}), item]);
  const [bad, large, missing] = await downloads();
  await assert.rejects(bad.load(), /Invalid download path/);
  await assert.rejects(large.load(), /1 GB/);
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(missing.load(), /Browse PC/);
  fetch.mock.mockImplementation(async () => new Response('', {headers: {'content-length': String(2 ** 31)}}));
  await assert.rejects(missing.load(), /1 GB/);
});

test('clipboard files remain byte-exact and are read only once on demand', async t => {
  const file = new File(['letter'], 'CV.pdf', {lastModified: 20});
  const stream = t.mock.method(file, 'stream');
  const items = fromFiles(Array(120).fill(file), 'clipboard');
  assert.equal(items.length, 100);
  assert.equal(new Set(items.map(item => item.id)).size, 100);
  assert.equal(stream.mock.callCount(), 0);
  const [a, b] = await Promise.all([items[0].load(), items[0].load()]);
  assert.equal(a, b);
  assert.equal(stream.mock.callCount(), 1);
  assert.equal(a.type, 'application/pdf');
  assert.equal(await a.text(), 'letter');
  assert.equal(a.lastModified, 20);
});

function paste(files) {
  const event = new Event('paste', {cancelable: true});
  event.clipboardData = {files};
  return window.dispatchEvent(event);
}

test('legacy clipboard probe handles multiple files, then releases normal paste', async () => {
  globalThis.window = new EventTarget();
  const files = [new File(['a'], 'x.txt'), new File(['b'], 'y.txt')];
  globalThis.document = {execCommand(command) {
    assert.equal(command, 'paste');
    assert.equal(paste(files), false);
    return true;
  }};
  const items = await readClipboard();
  assert.deepEqual(items.map(i => i.name), ['x.txt', 'y.txt']);
  assert.equal(paste(files), true);
});

test('modern fallback ignores text, identifies screenshots by content and reports access denial', async t => {
  globalThis.window = new EventTarget();
  globalThis.document = {execCommand() {throw new Error('Unsupported')}, hasFocus: () => true};
  let data = 'same';
  navigator.clipboard = {read: async () => [
    {types: ['text/plain']},
    {types: ['image/png'], getType: async () => new Blob([data])},
  ]};
  const digest = t.mock.method(crypto.subtle, 'digest');
  const [item] = await readClipboard();
  assert.match(item.name, /^Screenshot /);
  assert.equal(await (await item.load()).text(), data);
  assert.equal(item.pending, true);
  assert.equal(item.identity, undefined);
  const [again] = await readClipboard();
  assert.notEqual(again.id, item.id, 'a read never claims an identity by itself');
  assert.equal(again.refreshSlot, item.refreshSlot);
  assert.equal(digest.mock.callCount(), 0);
  const key = item.id;
  await verifyClips([item]);
  await verifyClips([again]);
  assert.equal(item.id, key);
  assert.match(item.identity, /^clipboard:[0-9a-f]{64}:image\.png:0$/);
  assert.equal(again.identity, item.identity);
  assert.equal('refreshSlot' in item, false);
  data = 'diff';
  const [changed] = await readClipboard();
  await verifyClips([changed]);
  assert.notEqual(changed.identity, item.identity);
  navigator.clipboard.read = async () => {throw new Error('Denied')};
  await assert.rejects(readClipboard(), /Ctrl\+V/);
  assert.equal(paste([]), true);
});

test('session capture selects the correct context, supports legacy metadata and rejects external URLs', async () => {
  const record = {name: 'screen.png', dataUrl: 'data:image/png;base64,YWJjZA==', createdAt: 1500};
  const store = {capture: record, capturePrivate: {...record, createdAt: 2000, incognito: true}};
  globalThis.chrome = {extension: {}, storage: {session: {get: async key => ({[key]: store[key]})}}};
  const item = await readCapture();
  assert.equal(item.createdAt, 1500);
  assert.equal(item.size, 4);
  assert.equal(await (await item.load()).text(), 'abcd');
  chrome.extension.inIncognitoContext = true;
  assert.equal((await readCapture()).createdAt, 2000);
  store.capturePrivate.incognito = false;
  assert.equal(await readCapture(), null);
  chrome.extension.inIncognitoContext = false;
  record.dataUrl = 'https://invalid/demo.gif';
  assert.equal(await readCapture(), null);
});

test('discarding or replacing a capture revokes an open unedited selection', async () => {
  const st = {capture: {name: 'capture.png', dataUrl: 'data:image/png;base64,YWJjZA==', createdAt: 123}};
  globalThis.chrome = {extension: {},storage: {session: {get: async key => ({[key]:st[key]})}}};
  const item = await readCapture();
  assert.equal(await (await item.load()).text(), 'abcd');
  st.capture.createdAt = 124;
  await assert.rejects(item.load(),/replaced/);
  delete st.capture;
  await assert.rejects(item.load(),/discarded/);
});

test('transient clipboard previews check bounds and cancellation without materializing files', async t => {
  for (const type of ['video/mp4', '']) {
    const original = new File(['sample'], 'clip.mp4', {type, lastModified: 200});
    const stream = t.mock.method(original, 'stream');
    const [item] = fromFiles([original], 'clipboard');
    await assert.rejects(item.load({signal: AbortSignal.abort(), maxBytes: 1}), {name: 'AbortError'});
    await assert.rejects(item.load({maxBytes: 1}), /too large/);
    const preview = await item.load({maxBytes: original.size});
    if (type) assert.equal(preview, original);
    assert.equal(preview.type, 'video/mp4');
    assert.equal(preview.lastModified, original.lastModified);
    assert.equal(await preview.text(), 'sample');
    assert.equal(stream.mock.callCount(), 0);
    const copy = await item.load();
    assert.notEqual(copy, original);
    assert.equal(await copy.text(), 'sample');
    assert.equal(await item.load({maxBytes: original.size}), copy);
    await assert.rejects(item.load({signal: AbortSignal.abort()}), {name: 'AbortError'});
    await assert.rejects(item.load({maxBytes: 0}), /too large/);
    assert.equal(stream.mock.callCount(), 1);
  }
});

test('local imports also honor preview byte limits and cancellation', async () => {
  const [item] = fromFiles([new File(['sample'], 'clip.txt')]);
  await assert.rejects(item.load({signal: AbortSignal.abort()}), {name: 'AbortError'});
  await assert.rejects(item.load({maxBytes: 2}), /too large/);
  assert.equal(await (await item.load()).text(), 'sample');
});

test('failed materialization can be retried and does not poison previews', async t => {
  const original = new File(['sample'], 'clip.txt', {type:'text/plain'});
  const stream = t.mock.method(original, 'stream');
  stream.mock.mockImplementationOnce(() => {throw new Error('Busy');});
  const [item] = fromFiles([original], 'clipboard');
  await assert.rejects(item.load(), /Copy the file again/);
  assert.equal(await item.load({maxBytes: original.size}), original);
  assert.equal(await (await item.load()).text(), 'sample');
  assert.equal(stream.mock.callCount(), 2);
});

test('clipboard identity keeps the released format, including names that are not valid UTF-16', async () => {
  const bytes = 'letter';
  const hex = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(bytes))).toString('hex');
  const items = fromFiles(['ছবি 1%.png', 'twin.png', 'twin.png'].map(name =>
    new File([bytes], name, {type:'image/png', lastModified:5})), 'clipboard');
  items[0].sourceName = 'bad\ud800.png';
  await verifyClips(items);
  assert.deepEqual(items.map(item => item.identity), [
    'clipboard:' + hex + ':bad%EF%BF%BD.png:0',
    'clipboard:' + hex + ':twin.png:0',
    'clipboard:' + hex + ':twin.png:1',
  ]);
  assert.ok(items.every(item => item.clipKey === hex));
  const [bangla] = fromFiles([new File([bytes], 'ছবি 1%.png', {type:'image/png', lastModified:5})], 'clipboard');
  await verifyClips([bangla]);
  assert.equal(bangla.identity, 'clipboard:' + hex + ':' + encodeURIComponent('ছবি 1%.png') + ':0');
});

test('cancelled verification assigns no identity and leaves nothing pending', async t => {
  const files = ['a', 'b', 'c'].map(name => new File([name], name + '.png', {type:'image/png', lastModified:5}));
  const items = fromFiles(files, 'clipboard');
  const hold = Promise.withResolvers();
  const started = Promise.withResolvers();
  const digest = t.mock.method(crypto.subtle, 'digest', async () => {
    started.resolve();
    await hold.promise;
    return new ArrayBuffer(32);
  });
  const controller = new AbortController();
  const work = verifyClips(items, {signal: controller.signal});
  await started.promise;
  controller.abort();
  assert.ok(items.every(item => item.pending === false), 'cancelling must not wait for a stuck file');
  hold.resolve();
  await work;
  assert.ok(items.every(item => !item.clipKey && !item.identity));
  assert.ok(digest.mock.callCount() <= 2);
  assert.equal(await (await items[2].load()).text(), 'c');
});

test('only images wait for an identity, and refused ones are never read', async t => {
  const picture = new File(['x'], 'x.png', {type:'image/png', lastModified:5});
  const note = new File(['x'], 'x.txt', {type:'text/plain', lastModified:5});
  const streams = [picture, note].map(file => t.mock.method(file, 'stream'));
  const items = fromFiles([picture, note], 'clipboard');
  assert.deepEqual(items.map(item => item.pending), [true, false]);
  assert.equal('pending' in fromFiles([picture])[0], false);
  await verifyClips(items, {allowed: () => false});
  assert.deepEqual(items.map(item => item.pending), [false, false]);
  assert.ok(streams.every(stream => stream.mock.callCount() === 0));
});
