// Files must be usable before their bytes are identified. Every test holds,
// reorders or fails SHA-256 jobs by hand. No timers, clipboard or real files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { Catalog } from '../sleight/core/catalog.js';
import { ClipboardSession } from '../sleight/core/clips.js';
import { Selection, prepareAttachment } from '../sleight/core/selection.js';

const MiB = 1024 ** 2;
const png = (name, data = name) => new File([data], name + '.png', {type:'image/png', lastModified:123});
const names = items => items.map(item => item.name);
const text = async item => (await item.load()).text();
const texts = items => Promise.all(items.map(text));

// The deadline only ends a broken run. A passing check never waits for it.
async function until(check) {
  const deadline = performance.now() + 5000;
  while (!check()) {
    if (performance.now() > deadline) assert.fail('Never happened: ' + check);
    await turn();
  }
}

// Jobs start in file order and finish only when a test says so.
function holdDigests(t) {
  const original = crypto.subtle.digest;
  const jobs = [];
  const state = {started: [], active: 0, peak: 0, open: false};
  t.mock.method(crypto.subtle, 'digest', async (algorithm, bytes) => {
    const job = Promise.withResolvers();
    if (state.open) job.resolve();
    jobs.push(job);
    state.started.push(new TextDecoder().decode(bytes.slice(0, 64)));
    state.peak = Math.max(state.peak, ++state.active);
    try {
      await job.promise;
      return await original.call(crypto.subtle, algorithm, bytes);
    } finally {
      state.active--;
    }
  });
  const release = () => {
    state.open = true;
    for (const job of jobs) job.resolve();
  };
  t.after(release);
  return Object.assign(state, {
    release,
    hold() { state.open = false; },
    finish: index => jobs[index].resolve(),
    fail: index => jobs[index].reject(new DOMException('Revoked', 'NotAllowedError')),
  });
}

function open(t, {field, ...options} = {}) {
  const saved = {};
  const prefs = {showClipboard:true, autoClips:false, rememberClips:false, ...options};
  globalThis.chrome = {
    extension: {inIncognitoContext:false},
    storage: {
      session: {
        get: async keys => structuredClone(Object.fromEntries([keys].flat().map(key => [key, saved[key]]))),
        set: async entries => { Object.assign(saved, structuredClone(entries)); },
        remove: async keys => { for (const key of [keys].flat()) delete saved[key]; },
      },
      local: {get: async () => ({...prefs})},
    },
  };
  globalThis.window = new EventTarget();
  globalThis.document = {hasFocus: () => true, execCommand: () => false};
  navigator.clipboard = Object.assign(new EventTarget(), {read: async () => []});
  const catalog = new Catalog({accept:'image/*', multiple:true, ...field});
  const selection = new Selection(true);
  const focus = {id: null};
  const notices = [];
  const clips = new ClipboardSession(catalog, selection, {...prefs}, () => true,
    notice => notices.push(notice), item => item.id === focus.id);
  t.after(() => clips.destroy());
  const frames = [];
  catalog.addEventListener('change', () => frames.push(names(catalog.get('clipboard'))));
  const live = () => catalog.get('clipboard');
  const history = () => saved.sleightClipIndex?.entries ?? [];
  return {catalog, selection, clips, focus, notices, frames, prefs, saved, live, history};
}

// Each automatic read hands over new File objects, as a browser does.
function onClipboard(...files) {
  document.execCommand = () => {
    const event = new Event('paste', {cancelable:true});
    event.clipboardData = {files: files.map(file =>
      new File([file], file.name, {type:file.type, lastModified:file.lastModified}))};
    window.dispatchEvent(event);
    return true;
  };
}

test('eight pasted files are listed, selectable and byte-exact while the first digest is blocked', async t => {
  const digests = holdDigests(t);
  const {clips, live, selection} = open(t);
  const files = Array.from({length:8}, (_, i) => new File([new Uint8Array(64).fill(i + 65)], 'image.png',
    {type:'image/png', lastModified:Date.now()}));
  const {items, settled} = clips.publish(files);
  assert.equal(digests.started.length, 0, 'identity work began before the paste was visible');
  assert.deepEqual(live(), items);
  assert.ok(items.every(item => item.pending && !item.identity));
  await until(() => digests.started.length === 2);
  selection.toggle(items[0]);
  const chosen = items[0].id;
  assert.equal(await text(items[0]), 'A'.repeat(64));
  assert.equal(await text(items[7]), 'H'.repeat(64));
  digests.release();
  await settled;
  assert.deepEqual(live(), items);
  assert.equal(items[0].id, chosen);
  assert.equal(selection.has(chosen), true);
  assert.ok(items.every(item => !item.pending && item.clipKey));
  assert.equal(new Set(items.map(item => item.identity)).size, 8);
});

