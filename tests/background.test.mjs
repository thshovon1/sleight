import assert from 'node:assert/strict';
import test from 'node:test';

const session = {};
const local = {};
const events = {};
const register = name => ({ addListener(fn) { events[name] = fn; } });
const sample = {
  id: 42, active: true, url: 'https://example.com/form', windowId: 7, incognito: false,
};
const bridge = { id: 'test', tab: sample, documentId: 'host', frameId: 0,
  url: sample.url, origin: 'https://example.com' };
const chooser = { id: 'test', tab: sample, documentId: 'picker', frameId: 2,
  url: 'chrome-extension://test/chooser.html' };
const popup = { id: 'test', url: 'chrome-extension://test/popup.html' };
const field = { origin: bridge.origin, site: 'forged.invalid', label: 'Avatar', accept: '.jpg', multiple: false };
const sessionId = 'a'.repeat(32);
const claim = { type: 'fp:claim-session', sessionId, parentOrigin: bridge.origin };
const open = { type: 'fp:open-session', sessionId, field };
const start = { type: 'fp:capture-start', sessionId };
const area = {
  type: 'fp:capture-rect', rect: { x: 2, y: 3, w: 27, h: 11 },
  viewport: { width: 100, height: 100 },
};

globalThis.chrome = {
  runtime: { id: 'test', getURL: path => 'chrome-extension://test/' + path,
    onMessage: register('message'), onInstalled: register('install') },
  tabs: { onRemoved: register('close'), get: async id => ({ ...sample, id }) },
  scripting: {},
  extension: { inIncognitoContext: false, isAllowedFileSchemeAccess: async () => false },
  downloads: { onErased: register('erase') },
  commands: { onCommand: register('command') },
  storage: {
    session: {
      get: async key => ({ [key]: structuredClone(session[key]) }),
      set: async record => Object.assign(session, structuredClone(record)),
      remove: async key => { delete session[key]; },
    },
    local: { get: async () => structuredClone(local) },
  },
};
await import('../sleight/sw.js');
const send = (message, sender = bridge) => new Promise(resolve => {
  if (!events.message(message, sender, resolve)) resolve('ignored');
});

test('reject malformed, mismatched and disabled requests', async () => {
  assert.equal(await send(open, { ...bridge, id: 'outside' }), 'ignored');
  assert.equal((await send({ ...open, sessionId: 'invalid' })).ok, false);
  assert.equal((await send(open, { ...bridge, origin: 'https://different.example' })).ok, false);
  assert.equal((await send(open, { ...bridge, tab: { ...sample, incognito: true } })).ok, false);
  local.offSites = ['example.com'];
  assert.equal((await send(open)).ok, false);
  local.offSites = [];
});

test('sessions are tab-bound, one-use, origin checked and atomically claimed', async () => {
  assert.ok((await send(open)).ok);
  assert.equal((await send(open)).ok, false);
  assert.equal((await send(claim)).ok, false);
  assert.equal((await send(claim, { ...chooser, frameId: 0 })).ok, false);
  assert.equal((await send(claim, { ...chooser, tab: { ...sample, id: 57 } })).ok, false);
  assert.equal((await send({ ...claim, parentOrigin: 'https://evil.test' }, chooser)).ok, false);
  const results = await Promise.all([send(claim, chooser), send(claim, chooser)]);
  assert.equal(results.filter(result => result.ok).length, 1);
  assert.equal(results.find(result => result.ok).field.site, 'example.com');
  assert.equal((await send(claim, chooser)).ok, false);
  assert.equal((await send(start, { ...bridge, documentId: 'another' })).ok, false);
  await send({ type: 'fp:end-session', sessionId });
  assert.equal((await send(start)).ok, false);
});

test('expired sessions and closed tabs cannot be claimed', async () => {
  await send(open);
  session.chooserSessions[sessionId].created -= 61_000;
  assert.equal((await send(claim, chooser)).ok, false);
  await send(open);
  events.close(sample.id);
  assert.equal((await send(claim, chooser)).ok, false);
});

test('capture is restricted to a launched overlay, from the top frame of the active tab', async () => {
  await send(open);
  await send(claim, chooser);
  assert.equal((await send(area)).ok, false);
  let captures = 0;
  let draw;
  chrome.tabs.captureVisibleTab = async () => {
    captures++;
    return 'data:image/png;base64,eA==';
  };
  globalThis.createImageBitmap = async () => ({ width: 200, height: 300, close() {} });
  globalThis.OffscreenCanvas = class {
    getContext() { return { drawImage(...args) { draw = args.slice(1); } }; }
    async convertToBlob() { return new Blob(['image']); }
  };
  chrome.scripting.executeScript = async () => {
    assert.equal((await send(area, { ...bridge, frameId: 2 })).ok, false);
    assert.equal((await send({ ...area, viewport: { width: 0, height: 0 } })).ok, false);
    assert.equal((await send(start)).ok, false);
    return [{ result: await send(area) }];
  };
  const result = await send(start);
  assert.equal(result.ok, true);
  assert.equal(result.width, 54);
  assert.equal(result.height, 33);
  assert.deepEqual(draw, [4, 9, 54, 33, 0, 0, 54, 33]);
  assert.equal(captures, 1);
  assert.equal(session.capture.incognito, false);
  assert.equal(session.capture.dataUrl, 'data:image/png;base64,aW1hZ2U=');
  chrome.tabs.captureVisibleTab = async () => {
    sample.active = false;
    return 'data:image/png;base64,eA==';
  };
  chrome.scripting.executeScript = async () => [{ result: await send(area) }];
  const original = structuredClone(session.capture);
  assert.equal((await send(start)).ok, false);
  assert.deepEqual(session.capture, original);
  sample.active = true;
});

test('only popup reads capture state and outdated discards preserve newer images', async () => {
  const query = { type: 'fp:popup-state', tabId: sample.id };
  assert.equal((await send(query)).ok, false);
  const result = await send(query, popup);
  assert.equal(result.host, 'example.com');
  assert.equal(result.fileAccess, false);
  assert.deepEqual(result.capture, session.capture);
  const discard = { type: 'fp:discard-capture', createdAt: session.capture.createdAt };
  assert.equal((await send(discard, { ...chooser, documentId: 'unclaimed' })).ok, false);
  assert.ok(session.capture);
  assert.ok((await send({ ...discard, createdAt: discard.createdAt - 1 }, chooser)).ok);
  assert.ok(session.capture);
  await send(discard, popup);
  assert.equal(session.capture, undefined);
});
