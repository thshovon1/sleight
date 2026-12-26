// Runs the real classic content scripts against a small simulated page.
// Only the DOM and channel operations they touch are modelled. User activation,
// event propagation and paint still require a real browser.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

export const source = name => readFileSync(new URL('../sleight/bridge/' + name + '.js', import.meta.url), 'utf8');
export const turn = () => new Promise(resolve => setImmediate(resolve));
// The panel mounts in the task after the click, and the worker answers later.
export async function flush() {
  for (let i = 0; i < 4; i++) await turn();
}

const rect = ({ left = 0, top = 0, width = 0, height = 0 } = {}) =>
  ({ left, top, width, height, right: left + width, bottom: top + height });
const placement = style => Object.fromEntries(
  ['left', 'top', 'width', 'height'].map(key => [key, parseFloat(style[key])]));

// authorize: the worker's answer to fp:open-session, or a promise for it.
// anchor: the box of the upload control. scrollbar: its classic width in pixels.
export async function openPage({
  disabled = false, multiple = false, width = 1300, height = 800, scrollbar = 0,
  anchor, authorize = { ok: true },
} = {}) {
  const log = [], frames = [], hellos = [], sent = [], timers = [], modals = [];
  const window = new EventTarget();
  const document = { querySelectorAll: () => modals };
  let reply, field, ended, observe;

  class Element extends EventTarget {
    constructor(localName) {
      super();
      Object.assign(this, { style: { setProperty() {} }, localName, ownerDocument: document });
    }
    get isConnected() { return this === document.documentElement || !!this.parentNode?.isConnected; }
    getRootNode() { return this.isConnected ? document : this; }
    getBoundingClientRect() { return rect(this.box); }
    matches() { return !!this.disabled || !!this.directory; }
    append(child) { child.parentNode = this; }
    remove() { this.parentNode = null; }
    getAttribute() { return null; }
    setAttribute() {}
    attachShadow() { return Object.assign(new Element('shadow'), { host: this }); }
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
      frames.push(node);
      node.contentWindow = {
        postMessage(data, origin, [port]) {
          assert.equal(origin, 'chrome-extension://sleight');
          assert.equal(data.type, 'sleight-hello');
          hellos.push({ ...data, frame: node });
          reply = port.postMessage;
        },
      };
    }
    return node;
  };

  const input = new Input();
  input.box = anchor;
  document.documentElement.append(input);
  for (const type of ['input', 'change', 'cancel']) input.addEventListener(type, () => log.push(type));
  const chrome = {
    runtime: {
      id: 'sleight',
      getURL: path => 'chrome-extension://sleight/' + path,
      async sendMessage(data) {
        log.push(data.type);
        if (data.type === 'fp:end-session') ended = data;
        if (data.type === 'fp:open-session') {
          assert.match(data.sessionId, /^[a-f0-9]{32}$/);
          field = data.field;
          return authorize;
        }
        return { ok: true };
      },
    },
    storage: { local: {
      onChanged: { addListener() {} },
      get: async () => ({ offSites: disabled ? ['example.test'] : [] }),
    } },
  };
  const ctx = createContext({
    document, window, chrome, crypto, HTMLInputElement: Input, innerWidth: width, innerHeight: height,
    location: new URL('http://example.test/upload'), navigator: { userActivation: { isActive: true } },
    File, Event, AbortController, performance, URL, clearTimeout, ShadowRoot: class {},
    setTimeout(fn, delay) {
      if (!delay) return setImmediate(fn);
      timers.push({ fn, delay });
      return setTimeout(fn, delay).unref();
    },
    requestAnimationFrame: fn => fn(),
    MutationObserver: class {
      constructor(changed) { observe = changed; }
      observe() {}
      disconnect() {}
    },
    MessageChannel: class {
      port1 = {
        postMessage: data => {
          sent.push(data);
          log.push(data.type + (data.error || ''));
        },
        close() {},
      };
      port2 = { postMessage: data => this.port1.onmessage({ data }) };
    },
    DataTransfer: class {
      files = [];
      items = { add: file => this.files.push(file) };
    },
  });
  document.scrollingElement = {
    get clientWidth() { return ctx.innerWidth - scrollbar; },
    get clientHeight() { return ctx.innerHeight; },
  };
  runInContext(source('match'), ctx);
  runInContext(source('content'), ctx);
  await flush();

  const hosted = frame => Boolean(frame?.parentNode?.parentNode?.host?.isConnected);
  // Only the click. The frame has not loaded and no task has run yet.
  function click(shiftKey = false) {
    const event = new Event('sleight-pick', { cancelable: true });
    event.composedPath = () => [input];
    event.shiftKey = shiftKey;
    window.dispatchEvent(event);
    return event.defaultPrevented;
  }
  const load = (frame = frames.at(-1)) => frame.dispatchEvent(new Event('load'));
  async function start(shiftKey) {
    const taken = click(shiftKey);
    await flush();
    if (taken) {
      load();
      reply({ type: 'ready' });
    }
    return taken;
  }
  return {
    ctx, input, document, log, frames, hellos, sent, timers, modals, click, load, start,
    element: name => new Element(name),
    get field() { return field; },
    get ended() { return ended; },
    get box() { return placement(frames.at(-1).style); },
    get mounted() { return frames.filter(hosted); },
    get visible() { return hosted(frames.at(-1)) && frames.at(-1).parentNode.style.visibility === ''; },
    reply: data => reply(data),
    mutate: () => observe(),
    resize(next) {
      Object.assign(ctx, next);
      window.dispatchEvent(new Event('resize'));
    },
  };
}
