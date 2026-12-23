// Drive the production dialog using the DOM operations needed by this fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { prepareFiles } from '../sleight/ui/prepare.js';

class Node extends EventTarget {
  constructor(tag) { super(); this.tag = tag; }
  children = [];
  get firstChild() { return this.children[0]; }
  classList = {toggle(){}};
  value = '';
  append(...nodes) {
    for (const node of nodes) if (node instanceof Node) node.parent = this;
    this.children.push(...nodes);
  }
  add(option) { this.append(option); }
  setAttribute(key, value) { this[key] = value; }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  query(predicate) {
    return this.children.filter(node => node instanceof Node)
      .flatMap(node => [...(predicate(node) ? [node] : []), ...node.query(predicate)]);
  }
  remove() { this.parent.children = this.parent.children.filter(node => node !== this); }
  reportValidity() { return true; }
  focus() {}
  showModal() { this.open = true; }
  close() { this.open = false; this.dispatchEvent(new Event('close')); }
  async click() {
    assert.ok(!this.disabled && !this.hidden);
    this.dispatchEvent(new Event('click'));
    await settle();
  }
}

function source(name) {
  const file = new File([name], name, {type:'image/png'});
  return {name, type:file.type, size:file.size, load: async () => file};
}

function fixture() {
  const store = {};
  globalThis.chrome = {
    extension: {inIncognitoContext:false},
    storage: {local:{
      get:async () => store,
      set:async changes => Object.assign(store,changes),
      remove:async key => { delete store[key]; },
    }},
  };
  globalThis.Option = class extends Node { constructor(label, value) { super('option'); this.value = value; } };
  const body = new Node('body');
  globalThis.document = {body, createElement: tag => new Node(tag), createElementNS: (_,tag) => new Node(tag)};
  const field = {origin:'https://portal.test', accept:'image/png', maxBytes:2000000};
  return {
    store, body,
    async open() {
      const result = prepareFiles([source('one.png'),source('two.png')], {field});
      await settle();
      const button = title => body.query(node => node.title === title)[0];
      const [name,edge,kb,strip,remember] = body.query(node => node.tag === 'input');
      return {result, button, name, edge, kb, strip, remember};
    }
  };
}

test('dialog previews in order, applies copies only after confirmation and remembers only settings', async () => {
  const {open,store,body} = fixture();
  const ui = await open();
  assert.equal(ui.kb.value, 2000);
  ui.name.value = 'Draft';
  ui.remember.checked = true;
  await ui.button('Preview changes').click();
  assert.ok(body.query(node => node.title === 'Draft-01.png').length);
  await ui.button('Next copy').click();
  assert.ok(body.query(node => node.title === 'Draft-02.png').length);
  assert.deepEqual(store, {});
  await ui.button('Go back').click();
  ui.name.value = 'Final';
  ui.kb.value = '1500';
  await ui.button('Preview changes').click();
  await ui.button('Use copies').click();
  const results = await ui.result;
  assert.deepEqual(results.map(file => file.name), ['Final-01.png','Final-02.png']);
  assert.deepEqual(Object.values(store), [{type:'',kb:1500,edge:0,strip:false}]);
  assert.equal(body.children.length, 0);

  const reopened = await open();
  assert.equal(reopened.kb.value, 1500);
  assert.equal(reopened.name.value, '');
  await reopened.button('Forget saved settings').click();
  assert.deepEqual(store, {});
  await reopened.button('Cancel').click();
  assert.equal(await reopened.result, null);
  assert.equal(body.children.length, 0);
});

test('private dialog has no save controls and cancelling a preview returns no changes', async () => {
  const {open,body} = fixture();
  chrome.extension.inIncognitoContext = true;
  chrome.storage = null;
  const ui = await open();
  assert.equal(ui.remember, undefined);
  ui.name.value = 'Local';
  await ui.button('Preview changes').click();
  await ui.button('Cancel').click();
  assert.equal(await ui.result, null);
  assert.equal(body.children.length, 0);
});
