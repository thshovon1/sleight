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

const only = nodes => new Set(nodes);
const film = (id, extra) => ({...input('film.mp4','video/mp4'), id:'download:' + id, ...extra});
const photo = (id, extra) => ({...input('photo.png','image/png'), source:'local', id:'local:' + id, ...extra});

test('a requested preview stops the running poster, and its tile is retried afterwards', async t => {
  const {service, visible} = gallery(t);
  const {videos} = videoHarness(t);
  const [card,tray,next] = [tile(),tile(),tile()];
  service.observe(card, film(1));
  service.observe(tray, film(1));
  service.observe(next, film(2));
  visible.show(card,tray,next);
  await t.waitFor(() => assert.equal(videos.length,1));
  service.prioritize(true);
  service.prioritize(true);
  await settle();
  assert.equal(videos[0].unloaded,true);
  assert.equal(videos[0].src,undefined);
  assert.deepEqual(visible.targets, only([next,card,tray]), 'interrupted tiles wait for their position again');
  visible.show(card,tray);
  await settle();
  assert.equal(videos.length,1);
  service.prioritize(false);
  // The other poster kept its place in the queue and goes first.
  for (let index = 1; index < 3; index++) {
    await t.waitFor(() => assert.equal(videos.length,index + 1));
    videos[index].onloadeddata();
  }
  await t.waitFor(() => assert.ok(card.image && tray.image && next.image));
  assert.equal(card.image.className,'thumb video-cover');
  assert.equal(videos.length,3);
});

test('while a preview loads, visible images continue and nothing speculative starts', async t => {
  const {service, visible, ahead, idle} = gallery(t);
  const {videos} = videoHarness(t);
  const [card,near,cover] = [tile(),tile(),tile()];
  service.prioritize(true);
  service.observe(card, photo(1));
  service.observe(near, photo(2));
  service.observe(cover, film(1));
  ahead.show(near);
  visible.show(card,cover);
  await settle();
  assert.ok(card.image);
  assert.equal(near.image,undefined);
  assert.equal(idle.length,0);
  assert.equal(videos.length,0);
  service.prioritize(false);
  await t.waitFor(() => assert.equal(videos.length,1));
  videos[0].onloadeddata();
  await t.waitFor(() => assert.ok(cover.image));
  await settle();
  idle.shift()();
  await settle();
  assert.ok(near.image);
});

test('an idle callback armed before a request does not start speculative work during it', async t => {
  const {service, ahead, idle} = gallery(t);
  const near = tile();
  service.observe(near, photo(1));
  ahead.show(near);
  service.prioritize(true);
  idle.shift()();
  await settle();
  assert.equal(near.image,undefined);
  service.prioritize(false);
  idle.shift()();
  await settle();
  assert.ok(near.image);
});

test('a finished poster repaints from memory even while a preview loads', async t => {
  const {service, visible} = gallery(t);
  const {videos} = videoHarness(t);
  const [card,again] = [tile(),tile()];
  service.observe(card, film(1));
  visible.show(card);
  await t.waitFor(() => assert.equal(videos.length,1));
  videos[0].onloadeddata();
  await t.waitFor(() => assert.ok(card.image));
  service.prioritize(true);
  // A refresh hands over a new object for the same completed download.
  service.observe(again, film(1));
  visible.show(again);
  await settle();
  assert.equal(again.image.className,'thumb video-cover');
  assert.ok(service.peek(film(1)));
  assert.equal(videos.length,1);
});

test('a recycled or scrolled-away tile is not revived by the end of a request', async t => {
  const {service, visible} = gallery(t);
  const {videos} = videoHarness(t);
  const card = tile(), moved = tile();
  service.observe(card, film(1));
  service.observe(moved, film(1));
  visible.show(card,moved);
  await t.waitFor(() => assert.equal(videos.length,1));
  service.prioritize(true);
  service.unobserve(card);
  assert.deepEqual(visible.targets, only([moved]));
  service.prioritize(false);
  await settle();
  assert.equal(videos.length,1);
  service.destroy();
  service.prioritize(true);
  service.prioritize(false);
  assert.equal(visible.targets.size,0);
});

// Everything with a lifetime of its own, counted from the outside.
function resources(t) {
  const live = {timers:new Set(), urls:new Set(), workers:new Set()};
  const start = globalThis.setTimeout, stop = globalThis.clearTimeout;
  t.mock.method(globalThis,'setTimeout',(fn,ms,...rest) => {
    const timer = start(() => { live.timers.delete(timer); fn(...rest); },ms);
    if (ms >= 100) live.timers.add(timer);
    return timer;
  });
  t.mock.method(globalThis,'clearTimeout',timer => { live.timers.delete(timer); stop(timer); });
  const create = URL.createObjectURL, revoke = URL.revokeObjectURL;
  t.mock.method(URL,'createObjectURL',blob => { const url = create(blob); live.urls.add(url); return url; });
  t.mock.method(URL,'revokeObjectURL',url => { live.urls.delete(url); revoke(url); });
  t.after(() => live.timers.forEach(timer => stop(timer)));
  return live;
}

