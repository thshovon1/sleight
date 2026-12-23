import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setImmediate as settle } from 'node:timers/promises';
import { createThumbnails } from '../sleight/media/thumbs.js';
import { videoPoster, createPdfPosters } from '../sleight/media/posters.js';

const MB = 1024 ** 2;
const tile = () => ({ isConnected: true, replaceChildren(image) { this.image = image; } });
const input = (name, type) => {
  const file = new File(['sample'], name, {type});
  return {name, type, size:file.size, source:'download', downloadId:11, time:123, load:async () => file};
};

function setup(t, override) {
  for (const [key, value] of Object.entries(override)) {
    const before = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {value, configurable:true, writable:true});
    t.after(() => before ? Object.defineProperty(globalThis, key, before) : delete globalThis[key]);
  }
}

function gallery(t, {memory=8, privateWindow=false}={}) {
  const intersection = [];
  const idle = [];
  const storage = t.mock.fn(() => { throw Error('No persistent storage expected'); });
  setup(t, {
    IntersectionObserver: class {
      constructor(callback) { this.callback = callback; intersection.push(this); }
      targets = new Set();
      observe(element) { this.targets.add(element); }
      unobserve(element) { this.targets.delete(element); }
      disconnect() { this.targets.clear(); }
      show(...nodes) {
        this.callback(nodes.filter(el => this.targets.has(el)).map(target => ({ target, isIntersecting:true })));
      }
    },
    navigator:{deviceMemory:memory, hardwareConcurrency:8},
    chrome:{extension:{inIncognitoContext:privateWindow}},
    indexedDB:{open:storage},
    Image: class {
      naturalWidth = 130;
      naturalHeight = 160;
      set src(value) { queueMicrotask(() => this.onload?.()); }
      async decode() {}
    },
    Worker: class {
      postMessage({id}) {
        queueMicrotask(() => this.onmessage({data:{id,blob:new Blob(['webp'])}}));
      }
      terminate() {}
    },
    requestIdleCallback: fn => idle.push(fn),
    cancelIdleCallback: () => { idle.length = 0; },
  });
  const service = createThumbnails();
  t.after(() => service.destroy());
  return {service, visible:intersection.pop(), ahead:intersection.pop(), idle, storage};
}

test('unsupported, conflicting, locked or oversized media do not trigger reads', async t => {
  const {service, visible, ahead} = gallery(t);
  const pdf = input('paper.pdf','application/pdf');
  const video = input('filming.mp4','video/mp4');
  for (const item of [{...pdf, size:12 * MB + 1}, {...video, size:32 * MB + 1},
    {...pdf, locked:true}, {...video, networkShare:true}, {...pdf,type:'image/png'}]) {
    service.observe(tile(),item);
  }
  assert.equal(visible.targets.size, 0);
  assert.equal(ahead.targets.size, 0);
});

test('private images and normal clipboard content never query IndexedDB, visible jobs win over idle work', async t => {
  for (const privateWindow of [true,false]) {
    const {service, visible, ahead, idle, storage} = gallery(t, {privateWindow});
    const order = [];
    const card = tile(), near = tile();
    for (const element of [near,card]) {
      const item = input('asset.png','image/png');
      if (!privateWindow) item.source = 'clipboard';
      const load = item.load;
      item.load = () => { order.push(element); return load(); };
      service.observe(element,item);
    }
    ahead.show(near,card);
    assert.deepEqual(order,[]);
    visible.show(card);
    await settle();
    assert.deepEqual(order,[card]);
    idle.shift()();
    await settle();
    assert.deepEqual(order,[card,near]);
    assert.equal(storage.mock.callCount(),0);
    service.destroy();
  }
});

test('a shared job stays alive until the last tile recycles and cannot paint a stale result', async t => {
  const {service, visible} = gallery(t);
  const card = tile(), tray = tile();
  const prior = input('snapshot.png','image/png');
  prior.source = 'capture';
  const pending = Promise.withResolvers();
  const read = prior.load;
  let signal;
  prior.load = t.mock.fn(options => {signal = options.signal; return pending.promise;});
  service.observe(card, prior);
  service.observe(tray, prior);
  visible.show(card,tray);
  assert.equal(prior.load.mock.callCount(), 1);
  service.unobserve(card);
  assert.equal(signal.aborted,false);
  service.unobserve(tray);
  assert.equal(signal.aborted,true);
  pending.resolve(await read());
  await settle();
  assert.equal(card.image,undefined);
  assert.equal(tray.image,undefined);
});

test('low-memory devices serialize work and evict the oldest of 17 resident thumbnails', async t => {
  const {service, visible, ahead} = gallery(t, {memory:2});
  assert.equal(ahead,undefined);
  const items = Array.from({length:17}, () => ({...input('photo.png','image/png'), source:'local'}));
  const reads = [];
  const tiles = items.map(item => {
    const element = tile();
    const load = item.load;
    item.load = () => { reads.push(item); return load(); };
    service.observe(element,item);
    return element;
  });
  visible.show(...tiles);
  assert.equal(reads.length,1);
  await settle();
  assert.equal(reads.length,17);
  service.observe(tiles[0],items[0]);
  visible.show(tiles[0]);
  await settle();
  assert.equal(reads.length,18);
});

