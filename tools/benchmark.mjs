// Usage: node tools/benchmark.mjs [unpacked-extension-directory]
// Count element allocations and identity reuse, not elapsed time. A zero-height
// mock viewport uses the same 40-card fallback in 3.0 and 4.0, so one script
// measures both. A paste creates 27 elements in 4.0 and 23 in 3.0: the clipboard
// row gained a preview button, which is a button and an icon of three elements.
// The retained cards and the zero for searches must not differ.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.argv[2] ? pathToFileURL(resolve(process.argv[2]) + sep) : new URL('../sleight/', import.meta.url);
const moduleAt = path => import(new URL(path, root));
const { version } = JSON.parse(await readFile(new URL('manifest.json', root), 'utf8'));
const { Gallery } = await moduleAt('ui/gallery.js');
const { Catalog } = await moduleAt('core/catalog.js');
const { Selection } = await moduleAt('core/selection.js');

class Element extends EventTarget {
  children = [];
  dataset = {};
  attrs = {};
  style = {};
  classList = Object.assign(new Set(), {
    toggle(name, on) { if (on) this.add(name); else this.delete(name); },
    remove(name) { this.delete(name); },
  });
  setAttribute(key, value) { this.attrs[key] = String(value); }
  getAttribute(key) { return this.attrs[key]; }
  removeAttribute(key) { delete this.attrs[key]; }
  append(...children) {
    for (const child of children) {
      if (!(child instanceof Element)) continue;
      child.parentElement = this;
      this.children.push(child);
    }
  }
  replaceChildren(...children) { this.children = []; this.append(...children); }
}

const samples = Array.from({ length: 400 }, (_, i) => ({
  id: 'sample:' + i, source: 'download', type: 'image/jpeg', size: 1_000_000 + i,
  name: 'Sleight field photo ' + i + '.jpg', time: 1_700_000_000_000 - i * 10_000,
}));

function run(scenario) {
  const ids = 'files scroll quick grid list tabs load-more notice query kind review stack tray count total attach ' +
    'idle fresh files-title';
  const nodes = Object.fromEntries(ids.split(' ').map(id => [id, new Element()]));
  const label = new Element();
  nodes.attach.querySelector = nodes.fresh.querySelector = selector => selector === 'span' ? label : null;
  nodes.fresh.hidden = true;
  nodes.kind.parentElement = new Element();
  nodes.kind.value = 'all';
  nodes.query.value = '';
  nodes.scroll.clientHeight = 0;
  let created = 0;
  const create = () => { created++; return new Element(); };
  globalThis.document = { getElementById: id => nodes[id], createElement: create, createElementNS: create };
  globalThis.chrome = { extension: { inIncognitoContext: false } };
  globalThis.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  globalThis.cancelAnimationFrame = () => {};

  const catalog = new Catalog({ accept: '', multiple: true });
  catalog.set('download', samples);
  const gallery = new Gallery(catalog, new Selection(true), { source: () => 'recent' },
    { view: 'grid', cachePreviews: false });
  try {
    gallery.render();
    const cards = [...nodes.files.children];
    assert.equal(cards.length, 40);
    const measure = action => {
      created = 0;
      gallery.render();
      const current = new Set(nodes.files.children);
      assert.equal(current.size, cards.length);
      const retained = cards.filter(card => current.has(card)).length;
      return { action, retained, created };
    };
    return scenario({ catalog, query: nodes.query, measure });
  } finally {
    gallery.destroy();
  }
}

// Start each scenario on the same 400 photos. This keeps moving a clipboard
// result into the search grid from changing which 40 downloads are visible.
const paste = run(({ catalog, measure }) => {
  catalog.insertClips([{ ...samples[0], id: 'clip', source: 'clipboard', type: 'image/png', name: 'Snap.png' }]);
  return measure('Paste one image');
});
const search = run(({ query, measure }) => Array.from('photo', letter => {
  query.value += letter;
  assert.ok(samples.every(sample => sample.name.includes(query.value)));
  return measure('Search ' + query.value);
}));

console.log('Sleight ' + version + ' · 400 photos · 40 mounted cards · mock DOM, no layout or thumbnail decoding');
console.table([paste, ...search]);
console.log('New elements over five search renders:', search.reduce((total, row) => total + row.created, 0));
