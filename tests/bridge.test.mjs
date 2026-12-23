import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { test } from 'node:test';

const source = name => readFileSync(new URL('../sleight/bridge/' + name + '.js', import.meta.url), 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));

// Simulate only the DOM and channel operations touched by the classic content
// scripts. User activation and propagation still require real-browser QA.
async function setup({ disabled = false, multiple = false } = {}) {
  const log = [];
  const window = new EventTarget();
  const document = { querySelectorAll: () => [] };
  let frame, reply;
  class Element extends EventTarget {
    constructor(localName) {
      super();
      Object.assign(this, { style: { setProperty() {} }, localName, ownerDocument: document });
    }
    get isConnected() { return this === document.documentElement || !!this.parentNode?.isConnected; }
    getRootNode() { return this.isConnected ? document : this; }
    getBoundingClientRect() { return { width: 0, height: 0 }; }
    matches() { return !!this.disabled || !!this.directory; }
    append(child) { child.parentNode = this; }
    remove() { this.parentNode = null; }
    getAttribute() { return null; }
    setAttribute() {}
    attachShadow() { return new Element('shadow'); }
    focus() { document.activeElement = this; }
  }
  class Input extends Element {
    constructor() {
      super('input');
      Object.assign(this, { accept: 'image/*', type: 'file', multiple });
    }
    showPicker() { log.push('showPicker'); }
  }
  document.documentElement = new Element('html');
  document.createElement = name => {
    const node = new Element(name);
    if (name === 'iframe') {
      frame = node;
      node.contentWindow = {
        postMessage(data, origin, [port]) {
          assert.equal(origin, 'chrome-extension://sleight');
          assert.equal(data.type, 'sleight-hello');
          reply = port.postMessage;
        },
      };
    }
    return node;
  };
  const input = new Input();
  document.documentElement.append(input);
  for (const type of ['input', 'change', 'cancel']) input.addEventListener(type, () => log.push(type));
  const chrome = {
    runtime: {
      id: 'sleight',
      getURL: path => 'chrome-extension://sleight/' + path,
      async sendMessage(data) {
        log.push(data.type);
        if (data.type === 'fp:open-session') assert.match(data.sessionId, /^[a-f0-9]{32}$/);
        return { ok: true };
      },
    },
    storage: { local: {
      onChanged: { addListener() {} },
      get: async () => ({ offSites: disabled ? ['example.test'] : [] }),
    } },
  };
  const ctx = createContext({
    document, window, chrome, crypto, HTMLInputElement: Input, innerWidth: 1300, innerHeight: 800,
    location: new URL('http://example.test/upload'), navigator: { userActivation: { isActive: true } },
    File, Event, AbortController, performance, URL, clearTimeout, ShadowRoot: class {},
    setTimeout: (fn, delay) => setTimeout(fn, delay).unref(),
    requestAnimationFrame: fn => fn(), MutationObserver: class { observe() {} disconnect() {} },
    MessageChannel: class {
      port1 = { postMessage: data => log.push(data.type + (data.error || '')), close() {} };
      port2 = { postMessage: data => this.port1.onmessage({ data }) };
    },
    DataTransfer: class {
      files = [];
      items = { add: file => this.files.push(file) };
    },
  });
  runInContext(source('match'), ctx);
  runInContext(source('content'), ctx);
  await flush();
  async function start(shiftKey = false) {
    const click = new Event('sleight-pick', { cancelable: true });
    click.composedPath = () => [input];
    click.shiftKey = shiftKey;
    window.dispatchEvent(click);
    await flush();
    if (click.defaultPrevented) {
      frame.dispatchEvent(new Event('load'));
      reply({ type: 'ready' });
    }
    return click.defaultPrevented;
  }
  return { ctx, input, log, start, reply: data => reply(data) };
}

test('Shift, opt-out, directory, disabled and inactive fields use native flow', async () => {
  assert.equal(await (await setup({disabled:true})).start(), false);
  const { input, ctx, start, log } = await setup();
  assert.equal(await start(true), false);
  input.directory = true;
  assert.equal(await start(), false);
  input.directory = false;
  input.disabled = true;
  assert.equal(await start(), false);
  input.disabled = false;
  ctx.navigator.userActivation.isActive = false;
  assert.equal(await start(), false);
  assert.deepEqual(log, []);
});

test('revalidates count and format, emits one input then change in the selected order', async () => {
  const { start, input, reply, log } = await setup({ multiple:true });
  assert.ok(await start());
  reply({ type: 'attach', files: [] });
  reply({ type: 'attach', files: [new File([], 'bad.txt')] });
  assert.ok(log.includes('attach-resultcount'));
  assert.ok(log.includes('attach-resulttype'));
  assert.equal(input.files, undefined);
  const files = [new File([], '2.png'), new File([], '1.jpg')];
  reply({ type: 'attach', files, usedCapture: 4 });
  reply({ type: 'attach', files });
  assert.deepEqual(input.files, files);
  assert.deepEqual(log.slice(-5), ['input', 'change', 'attach-result', 'fp:discard-capture', 'fp:end-session']);
});

test('capture returns to the same picker and cancel preserves old files', async () => {
  const { start, reply, input, log } = await setup();
  const previous = input.files = [new File([], 'old.png')];
  assert.ok(await start());
  reply({ type: 'capture' });
  await flush();
  reply({ type: 'close' });
  assert.equal(input.files, previous);
  assert.deepEqual(log, ['fp:open-session', 'revealed', 'fp:capture-start', 'capture-result', 'cancel', 'fp:end-session']);
});

test('single field rejects two files, then delegates to native picker once', async () => {
  const { start, reply, log } = await setup();
  assert.ok(await start());
  reply({ type: 'attach', files: [new File([], 'a.png'), new File([], 'b.png')] });
  reply({ type: 'native' });
  reply({ type: 'native' });
  assert.deepEqual(log.slice(-3), ['attach-resultcount','showPicker','fp:end-session']);
});

test('MAIN hook restores a temporary detached input after the bridge releases it', async () => {
  const { input, ctx, log } = await setup();
  runInContext(source('hook'), ctx);
  runInContext(source('hook'), ctx);
  input.remove();
  input.addEventListener('sleight-pick', e => {
    assert.ok(input.isConnected);
    e.preventDefault();
    input.dispatchEvent(new Event('sleight-taken'));
  });
  input.showPicker();
  assert.ok(input.isConnected);
  input.dispatchEvent(new Event('sleight-release'));
  assert.ok(!input.isConnected);
  assert.deepEqual(log, []);
});

test('changing an open field invalidates the session and prevents file assignment', async () => {
  const { start, input, reply, log } = await setup();
  assert.ok(await start());
  input.accept = 'application/pdf';
  reply({ type: 'attach', files: [new File([], 'wrong.png')] });
  assert.equal(input.files, undefined);
  assert.deepEqual(log.slice(-2), ['attach-resulttarget-lost', 'fp:end-session']);
});