test('every file read for an identity waits for a task boundary of its own', async t => {
  const {clips} = open(t);
  const files = ['one', 'two', 'three'].map(name => png(name));
  const streams = files.map(file => t.mock.method(file, 'stream'));
  const read = () => streams.reduce((sum, stream) => sum + stream.mock.callCount(), 0);
  const first = clips.publish(files);
  for (let i = 0; i < 100; i++) await Promise.resolve();
  assert.equal(read(), 0, 'bytes were read in the task that showed the paste');
  await first.settled;
  assert.equal(read(), 3);

  const yields = [];
  globalThis.scheduler = {yield: () => new Promise(resolve => { yields.push(resolve); })};
  t.after(() => delete globalThis.scheduler);
  const second = clips.publish([png('four'), png('five'), png('six')]);
  assert.equal(yields.length, 2);
  yields[0]();
  await until(() => yields.length === 3);
  yields[1]();
  yields[2]();
  await second.settled;
});

test('digests that finish in reverse keep file order, tile order and ordinals', async t => {
  const digests = holdDigests(t);
  const {clips, live} = open(t);
  const {items, settled} = clips.publish([png('same', 'twin'), png('same', 'twin'), png('last')]);
  await until(() => digests.started.length === 2);
  digests.finish(1);
  await until(() => digests.started.length === 3);
  digests.finish(2);
  await turn();
  assert.ok(items.every(item => item.pending && !item.clipKey), 'a batch settles together');
  digests.finish(0);
  await settled;
  assert.deepEqual(live(), items);
  assert.match(items[0].identity, /^clipboard:[0-9a-f]{64}:same\.png:0$/);
  assert.equal(items[1].identity, items[0].identity.replace(/0$/, '1'));
  assert.match(items[2].identity, /:last\.png:0$/);
});

test('equal name, size and time never merges files with different bytes', async t => {
  const digests = holdDigests(t);
  const {clips, live, selection, catalog} = open(t);
  const first = clips.publish([png('image', 'aaaa')]);
  selection.toggle(first.items[0]);
  const second = clips.publish([png('image', 'bbbb')]);
  selection.toggle(second.items[0]);
  assert.equal(live().length, 2);
  digests.release();
  await Promise.all([first.settled, second.settled]);
  assert.deepEqual(live(), [second.items[0], first.items[0]]);
  onClipboard(png('image', 'cccc'));
  await clips.read();
  assert.deepEqual(await texts(live()), ['cccc', 'bbbb', 'aaaa']);
  const {files} = await prepareAttachment(selection.items, catalog.field);
  assert.deepEqual(await Promise.all(files.map(file => file.text())), ['aaaa', 'bbbb']);
});

test('real duplicates inside one copied batch both stay, and so do both choices', async t => {
  const {clips, live, selection} = open(t);
  const items = await clips.paste([png('photo'), png('photo')]);
  assert.deepEqual(live(), items);
  for (const item of items) selection.toggle(item);
  assert.equal(selection.size, 2);
  onClipboard(png('photo'), png('photo'));
  await clips.read();
  assert.deepEqual(live(), items);
  assert.deepEqual(selection.items, items);
});

test('the first automatic read is visible before its digest resolves', async t => {
  const digests = holdDigests(t);
  const {clips, live} = open(t);
  onClipboard(png('shot'));
  const reading = clips.read();
  await until(() => digests.started.length === 1);
  assert.equal(live().length, 1);
  assert.equal(await text(live()[0]), 'shot');
  digests.release();
  await reading;
  assert.equal(live()[0].pending, false);
});

