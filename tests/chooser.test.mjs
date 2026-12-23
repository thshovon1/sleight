// In-process fixture exercises the actual chooser, gallery, selection and port.
// No system clipboard, browser, filesystem downloads or network access.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate as settle } from 'node:timers/promises';

const markup = readFileSync(new URL('../sleight/chooser.html', import.meta.url), 'utf8');
const origin = 'https://mail.example';
const sessionId = 'a'.repeat(32);
const file = (name, text) => new File([text], name, { type: 'text/plain', lastModified: 123 });
let instance = 0;

class Element extends EventTarget {
  constructor(tag) {
    super();
    this.tag = tag;
  }
  attrs = {};
  children = [];
  value = '';
  className = '';
  dataset = {};
  classList = Object.assign(new Set(), {
    toggle(key, on) { if (on) this.add(key); else this.delete(key); },
    remove(key) { this.delete(key); },
  });
  append(...nodes) {
    for (const node of nodes) {
      if (node instanceof Element) node.parentElement = this;
      this.children.push(node);
    }
  }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  getAttribute(key) { return this.attrs[key]; }
  querySelectorAll(selector) {
    return this.children.filter(node => node instanceof Element).flatMap(node => {
      const match = selector.startsWith('.') ? node.className.split(' ').includes(selector.slice(1)) :
        selector === 'dialog[open]' ? node.open : node.tag === selector;
      return [...(match ? [node] : []), ...node.querySelectorAll(selector)];
    });
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0]; }
  focus() { document.activeElement = this; }
  click() {
    if (this.disabled) return;
    const event = new Event('click');
    this.dispatchEvent(event);
    this.onclick?.(event);
  }
  showModal() { this.open = true; }
  close(value = '') {
    this.open = false;
    this.returnValue = value;
    this.dispatchEvent(new Event('close'));
  }
  remove() { this.parentElement.children = this.parentElement.children.filter(node => node !== this); }
}

async function fixture(t, {prefs = {}, field = {}, authorized = true} = {}) {
  const nodes = Object.fromEntries([...markup.matchAll(/<(\w+) [^>]*\bid="([^"]+)"[^>]*>/g)].map(
    ([tag, type, id]) => [id, Object.assign(new Element(type), {hidden: /\bhidden\b/.test(tag)})]));
  nodes.kind.value = 'all';
  new Element('div').append(nodes.kind);
  nodes.attach.append(new Element('span'));
  for (const [,source] of markup.matchAll(/data-source="([^"]+)"/g)) {
    nodes.tabs.append(Object.assign(new Element('button'), {dataset:{source}}));
  }
  const sent = [], claims = [], reads = [];
  const listeners = new Set();
  const events = {addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn)};
  const attachment = Promise.withResolvers();
  const port = {
    postMessage: msg => {
      sent.push(msg);
      if (msg.type === 'attach') attachment.resolve(msg);
    },
    close() { this.closed = true; },
    receive(type, data = {}) { this.onmessage({data:{type, ...data}}); },
  };
  const parent = {};
  const options = {showClipboard:false, showDownloads:false, ...prefs};
  globalThis.window = Object.assign(new EventTarget(), {parent});
  globalThis.location = {hash:'#' + sessionId};
  globalThis.document = Object.assign(new Element('document'), {
    body: new Element('body'), documentElement: new Element('html'),
    getElementById: id => nodes[id],
    createElement: tag => new Element(tag), createElementNS: (_,tag) => new Element(tag),
    execCommand() { reads.push('clipboard'); return false; }, hasFocus: () => true,
  });
  document.append(document.body);
  globalThis.chrome = {
    runtime: {sendMessage: async message => {
      claims.push(message);
      return {ok:authorized, field:{origin,site:'mail.example',multiple:true,accept:'.txt',...field}};
    }},
    extension: {inIncognitoContext:false, isAllowedFileSchemeAccess:async () => true},
    storage: {
      local: {get:async () => {reads.push('prefs'); return options;}, onChanged:events},
      session: {get:async () => {reads.push('capture'); return {};}},
    },
    downloads: {
      search:async () => {reads.push('downloads'); return [];},
      onChanged:events, onErased:events,
    },
  };
  globalThis.IntersectionObserver = class { observe(){} disconnect(){} };
  globalThis.requestAnimationFrame = fn => setImmediate(fn);
  globalThis.cancelAnimationFrame = clearImmediate;
  t.mock.method(globalThis, 'setTimeout', () => 0);
  t.after(() => window.dispatchEvent(new Event('pagehide')));
  await import('../sleight/chooser.js?case=' + ++instance);
  async function hello(extra = {}) {
    const data = {type:'sleight-hello', sessionId, viewportHeight:700};
    window.dispatchEvent(Object.assign(new Event('message'), {origin, data, source:parent, ports:[port], ...extra}));
    await settle();
  }
  async function open() {
    await hello();
    assert.deepEqual(claims, [{type:'fp:claim-session',sessionId,parentOrigin:origin}]);
    assert.equal(sent.at(-1)?.type,'ready');
    assert.equal(nodes.panel.hidden,false);
    assert.deepEqual(reads, ['prefs']);
    port.receive('revealed');
    await settle();
  }
  async function add(...files) {
    nodes['import-files'].files = files;
    nodes['import-files'].dispatchEvent(new Event('change'));
    await settle();
    return nodes.files.querySelectorAll('.pick');
  }
  return {nodes, sent, claims, reads, listeners, port, hello, open, add, attachment:attachment.promise,
    attachments: () => sent.filter(msg => msg.type === 'attach')};
}

