// Clipboard tiles appear before their identity is known. These checks cover
// what happens to tiles, choices and saved copies once it is.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boundClips, mergeClips, reconcile } from '../sleight/core/clip-merge.js';
import { Catalog } from '../sleight/core/catalog.js';
import { Selection, prepareAttachment } from '../sleight/core/selection.js';
import { applyPrepared } from '../sleight/ui/prepare-selection.js';

const field = {accept: 'image/*', multiple: true};
let serial = 0;

// Every image has the same type and size, so metadata never tells them apart.
function clip(text, options = {}) {
  const file = new File([text], 'image.png', {type: 'image/png', lastModified: 5});
  return {id: 'clipboard:' + ++serial, source: 'clipboard', name: 'image.png', type: 'image/png',
    size: file.size, time: 1000 + serial, pending: true, text, load: async () => file, ...options};
}

function verify(items) {
  const seen = new Map();
  for (const item of items) {
    const ordinal = seen.get(item.text) || 0;
    seen.set(item.text, ordinal + 1);
    item.clipKey = 'digest-' + item.text;
    item.identity = 'clipboard:' + item.clipKey + ':image.png:' + ordinal;
    item.pending = false;
  }
  return items;
}

const verified = (text, options) => verify([clip(text)]).map(item => Object.assign(item, options))[0];
const remember = item => ({
  id: 'history:' + ++serial, source: 'history', automatic: true, name: 'image.png', type: item.type,
  size: item.size, time: 10, text: item.text, clipKey: 'digest-' + item.text,
  originalId: item.identity ?? 'clipboard:digest-' + item.text + ':image.png:0', load: item.load,
});
const texts = items => items.map(item => item.text);

function fixture(options = {}) {
  const catalog = new Catalog({...field, ...options});
  const selection = new Selection(true);
  let focused;
  let events = 0;
  const held = item => selection.has(item.id) || item === focused;
  catalog.isProtected = held;
  catalog.isChosen = item => selection.has(item.id);
  catalog.set('clipboard', []);
  catalog.addEventListener('change', () => { events++; });
  return {
    catalog, selection,
    focus: item => { focused = item; },
    strip: () => catalog.view('recent').quick,
    settle: () => catalog.reconcileClips(held, selection.items, (item, live) => selection.replace(item.id, live)),
    changes(action) {
      events = 0;
      action();
      return events;
    },
  };
}

test('every small strip keeps held items, one tile per identity and a stable order', () => {
  const kinds = ['A', 'B', null].flatMap(identity => [false, true].map(held => ({identity, held})));
  let cases = 0;
  function check(rows, outside) {
    cases++;
    const items = rows.map((row, i) => ({id: i, ...row, identity: row.identity ?? undefined}));
    const input = [...items];
    const result = reconcile(items, item => item.held, outside ? [outside] : []);
    const label = JSON.stringify([rows, outside]);
    assert.deepEqual(items, input, label);
    // Places keep their order. A repeat folds into the place of the newest.
    const places = list => {
      const seen = new Set();
      return list.filter(item => !item.identity || !seen.has(item.identity) && seen.add(item.identity))
        .map(item => item.identity ?? item.id);
    };
    assert.deepEqual(places(result.items), places(items), label);
    assert.equal(new Set(result.items).size, result.items.length, label);
    for (const item of items) {
      if (item.held || !item.identity) assert.ok(result.items.includes(item), label);
      const pair = result.dropped.find(([gone]) => gone === item);
      assert.notEqual(result.items.includes(item), Boolean(pair), label);
      if (!pair) continue;
      assert.equal(pair[1].identity, item.identity, label);
      assert.ok(result.items.includes(pair[1]), label);
    }
    for (const identity of ['A', 'B']) {
      const before = items.filter(item => item.identity === identity);
      const after = result.items.filter(item => item.identity === identity);
      if (!before.length) continue;
      assert.ok(after.length === 1 || after.every(item => item.held), label);
      if (before.some(item => item.held)) continue;
      assert.equal(after[0], outside?.identity === identity ? outside : before[0], label);
    }
    if (!result.dropped.length) assert.equal(result.items, items, label);
  }
  function extend(rows) {
    for (const outside of [null, {id: 'chosen', identity: 'A'}]) check(rows, outside);
    if (rows.length < 4) for (const kind of kinds) extend([...rows, kind]);
  }
  extend([]);
  assert.equal(cases, 2 * (1 + 6 + 36 + 216 + 1296));
});