test('a second read of a still unverified image shows exactly one tile, whichever digest ends first', async t => {
  for (const order of [[0, 1], [1, 0]]) {
    const digests = holdDigests(t);
    const {clips, live, frames, selection, history} = open(t, {autoClips:true});
    onClipboard(png('shot'));
    const first = clips.read();
    await until(() => digests.started.length === 1);
    const [tile] = live();
    selection.toggle(tile);
    const second = clips.read();
    await until(() => digests.started.length === 2);
    assert.deepEqual(live(), [tile]);
    for (const index of order) {
      digests.finish(index);
      await turn();
      assert.equal(live().length, 1);
    }
    await Promise.all([first, second]);
    assert.equal(live()[0], tile);
    assert.ok(tile.clipKey && !tile.pending);
    assert.deepEqual(selection.items, [tile]);
    assert.ok(frames.every(frame => frame.length <= 1), 'a copy flashed up');
    await until(() => history().length > 0);
    assert.deepEqual(history().map(row => row.originalId), [tile.identity]);
    crypto.subtle.digest.mock.restore();
  }
});

test('an unchanged clipboard repaints nothing and keeps the selected object', async t => {
  const digests = holdDigests(t);
  digests.release();
  const {clips, live, selection, frames} = open(t);
  onClipboard(png('shot'));
  await clips.read();
  const [chosen] = live();
  selection.toggle(chosen);
  const painted = frames.length;
  digests.hold();
  const again = clips.read();
  await until(() => digests.started.length === 2);
  digests.release();
  await again;
  assert.equal(live().length, 1);
  assert.equal(live()[0], chosen);
  assert.equal(frames.length, painted);
  assert.deepEqual(selection.items, [chosen]);
});

test('an automatic read of a different image with the same size appears once it is told apart', async t => {
  const {clips, live, selection} = open(t);
  onClipboard(png('image', 'aaaa'));
  await clips.read();
  const [old] = live();
  selection.toggle(old);
  onClipboard(png('image', 'bbbb'));
  await clips.read();
  assert.deepEqual(await texts(live()), ['bbbb', 'aaaa']);
  assert.equal(live()[1], old);
  assert.deepEqual(selection.items, [old]);
  assert.equal(await text(selection.items[0]), 'aaaa');
});

test('pasting a copy keeps the selected or focused tile, otherwise the newest', async t => {
  for (const keep of ['selected', 'focused', 'neither']) {
    const {clips, live, selection, focus} = open(t);
    const [old] = await clips.paste([png('photo')]);
    if (keep === 'selected') selection.toggle(old);
    if (keep === 'focused') focus.id = old.id;
    const [copy] = await clips.paste([png('photo')]);
    assert.deepEqual(live(), [keep === 'neither' ? copy : old], keep);
    assert.deepEqual(selection.items, keep === 'selected' ? [old] : []);
  }
});

test('two chosen copies of one image both stay chosen', async t => {
  const digests = holdDigests(t);
  const {clips, live, selection} = open(t);
  const first = clips.publish([png('photo')]);
  const second = clips.publish([png('photo')]);
  selection.toggle(second.items[0]);
  selection.toggle(first.items[0]);
  digests.release();
  await Promise.all([first.settled, second.settled]);
  assert.equal(live().length, 2);
  assert.deepEqual(selection.items, [second.items[0], first.items[0]]);
});

test('a paste replaces an automatic read that is not shown yet, never the reverse', async t => {
  const digests = holdDigests(t);
  digests.release();
  const {clips, live} = open(t);
  await clips.paste([png('image', 'aaaa')]);
  digests.hold();

  // Same size as the live tile, so this read waits for its identity.
  onClipboard(png('image', 'bbbb'));
  const hidden = clips.read();
  await until(() => digests.started.length === 2);
  const pasted = clips.publish([png('image', 'cccc')]);
  digests.release();
  await Promise.all([hidden, pasted.settled]);
  assert.deepEqual(await texts(live()), ['cccc', 'aaaa']);

  // A read that is already on screen finishes its own verification.
  digests.hold();
  onClipboard(png('shot', 'visible'));
  const shown = clips.read();
  await until(() => live().length === 3);
  const later = clips.publish([png('image', 'dddd')]);
  digests.release();
  await Promise.all([shown, later.settled]);
  assert.deepEqual(await texts(live()), ['dddd', 'visible', 'cccc', 'aaaa']);
  assert.ok(live().every(item => item.identity && !item.pending));

  // A read stuck in the browser cannot put its old result over a paste.
  document.execCommand = () => { throw new Error('Unsupported'); };
  const access = Promise.withResolvers();
  navigator.clipboard.read = () => access.promise;
  const stuck = clips.read();
  const last = clips.publish([png('newest', 'eeeeee')]);
  access.resolve([{types:['image/png'], getType: async () => new Blob(['stale'])}]);
  await Promise.all([stuck, last.settled]);
  assert.deepEqual(await texts(live()), ['eeeeee', 'dddd', 'visible', 'cccc', 'aaaa']);
});