test('mismatched handshakes and rejected sessions cannot access local data', async t => {
  const f = await fixture(t,{authorized:false,prefs:{showClipboard:true,showDownloads:true},field:{accept:'image/*'}});
  await f.hello({source:{}});
  await f.hello({data:{type:'sleight-hello',sessionId:'0'.repeat(32)}});
  assert.deepEqual(f.claims,[]);
  await f.hello();
  assert.equal(f.claims.length,1);
  assert.equal(f.port.closed,true);
  assert.equal(f.nodes.panel.hidden,true);
  assert.deepEqual(f.sent,[]);
  assert.deepEqual(f.reads,[]);
});

test('revealing a valid chooser enables sources once, teardown removes listeners', async t => {
  const f = await fixture(t,{prefs:{showClipboard:true,showDownloads:true},field:{accept:'image/*'}});
  await f.open();
  f.port.receive('revealed');
  await f.hello();
  assert.deepEqual(f.reads.sort(),['capture','clipboard','downloads','prefs']);
  assert.equal(f.claims.length,1);
  assert.equal(f.listeners.size,3);
  window.dispatchEvent(new Event('pagehide'));
  assert.equal(f.listeners.size,0);
});

test('disabled automatic sources still offer manual import and cancel without attachment', async t => {
  const f = await fixture(t);
  await f.open();
  assert.ok(f.nodes.files.querySelector('button'), 'empty state needs an import action');
  const [tile] = await f.add(file('draft.txt','x'));
  tile.click();
  await settle();
  f.nodes.clear.click();
  assert.equal(f.nodes.tray.hidden,true);
  f.nodes.close.click();
  assert.equal(f.sent.at(-1).type,'close');
  assert.equal(f.attachments().length,0);
});

test('multi-select survives search, preserves user order and submits exactly once', async t => {
  const f = await fixture(t);
  await f.open();
  const [a,b] = await f.add(file('alpha.txt','aaa'), file('beta.txt','b'));
  b.click();
  await settle();
  assert.equal(b.getAttribute('aria-pressed'),'true');
  assert.equal(a.getAttribute('aria-pressed'),'false');
  f.nodes.query.value = 'alpha';
  f.nodes.query.oninput();
  await settle();
  const visible = f.nodes.files.querySelectorAll('.pick');
  assert.equal(visible.length,1);
  visible[0].click();
  await settle();
  assert.equal(f.nodes.count.textContent,'2 selected');
  assert.equal(f.nodes.tray.hidden,false);
  assert.equal(f.attachments().length,0);
  f.nodes.attach.click();
  f.nodes.attach.click();
  await settle();
  assert.equal(f.attachments().length,1);
  const [{files}] = f.attachments();
  assert.deepEqual(files.map(x => x.name),['beta.txt','alpha.txt']);
  assert.deepEqual(await Promise.all(files.map(x => x.text())),['b','aaa']);
  f.port.receive('attach-result',{ok:true});
});

