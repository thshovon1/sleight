// The panel's place on the page, driven by the real bridge and the real
// chooser session joined by a synchronous channel. No layout engine is involved.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  COMPACT_WIDTH, PANE_WIDTH, SPLIT_WIDTH, paneMode, pickerHeight, pickerWidth,
} from '../sleight/core/layout.js';
import { Session } from '../sleight/core/session.js';
import { flush, openPage, turn } from './bridge-page.mjs';

const TALL = 695;
const at = (left, top, width = 120, height = 36) => ({ left, top, width, height });

// Join a chooser session to an open page exactly as the message port does.
function join(page) {
  const { viewportHeight, viewportWidth } = page.hellos.at(-1);
  const posted = [];
  const session = new Session({
    postMessage(message) { posted.push(message); page.reply(message); },
  }, {}, viewportHeight, viewportWidth);
  return { session, posted, resize(next) {
    page.resize(next);
    session.receive(page.sent.findLast(message => message.type === 'viewport'));
  } };
}

async function openPicker(options) {
  const page = await openPage(options);
  assert.ok(await page.start());
  return { page, ...join(page) };
}

function inside(box, width, height) {
  assert.ok(box.left >= 8 && box.top >= 8, JSON.stringify(box));
  assert.ok(box.left + box.width <= width - 8, JSON.stringify([box, width]));
  assert.ok(box.top + box.height <= height - 8, JSON.stringify([box, height]));
}

// The least movement that keeps a larger panel inside its viewport.
const shifted = (start, size, limit) => Math.max(8, Math.min(start, limit - 8 - size));

test('layout intent depends on the host window and never on files', () => {
  assert.equal(pickerHeight.length, 1);
  assert.equal(pickerHeight(2000), 596);
  assert.equal(pickerHeight(700), 596);
  assert.equal(pickerHeight(600), 584);
  assert.equal(pickerHeight(300), 284);
  assert.equal(pickerHeight(undefined), 596);
  assert.equal(pickerHeight(2000, true), TALL);
  assert.equal(pickerWidth(1300), COMPACT_WIDTH);
  assert.equal(pickerWidth(1300, true), PANE_WIDTH);
  assert.equal(pickerWidth(SPLIT_WIDTH + 16, true), SPLIT_WIDTH);
  assert.equal(pickerWidth(SPLIT_WIDTH + 15, true), COMPACT_WIDTH, 'a window without room for two panes stays put');
  assert.equal(pickerWidth(360, true), 344);
  assert.equal(paneMode(SPLIT_WIDTH), 'split');
  assert.equal(paneMode(SPLIT_WIDTH - 1), 'single');
});

test('the bridge opens at the size the chooser will ask for, at every window size', async () => {
  for (const width of [340, 360, 500, 713, 714, 715, 815, 816, 959, 960, 961, 1280, 2560]) {
    for (const height of [300, 420, 520, 611, 612, 613, 710, 711, 800, 1440]) {
      const { page, session, posted } = await openPicker({ width, height, anchor: at(40, 40) });
      const opened = page.box;
      assert.equal(opened.width, pickerWidth(width));
      assert.equal(opened.height, pickerHeight(height));
      inside(opened, width, height);
      session.resize();
      assert.equal(posted.length, 1);
      assert.deepEqual(page.box, opened, 'the first size message moved the panel');
      session.pane(true);
      assert.equal(page.box.width, pickerWidth(width, true));
      page.reply({ type: 'close' });
    }
  }
});

test('wide and tall panels shift as little as possible and compact returns to the same pixels', async () => {
  for (const [width, height] of [[1280, 800], [1000, 640], [830, 900], [700, 500], [390, 330]]) {
    const { page, session, resize } = await openPicker({ width, height });
    for (const left of [-60, 0, 7.4, 90.5, width / 2, width - 130, width - 4]) {
      for (const top of [-20, 0, 33.3, height / 2, height - 120, height - 40, height - 3]) {
        page.input.box = at(left, top);
        session.pane(false);
        session.resize(false);
        resize({});
        const base = page.box;
        inside(base, width, height);
        assert.ok(Number.isInteger(base.left) && Number.isInteger(base.top), 'a fractional edge blurs the frame');
        for (const [pane, tall] of [[true, false], [true, true], [false, true]]) {
          session.pane(pane);
          session.resize(tall);
          const box = page.box;
          inside(box, width, height);
          assert.equal(box.width, pickerWidth(width, pane));
          assert.equal(box.height, pickerHeight(height, tall));
          assert.equal(box.left, shifted(base.left, box.width, width));
          assert.equal(box.top, shifted(base.top, box.height, height));
        }
        session.resize(false);
        assert.deepEqual(page.box, base);
        session.pane(true);
        session.pane(false);
        assert.deepEqual(page.box, base);
      }
    }
  }
});

