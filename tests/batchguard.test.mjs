import test from 'node:test';
import assert from 'node:assert/strict';
import { runBatch } from '../sleight/media/prepare-batch.js';
import { transform } from '../sleight/media/prepare-worker.js';

const file = new File(['sample'], 'sample.png', {type:'image/png'});
const item = {name:file.name, type:file.type, size:file.size, load: async () => file};
const plan = [{item, name:file.name, type:file.type, force:true, encode:true}];

function fixture(t, read) {
  const events = [], controller = new AbortController();
  t.mock.method(URL, 'createObjectURL', blob => {
    assert.equal(blob, file);
    events.push('open');
    return 'blob:sample';
  });
  t.mock.method(URL, 'revokeObjectURL', url => {
    assert.equal(url, 'blob:sample');
    events.push('revoke');
  });
  globalThis.Image = class {
    set src(url) {
      assert.equal(url, 'blob:sample');
      read(this, controller);
    }
    removeAttribute(key) {
      assert.equal(key, 'src');
      assert.equal(this.onload, null);
      assert.equal(this.onerror, null);
      events.push('detach');
    }
  };
  globalThis.Worker = class {
    constructor() { events.push('worker'); }
    postMessage() {
      events.push('encode');
      this.onmessage({data:{blob:file}});
    }
    terminate() { events.push('terminate'); }
  };
  t.after(() => {
    delete globalThis.Image;
    delete globalThis.Worker;
  });
  return {events, start: () => runBatch(plan, controller.signal, () => {})};
}

const loaded = (naturalWidth, naturalHeight) => image => {
  Object.assign(image, {naturalWidth, naturalHeight});
  image.onload();
};

test('the 24 MP boundary is accepted and the probe releases its URL before processing starts', async t => {
  const {events, start} = fixture(t, loaded(6000, 4000));
  const [result] = await start();
  assert.equal(result.file.size, file.size);
  assert.deepEqual(events, ['open','detach','revoke','worker','encode','terminate']);
});

for (const [condition, read, expected] of [
  ['over 24 MP', loaded(6001, 4000), /24 MP/],
  ['one side too long', loaded(10, 16385), /16,384/],
  ['zero width', loaded(0, 100), /dimensions/],
  ['unreadable', image => image.onerror(), /Cannot read/],
  ['aborted', (_, controller) => controller.abort(), {name:'AbortError'}],
  ['timed out', () => {}, /timed out/],
]) {
  test('batch probe skips bitmap work and revokes its URL when ' + condition, async t => {
    const {events, start} = fixture(t, read);
    if (condition === 'timed out') t.mock.method(globalThis, 'setTimeout', fn => queueMicrotask(fn));
    await assert.rejects(start(), expected);
    assert.deepEqual(events, ['open','detach','revoke']);
  });
}

test('worker rejects misreported dimensions and releases the decoded bitmap even if canvas setup fails', async t => {
  let closed = 0, allocations = 0;
  const source = {width:6001, height:4000, close() { closed++; }};
  globalThis.createImageBitmap = async () => source;
  globalThis.OffscreenCanvas = class {
    constructor() { allocations++; throw new Error('Cannot allocate canvas'); }
  };
  t.after(() => {
    delete globalThis.createImageBitmap;
    delete globalThis.OffscreenCanvas;
  });
  await assert.rejects(transform({file, force:true}), /24 MP/);
  assert.equal(closed, 1);
  assert.equal(allocations, 0);
  source.width = 40;
  await assert.rejects(transform({file, force:true}), /allocate canvas/);
  assert.equal(closed, 2);
  assert.equal(allocations, 1);
});
