import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate as settle } from 'node:timers/promises';
import { defaults, getPrefs, setPrefs, setSite, watchPrefs } from '../sleight/shared/prefs.js';
import { glyphs } from '../sleight/shared/glyphs.js';

const read = path => readFileSync(new URL('../sleight/' + path, import.meta.url), 'utf8');
const manifest = JSON.parse(read('manifest.json'));

function storage(initial = {}) {
  const listeners = new Set();
  const values = { ...initial };
  const local = {
    get: async () => ({ ...values }),
    set: async changes => {
      Object.assign(values, changes);
      for (const listener of listeners) listener(changes);
    },
    onChanged: {
      addListener: fn => listeners.add(fn),
      removeListener: fn => listeners.delete(fn),
    },
  };
  globalThis.chrome = { storage: {local} };
  return values;
}

test('preference normalization, partial changes and watcher disposal', async () => {
  const stored = storage({
    theme: 'invalid', view: 'list', quickAttach: 'false', rememberClips: 1,
    offSites: ['B.example','b.example','a.example', {}, 'https://bad', '[::1]'],
  });
  assert.deepEqual(await getPrefs(), { ...defaults, view:'list', offSites: ['[::1]', 'a.example', 'b.example'] });
  const changes = [];
  const stop = watchPrefs(next => changes.push(next));
  await setPrefs({theme:'dark', unrelated: true, quickAttach:false});
  await settle();
  assert.equal(stored.unrelated, undefined);
  assert.equal(changes.length, 1);
  assert.deepEqual(changes[0], await getPrefs());
  stop();
  await setPrefs({view:'grid'});
  await settle();
  assert.equal(changes.length, 1);
});

test('simultaneous site updates preserve exclusions and only remove the exact hostname', async () => {
  const stored = storage({offSites:['example.com']});
  await Promise.all([setSite('A.example.com',true), setSite('B.example.com',true)]);
  await setSite('example.com', false);
  assert.deepEqual(stored.offSites, ['a.example.com', 'b.example.com']);
});