test('history keeps the order of the pastes when a later one settles first', async t => {
  const digests = holdDigests(t);
  const {clips, history} = open(t, {autoClips:true});
  const slow = clips.publish([png('first')]);
  const quick = clips.publish([png('second', 'longer')]);
  await until(() => digests.started.length === 2);
  digests.finish(1);
  await quick.settled;
  for (let i = 0; i < 10; i++) await turn();
  assert.equal(history().length, 0);
  digests.finish(0);
  await slow.settled;
  await until(() => history().length === 2);
  assert.deepEqual(names(history()), ['second.png', 'first.png']);
  assert.deepEqual(history().map(row => row.originalId), [quick.items[0].identity, slow.items[0].identity]);
});

test('turning the clipboard off in the middle of a digest leaves nothing behind', async t => {
  const digests = holdDigests(t);
  const {clips, live, selection, prefs, frames, saved, history, notices} = open(t, {autoClips:true});
  const {items, settled} = clips.publish([png('secret'), png('other')]);
  selection.toggle(items[0]);
  await until(() => digests.started.length === 2);
  clips.configure({...prefs, showClipboard:false});
  assert.ok(items.every(item => !item.pending));
  assert.deepEqual(live(), []);
  assert.equal(selection.size, 0);
  const painted = frames.length;
  clips.configure({...prefs, showClipboard:true});
  const next = clips.publish([png('fresh')]);
  digests.release();
  await Promise.all([settled, next.settled]);
  assert.deepEqual(names(live()), ['fresh.png']);
  assert.ok(items.every(item => !item.clipKey && !item.identity));
  assert.ok(frames.slice(painted).every(frame => !frame.includes('secret.png')));
  await until(() => history().length > 0);
  assert.ok(!JSON.stringify(saved).includes('secret'));
  assert.deepEqual(notices, []);
});

test('closing the picker in the middle of a digest assigns, stores and announces nothing', async t => {
  const digests = holdDigests(t);
  const {clips, live, frames, saved, notices} = open(t, {autoClips:true});
  const {items, settled} = clips.publish([png('one'), png('two'), png('three')]);
  await until(() => digests.started.length === 2);
  clips.destroy();
  const painted = frames.length;
  digests.release();
  await settled;
  await turn();
  assert.equal(digests.started.length, 2, 'the rest of the batch must not be read');
  assert.ok(items.every(item => !item.clipKey && !item.pending));
  assert.equal(frames.length, painted);
  assert.deepEqual(live(), []);
  assert.deepEqual(clips.publish([png('late')]).items, []);
  await clips.read();
  assert.deepEqual(live(), []);
  assert.deepEqual(saved, {});
  assert.deepEqual(notices, []);
});

test('closing the picker during a clipboard read or a hidden verification publishes nothing', async t => {
  const digests = holdDigests(t);
  digests.release();
  for (const stage of ['access', 'identity']) {
    const {clips, live, frames} = open(t);
    await clips.paste([png('image', 'aaaa')]);
    digests.hold();
    const access = Promise.withResolvers();
    document.execCommand = () => { throw new Error('Unsupported'); };
    navigator.clipboard.read = () => access.promise;
    const reading = clips.read();
    const answer = () => access.resolve([{types:['image/png'], getType: async () => new Blob(['bbbb'])}]);
    if (stage === 'identity') {
      const before = digests.started.length;
      answer();
      await until(() => digests.started.length > before);
    }
    clips.destroy();
    const painted = frames.length;
    answer();
    digests.release();
    await reading;
    assert.deepEqual(live(), []);
    assert.equal(frames.length, painted, stage);
  }
});

test('a digest or file read that fails leaves its file selectable and the rest identified', async t => {
  const digests = holdDigests(t);
  const {clips, live, selection} = open(t);
  const locked = png('locked');
  t.mock.method(locked, 'stream').mock.mockImplementationOnce(() => { throw new Error('Busy'); });
  const {items, settled} = clips.publish([png('revoked'), locked, png('fine')]);
  await until(() => digests.started.length === 2);
  assert.deepEqual(digests.started, ['revoked', 'fine']);
  digests.fail(0);
  digests.release();
  await settled;
  assert.deepEqual(live(), items);
  assert.deepEqual(items.map(item => Boolean(item.identity)), [false, false, true]);
  assert.ok(items.every(item => !item.pending));
  selection.toggle(items[1]);
  assert.deepEqual(await texts([items[0], ...selection.items]), ['revoked', 'locked']);
});

