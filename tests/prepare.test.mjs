import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { planBatch, initialOptions, imageOptions, presetKey } from '../sleight/media/prepare-model.js';
import { runBatch } from '../sleight/media/prepare-batch.js';
import { transform } from '../sleight/media/prepare-worker.js';

function source(name, type, text = name) {
  const file = new File([text], name, {type, lastModified: 123});
  return { name, type, size:file.size, load:async () => file };
}
const photo = source('Beach.png', 'image/png');
const pdf = source('Final.pdf', 'application/pdf');
const signal = () => new AbortController().signal;
const noop = () => {};

test('image presets use exact origins, omit names, suppress private access and adapt to field rules', () => {
  const field = {origin:'https://example.com:10443', accept:'.jpeg', maxBytes:2100999};
  globalThis.chrome = {extension:{inIncognitoContext:false}};
  assert.equal(presetKey(field), 'sleight:prepare:https://example.com:10443');
  assert.notEqual(presetKey(field), presetKey({origin:'https://example.com'}));
  chrome.extension.inIncognitoContext = true;
  assert.equal(presetKey(field), null);
  const saved = imageOptions({name:'Confidential', type:'image/png', edge:'4096', kb:'3000', strip:true});
  assert.deepEqual(saved, {edge:4096, kb:3000, type:'image/png', strip:true});
  const initial = initialOptions([photo], field, saved);
  assert.deepEqual(initial, {edge:4096, kb:2100, type:'image/jpeg', strip:true});
  assert.equal(initialOptions([photo], field, {...saved,kb:800}).kb, 800);
  const [row] = planBatch([photo], field.accept, initial);
  assert.equal(row.name, 'Beach.jpeg');
  assert.equal(row.limit, 2100000);
  assert.equal(row.encode, true);
});

test('batch plans validate all filenames, extensions, supported image formats and limits before reading', () => {
  assert.deepEqual(planBatch([pdf, photo], '', {name:'Draft', type:'image/webp'}).map(x => x.name),
    ['Draft-01.pdf', 'Draft-02.webp']);
  assert.equal(planBatch([pdf], '', {name:'Report.PDF'})[0].name, 'Report.pdf');
  assert.equal(planBatch([photo], '', {strip:true})[0].force, true);
  for (const name of ['.', '..', 'Windows\\Draft', 'bad/dir', 'CON', 'nul.txt', 'CV?', 'a'.repeat(260)]) {
    assert.throws(() => planBatch([pdf], '', {name}), /name/);
  }
  assert.throws(() => planBatch([photo], '.jpeg', {type:'image/webp'}), /format/);
  assert.throws(() => planBatch([photo], '', {edge:24576}), /edge/);
  assert.throws(() => planBatch([photo], '', {kb:-1}), /size/);
  assert.throws(() => planBatch([{...photo,size:41*1024**2}], '', {strip:true}), /40 MB/);
});

test('rename only preserves original bytes, extension, MIME and timestamp and leaves unmodified files lazy', async t => {
  const plan = planBatch([pdf, photo], '', {name:'Sleight'});
  const output = await runBatch(plan, signal(), noop);
  const [a,b] = output.map(x => x.file);
  assert.equal(a.name, 'Sleight-01.pdf');
  assert.equal(b.name, 'Sleight-02.png');
  assert.equal(a.lastModified, 123);
  assert.equal(a.type, 'application/pdf');
  assert.equal(await a.text(), 'Final.pdf');
  assert.equal(await b.text(), 'Beach.png');
  assert.equal((await photo.load()).name, 'Beach.png');
  const read = t.mock.method(pdf,'load');
  const [unchanged] = await runBatch(planBatch([pdf],'',{strip:true}), signal(), noop);
  assert.equal(unchanged.file, null);
  assert.equal(read.mock.callCount(), 0);
});

test('batch worker runs one item at a time, preserving null slots for unchanged items', async () => {
  let running = false, workers = 0, terminated = 0;
  globalThis.Worker = class {
    constructor() { workers++; }
    postMessage(data) {
      assert.equal(running, false);
      running = true;
      setImmediate(() => {
        running = false;
        this.onmessage({data:{blob:new Blob([data.file],{type:data.type}),w:1,h:1}});
      });
    }
    terminate() { terminated++; }
  };
  const other = source('Night.png', 'image/png');
  const plan = planBatch([photo, pdf, other], '', {type:'image/jpeg'});
  const rows = await runBatch(plan, signal(), noop);
  assert.deepEqual(rows.map(row => row.file?.name ?? null), ['Beach.jpg',null,'Night.jpg']);
  assert.equal(rows[0].file.type, 'image/jpeg');
  assert.equal(workers, 1);
  assert.equal(terminated, 1);
});

test('cancellation terminates pending image work and prevents reading later files', async t => {
  const controller = new AbortController();
  let stopped = false;
  globalThis.Worker = class {
    postMessage() { controller.abort(); }
    terminate() { stopped = true; }
  };
  const read = t.mock.method(pdf,'load');
  const rows = planBatch([photo,pdf], '', {strip:true, name:'Cancelled'});
  await assert.rejects(runBatch(rows, controller.signal, noop), {name:'AbortError'});
  assert.equal(stopped, true);
  assert.equal(read.mock.callCount(), 0);
});

let canvas;
try { canvas = createRequire(import.meta.url)('@napi-rs/canvas'); } catch { /* optional pixel test */ }

test('worker produces a measured JPEG with white transparency, bounded dimensions and accurate preview images', {skip:!canvas}, async () => {
  globalThis.OffscreenCanvas = function(width, height) {
    const surface = canvas.createCanvas(width, height);
    // Adapt the optional canvas encoder to the browser's OffscreenCanvas API.
    surface.convertToBlob = async ({type,quality=1}) =>
      new Blob([surface.toBuffer(type, Math.round(quality * 100))], {type});
    return surface;
  };
  let closes = 0;
  globalThis.createImageBitmap = async file => {
    const image = await canvas.loadImage(Buffer.from(await file.arrayBuffer()));
    image.close = () => { closes++; };
    return image;
  };
  const original = canvas.createCanvas(240, 160);
  const ctx = original.getContext('2d');
  ctx.fillStyle = '#f00';
  ctx.fillRect(0,0,120,160);
  const file = new File([original.toBuffer('image/png')], 'raw.png', {type:'image/png'});
  const row = await transform({file, type:'image/jpeg', edge:120, limit:15000, force:true});
  assert.equal(row.blob.type, 'image/jpeg');
  assert.ok(row.blob.size > 0 && row.blob.size < 15000);
  assert.deepEqual([row.width,row.height,row.w,row.h], [240,160,120,80]);
  assert.equal(row.before.type, 'image/png');
  assert.equal(row.after.type, 'image/png');
  assert.equal(closes, 2);
  for (const blob of [row.blob, row.after]) {
    const bitmap = await createImageBitmap(blob);
    const dest = canvas.createCanvas(120,80).getContext('2d');
    dest.drawImage(bitmap, 0, 0);
    assert.ok([...dest.getImageData(100,40,1,1).data].every(v => v >= 250));
  }
  assert.deepEqual(await transform({file, type:'image/png', edge:500, force:false}), {});
});
