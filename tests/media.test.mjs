import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setImmediate as flush } from 'node:timers/promises';
import { createThumbnails } from '../sleight/media/thumbs.js';
import { previewFile } from '../sleight/media/preview.js';
import { downloads } from '../sleight/sources/inputs.js';

const MB = 1024 ** 2;

// Install only the web APIs exercised by a single test, then restore their descriptors.
function globals(t, values) {
  for (const [key, value] of Object.entries(values)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
    t.after(() => previous ? Object.defineProperty(globalThis, key, previous) : delete globalThis[key]);
  }
}

test('download reads reject changed files, cap preview bytes and propagate aborts', async t => {
  globals(t, { chrome: {
    extension: { isAllowedFileSchemeAccess: async () => true },
    downloads: { search: async () => [
      { state: 'complete', id: 1, filename: '/test/file.png', fileSize: 4 },
    ] },
  } });
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('moved'));
  const [item] = await downloads();
  await assert.rejects(item.load({maxBytes: 2}), /too large/);
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(item.load(), /changed since/);
  await assert.rejects(item.load({maxBytes: 4}), /too large/);
  const abort = new AbortController();
  fetch.mock.mockImplementation(async (_url, {signal}) => {
    assert.equal(signal, abort.signal);
    abort.abort();
    return new Response('data');
  });
  await assert.rejects(item.load({signal: abort.signal}), {name: 'AbortError'});
});

const tile = () => ({ isConnected: true, replaceChildren(node) { this.image = node; } });
const png = new File(['data'], 'image.png', { type: 'image/png' });
const sample = extra => ({
  source: 'download', name: png.name, type: png.type, downloadId: 12, size: png.size,
  time: 1, load: async () => png, ...extra,
});

function thumbHarness(t, dimensions = [1200, 300]) {
  const observed = new Set();
  const requests = [];
  let intersect;
  let stops = 0;
  globals(t, {
    // Fixed, so machines with one or two cores don't get the low-memory limits.
    navigator: { hardwareConcurrency: 8, deviceMemory: 8 },
    IntersectionObserver: class {
      constructor(fn) { intersect = fn; }
      observe(node) { observed.add(node); }
      unobserve(node) { observed.delete(node); }
      disconnect() { observed.clear(); }
    },
    Image: class {
      set src(value) {
        [this.naturalWidth, this.naturalHeight] = dimensions;
        queueMicrotask(() => this.onload());
      }
      async decode() {}
    },
    Worker: class {
      postMessage({ id, width, height }) {
        requests.push([width, height]);
        const blob = new Blob(['tile'], {type: 'image/webp'});
        queueMicrotask(() => this.onmessage({data: {id, blob}}));
      }
      terminate() { stops++; }
    },
  });
  const service = createThumbnails({cache: false});
  t.after(() => service.destroy());
  return {
    service, observed, requests, stops: () => stops,
    expose: () => intersect([...observed].map(target => ({target, isIntersecting: true}))),
  };
}

test('thumbnail work skips unavailable, remote, oversize and non-raster sources', async t => {
  const { service, expose, observed, requests } = thumbHarness(t);
  const load = t.mock.fn(async () => png);
  for (const patch of [{locked:true}, {networkShare:true}, {size:0}, {size:33 * MB},
    {name:'a.svg'}, {name:'a.pdf'}]) {
    service.observe(tile(), sample({load, ...patch}));
  }
  assert.equal(observed.size, 0);
  expose();
  await flush();
  assert.equal(load.mock.callCount(), 0);
  assert.equal(requests.length, 0);
});

test('visible thumbnail and tray share one resize and reuse memory, revoking object URLs', async t => {
  const {service, expose, requests, stops} = thumbHarness(t);
  const created = t.mock.method(URL, 'createObjectURL');
  const revoked = t.mock.method(URL, 'revokeObjectURL');
  const load = t.mock.fn(async () => png);
  const item = sample({load});
  const card = tile(), tray = tile(), refreshed = tile();
  service.observe(card, item);
  service.observe(tray, item);
  assert.equal(load.mock.callCount(), 0);
  expose();
  await flush();
  assert.equal(card.image.className, 'thumb fit');
  assert.equal(tray.image.className, 'thumb fit');
  assert.notEqual(card.image, tray.image);
  service.reset();
  service.observe(refreshed, item);
  expose();
  await flush();
  assert.equal(refreshed.image.className, 'thumb fit');
  assert.equal(load.mock.callCount(), 1);
  assert.equal(load.mock.calls[0].arguments[0].maxBytes, 32 * MB);
  assert.deepEqual(requests, [[420, 105]]);
  assert.equal(created.mock.callCount(), 4);
  assert.deepEqual(new Set(revoked.mock.calls.map(c => c.arguments[0])), new Set(created.mock.calls.map(c => c.result)));
  service.destroy();
  assert.equal(stops(), 1);
});