test('closing the picker at any stage releases timers, workers, URLs and observers', async t => {
  const never = new Promise(() => {});
  for (const stage of ['read','decode','resize','poster','speculation']) {
    await t.test(stage, async t => {
      const {service, visible, ahead, idle} = gallery(t);
      const {videos} = videoHarness(t);
      const live = resources(t);
      setup(t, {Worker: class {
        constructor() { live.workers.add(this); }
        postMessage() {}
        terminate() { live.workers.delete(this); }
      }});
      if (stage === 'decode') setup(t, {Image: class { set src(value) {} removeAttribute() {} }});
      const card = tile();
      service.observe(card, stage === 'poster' ? film(1) : photo(1, stage === 'read' && {load:() => never}));
      if (stage === 'speculation') {
        setup(t, {requestIdleCallback:undefined, cancelIdleCallback:undefined});
        ahead.show(card);
        assert.equal(live.timers.size,1);
      } else {
        visible.show(card);
        const reached = {
          read: () => live.timers.size, decode: () => live.urls.size,
          resize: () => live.workers.size, poster: () => videos[0]?.src,
        }[stage];
        await t.waitFor(() => assert.ok(reached()));
      }
      service.destroy();
      await settle();
      assert.deepEqual({timers:live.timers.size, urls:live.urls.size, workers:live.workers.size},
        {timers:0, urls:0, workers:0});
      assert.equal(visible.targets.size + ahead.targets.size + idle.length,0);
      assert.equal(card.image,undefined);
      if (videos[0]) assert.equal(videos[0].unloaded,true);
    });
  }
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

function pdfHarness(t) {
  let native;
  try { native = createRequire(import.meta.url)('@napi-rs/canvas'); }
  catch { return t.skip('Optional @napi-rs/canvas unavailable'); }
  const {DOMMatrix, Path2D, ImageData, createCanvas} = native;
  function OffscreenCanvas(width, height) {
    const canvas = createCanvas(width, height);
    const encode = canvas.convertToBlob.bind(canvas);
    // This test dependency names the browser's "type" option "mime".
    canvas.convertToBlob = ({type,quality}) => encode({mime:type,quality});
    return canvas;
  }
  setup(t,{DOMMatrix,Path2D,ImageData,OffscreenCanvas});
  return native;
}

test('real PDF thumbnails encode bounded WebP pixels and recover from corrupt files', async t => {
  const native = pdfHarness(t);
  if (!native) return;
  const {createCanvas, loadImage} = native;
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

test('the shared PDF worker goes idle once, and a render that ends after closing arms nothing', async t => {
  if (!pdfHarness(t)) return;
  const live = resources(t);
  const poster = createPdfPosters();
  const {signal} = new AbortController();
  for (let i = 0; i < 2; i++) {
    await poster.render(redPdf(),signal);
    assert.equal(live.timers.size,1);
  }
  poster.stop();
  assert.equal(live.timers.size,0);
  const encode = OffscreenCanvas;
  setup(t,{OffscreenCanvas:function(...size) {
    const canvas = encode(...size);
    const convert = canvas.convertToBlob;
    canvas.convertToBlob = async options => {
      const blob = await convert(options);
      poster.stop();
      return blob;
    };
    return canvas;
  }});
  await poster.render(redPdf(),signal);
  assert.equal(live.timers.size,0);
});

test('interrupting a PDF poster at any point rejects at once and the next document still renders', async t => {
  if (!pdfHarness(t)) return;
  const live = resources(t);
  const poster = createPdfPosters();
  t.after(() => poster.stop());
  const createCanvas = OffscreenCanvas;
  const surfaces = [];
  let interrupt = {};
  setup(t,{OffscreenCanvas:function(...size) {
    const canvas = createCanvas(...size);
    surfaces.push(canvas);
    interrupt.painting?.();
    // This Node canvas crashes if it is released during a native encode, which
    // browsers allow. Interrupt that stage with an encoder that never answers.
    if (interrupt.encoding) canvas.convertToBlob = () => {
      interrupt.encoding();
      return new Promise(() => {});
    };
    return canvas;
  }});
  for (const stage of ['reading','painting','encoding']) {
    const controller = new AbortController();
    interrupt = {[stage]:() => controller.abort()};
    const interrupted = poster.render(redPdf(),controller.signal);
    interrupt.reading?.();
    await assert.rejects(interrupted,{name:'AbortError'},stage);
    interrupt = {};
    assert.equal(surfaces.length,{reading:0,painting:2,encoding:4}[stage],stage);
    // The Node canvas reads a zero size as its default. Any resize drops the pixels.
    if (surfaces.length) assert.notEqual(surfaces.at(-1).width,180);
    const blob = await poster.render(redPdf(),new AbortController().signal);
    assert.equal(blob.type,'image/webp');
    assert.equal(live.timers.size,1);
  }
  poster.stop();
  assert.equal(live.timers.size,0);
});
