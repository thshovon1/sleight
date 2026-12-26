import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { quickLook } from '../sleight/media/preview.js';

// Only the DOM surfaces consumed by the modal. The browser remains responsible
// for native keyboard focus, media playback and rendering to the display.
function fixture(t) {
  const observers = new Set();
  class Node extends EventTarget {
    children = [];
    style = {};
    clientWidth = 424;
    clientHeight = 324;
    constructor(tag) { super(); this.tag = tag; }
    setAttribute(key, value) { this[key] = value; }
    removeAttribute(key) { delete this[key]; }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
    showModal() { this.open = true; }
    close() { this.dispatchEvent(new Event('close')); }
    remove() { body.children = body.children.filter(node => node !== this); }
    click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
    load() { this.stopped = true; }
    async decode() {}
    set src(value) {
      this.url = value;
      if (this.tag === 'img') {
        this.naturalWidth = 800;
        this.naturalHeight = 600;
        queueMicrotask(() => this.dispatchEvent(new Event('load')));
      }
    }
    get src() { return this.url; }
    key(key, extra = {}) {
      const event = Object.assign(new Event('keydown', {cancelable:true}), {key, ...extra});
      this.dispatchEvent(event);
      return event.defaultPrevented;
    }
  }
  const body = new Node('body');
  const doc = {
    body, querySelector: () => body.children[0],
    createElement: tag => new Node(tag),
    createElementNS: (_namespace, tag) => new Node(tag),
  };
  class Observer {
    observe() { observers.add(this); }
    disconnect() { observers.delete(this); }
  }
  globalThis.document = doc;
  globalThis.ResizeObserver = Observer;
  t.after(() => {
    delete globalThis.document;
    delete globalThis.ResizeObserver;
  });
  return {body, observers};
}

function entry(id, load = async () => new File([id], id)) {
  return {id, name:id, size:id.length, load};
}

test('Quick Look starts at the requested file, reads on demand and keeps its navigation order', async t => {
  const {body} = fixture(t);
  const loads = [];
  const items = ['a.txt', 'b.txt', 'c.txt'].map(id => entry(id, async ({maxBytes, signal}) => {
    loads.push({id, maxBytes, signal});
    return new File([id], id);
  }));
  const done = quickLook(items, {...items[1]});
  await settle();
  const [dialog] = body.children;
  const [header, stage] = dialog.children;
  const [prev, count, next] = header.children[2].children;
  assert.equal(count.textContent, '2 / 3');
  assert.equal(stage.children[0].textContent, 'b.txt');
  assert.deepEqual(loads.map(file => file.id), ['b.txt']);
  assert.equal(loads[0].maxBytes, 32 * 1024 ** 2);
  items.reverse();
  assert.equal(dialog.key('ArrowRight', {altKey:true}), false);
  assert.equal(dialog.key('ArrowRight'), true);
  await settle();
  assert.equal(stage.children[0].textContent, 'c.txt');
  assert.equal(loads[0].signal.aborted, true);
  assert.equal(next['aria-disabled'], 'true');
  next.click();
  assert.equal(loads.length, 2);
  prev.click();
  dialog.key('ArrowLeft');
  await settle();
  assert.equal(count.textContent, '1 / 3');
  assert.equal(prev['aria-disabled'], 'true');
  assert.equal(stage.children[0].textContent, 'a.txt');
  assert.equal(body.children.length, 1);
  dialog.close();
  assert.equal((await done).id, 'a.txt', 'the caller learns which file was on screen last');
  assert.equal(body.children.length, 0);
  assert.ok(loads.every(file => file.signal.aborted));
});

test('late loads cannot replace the next preview or reopen a closed preview', async t => {
  const {body} = fixture(t);
  const slow = Promise.withResolvers();
  const late = Promise.withResolvers();
  const items = [entry('slow.txt', () => slow.promise), entry('safe.txt'), entry('late.txt', () => late.promise)];
  const done = quickLook(items, items[0]);
  await settle();
  const [dialog] = body.children;
  const stage = dialog.children[1];
  dialog.key('ArrowRight');
  await settle();
  slow.resolve(new File(['stale'], 'slow.txt'));
  await settle();
  assert.equal(stage.children[0].textContent, 'safe.txt');
  dialog.key('ArrowRight');
  dialog.close();
  await done;
  late.reject(new Error('Stale download'));
  await settle();
  assert.equal(body.children.length, 0);
  assert.deepEqual(stage.children, [], 'a closed preview is empty and stays empty');
});