test('identical import metadata does not alias distinct bytes and tray can reorder', async t => {
  const f = await fixture(t);
  await f.open();
  const [first] = await f.add(file('same.txt','one'));
  first.click();
  await settle();
  const [second,original] = await f.add(file('same.txt','two'));
  assert.notEqual(second.dataset.item,original.dataset.item);
  second.click();
  await settle();
  f.nodes.review.click();
  const dialog = document.querySelector('dialog[open]');
  dialog.querySelectorAll('button').find(b => b.title === 'Move later').click();
  dialog.querySelectorAll('button').find(b => b.title === 'Done').click();
  await settle();
  f.nodes.attach.click();
  // File metadata is identical, so preparation includes an async SHA-256 pass.
  const {files} = await f.attachment;
  assert.equal(f.attachments().length,1);
  assert.deepEqual(await Promise.all(files.map(x => x.text())),['two','one']);
  f.port.receive('attach-result',{ok:true});
});

test('foreign upload host requires explicit confirmation even with quick attachment enabled', async t => {
  const f = await fixture(t,{field:{multiple:false,site:'parent.test'}});
  await f.open();
  const [pick] = await f.add(file('cv.txt','one'));
  pick.click();
  await settle();
  f.nodes.attach.click();
  await settle();
  const dialog = document.querySelector('dialog[open]');
  const warning = dialog.querySelector('p').children.join('');
  assert.ok(warning.includes(origin));
  assert.ok(warning.includes('parent.test'));
  dialog.querySelector('.cancel').click();
  await settle();
  assert.equal(f.attachments().length,0);
  assert.equal(f.nodes.tray.hidden,false);
});

test('duplicate warning lets the user keep their tray without attaching', async t => {
  const f = await fixture(t);
  await f.open();
  const tiles = await f.add(file('a.txt','one'),file('b.txt','one'));
  for (const pick of tiles) { pick.click(); await settle(); }
  const opened = Promise.withResolvers();
  const show = Element.prototype.showModal;
  t.mock.method(Element.prototype, 'showModal', function () {
    show.call(this);
    opened.resolve(this);
  });
  f.nodes.attach.click();
  const warning = await opened.promise;
  assert.match(warning.getAttribute('aria-label'),/identical/i);
  warning.querySelector('.cancel').click();
  await settle();
  assert.equal(f.attachments().length,0);
  assert.equal(f.nodes.count.textContent,'2 selected');
  assert.equal(f.nodes.tray.hidden,false);
});

test('single file quick pick can retry after page rejects first handoff', async t => {
  const f = await fixture(t,{field:{multiple:false}});
  await f.open();
  const [pick] = await f.add(file('cv.txt','one'));
  pick.click();
  const first = await f.attachment;
  assert.equal(first.files[0].name,'cv.txt');
  f.port.receive('attach-result',{ok:false,error:'transfer'});
  await settle();
  assert.match(f.nodes.status.textContent,/Browse PC/);
  pick.click();
  await settle();
  assert.equal(f.attachments().length,2);
  f.port.receive('attach-result',{ok:true});
});

test('unavailable clipboard shows a manual paste hint and missing capture never reports success', async t => {
  const f = await fixture(t, {prefs:{showClipboard:true},field:{accept:'image/*'}});
  await f.open();
  assert.equal(f.nodes.notice.hidden,false);
  assert.match(f.nodes.notice.children.join(''), /Ctrl\+V/);
  f.nodes.capture.click();
  assert.equal(f.sent.at(-1).type, 'capture');
  f.port.receive('capture-result', {ok:true});
  await settle();
  assert.match(f.nodes.status.textContent, /capture is unavailable/);
});

test('same host on a different port does not inherit one-click attachment', async t => {
  const f = await fixture(t,{field:{multiple:false,topOrigin: origin + ':8443'}});
  await f.open();
  const [tile] = await f.add(file('form.txt','q'));
  tile.click();
  await settle();
  assert.equal(f.attachments().length,0);
  assert.equal(f.nodes.tray.hidden,false);
  f.nodes.attach.click();
  await settle();
  const dialog = document.querySelector('dialog[open]');
  assert.ok(dialog.querySelector('p').children.join('').includes(':8443'));
  dialog.querySelector('.cancel').click();
  await settle();
  assert.equal(f.attachments().length,0);
});