test('the panel avoids its upload control when either side has room', async () => {
  const below = await openPicker({ width: 1280, height: 1000, anchor: at(200, 100) });
  assert.deepEqual(below.page.box, { left: 200, top: 144, width: 698, height: 596 });
  const above = await openPicker({ width: 1280, height: 1000, anchor: at(900, 900) });
  assert.deepEqual(above.page.box, { left: 574, top: 296, width: 698, height: 596 });
  const neither = await openPicker({ width: 1280, height: 800, anchor: at(200, 380) });
  assert.deepEqual(neither.page.box, { left: 200, top: 102, width: 698, height: 596 });
  const hidden = await openPicker({ width: 1280, height: 800 });
  assert.deepEqual(hidden.page.box, { left: 291, top: 102, width: 698, height: 596 });
});

test('a classic scrollbar never covers the panel', async () => {
  const { page, session } = await openPicker({ width: 1000, height: 800, scrollbar: 17, anchor: at(960, 20, 20) });
  inside(page.box, 983, 800);
  assert.equal(page.hellos[0].viewportWidth, 983);
  assert.equal(session.pane(true), true);
  assert.equal(page.box.width, 944);
  inside(page.box, 983, 800);
});

test('after the reveal, page movement and repeated messages leave the panel alone', async () => {
  const { page, session, posted } = await openPicker({ width: 1280, height: 800, anchor: at(300, 60) });
  session.resize();
  const fixed = page.box;
  page.input.box = at(20, 700);
  session.resize();
  session.resize(false);
  session.pane(false);
  assert.equal(posted.length, 1, 'unchanged intent must not reach the bridge');
  page.reply({ type: 'size', height: 596, pane: false });
  assert.deepEqual(page.box, fixed);
  session.pane(true);
  session.pane(false);
  assert.deepEqual(page.box, fixed);
});

test('only a viewport change recomputes the base, keeping the open pane', async () => {
  const { page, session, resize } = await openPicker({ width: 1280, height: 800, anchor: at(300, 60) });
  session.pane(true);
  page.input.box = at(40, 90);
  resize({ innerWidth: 1100, innerHeight: 760 });
  assert.deepEqual(page.box, { left: 40, top: 134, width: 944, height: 596 });
  resize({ innerWidth: 700, innerHeight: 400 });
  assert.deepEqual(page.box, { left: 8, top: 8, width: 684, height: 384 });
  resize({ innerWidth: 1280, innerHeight: 800 });
  assert.equal(page.box.width, 944);
  assert.equal(page.box.height, 596);
  session.pane(false);
  assert.deepEqual(page.box, { left: 40, top: 134, width: 698, height: 596 });
});

test('the page never lets a message choose its own position, width or an unbounded height', async () => {
  const { page } = await openPicker({ width: 1280, height: 800, anchor: at(300, 60) });
  const fixed = page.box;
  for (const height of [NaN, Infinity, -Infinity, '695', null, undefined, {}, [600]]) {
    page.reply({ type: 'size', height, pane: true });
    assert.deepEqual(page.box, fixed, String(height));
  }
  for (const pane of [1, 'true', {}, [], null, undefined]) {
    page.reply({ type: 'size', height: 596, pane });
    assert.deepEqual(page.box, fixed, 'pane must be exactly true');
  }
  page.reply({ type: 'size', height: 596, pane: false, width: 1200, left: 0, top: 0 });
  assert.deepEqual(page.box, fixed);
  page.reply({ type: 'size', height: -50, pane: false });
  assert.equal(page.box.height, 260);
  page.reply({ type: 'size', height: 9999, pane: false });
  assert.equal(page.box.height, TALL);
  page.reply({ type: 'size', height: 420.4, pane: false });
  assert.equal(page.box.height, 420);
});