test('large batches stay complete while identity work stays inside its limits', async t => {
  const digests = holdDigests(t);
  digests.release();
  const {clips, live} = open(t);
  const many = await clips.paste(Array.from({length:20}, (_, i) => png('photo-' + i)));
  assert.deepEqual(live(), many);
  assert.equal(many.filter(item => item.clipKey).length, 16);
  assert.ok(many.slice(16).every(item => !item.clipKey && !item.pending));
  assert.equal(await text(many[19]), 'photo-19');

  const sized = (name, size) => {
    const file = png(name);
    Object.defineProperty(file, 'size', {value:size});
    return file;
  };
  const before = digests.started.length;
  const items = await clips.paste(
    [sized('huge', 33 * MiB), sized('large', 20 * MiB), sized('second', 20 * MiB), png('small')]);
  assert.deepEqual(live().slice(0, 4), items);
  assert.deepEqual(items.map(item => Boolean(item.clipKey)), [false, true, false, true]);
  assert.equal(digests.started.length, before + 2);
  assert.ok(items.every(item => !item.pending));
});

test('attaching before any digest resolves sends the chosen bytes in the chosen order', async t => {
  const digests = holdDigests(t);
  const {clips, selection, catalog} = open(t);
  const {items, settled} = clips.publish([png('image', 'one'), png('image', 'three'), png('image', 'twenty')]);
  await until(() => digests.started.length === 2);
  selection.toggle(items[2]);
  selection.toggle(items[0]);
  const {files, duplicates} = await prepareAttachment(selection.items, catalog.field);
  assert.deepEqual(await Promise.all(files.map(file => file.text())), ['twenty', 'one']);
  assert.deepEqual(duplicates, []);
  assert.ok(items.every(item => item.pending));
  digests.release();
  await settled;
  assert.deepEqual(selection.items, [items[2], items[0]]);
});

test('overlapping pastes and reads never hash more than two files at once', async t => {
  const digests = holdDigests(t);
  const {clips, live} = open(t);
  const batches = Array.from({length:4}, (_, batch) =>
    clips.publish(Array.from({length:4}, (_, i) => png('b' + batch + '-' + i))));
  onClipboard(png('different size'));
  const reading = clips.read();
  for (let done = 0; done < 17; done++) {
    await until(() => digests.started.length > done);
    for (let i = 0; i < 3; i++) await turn();
    assert.ok(digests.active <= 2);
    digests.finish(done);
  }
  await Promise.all([reading, ...batches.map(batch => batch.settled)]);
  assert.equal(digests.peak, 2);
  assert.ok(live().every(item => item.clipKey));
});

async function rememberedPicker(t, digests, ...files) {
  digests.release();
  const picker = open(t, {autoClips:true});
  await picker.clips.paste(files);
  await until(() => picker.history().length === files.length);
  await picker.clips.refreshHistory();
  // A later picker starts with the saved rows and no live clip.
  picker.catalog.set('clipboard', []);
  digests.hold();
  return picker;
}

test('a selected saved image passes its place to the live copy once the bytes match', async t => {
  const digests = holdDigests(t);
  const {clips, live, selection, catalog, frames} =
    await rememberedPicker(t, digests, png('chosen'), png('other', 'longer'));
  const row = name => catalog.get('history').find(item => item.name === name);
  selection.toggle(row('chosen.png'));
  selection.toggle(row('other.png'));
  const {items, settled} = clips.publish([png('chosen')]);
  assert.deepEqual(selection.items.map(item => item.source), ['history', 'history']);
  const painted = frames.length;
  digests.release();
  await settled;
  assert.deepEqual(live(), items);
  assert.deepEqual(selection.items, [items[0], row('other.png')]);
  assert.ok(frames.length > painted, 'the badge must move to the live tile');
});

test('a saved copy and its live twin chosen separately both stay chosen', async t => {
  const digests = holdDigests(t);
  const {clips, selection, catalog} = await rememberedPicker(t, digests, png('chosen'));
  const [row] = catalog.get('history');
  selection.toggle(row);
  const {items, settled} = clips.publish([png('chosen')]);
  selection.toggle(items[0]);
  digests.release();
  await settled;
  assert.deepEqual(selection.items, [row, items[0]]);
});