test('locked, unsupported and oversized files stay unread and a failed read leaves arrows working', async t => {
  const {body} = fixture(t);
  const load = t.mock.fn();
  const items = [
    {...entry('locked.mp4', load), locked:true},
    entry('archive.zip', load),
    {...entry('large.pdf', load), size:33 * 1024 ** 2},
    entry('missing.png', async () => { throw new Error('sensitive path'); }),
    entry('ok.txt'),
  ];
  const done = quickLook(items, items[0]);
  await settle();
  const [dialog] = body.children;
  const message = () => dialog.children[1].children[0].textContent;
  assert.match(message(), /access is off/);
  dialog.key('ArrowRight');
  assert.match(message(), /unavailable/);
  dialog.key('ArrowRight');
  assert.match(message(), /32 MB/);
  assert.equal(load.mock.callCount(), 0);
  dialog.key('ArrowRight');
  await settle();
  assert.match(message(), /could not be read/);
  assert.doesNotMatch(message(), /sensitive/);
  dialog.key('ArrowRight');
  await settle();
  assert.equal(message(), 'ok.txt');
  dialog.close();
  await done;
});

test('image zoom persists across files and all observers, media and blob URLs are released', async t => {
  const {body, observers} = fixture(t);
  const revoke = t.mock.method(URL, 'revokeObjectURL');
  const items = [entry('one.png'), entry('two.jpg'), entry('three.mp4'), entry('four.txt')];
  const done = quickLook(items, items[0]);
  await settle();
  const [dialog] = body.children;
  const [, stage, tools] = dialog.children;
  assert.equal(stage.children[0].style.width, '400px');
  assert.equal(observers.size, 1);
  dialog.key('+', {shiftKey:true});
  assert.equal(tools.children[1].textContent, '1.5×');
  dialog.key('ArrowRight');
  await settle();
  assert.equal(observers.size, 1);
  assert.equal(stage.children[0].style.width, '600px');
  dialog.key('0');
  assert.equal(stage.children[0].style.width, '400px');
  dialog.key('ArrowRight');
  await settle();
  assert.equal(observers.size, 0);
  const [video] = stage.children;
  assert.equal(video.tag, 'video');
  assert.equal(video.preload, 'metadata');
  dialog.closest = () => video;
  assert.equal(dialog.key('ArrowRight'), false);
  delete dialog.closest;
  dialog.key('ArrowRight');
  await settle();
  assert.equal(video.stopped, true);
  assert.equal(revoke.mock.callCount(), 3);
  assert.equal(stage.children[0].textContent, 'four.txt');
  dialog.close();
  await done;
});

// Two differently colored pages make PDF paging errors visible in a pixel check.
function twoPages() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    ...[5, 6].map(n => '<< /Type /Page /Parent 2 0 R /Resources << >> /MediaBox [0 0 64 64] /Contents ' + n + ' 0 R >>'),
    ...['1 0 0', '0 0 1'].map(rgb => {
      const content = rgb + ' rg 0 0 64 64 re f\n';
      return '<< /Length ' + content.length + ' >>\nstream\n' + content + 'endstream';
    }),
  ];
  let pdf = '%PDF-1.4\n';
  let xref = 'xref\n0 7\n0000000000 65535 f \n';
  objects.forEach((object, i) => {
    xref += String(pdf.length).padStart(10, '0') + ' 00000 n \n';
    pdf += (i + 1) + ' 0 obj\n' + object + '\nendobj\n';
  });
  pdf += xref + 'trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n' + pdf.length + '\n%%EOF\n';
  return new File([pdf], 'pages.pdf', {type:'application/pdf'});
}