test('pane() says whether the frame is about to change size', () => {
  const posted = [];
  const open = width => new Session({ postMessage: message => posted.push(message) }, {}, 800, width);
  const wide = open(1280);
  wide.resize();
  assert.equal(wide.pane(true), true);
  assert.equal(wide.pane(true), false);
  wide.resize(true);
  wide.resize(false);
  assert.equal(wide.pane(false), true);
  assert.deepEqual(posted.splice(0), [
    { type: 'size', height: 596, pane: false }, { type: 'size', height: 596, pane: true },
    { type: 'size', height: 695, pane: true }, { type: 'size', height: 596, pane: true },
    { type: 'size', height: 596, pane: false },
  ]);
  const narrow = open(800);
  narrow.resize();
  assert.equal(narrow.pane(true), false, 'no resize event follows in a narrow window');
  assert.equal(posted.at(-1).pane, true, 'a window that grows later must still widen the pane');
  narrow.receive({ type: 'viewport', height: 800, width: 1200 });
  assert.equal(narrow.pane(false), true);
});

test('the frame loads beside the authorization and stays hidden until ready', async () => {
  for (const loadedFirst of [true, false]) {
    const worker = Promise.withResolvers();
    const page = await openPage({ authorize: worker.promise });
    assert.ok(page.click());
    assert.equal(page.frames.length, 0, 'mounted inside the page’s own click task');
    assert.deepEqual(page.log, ['fp:open-session']);
    await flush();
    assert.equal(page.mounted.length, 1);
    if (loadedFirst) page.load();
    assert.equal(page.hellos.length, 0, 'the chooser heard of a session before it was approved');
    worker.resolve({ ok: true });
    await flush();
    if (!loadedFirst) {
      assert.equal(page.hellos.length, 0);
      page.load();
    }
    assert.equal(page.hellos.length, 1);
    page.load();
    page.mutate();
    page.resize({});
    assert.equal(page.hellos.length, 1);
    assert.equal(page.visible, false);
    page.reply({ type: 'ready' });
    assert.equal(page.visible, true);
    assert.equal(page.sent.filter(message => message.type === 'revealed').length, 1);
  }
});

test('a refusal removes the unseen frame and opens the browser’s own picker', async () => {
  for (const answer of [{ ok: false }, undefined, new Error('Extension reloaded')]) {
    const worker = Promise.withResolvers();
    const page = await openPage({ authorize: answer === undefined ? null : worker.promise });
    page.click();
    if (answer instanceof Error) worker.reject(answer);
    else worker.resolve(answer);
    await flush();
    assert.equal(page.mounted.length, 0);
    page.load();
    assert.equal(page.hellos.length, 0);
    assert.deepEqual(page.log, ['fp:open-session', 'showPicker', 'fp:end-session']);
  }
});

test('a site that is switched off never receives a frame', async () => {
  const page = await openPage({ disabled: true });
  assert.equal(page.click(), false);
  await flush();
  assert.equal(page.frames.length, 0);
  assert.deepEqual(page.log, []);
});

test('teardown before the worker answers leaves nothing behind', async () => {
  const events = {
    field: page => { page.input.accept = '.pdf'; page.mutate(); },
    removal: page => { page.input.remove(); page.mutate(); },
    navigation: page => page.ctx.window.dispatchEvent(new Event('pagehide')),
  };
  for (const [name, end] of Object.entries(events)) {
    for (const early of [true, false]) {
      const worker = Promise.withResolvers();
      const page = await openPage({ authorize: worker.promise });
      page.click();
      if (!early) {
        await flush();
        page.load();
      }
      end(page);
      worker.resolve({ ok: true });
      await flush();
      assert.equal(page.mounted.length, 0, name);
      assert.equal(page.hellos.length, 0, name);
      assert.equal(page.input.files, undefined);
      assert.equal(page.log.filter(entry => entry === 'fp:end-session').length, 1, name);
      assert.ok(!page.log.includes('showPicker'));
    }
  }
});

test('a silent worker times out to the browser’s picker and a late approval changes nothing', async () => {
  const worker = Promise.withResolvers();
  const page = await openPage({ authorize: worker.promise });
  page.click();
  await flush();
  page.load();
  page.timers.find(timer => timer.delay === 3000).fn();
  assert.deepEqual(page.log, ['fp:open-session', 'showPicker', 'fp:end-session']);
  assert.equal(page.mounted.length, 0);
  worker.resolve({ ok: true });
  await flush();
  assert.equal(page.hellos.length, 0);
  assert.equal(page.log.length, 3);
});