test('settings and toolbar IDs, icons, labels, assets and persisted names stay in sync', () => {
  assert.equal(manifest.options_ui.page, 'settings.html');
  assert.equal(manifest.action.default_popup, 'popup.html');
  for (const page of ['settings','popup']) {
    const html = read(page+'.html');
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
    assert.equal(new Set(ids).size, ids.length);
    for (const [,id] of read(page+'.js').matchAll(/byId\('([^']+)'\)/g)) assert.ok(ids.includes(id),id);
    for (const [,id] of html.matchAll(/(?:aria-(?:labelledby|describedby)="|href="#)([^"]+)"/g)) assert.ok(ids.includes(id),id);
    for (const [,name] of html.matchAll(/data-icon="([^"]+)"/g)) assert.ok(Object.hasOwn(glyphs,name),name);
    for (const [,path] of html.matchAll(/(?:href|src)="([^#][^"]+)"/g)) assert.ok(read(path).length,path);
    assert.doesNotMatch(html,/\son\w+=/i);
    if(page === 'settings') {
      const names = [...html.matchAll(/<input [^>]*\bname="([^"]+)"/g)].map(m => m[1]);
      assert.deepEqual(new Set(names),new Set(Object.keys(defaults).filter(k => k !== 'offSites')));
    }
  }
});

// Instantiate both modules using just the DOM methods they call at startup.
class Control extends EventTarget {
  children = [];
  attrs = {};
  dataset = {};
  classList = { toggle: (name, value) => { this[name] = value; } };
  setAttribute(name, value) { this.attrs[name] = value; }
  getAttribute(name) { return this.attrs[name]; }
  removeAttribute(name) { delete this.attrs[name]; }
  replaceChildren(...items) { this.children = items; }
  append(...items) { this.children.push(...items); }
  setCustomValidity(message) { this.invalid = message; }
  reportValidity() {}
  getBoundingClientRect() { return { top: 100 }; }
  async fire(type) { this.dispatchEvent(new Event(type, {cancelable:true})); await settle(); }
}

let instance = 0;
async function start(page, {state, prefs, privateMode = false} = {}) {
  const stored = storage(prefs);
  const messages = [];
  const html = read(page + '.html');
  const elements = Object.fromEntries([...html.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)].map(([tag,id]) => [
    id, Object.assign(new Control(), {hidden:/\bhidden\b/.test(tag),disabled:/\bdisabled\b/.test(tag)}),
  ]));
  const inputs = [...html.matchAll(/<input [^>]*\bname="([^"]+)"[^>]*>/g)].map(([tag,name]) =>
    Object.assign(new Control(), { name, type: tag.match(/type="([^"]+)"/)[1], value: tag.match(/value="([^"]+)"/)?.[1] }));
  const links = [...html.matchAll(/<a href="(#[^"]+)"/g)].map(([,hash]) => Object.assign(new Control(), {hash}));
  const queries = {
    'input[name]': inputs, 'nav a': links,
    '.regular-only, nav a[href="#storage"]': [elements.folders,elements.storage,links.find(l => l.hash === '#storage')],
  };
  globalThis.document = Object.assign(new Control(), {
    documentElement: new Control(),
    getElementById: id => elements[id],
    querySelectorAll: selector => queries[selector] || [],
    createElement: () => new Control(),
    createElementNS: () => new Control(),
  });
  globalThis.window = Object.assign(new Control(), {close() { this.closed = true; }});
  chrome.extension = { inIncognitoContext: privateMode, isAllowedFileSchemeAccess:async () => false };
  chrome.commands = {getAll:async () => [{name:'capture-area',shortcut:'Alt+S'}]};
  chrome.tabs = {query: async () => [{id:44}]};
  chrome.runtime = {
    getManifest: () => manifest,
    sendMessage: async message => {
      messages.push(message);
      return message.type === 'fp:popup-state' ? state : {ok:true};
    },
  };
  await import('../sleight/' + page + '.js?test=' + ++instance);
  await settle();
  return {elements, inputs, messages, stored};
}

test('private settings load without file storage, react to changes and validate site URLs', async t => {
  t.mock.method(globalThis,'setTimeout', () => 0);
  const {elements,inputs,stored} = await start('settings',{privateMode:true,prefs:{theme:'dark',reduceMotion:true}});
  assert.equal(document.documentElement.dataset.ready,'true');
  assert.equal(document.documentElement.dataset.theme,'dark');
  assert.equal(document.documentElement['reduce-motion'],true);
  assert.equal(elements.storage.hidden,true);
  assert.equal(elements.folders.hidden,true);
  assert.equal(elements['private-note'].hidden,false);
  assert.equal(elements['access-status'].textContent,'Off');
  assert.equal(elements['capture-key'].children[0].textContent,'Alt+S');
  const checkbox = inputs.find(field => field.name === 'showDownloads');
  checkbox.checked = false;
  await checkbox.fire('change');
  assert.equal(stored.showDownloads,false);
  assert.equal(elements.access.hidden,true);
  for (const host of ['*.example.com','ftp://insecure.test','https://user:pass@example.com','two words']) {
    elements.host.value = host;
    await elements.host.fire('input');
    await elements['site-form'].fire('submit');
    assert.ok(elements.host.invalid);
    assert.equal(stored.offSites,undefined);
  }
  elements.host.value = 'https://PORTAL.Example.com:8080/files';
  await elements.host.fire('input');
  await elements['site-form'].fire('submit');
  assert.deepEqual(stored.offSites,['portal.example.com']);
  assert.equal(elements['site-list'].children.length,1);
});

test('toolbar toggles a site and discards a saved capture without a capture launcher', async () => {
  const state = {supported:true,host:'portal.test',off:false,fileAccess:false,
    capture:{name:'capture.png',dataUrl:'data:image/png;base64,YWJjZA==',width:2,height:2,createdAt:100}};
  const {elements,stored,messages} = await start('popup',{state});
  assert.equal(elements['site-toggle'].getAttribute('aria-checked'),'true');
  assert.equal(elements.access.hidden,false);
  assert.equal(elements.capture,undefined);
  assert.equal(elements.version.textContent, 'v' + manifest.version);
  assert.equal(elements.snapshot.hidden,false);
  let focused = false;
  elements['site-toggle'].focus = () => { focused = true; };
  await elements['site-toggle'].fire('click');
  assert.deepEqual(stored.offSites,['portal.test']);
  await elements['site-toggle'].fire('click');
  assert.deepEqual(stored.offSites,[]);
  await elements.discard.fire('click');
  assert.equal(elements.snapshot.hidden,true);
  assert.equal(focused,true);
  assert.equal(elements.status.textContent,'');
  assert.deepEqual(messages,[
    {type:'fp:popup-state',tabId:44}, {type:'fp:discard-capture',createdAt:100},
  ]);
});

test('toolbar offers temporary images as a separate opt-in, even on unsupported pages', async () => {
  const {elements,stored} = await start('popup',{state:{supported:false},prefs:{rememberClips:true}});
  const control = elements['history-toggle'];
  assert.equal(elements.history.hidden,false);
  assert.equal(control.getAttribute('aria-checked'),'false');
  chrome.storage.session = {get:async () => ({}), remove:async () => {}};
  await import('../sleight/sources/vault.js');
  for (const enabled of [true,false]) {
    await Promise.all([control.fire('click'),control.fire('click')]);
    assert.equal(stored.autoClips,enabled);
    assert.equal(stored.rememberClips,true);
    assert.equal(control.getAttribute('aria-checked'),String(enabled));
    assert.equal(elements.status.textContent,'');
  }
  chrome.storage.local.set = async () => { throw new Error('unavailable'); };
  await control.fire('click');
  assert.equal(control.getAttribute('aria-checked'),'false');
  assert.match(elements.status.textContent,/clipboard history/);
});

test('toolbar hides temporary image controls in private windows', async () => {
  const {elements} = await start('popup',{state:{supported:true,host:'portal.test'},privateMode:true,prefs:{autoClips:true}});
  assert.equal(elements.history.hidden,true);
  assert.equal(elements['site-toggle'].hidden,false);
});

test('toolbar shows the stored preference if history cleanup fails after disabling', async () => {
  const {elements,stored} = await start('popup',{state:{supported:false},prefs:{autoClips:true}});
  chrome.storage.session = {get:async () => { throw new Error('unavailable'); }};
  const control = elements['history-toggle'];
  assert.equal(control.getAttribute('aria-checked'),'true');
  await control.fire('click');
  assert.equal(stored.autoClips,false);
  assert.equal(control.getAttribute('aria-checked'),'false');
  assert.match(elements.status.textContent,/clipboard history/);
});

test('unsupported pages and unavailable service workers leave the site control hidden', async () => {
  for (const state of [{supported:false,reason:'Unavailable',fileAccess:false}, undefined]) {
    const {elements} = await start('popup',{state,prefs:{showDownloads:false}});
    assert.equal(elements['site-toggle'].hidden,true);
    assert.equal(elements.access.hidden,true);
    assert.ok(elements['site-state'].textContent);
  }
});

test('every settings switch is named by its title and described by its explanation', () => {
  const html = read('settings.html');
  const switches = [...html.matchAll(/<input type="checkbox" role="switch" name="(\w+)" ([^>]*)>/g)];
  assert.equal(switches.length, 7);
  for (const [,name,attributes] of switches) {
    assert.equal(attributes, `aria-labelledby="${name}-label" aria-describedby="${name}-hint"`);
    assert.match(html, new RegExp(`<b id="${name}-label">[^<]+</b><small id="${name}-hint">[^<]+</small>`));
  }
});

test('a held key can neither confirm nor dismiss a settings question', async t => {
  t.mock.method(globalThis,'setTimeout', () => 0);
  const {elements} = await start('settings',{privateMode:true});
  const press = (key, repeat) => {
    const event = Object.assign(new Event('keydown',{cancelable:true}),{key,repeat});
    elements.confirm.dispatchEvent(event);
    return event.defaultPrevented;
  };
  assert.deepEqual(['Enter','Escape','Tab'].map(key => press(key,true)),[true,true,false]);
  assert.deepEqual(['Enter','Escape'].map(key => press(key,false)),[false,false]);
});

test('the toolbar popup opens with its own styles and loads the preview on request', () => {
  const styles = [...read('popup.html').matchAll(/rel="stylesheet" href="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(styles,['shared/base.css','popup.css']);
  const source = read('popup.js');
  assert.match(source,/loadStyle\(new URL\('\.\/media\/preview\.css'/);
  assert.doesNotMatch(source,/^import .*(?:media|sources)\//m);
});