function videoHarness(t) {
  const videos = [];
  const draws = [];
  const revoke = t.mock.method(URL,'revokeObjectURL');
  class Clip {
    videoWidth = 1920;
    videoHeight = 1080;
    removeAttribute(name) { delete this[name]; }
    load() { this.unloaded = true; }
  }
  setup(t, {
    document:{createElement(type) { assert.equal(type,'video'); const clip = new Clip(); videos.push(clip); return clip; }},
    OffscreenCanvas: class {
      constructor(w,h) { this.width = w; this.height = h; }
      getContext() { return {drawImage:(...args) => draws.push(args)}; }
      async convertToBlob({type}) {return new Blob(['data'],{type});}
    },
  });
  return {videos,draws,revoke};
}

test('video covers use a muted, bounded first frame and release the decoder on failure or cancellation', async t => {
  const {videos,draws,revoke} = videoHarness(t);
  const file = await input('animation.mp4','video/mp4').load();
  for (const action of ['ready','abort','error','oversize']) {
    const controller = new AbortController();
    const result = videoPoster(file,controller.signal);
    const video = videos.at(-1);
    assert.equal(video.muted,true);
    assert.equal(video.disableRemotePlayback,true);
    assert.ok(video.src.startsWith('blob:'));
    if (action === 'ready') {
      video.onloadeddata();
      assert.equal((await result).type,'image/webp');
      assert.deepEqual(draws[0].slice(1),[0,0,360,203]);
    } else {
      if (action === 'abort') controller.abort();
      if (action === 'error') video.onerror();
      if (action === 'oversize') {video.videoWidth = 30000; video.onloadedmetadata();}
      await assert.rejects(result);
    }
    assert.equal(video.src,undefined);
    assert.equal(video.unloaded,true);
  }
  assert.equal(revoke.mock.callCount(),4);
  assert.equal(draws.length,1);
});

test('one visible video or PDF at a time, with poster caching confined to memory', async t => {
  const {service, visible, storage} = gallery(t);
  const {videos} = videoHarness(t);
  const [a,b] = [tile(),tile()];
  service.observe(a, input('alpha.mp4','video/mp4'));
  service.observe(b, input('beta.mp4','video/mp4'));
  visible.show(a,b);
  await t.waitFor(() => assert.equal(videos.length,1));
  videos[0].onloadeddata();
  await t.waitFor(() => assert.equal(videos.length,2));
  videos[1].onloadeddata();
  await settle();
  assert.equal(a.image.className,'thumb video-cover');
  assert.equal(b.image.className,'thumb video-cover');
  assert.equal(storage.mock.callCount(),0);
});

// Actual PDF.js engine, a 1:2 page, and a solid red fill.
function redPdf() {
  const paint = '1 0 0 rg 0 0 100 200 re f\n';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /Resources << >> /MediaBox [0 0 100 200] /Contents 4 0 R >>',
    '<< /Length ' + paint.length + ' >>\nstream\n' + paint + 'endstream',
  ];
  let pdf = '%PDF-1.4\n';
  let xref = 'xref\n0 5\n0000000000 65535 f \n';
  for (const [index,obj] of objects.entries()) {
    xref += String(pdf.length).padStart(10,'0')+' 00000 n \n';
    pdf += (index+1)+' 0 obj\n'+obj+'\nendobj\n';
  }
  return new File([pdf,xref,'trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n',String(pdf.length),'\n%%EOF\n'],
    'red.pdf',{type:'application/pdf'});
}

test('real PDF thumbnails encode bounded WebP pixels and recover from corrupt files', async t => {
  let native;
  try { native = createRequire(import.meta.url)('@napi-rs/canvas'); }
  catch { return t.skip('Optional @napi-rs/canvas unavailable'); }
  const {DOMMatrix, Path2D, ImageData, createCanvas, loadImage} = native;
  function OffscreenCanvas(width, height) {
    const canvas = createCanvas(width, height);
    const encode = canvas.convertToBlob.bind(canvas);
    // This test dependency names the browser's "type" option "mime".
    canvas.convertToBlob = ({type,quality}) => encode({mime:type,quality});
    return canvas;
  }
  setup(t,{DOMMatrix,Path2D,ImageData,OffscreenCanvas});
  const poster = createPdfPosters();
  t.after(() => poster.stop());
  const {signal} = new AbortController();
  await assert.rejects(poster.render(new Blob(['Invalid PDF']),signal));
  const blob = await poster.render(redPdf(),signal);
  assert.equal(blob.type,'image/webp');
  const image = await loadImage(Buffer.from(await blob.arrayBuffer()));
  assert.deepEqual([image.width,image.height],[180,360]);
  const context = createCanvas(180,360).getContext('2d');
  context.drawImage(image,0,0);
  const [r,g,b] = context.getImageData(90,180,1,1).data;
  assert.ok(r>245 && g<10 && b<10);
});
