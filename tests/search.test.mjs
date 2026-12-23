import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {Catalog} from '../sleight/core/catalog.js';
import {SearchIndex, filterItems} from '../sleight/core/search.js';

const MiB = 1024 ** 2;
const names = rows => rows.map(item => item.name);
const txt = (name, text = 'Text') => new File([text], name, {type:'text/plain', lastModified:1700000000000});
const sample = (name, time, size) => ({name, time, size, id:name, source:'download'});

function setGlobal(t, name, value) {
  const old = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, {value, configurable:true, writable:true});
  t.after(() => {
    if (old) Object.defineProperty(globalThis, name, old);
    else delete globalThis[name];
  });
}

test('natural date, size and type filters combine with filename terms and explicit filters', () => {
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate()-1, 12);
  const files = [
    sample('invoice.pdf', yesterday.getTime(), 1),
    sample('invoice.txt', today.getTime(), 2),
    sample('city.png', 42, MiB / 2),
    sample('my.jpg', 42, 2 * MiB),
    sample('machine_learning.pdf', 42, MiB),
    sample('machine_learning.docx', 42, MiB),
  ];
  const find = (query, kind) => names(filterItems(files, {query,kind}));
  assert.deepEqual(find('invoice from yesterday'), ['invoice.pdf']);
  assert.deepEqual(find('invoice today'), ['invoice.txt']);
  assert.deepEqual(find('PDF about machine learning'), ['machine_learning.pdf']);
  assert.deepEqual(find('images under 2 MB'), ['city.png']);
  assert.deepEqual(find('photos <=2MB'), ['city.png','my.jpg']);
  assert.deepEqual(find('pictures over 0.5 mb'), ['my.jpg']);
  assert.deepEqual(find('PDF less than 1MB', 'image'), []);
  assert.deepEqual(find('type:png at most 512 kB'), ['city.png']);
  assert.deepEqual(find('10kb receipt'), []);
  assert.deepEqual(find('__proto__'), []);
});

test('metadata is normalized once per item and carries no file-loading dependency', () => {
  const index = new SearchIndex();
  let lookups = 0;
  const file = {get name() { lookups++; return 'RésumÉ.pdf'; }, load() {assert.fail('Opened a file');}};
  assert.deepEqual(index.filter([file], {query:'résumé'}), [file]);
  const before = lookups;
  for (const query of ['res','rsm','pdf','resume']) {
    assert.deepEqual(index.filter([file], {query}), [file]);
  }
  assert.equal(lookups, before);
});

test('catalog search uses visible items only and keeps order shared with previews', async () => {
  const c = new Catalog({accept:'.txt,image/*'});
  const [copy] = c.add([txt('a.txt','selected content')], 'local');
  const row = {...copy, id:'other', source:'download', name:'b.txt'};
  const never = async () => assert.fail('This item was not authorized');
  c.set('download', [
    {...row, locked:true, load:never},
    {...row, id:'shared', networkShare:true, load:never},
    {...row, id:'wrong', name:'c.pdf', type:'application/pdf', load:never},
    {...row, id:'unavailable', load:async () => { throw Error('No access'); }},
  ]);
  const [pic] = c.add([new File(['x'], 'a.png', {type:'image/png'})], 'local');
  c.set('pinned', [{...copy,source:'pinned',id:'pin',name:'pinned.txt',load:never}]);
  let ranking;
  c.rankItems = (items, context) => { ranking = context; return items.reverse(); };
  const view = c.view('recent');
  assert.deepEqual(c.itemsForSource('recent'), [...view.quick,...view.items]);
  assert.deepEqual(ranking,{source:'recent',query:'',kind:'all'});
  assert.equal(c.view('recent','selected content').items.length, 0);
  const progress = [];
  const scan = await c.indexContents('recent', {kind:'text', onProgress:p => progress.push(p)});
  assert.equal(scan.indexed, 1);
  assert.equal(scan.total, 2);
  assert.equal(scan.skipped, 1);
  assert.deepEqual(progress.map(p => p.done), [0,1,2]);
  assert.deepEqual(c.itemsForSource('recent','selected content'), [copy]);
  assert.deepEqual(c.itemsForSource('pinned','selected content'), []);
  assert.deepEqual(c.itemsForSource('recent','images'), [pic]);
  c.clearIndex();
  assert.deepEqual(c.itemsForSource('recent','selected content'), []);
});

test('scan caps candidates, byte cost, and embedded text length', async () => {
  const c = new Catalog({accept:''});
  const first = txt('1.txt', 'alpha ' + 'x'.repeat(32768) + ' secret');
  const files = [first,...Array.from({length:30}, (_,i)=>txt('demo-'+i+'.txt'))];
  const [item] = c.add(files, 'local');
  const scan = await c.indexContents('recent');
  assert.equal(scan.total, 24);
  assert.equal(scan.limited, true);
  assert.deepEqual(c.itemsForSource('recent', 'alpha'), [item]);
  assert.deepEqual(c.itemsForSource('recent', 'secret'), []);
  const downloads = Array.from({length:8}, (_, i) => ({
    ...sample('demo-'+i+'.txt', 1, 8*MiB), load: async () => txt('demo-'+i+'.txt'),
  }));
  downloads.push({...sample('big.txt', 2, 8*MiB + 1), load:async () => assert.fail('Too large')});
  c.set('download', downloads);
  c.set('local', []);
  const second = await c.indexContents('recent');
  assert.equal(second.total, 6);
  assert.equal(second.skipped, 6);
  assert.equal(second.limited, true);
});