test('metadata never collapses two tiles and true duplicates of one copy both stay', () => {
  const [a, b] = [clip('one'), clip('one')];
  assert.deepEqual(reconcile([a, b]).items, [a, b]);
  const batch = verify([clip('one'), clip('one'), clip('two')]);
  assert.deepEqual(reconcile(batch).items, batch);
  // The first member of a later copy stands for the first member only.
  const again = verify([clip('one'), clip('one')]);
  const {items, dropped} = reconcile([...again, ...batch]);
  assert.deepEqual(items, [...again, batch[2]]);
  assert.deepEqual(dropped, [[batch[0], again[0]], [batch[1], again[1]]]);
});

test('a verified repeat reuses the existing object and automatic slots replace only older automatic tiles', () => {
  const [first, second] = [verified('one'), verified('two')];
  const repeat = verified('one');
  assert.deepEqual(mergeClips([repeat], [second, first]), [first, second]);
  const auto = clip('three', {pending: false, refreshSlot: 'slot'});
  const manual = clip('three', {pending: false});
  const next = clip('three', {pending: false, refreshSlot: 'slot'});
  assert.deepEqual(mergeClips([next], [auto, manual, first]), [next, manual, first]);
  const empty = clip('four', {pending: false, refreshSlot: undefined});
  assert.deepEqual(mergeClips([empty], [manual]), [empty, manual]);
});

test('the strip bound counts a possible repeat only once its contents are known', () => {
  const old = Array.from({length: 8}, (_, i) => verified(String(i)));
  const repeat = clip('0');
  const wide = mergeClips([repeat], old);
  assert.deepEqual(wide, [repeat, ...old]);
  verify([repeat]);
  const {items} = reconcile(wide);
  assert.deepEqual(boundClips(items, 1), [repeat, ...old.slice(1)]);
  // Different bytes push out the oldest image, as soon as that is certain.
  const fresh = clip('x');
  const wider = mergeClips([fresh], old);
  assert.equal(wider.length, 9);
  verify([fresh]);
  assert.deepEqual(boundClips(reconcile(wider).items, 1), [fresh, ...old.slice(0, 7)]);
  const larger = clip('longer');
  assert.deepEqual(mergeClips([larger], old), [larger, ...old.slice(0, 7)]);
  // Equal sizes inside one copy do not make its members repeats.
  const batch = Array.from({length: 13}, (_, i) => clip('batch-' + String.fromCharCode(97 + i)));
  assert.deepEqual(mergeClips(batch, old), batch);
  const heavy = [clip('a', {size: 40 * 1024 ** 2}), clip('b', {size: 30 * 1024 ** 2}), clip('c')];
  assert.deepEqual(texts(mergeClips([clip('new!')], heavy)), ['new!', 'a', 'c']);
  const paper = clip('p', {type: 'application/pdf'});
  assert.deepEqual(mergeClips([], [paper, old[0]]), [old[0]]);
});

test('verification repaints once for a collapse and not at all when nothing visible moved', () => {
  const f = fixture();
  const [one, two] = [clip('one'), clip('two')];
  assert.equal(f.changes(() => f.catalog.insertClips([one, two])), 1);
  verify([one, two]);
  assert.equal(f.changes(() => assert.deepEqual(f.settle(), [])), 0);
  const again = clip('two');
  assert.deepEqual(f.catalog.insertClips([again]), [again]);
  assert.deepEqual(texts(f.strip()), ['two', 'one', 'two']);
  verify([again]);
  assert.equal(f.changes(() => assert.deepEqual(f.settle(), [[two, again]])), 1);
  assert.deepEqual(f.strip(), [again, one]);
  assert.equal(f.changes(f.settle), 0);
});