// Menus often live in a modal dialog that closes as soon as an item is chosen.
async function dialogPage(authorize) {
  const page = await openPage({ authorize });
  const dialog = page.element('dialog');
  page.document.documentElement.append(dialog);
  page.modals.push(dialog);
  const close = () => page.modals.pop();
  return { page, dialog, close, remove() { close(); dialog.remove(); page.mutate(); } };
}
const hostOf = page => page.mounted[0]?.parentNode.parentNode.host;

test('an open modal dialog holds the panel', async () => {
  const { page, dialog } = await dialogPage({ ok: true });
  await page.start();
  assert.equal(hostOf(page).parentNode, dialog);
  assert.equal(page.frames.length, 1);
});

test('closing or removing the clicked dialog in the same task mounts once, on the page', async () => {
  for (const action of ['close', 'remove']) {
    const f = await dialogPage({ ok: true });
    f.page.click();
    f[action]();
    await flush();
    f.page.load();
    assert.equal(f.page.frames.length, 1);
    assert.equal(hostOf(f.page).parentNode, f.page.document.documentElement);
    assert.equal(f.page.hellos.length, 1);
    f.page.reply({ type: 'ready' });
    assert.equal(f.page.visible, true);
  }
});

test('a dialog that closes later moves the unseen panel, which greets only the live frame', async () => {
  for (const action of ['close', 'remove']) {
    for (const authorized of [false, true]) {
      for (const loaded of [false, true]) {
        // A loaded and authorized frame has been greeted. That case follows below.
        if (authorized && loaded) continue;
        const worker = Promise.withResolvers();
        const f = await dialogPage(worker.promise);
        const { page } = f;
        page.click();
        await flush();
        const [first] = page.frames;
        if (loaded) page.load(first);
        if (authorized) { worker.resolve({ ok: true }); await flush(); }
        f[action]();
        worker.resolve({ ok: true });
        await flush();
        page.load(first);
        const label = [action, authorized, loaded].join(' ');
        assert.equal(page.hellos.length, 0, label);
        assert.equal(page.frames.length, 2, label);
        page.load();
        page.load(first);
        assert.equal(page.hellos.length, 1, label);
        assert.equal(page.hellos[0].frame, page.frames[1], label);
        assert.equal(hostOf(page).parentNode, page.document.documentElement, label);
        assert.equal(page.mounted.length, 1, label);
        assert.ok(!page.log.includes('fp:end-session'), label);
        page.reply({ type: 'ready' });
        assert.equal(page.visible, true, label);
      }
    }
  }
});

test('losing the panel after the handshake ends the session instead of claiming it again', async () => {
  const f = await dialogPage({ ok: true });
  f.page.click();
  await flush();
  f.page.load();
  assert.equal(f.page.hellos.length, 1);
  f.remove();
  await flush();
  assert.equal(f.page.frames.length, 1);
  assert.equal(f.page.log.at(-1), 'fp:end-session');
});

test('a page that keeps deleting the panel loses it without an endless loop', async () => {
  const { page } = await dialogPage({ ok: true });
  page.click();
  await flush();
  for (let i = 0; i < 20 && page.mounted.length; i++) {
    hostOf(page).remove();
    page.mutate();
    await turn();
  }
  assert.equal(page.frames.length, 3);
  assert.equal(page.mounted.length, 0);
  assert.equal(page.log.filter(entry => entry === 'fp:end-session').length, 1);
});

test('the hidden panel follows a page that is still settling, then stays', async () => {
  const page = await openPage({ width: 1280, height: 1000, anchor: at(300, 60) });
  page.click();
  await flush();
  page.input.box = at(80, 160);
  page.load();
  assert.deepEqual([page.box.left, page.box.top], [80, 204]);
  page.input.box = at(100, 200);
  page.reply({ type: 'size', height: 596, pane: false });
  page.reply({ type: 'ready' });
  assert.deepEqual([page.box.left, page.box.top], [100, 244]);
  page.input.box = at(500, 20);
  page.reply({ type: 'size', height: 596, pane: true });
  page.reply({ type: 'size', height: 596, pane: false });
  assert.deepEqual([page.box.left, page.box.top], [100, 244]);
});