test('clearing the picker cancels a hanging read and discards all partial results', async () => {
  const c = new Catalog({accept:''});
  const started = Promise.withResolvers();
  const stale = Promise.withResolvers();
  c.add([txt('first.txt', 'banana')], 'local');
  c.set('download', [{...sample('mock.txt', 1, 6), load: () => {
    started.resolve();
    return stale.promise;
  }}]);
  const scan = c.indexContents('recent');
  await started.promise;
  c.clearIndex();
  await assert.rejects(scan, {name:'AbortError'});
  stale.resolve(txt('mock.txt','banana'));
  assert.deepEqual(c.itemsForSource('recent','banana'), []);
  const cancel = new AbortController();
  cancel.abort();
  await assert.rejects(c.indexContents('recent', {signal:cancel.signal}), {name:'AbortError'});
});

test('refreshed sources preserve unchanged terms and invalidate modified or locked files', async () => {
  const c = new Catalog({accept:''});
  const entry = {...sample('notes.txt', 1, 5), load: () => txt('notes.txt','mango')};
  c.set('download', [entry]);
  await c.indexContents('recent');
  c.set('download', [{...entry}]);
  assert.equal(c.itemsForSource('recent','mango').length, 1);
  c.set('download', [{...entry, time: 2}]);
  assert.equal(c.itemsForSource('recent','mango').length, 0);
  await c.indexContents('recent');
  c.set('download', [{...entry, time: 2, locked:true}]);
  assert.equal(c.itemsForSource('recent','mango').length, 0);
});

test('optional browser text detection reads raster images only, then releases their URLs', async t => {
  const c = new Catalog({accept:''});
  const [image] = c.add([new File(['raster'], 'Screenshot.png', {type:'image/png'}),
    new File(['vector'], 'drawing.svg', {type:'image/svg+xml'})], 'local');
  const load = t.mock.method(image, 'load');
  setGlobal(t, 'TextDetector', undefined);
  assert.equal((await c.indexContents('recent')).ocrSupported, false);
  assert.equal(load.mock.callCount(), 0);
  const revoke = t.mock.method(URL, 'revokeObjectURL');
  setGlobal(t, 'Image', class {
    naturalWidth = 320;
    naturalHeight = 110;
    set src(url) { queueMicrotask(() => this.onload()); }
    removeAttribute() {}
  });
  setGlobal(t, 'TextDetector', class {
    async detect() {return [{rawValue:'deadline'},{rawValue:'2026'}];}
  });
  assert.equal((await c.indexContents('recent')).total, 0);
  assert.equal(load.mock.callCount(), 0, 'OCR must require separate consent even if supported');
  const scan = await c.indexContents('recent', {recognizeImages:true});
  assert.equal(scan.ocrSupported, true);
  assert.equal(scan.total, 1);
  assert.equal(scan.indexed, 1);
  assert.equal(revoke.mock.callCount(), 1);
  assert.deepEqual(c.itemsForSource('recent', 'screenshot containing 2026'), [image]);
});

function textPdf() {
  const content = 'BT /F1 12 Tf 20 30 Td (Machine learning) Tj ET\n';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 5 0 R >> >> /MediaBox [0 0 200 100] /Contents 4 0 R >>',
    '<< /Length '+content.length+' >>\nstream\n'+content+'endstream',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let text = '%PDF-1.4\n';
  let xref = 'xref\n0 6\n0000000000 65535 f \n';
  objects.forEach((obj, i) => {
    xref += String(text.length).padStart(10, '0') + ' 00000 n \n';
    text += (i + 1) + ' 0 obj\n' + obj + '\nendobj\n';
  });
  return text + xref + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + text.length + '\n%%EOF\n';
}

test('the local PDF reader indexes real embedded text, no OCR or network needed', async t => {
  let native;
  try { native = createRequire(import.meta.url)('@napi-rs/canvas'); }
  catch { return t.skip('Optional @napi-rs/canvas unavailable'); }
  for (const key of ['DOMMatrix','Path2D','ImageData']) setGlobal(t,key,native[key]);
  const c = new Catalog({accept:'.pdf'});
  const [item] = c.add([new File([textPdf()], 'paper.pdf', {type:'application/pdf'})], 'local');
  const scan = await c.indexContents('recent');
  assert.equal(scan.indexed, 1);
  assert.deepEqual(c.itemsForSource('recent','PDF about machine learning'), [item]);
});

test('an explicit type matches only format metadata, never a word in a filename or excerpt', () => {
  const files = ['PNG guide.pdf','image.png','PNG notes.jpg','JPEG.png','photo.jpeg','x.ipynb'].map(name=>sample(name,1,40));
  const index = new SearchIndex();
  index.store(files[0],'type:png images');
  const find = query => names(index.filter(files,{query}));
  assert.deepEqual(find('type:png'),['image.png','JPEG.png']);
  assert.deepEqual(find('type:image/png'),find('type:png'));
  assert.deepEqual(find('type:.jpg'),['PNG notes.jpg','photo.jpeg']);
  assert.deepEqual(find('type:ipynb'),['x.ipynb']);
  assert.equal(find('type:image').length,4);
});