test('a selected, focused or inspected tile outlives its repeat and two in use both stay', () => {
  const f = fixture();
  const old = verified('one');
  f.catalog.insertClips([old, verified('two')]);
  f.selection.toggle(old);
  const repeat = clip('one');
  f.catalog.insertClips([repeat]);
  verify([repeat]);
  assert.deepEqual(f.settle(), [[repeat, old]]);
  assert.deepEqual(texts(f.strip()), ['one', 'two']);
  assert.equal(f.strip()[0], old);
  const second = clip('one');
  f.catalog.insertClips([second]);
  f.focus(second);
  verify([second]);
  assert.deepEqual(f.settle(), []);
  assert.deepEqual(f.strip().slice(0, 2), [second, old]);
  f.focus(null);
  f.settle();
  assert.equal(f.strip()[0], old);
  assert.deepEqual(f.selection.items, [old]);
});

test('an image chosen earlier returns to the strip as the same chosen object', () => {
  const f = fixture();
  const chosen = verified('chosen');
  f.catalog.insertClips([chosen]);
  f.selection.toggle(chosen);
  for (let i = 0; i < 8; i++) f.catalog.insertClips([verified('other-' + i)]);
  assert.equal(f.strip().includes(chosen), false);
  const repeat = clip('chosen');
  f.catalog.insertClips([repeat]);
  verify([repeat]);
  assert.equal(f.changes(f.settle), 1);
  assert.equal(f.strip()[0], chosen);
  assert.equal(f.strip().includes(repeat), false);
  assert.deepEqual(f.selection.items, [chosen]);
  assert.equal(f.catalog.current(repeat), undefined);
  assert.equal(f.catalog.current(chosen), chosen);
});

test('a saved copy never shows beside the original while that is being verified', () => {
  const f = fixture();
  const live = clip('one');
  const saved = remember(live);
  f.catalog.set('history', [saved]);
  assert.deepEqual(f.strip(), [saved]);
  assert.equal(f.changes(() => f.catalog.insertClips([live])), 1);
  assert.deepEqual(f.strip(), [live]);
  verify([live]);
  assert.equal(f.catalog.choice(saved), live);
  f.settle();
  assert.deepEqual(f.strip(), [live]);
  assert.deepEqual(f.catalog.view('history').items, [saved]);
  // A later history refresh supplies new objects for the same rows.
  f.catalog.set('history', [{...saved}]);
  assert.deepEqual(f.strip(), [live]);
});

test('a saved image that turns out to be different comes back with one repaint', () => {
  const f = fixture();
  const saved = remember(clip('one'));
  f.catalog.set('history', [saved]);
  const live = clip('two');
  f.catalog.insertClips([live]);
  assert.deepEqual(f.strip(), [live]);
  verify([live]);
  assert.equal(f.changes(f.settle), 1);
  assert.deepEqual(f.strip(), [live, saved]);
  // Unverifiable contents are never treated as the saved image either.
  const unknown = clip('one');
  f.catalog.insertClips([unknown]);
  assert.deepEqual(f.strip(), [unknown, live]);
  unknown.pending = false;
  assert.equal(f.changes(f.settle), 1);
  assert.deepEqual(f.strip(), [unknown, live, saved]);
});

test('a saved row in use stays visible and hands its place in the tray to the live original', () => {
  const f = fixture();
  const live = clip('one');
  const saved = remember(live);
  const other = verified('other');
  f.catalog.set('history', [saved]);
  f.catalog.insertClips([other]);
  f.selection.toggle(saved);
  f.selection.toggle(other);
  f.catalog.insertClips([live]);
  assert.deepEqual(f.strip(), [live, other, saved]);
  verify([live]);
  assert.equal(f.changes(f.settle), 1);
  assert.deepEqual(f.strip(), [live, other]);
  assert.deepEqual(f.selection.items, [live, other]);

  const focused = fixture();
  const next = clip('one');
  focused.catalog.set('history', [saved]);
  focused.focus(saved);
  focused.catalog.insertClips([next]);
  verify([next]);
  focused.settle();
  assert.deepEqual(focused.strip(), [next, saved]);
});