test('only two loads run concurrently, reset cancels them and abandons queued work', async t => {
  const {service, expose, requests} = thumbHarness(t);
  const pending = Promise.withResolvers();
  const signals = [];
  const load = ({signal}) => { signals.push(signal); return pending.promise; };
  const rows = Array.from({length: 30}, tile);
  for (const row of rows) service.observe(row, sample({load}));
  expose();
  assert.equal(signals.length, 2);
  service.reset();
  assert.ok(signals.every(signal => signal.aborted));
  pending.resolve(png);
  await flush();
  assert.equal(signals.length, 2);
  assert.equal(requests.length, 0);
  assert.ok(rows.every(row => !row.image));
});

test('oversize decoded geometry retains the original tile icon', async t => {
  const {service, expose, requests} = thumbHarness(t, [9000, 5000]);
  const card = tile();
  service.observe(card, sample());
  expose();
  await flush();
  assert.equal(requests.length, 0);
  assert.equal(card.image, undefined);
});

const clip = extra => sample({source: 'clipboard', downloadId: undefined, ...extra});
const digest = byte => byte.repeat(32);

test('peek returns finished work only, never reads, and does not reorder memory', async t => {
  const {service, expose} = thumbHarness(t);
  const load = t.mock.fn(async () => png);
  const item = clip({id: 'clipboard:0', load});
  assert.equal(service.peek(item), null);
  service.observe(tile(), item);
  assert.equal(service.peek(item), null);
  assert.equal(load.mock.callCount(), 0);
  expose();
  await flush();
  assert.ok(service.peek(item) instanceof Blob);
  assert.equal(service.peek({...item, locked: true}), null, 'a revoked grant hides the thumbnail');
  assert.equal(service.peek({...item, name: 'report.txt', type: 'text/plain'}), null);
  // Fill the other 47 places, asking for the first one all along.
  for (let i = 1; i < 48; i++) {
    service.observe(tile(), clip({id: 'clipboard:' + i}));
    expose();
    await flush();
    assert.ok(service.peek(item));
  }
  service.observe(tile(), clip({id: 'clipboard:48'}));
  expose();
  await flush();
  assert.equal(service.peek(item), null, 'peeking does not extend the life of an entry');
  assert.equal(load.mock.callCount(), 1);
  service.destroy();
  assert.equal(service.peek(clip({id: 'clipboard:48'})), null);
});

test('files without a catalog ID are known by object, a refreshed listing by ID and revision', async t => {
  const {service, expose} = thumbHarness(t);
  const load = t.mock.fn(async () => png);
  const plain = clip({load});
  service.observe(tile(), plain);
  expose();
  await flush();
  assert.ok(service.peek(plain));
  assert.equal(service.peek({...plain}), null, 'equal name, size and date prove nothing');
  const row = sample({id: 'download:12', load});
  service.observe(tile(), row);
  expose();
  await flush();
  assert.equal(load.mock.callCount(), 2);
  const refreshed = tile();
  service.observe(refreshed, {...row});
  expose();
  await flush();
  assert.ok(service.peek({...row}));
  assert.ok(refreshed.image);
  assert.equal(load.mock.callCount(), 2);
  for (const change of [{time: 2}, {size: 5}, {revision: 'b'}, {id: 'download:13'}]) {
    assert.equal(service.peek({...row, ...change}), null);
  }
});

test('a clip keeps its thumbnail through verification and shares it with equal bytes only', async t => {
  const {service, expose, requests} = thumbHarness(t);
  const load = t.mock.fn(async () => png);
  const item = clip({id: 'clipboard:first', load});
  const strip = tile(), tray = tile(), again = tile();
  service.observe(strip, item);
  service.observe(tray, item);
  expose();
  await flush();
  assert.equal(load.mock.callCount(), 1);
  item.clipKey = digest('ab');
  assert.ok(service.peek(item), 'verification alone must not lose the thumbnail');
  service.observe(again, item);
  expose();
  await flush();
  assert.ok(again.image);
  const copy = clip({id: 'clipboard:second', clipKey: digest('ab'), load});
  service.observe(tile(), copy);
  expose();
  await flush();
  assert.ok(service.peek(copy));
  assert.equal(load.mock.callCount(), 1);
  assert.equal(requests.length, 1);
  // The same name, size and date with other bytes, and one never verified.
  for (const other of [clip({id: 'clipboard:third', clipKey: digest('cd'), load}), clip({id: 'clipboard:fourth', load})]) {
    assert.equal(service.peek(other), null);
    service.observe(tile(), other);
    expose();
    await flush();
  }
  assert.equal(load.mock.callCount(), 3);
});

test('a digest that arrives mid-read neither splits the job nor strands a waiting tile', async t => {
  const {service, observed, expose, requests} = thumbHarness(t);
  const reading = Promise.withResolvers();
  const load = t.mock.fn(() => reading.promise);
  const item = clip({id: 'clipboard:first', load});
  const strip = tile(), tray = tile(), later = tile();
  service.observe(later, item);
  observed.delete(later);
  service.observe(strip, item);
  expose();
  item.clipKey = digest('ab');
  service.observe(tray, item);
  expose();
  assert.equal(load.mock.callCount(), 1);
  reading.resolve(png);
  await flush();
  assert.ok(strip.image);
  assert.ok(tray.image);
  observed.add(later);
  expose();
  await flush();
  assert.ok(later.image, 'a tile observed before the digest still finds the finished work');
  assert.equal(load.mock.callCount(), 1);
  assert.equal(requests.length, 1);
});

