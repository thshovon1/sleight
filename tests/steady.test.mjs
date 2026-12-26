import test from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { Steady } from '../sleight/ui/steady.js';

const kinds = ['pointerup', 'pointercancel', 'pointermove', 'click', 'keyup', 'blur', 'focusin'];

// Real listeners on a real EventTarget. Only targets are simulated, because
// there is no document to dispatch through.
function fixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.window = new EventTarget();
  t.after(() => { delete globalThis.window; });
  const root = new EventTarget();
  const control = (...matching) => ({ closest: selector =>
    selector.split(', ').some(part => matching.includes(part)) ? {} : null });
  const tile = control('button');
  let flushed = 0;
  const steady = new Steady(root, () => { flushed++; });
  function send(on, type, { target, prevented, ...init } = {}) {
    const event = Object.assign(new Event(type, { cancelable: true }), init);
    if (target) Object.defineProperty(event, 'target', { value: target });
    if (prevented) event.preventDefault();
    on.dispatchEvent(event);
  }
  return {
    steady, control, tile,
    flushed: () => flushed,
    press: (init = {}) => send(root, 'pointerdown', { button: 0, isPrimary: true, target: tile, ...init }),
    key: (key, init = {}) => send(root, 'keydown', { key, target: tile, ...init }),
    window: (type, init) => send(window, type, init),
    pass: (time = 0) => t.mock.timers.tick(time),
    listeners: () => kinds.reduce((total, kind) => total + getEventListeners(window, kind).length, 0),
  };
}

test('a press holds painting until its click has been handled, then flushes once', t => {
  const f = fixture(t);
  assert.equal(f.steady.held, false);
  f.press();
  f.pass(10_000);
  assert.equal(f.steady.held, true, 'a long press keeps its target');
  f.window('pointerup', { pointerType: 'mouse' });
  assert.equal(f.steady.held, true, 'the click has not been dispatched yet');
  f.window('click');
  assert.equal(f.steady.held, true, 'handlers of the click still see the pressed tile');
  assert.equal(f.flushed(), 0);
  f.pass();
  assert.equal(f.steady.held, false);
  assert.equal(f.flushed(), 1);
  assert.equal(f.listeners(), 0);
  f.window('pointerup');
  f.window('blur');
  f.pass(1000);
  assert.equal(f.flushed(), 1);
});

test('every way a press can end without a click releases it', t => {
  const f = fixture(t);
  const endings = {
    'released elsewhere': () => f.window('pointerup', { pointerType: 'mouse' }),
    'taken over by scrolling': () => f.window('pointercancel'),
    'window left': () => f.window('blur'),
    'released outside the browser': () => f.window('pointermove', { buttons: 0 }),
    'dialog opened': () => f.window('focusin', { target: f.control('dialog') }),
  };
  let expected = 0;
  for (const [name, end] of Object.entries(endings)) {
    f.press();
    f.window('pointermove', { buttons: 1 });
    f.window('focusin', { target: f.tile });
    f.pass();
    assert.equal(f.steady.held, true, name);
    end();
    f.pass();
    assert.equal(f.steady.held, false, name);
    assert.equal(f.flushed(), ++expected, name);
    assert.equal(f.listeners(), 0, name);
  }
});

test('a press that blurs the search field stays held, a window blur ends it', t => {
  const f = fixture(t);
  f.press();
  f.window('blur', { target: f.control('input') });
  f.pass(1000);
  assert.equal(f.steady.held, true);
  assert.equal(f.flushed(), 0);
  f.window('blur');
  f.pass();
  assert.equal(f.steady.held, false);
  assert.equal(f.flushed(), 1);
});

test('presses that never report a release are not held at all', t => {
  const f = fixture(t);
  f.press({ button: 2 });
  f.press({ button: 1 });
  f.press({ isPrimary: false });
  f.press({ target: f.control('select') });
  f.press({ target: f.control('input') });
  // The scrollbar reports the scrolling element itself.
  f.press({ target: f.control('#scroll') });
  assert.equal(f.steady.held, false);
  assert.equal(f.listeners(), 0);
  f.press({ target: f.control('a[href]') });
  assert.equal(f.steady.held, true);
});

test('a tap waits for its later click, but not forever', t => {
  const f = fixture(t);
  f.press();
  f.window('pointerup', { pointerType: 'touch' });
  f.pass(100);
  assert.equal(f.steady.held, true);
  f.window('click');
  f.pass();
  assert.equal(f.steady.held, false);
  f.press();
  f.window('pointerup', { pointerType: 'touch' });
  f.pass(300);
  assert.equal(f.steady.held, false);
  assert.equal(f.flushed(), 2);
});

test('Space holds until its release, unless a tile used it', t => {
  const f = fixture(t);
  f.key('Enter');
  f.key(' ', { prevented: true });
  f.key(' ', { repeat: true });
  f.key(' ', { target: f.control('input') });
  assert.equal(f.steady.held, false);
  f.key(' ');
  assert.equal(f.steady.held, true);
  f.key(' ', { repeat: true });
  f.window('keyup');
  assert.equal(f.steady.held, true, 'the click comes with the release');
  f.pass();
  assert.equal(f.steady.held, false);
  assert.equal(f.flushed(), 1);
});

test('a second press replaces the first, and delayed actions run once in order', t => {
  const f = fixture(t);
  const ran = [];
  f.steady.run(() => ran.push('idle'));
  assert.deepEqual(ran, ['idle']);
  f.press();
  f.steady.run(() => ran.push('first'));
  f.window('pointerup');
  f.press();
  f.pass(1000);
  assert.equal(f.steady.held, true, 'the first release must not end the second press');
  f.steady.run(() => ran.push('second'));
  assert.equal(f.flushed(), 0);
  f.window('pointerup');
  f.pass();
  assert.deepEqual(ran, ['idle', 'first', 'second']);
  assert.equal(f.flushed(), 1);
  assert.equal(f.listeners(), 0);
});

test('destroying it releases everything and never paints again', t => {
  const f = fixture(t);
  f.press();
  f.steady.run(() => assert.fail('ran after the picker closed'));
  f.window('pointerup');
  f.steady.destroy();
  assert.equal(f.steady.held, false);
  assert.equal(f.listeners(), 0);
  f.pass(1000);
  f.press();
  assert.equal(f.steady.held, false);
  assert.equal(f.flushed(), 0);
});