test('a saved row and its live original chosen separately both stay chosen', () => {
  const f = fixture();
  const live = clip('one');
  const saved = remember(live);
  f.catalog.set('history', [saved]);
  f.selection.toggle(saved);
  f.catalog.insertClips([live]);
  f.selection.toggle(live);
  verify([live]);
  f.settle();
  assert.deepEqual(f.selection.items, [saved, live]);
  assert.deepEqual(f.strip(), [live, saved]);
});

test('a saved copy chosen together with its original keeps its own choice and its own prepared copy', async () => {
  const f = fixture();
  const live = clip('one');
  const saved = remember(live);
  f.catalog.set('history', [saved]);
  f.selection.toggle(saved);
  f.catalog.insertClips([live]);
  f.selection.toggle(live);
  verify([live]);
  f.settle();
  assert.deepEqual(f.selection.items, [saved, live]);
  assert.equal(f.catalog.choice(saved), saved);
  const app = {session: {field}, catalog: f.catalog, selection: f.selection};
  const copies = ['Trip-01.png', 'Trip-02.png'].map(name => new File([name], name, {type: 'image/png'}));
  assert.equal(applyPrepared(app, f.selection.items, copies), 2);
  assert.deepEqual(f.selection.items.map(item => item.name), ['Trip-01.png', 'Trip-02.png']);

  f.selection.clear();
  for (const item of [saved, live]) f.selection.toggle(item);
  f.selection.toggle(f.catalog.choice(saved));
  assert.deepEqual(f.selection.items, [live]);
  f.selection.toggle(f.catalog.choice(saved));
  assert.equal(f.selection.size, 0);
});

test('editing a tile that collapsed meanwhile replaces the chosen image, so the original is not sent', async () => {
  const f = fixture();
  const original = verified('secret');
  f.catalog.insertClips([original]);
  f.selection.toggle(original);
  const [second, third] = [clip('secret'), clip('secret')];
  f.catalog.insertClips([second]);
  // The editor opens on the pasted repeat. Its identity settles behind it.
  verify([second]);
  f.settle();
  assert.equal(f.catalog.choice(second), original);
  const redacted = new File(['redacted'], 'image.png', {type: 'image/png'});
  const app = {session: {field}, catalog: f.catalog, selection: f.selection};
  assert.equal(applyPrepared(app, [second], [redacted]), 1);
  const {files} = await prepareAttachment(f.selection.items, field);
  assert.deepEqual(await Promise.all(files.map(file => file.text())), ['redacted']);

  // Follow a chain, too. Each collapse may have a different survivor.
  f.catalog.insertClips([third]);
  verify([third]);
  f.settle();
  assert.equal(f.catalog.choice(original), third);
  assert.equal(f.catalog.choice(second), third);
  assert.equal(f.catalog.choice(third), third);
});

test('a survivor that returns to use never forms a cycle with the item it once replaced', () => {
  const f = fixture();
  const [first, second] = [clip('one'), clip('one')];
  f.catalog.insertClips([first]);
  f.catalog.insertClips([second]);
  verify([first]);
  verify([second]);
  f.settle();
  assert.equal(f.catalog.choice(first), second);
  f.selection.toggle(first);
  f.settle();
  assert.deepEqual(f.strip(), [first]);
  assert.equal(f.catalog.choice(second), first);
  assert.equal(f.catalog.choice(first), first);
});

// Replace the automatic read with a controlled one. No clipboard is touched.
function automatic(t, files) {
  const {window, document} = globalThis;
  globalThis.window = new EventTarget();
  globalThis.document = {hasFocus: () => true, execCommand() {
    const event = new Event('paste', {cancelable: true});
    event.clipboardData = {files};
    globalThis.window.dispatchEvent(event);
    return true;
  }};
  t.after(() => Object.assign(globalThis, {window, document}));
}
const image = text => new File([text], 'image.png', {type: 'image/png', lastModified: 5});