const resized = [];
// Real canvases, so page content can be checked. Returns null without them.
async function drawable(t) {
  const {createRequire} = await import('node:module');
  let native;
  try { native = createRequire(import.meta.url)('@napi-rs/canvas'); }
  catch { return null; }
  const {DOMMatrix, Path2D, ImageData, createCanvas} = native;
  Object.assign(globalThis, {DOMMatrix, Path2D, ImageData});
  t.after(() => { delete globalThis.DOMMatrix; delete globalThis.Path2D; delete globalThis.ImageData; });
  const make = document.createElement;
  document.createElement = tag => {
    const node = make(tag);
    if (tag !== 'canvas') return node;
    const canvas = createCanvas(1, 1);
    canvas.style = {};
    canvas.addEventListener = node.addEventListener.bind(node);
    canvas.setAttribute = node.setAttribute.bind(node);
    // This library reports a default size for an emptied canvas.
    const {get, set} = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(canvas), 'height') ?? {};
    if (set) Object.defineProperty(canvas, 'height', {get, set(value) { resized.push([canvas, value]); set.call(canvas, value); }});
    return canvas;
  };
  return import('../sleight/vendor/pdf.mjs');
}

test('Page Down changes the active PDF page and Right leaves the document, releasing the canvas', async t => {
  const {body} = fixture(t);
  const pdf = await drawable(t);
  if (!pdf) return t.skip('Optional @napi-rs/canvas unavailable');
  const stopped = t.mock.method(pdf.PDFWorker.prototype, 'destroy');
  const items = [entry('pages.pdf', async () => twoPages()), entry('after.txt')];
  const done = quickLook(items, items[0]);
  await settle();
  const [dialog] = body.children;
  const [, stage, tools] = dialog.children;
  await t.waitFor(() => assert.equal(tools.children[2]?.disabled, false), {timeout:10000});
  const [canvas] = stage.children;
  const pixel = () => [...canvas.getContext('2d').getImageData(10, 10, 1, 1).data];
  assert.deepEqual(pixel(), [255, 0, 0, 255]);
  assert.equal(dialog.key('PageDown'), true);
  await t.waitFor(() => assert.equal(tools.children[0]?.disabled, false));
  assert.deepEqual(pixel(), [0, 0, 255, 255]);
  assert.equal(tools.children[1].textContent, 'Page 2 / 2');
  dialog.key('ArrowRight');
  await settle();
  assert.equal(stage.children[0].textContent, 'after.txt');
  assert.equal(tools.children.length, 0);
  assert.deepEqual(resized.at(-1), [canvas, 0], 'the page bitmap is released');
  await t.waitFor(() => assert.equal(stopped.mock.callCount(), 1, 'the PDF worker ends with its document'));
  dialog.close();
  await done;
});

test('a damaged page is named and leaves the rest of the document in reach', async t => {
  const {body} = fixture(t);
  const pdf = await drawable(t);
  if (!pdf) return t.skip('Optional @napi-rs/canvas unavailable');
  const done = quickLook([entry('pages.pdf', async () => twoPages())]);
  await settle();
  const [dialog] = body.children;
  const [, stage, tools] = dialog.children;
  await t.waitFor(() => assert.equal(tools.children[2]?.disabled, false), {timeout:10000});
  const [canvas] = stage.children;
  const [previous, counter, next] = tools.children;
  const sample = pdf.getDocument({data: await twoPages().arrayBuffer(), verbosity: 0});
  const prototype = Object.getPrototypeOf(await sample.promise);
  t.after(() => sample.destroy());
  const read = t.mock.method(prototype, 'getPage', async () => { throw new Error('damaged'); });
  dialog.key('PageDown');
  await t.waitFor(() => assert.equal(counter.textContent, 'Page 2 is unreadable'));
  assert.equal(stage.children[0], canvas);
  assert.equal(previous.disabled, false);
  assert.equal(next.disabled, true);
  read.mock.restore();
  dialog.key('PageUp');
  await t.waitFor(() => assert.equal(counter.textContent, 'Page 1 / 2'));
  assert.deepEqual([...canvas.getContext('2d').getImageData(10, 10, 1, 1).data], [255, 0, 0, 255]);
  dialog.close();
  await done;
});