// Tiny modal fixture exercises the local preview path without rendering or navigating.
function previewHarness(t) {
  class Node extends EventTarget {
    constructor(tag) { super(); this.tag = tag; this.children = []; }
    setAttribute(name, value) { this[name] = value; }
    removeAttribute(name) { delete this[name]; }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
    showModal() { this.open = true; }
    close() { this.dispatchEvent(new Event('close')); }
    remove() { body.children = body.children.filter(el => el !== this); }
    load() { this.stopped = true; }
  }
  const body = new Node('body');
  globals(t, {document: {
    body, createElement: tag => new Node(tag),
    createElementNS: (_ns, tag) => new Node(tag),
    querySelector: () => body.children[0],
  }});
  return body;
}

test('HTML preview is inert, bounded plain text and only one preview can open', async t => {
  const body = previewHarness(t);
  const text = '<script>example()</script>' + 'x'.repeat(150 * 1024);
  const done = previewFile(new File([text], 'notes.html'));
  // The first one is still waiting for its stylesheet at this point.
  await previewFile(new File([], 'second.txt'));
  const dialog = body.children[0];
  await flush();
  assert.equal(body.children.length, 1);
  const [, stage, tools] = dialog.children;
  assert.equal(stage.children[0].tag, 'pre');
  assert.equal(stage.children[0].textContent, text.slice(0, 128 * 1024));
  assert.match(tools.children[0], /128 KB/);
  dialog.close();
  await done;
  assert.equal(body.children.length, 0);
});

test('video opens locally with metadata only, and closing stops playback and revokes its URL', async t => {
  const body = previewHarness(t);
  const revoke = t.mock.method(URL, 'revokeObjectURL');
  const done = previewFile(new File(['fake bytes'], 'clip.mp4'));
  await flush();
  const dialog = body.children[0];
  const video = dialog.children[1].children[0];
  const url = video.src;
  assert.match(url, /^blob:/);
  assert.equal(video.preload, 'metadata');
  assert.equal(video.disableRemotePlayback, true);
  dialog.close();
  await done;
  assert.ok(video.stopped);
  assert.equal(video.src, undefined);
  assert.equal(revoke.mock.calls[0].arguments[0], url);
});

test('oversized PDF and image stop before decoding', async t => {
  const body = previewHarness(t);
  for (const [name, limit] of [['large.pdf', 32], ['large.jpg', 40]]) {
    const done = previewFile({name, size: limit * MB + 1});
    await flush();
    const dialog = body.children[0];
    assert.match(dialog.children[1].children[0].textContent, new RegExp(limit + ' MB'));
    dialog.close();
    await done;
  }
});

// Minimal valid one-page PDF containing a single blue square.
function samplePdf() {
  let text = '%PDF-1.4\n';
  const content = '0 0 1 rg 0 0 64 64 re f\n';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /Resources << >> /MediaBox [0 0 64 64] /Contents 4 0 R >>',
    '<< /Length ' + content.length + ' >>\nstream\n' + content + 'endstream',
  ];
  let xref = 'xref\n0 5\n0000000000 65535 f \n';
  objects.forEach((obj, i) => {
    xref += String(text.length).padStart(10, '0') + ' 00000 n \n';
    text += (i + 1) + ' 0 obj\n' + obj + '\nendobj\n';
  });
  text += xref + 'trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n' + text.length + '\n%%EOF\n';
  return new TextEncoder().encode(text);
}

test('bundled PDF.js modules render an actual PDF to a checked pixel', async t => {
  let native;
  try { native = createRequire(import.meta.url)('@napi-rs/canvas'); }
  catch { return t.skip('Optional @napi-rs/canvas unavailable'); }
  const {DOMMatrix, Path2D, ImageData, createCanvas} = native;
  globals(t, { DOMMatrix, Path2D, ImageData });
  const pdf = await import('../sleight/vendor/pdf.mjs');
  pdf.GlobalWorkerOptions.workerSrc = new URL('../sleight/vendor/pdf.worker.mjs', import.meta.url).href;
  const loading = pdf.getDocument({
    data: samplePdf(), isEvalSupported: false, enableXfa: false, useWorkerFetch: false, useWasm: false,
  });
  t.after(() => loading.destroy());
  const doc = await loading.promise;
  assert.equal(doc.numPages, 1);
  const page = await doc.getPage(1);
  const canvas = createCanvas(64, 64);
  await page.render({canvas, viewport: page.getViewport({scale: 1}), annotationMode: pdf.AnnotationMode.DISABLE}).promise;
  assert.deepEqual([...canvas.getContext('2d').getImageData(10, 10, 1, 1).data], [0, 0, 255, 255]);
  page.cleanup();
});