test('an automatic read shows new files at once and a possible repeat only after both sides settle', async t => {
  const f = fixture();
  const files = [image('one')];
  automatic(t, files);
  const calls = [];
  const gate = Promise.withResolvers();
  const options = {verify: async items => {
    calls.push(items);
    await gate.promise;
    verify(items.map(item => Object.assign(item, {text: 'one'})));
  }};
  const [first] = await f.catalog.refresh('clipboard', options);
  assert.equal(calls.length, 0, 'nothing on screen could be repeated');
  assert.deepEqual(f.strip(), [first]);

  const settled = Promise.withResolvers();
  Object.assign(first, {pending: true, settled: settled.promise});
  const reading = f.catalog.refresh('clipboard', options);
  let done = false;
  reading.then(() => { done = true; });
  await t.waitFor(() => assert.equal(calls.length, 1));
  gate.resolve();
  await new Promise(setImmediate);
  assert.equal(done, false, 'the live tile is still unverified');
  assert.deepEqual(f.strip(), [first]);
  verify([Object.assign(first, {text: 'one'})]);
  const events = f.changes(() => settled.resolve());
  assert.deepEqual(await reading, []);
  assert.equal(events, 0);
  assert.deepEqual(f.strip(), [first]);
});

test('a paste overtakes a waiting automatic read and a failed digest still offers the file', async t => {
  const f = fixture();
  const live = verified('one');
  f.catalog.insertClips([live]);
  automatic(t, [image('two')]);
  const gate = Promise.withResolvers();
  const reading = f.catalog.refresh('clipboard', {verify: () => gate.promise});
  const pasted = clip('three');
  await new Promise(setImmediate);
  f.catalog.insertClips([pasted]);
  gate.resolve();
  assert.equal(await reading, undefined);
  assert.deepEqual(f.strip(), [pasted, live]);
  // Settling a batch must not discard a read that started before it.
  const late = Promise.withResolvers();
  const next = f.catalog.refresh('clipboard', {verify: () => late.promise});
  verify([pasted]);
  f.settle();
  assert.equal(f.catalog.loading('clipboard'), true);
  late.reject(new Error('Unavailable'));
  assert.equal((await next).length, 1);
  assert.equal(f.catalog.error('clipboard'), undefined);
  assert.equal(f.strip().length, 3);
});

test('scanned text follows equal bytes into the surviving tile and never an unverified one', async () => {
  const f = fixture({accept: ''});
  const note = (time, id) => {
    const file = new File(['zebra'], 'note.txt', {type: 'text/plain', lastModified: time});
    return clip('zebra', {id, time, name: file.name, type: file.type, load: async () => file});
  };
  const search = query => f.catalog.view('recent', query).items;
  const [old, copy] = [note(1, 'clipboard:old'), note(2, 'clipboard:copy')];
  f.catalog.set('clipboard', [old]);
  assert.equal((await f.catalog.indexContents('recent')).indexed, 1);
  f.catalog.set('clipboard', [copy, old]);
  assert.deepEqual(search('zebra'), [old]);
  verify([old]);
  verify([copy]);
  f.settle();
  assert.deepEqual(f.catalog.get('clipboard'), [copy]);
  assert.deepEqual(search('zebra'), [copy]);
  f.catalog.set('clipboard', [note(2, 'clipboard:unverified')]);
  assert.deepEqual(search('zebra'), []);
});

test('current resolves by source and ID, including edited copies, after every kind of refresh', () => {
  const f = fixture();
  const [copy] = f.catalog.add([image('x')], 'edit');
  assert.equal(copy.source, 'edit');
  assert.equal(f.catalog.current(copy), copy);
  const row = {...copy, id: 'download:1', source: 'download'};
  f.catalog.set('download', [row]);
  const fresh = {...row};
  f.catalog.set('download', [fresh]);
  assert.equal(f.catalog.current(row), fresh);
  f.catalog.set('download', []);
  assert.equal(f.catalog.current(row), undefined);
});

function random(seed) {
  return max => {
    seed = Math.imul(seed ^ seed >>> 15, seed | 1);
    seed ^= seed + Math.imul(seed ^ seed >>> 7, seed | 61);
    return ((seed ^ seed >>> 14) >>> 0) % max;
  };
}

test('random paste, verify, refresh, choose and focus sequences never lose or swap chosen bytes', () => {
  for (let seed = 1; seed <= 400; seed++) {
    const next = random(seed * 7919);
    const f = fixture();
    const waiting = [];
    let focused = null;
    let latest = 0;
    // The tray as the user built it, as contents rather than objects.
    let tray = [];
    const shown = () => {
      const {quick, items} = f.catalog.view('recent');
      return [...quick, ...items];
    };
    const signature = () => JSON.stringify([shown().map(item => item.id),
      f.catalog.get('history').map(row => f.catalog.choice(row).id)]);
    const links = () => f.catalog.get('history').map(row => f.catalog.choice(row).id);

    function publish(count) {
      const batch = Array.from({length: count}, () => clip('abcdef'[next(6)]));
      f.catalog.insertClips(batch);
      latest = count;
      waiting.push(batch);
      const rows = shown();
      assert.ok(batch.every(item => rows.includes(item)), 'seed ' + seed);
    }
    function settle() {
      if (!waiting.length) return;
      const [batch] = waiting.splice(next(waiting.length), 1);
      const before = signature();
      const linked = links().join();
      if (next(5)) verify(batch);
      else for (const item of batch) item.pending = false;
      const events = f.changes(f.settle);
      const changed = before !== signature() || linked !== links().join();
      assert.equal(events, Number(changed), 'seed ' + seed);
      const strip = f.catalog.get('clipboard');
      const seen = new Map();
      for (const item of strip.filter(item => item.identity)) {
        const twin = seen.get(item.identity);
        const held = row => f.selection.has(row.id) || row === focused;
        if (twin) assert.ok(held(twin) && held(item), 'seed ' + seed);
        seen.set(item.identity, item);
      }
      if (!waiting.length) assert.ok(strip.length <= Math.max(8, latest), 'seed ' + seed);
    }
    const actions = [
      () => publish(1 + next(3)),
      settle, settle,
      () => {
        const rows = shown();
        if (!rows.length) return;
        const item = f.catalog.choice(rows[next(rows.length)]);
        const index = f.selection.items.findIndex(row => row.id === item.id);
        if (f.selection.toggle(item)) tray.push(item.text);
        else tray.splice(index, 1);
      },
      () => {
        const rows = shown();
        f.focus(focused = next(3) ? rows[next(rows.length || 1)] ?? null : null);
      },
      () => {
        const saved = f.catalog.get('clipboard').filter(item => item.identity?.endsWith(':0')).slice(0, 2);
        const kept = f.catalog.get('history').filter(row => f.selection.has(row.id));
        const fresh = saved.filter(item => !kept.some(row => row.clipKey === item.clipKey)).map(remember);
        f.catalog.set('history', [...fresh, ...kept]);
      },
    ];
    for (let step = 0; step < 40; step++) {
      actions[next(actions.length)]();
      assert.deepEqual(texts(f.selection.items), tray, 'seed ' + seed + ' step ' + step);
      const ids = shown().map(item => item.id);
      assert.equal(new Set(ids).size, ids.length, 'seed ' + seed);
      for (const item of f.catalog.get('clipboard')) assert.equal(f.catalog.choice(item), item);
      if (focused?.source === 'history' && f.catalog.current(focused)) {
        assert.ok(ids.includes(focused.id), 'a focused saved row vanished, seed ' + seed);
      }
    }
    while (waiting.length) settle();
    assert.deepEqual(texts(f.selection.items), tray);
  }
});
