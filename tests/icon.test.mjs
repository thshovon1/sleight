import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../sleight/' + path, import.meta.url));
const { icons, action, options_ui } = JSON.parse(read('manifest.json'));

test('toolbar and extension icons use the declared PNG dimensions', () => {
  const signature = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'); // PNG + IHDR
  assert.ok(Object.keys(action.default_icon).length);
  for (const [size, path] of Object.entries(action.default_icon)) {
    assert.equal(path, icons[size], 'toolbar icon at ' + size);
  }
  for (const [size, path] of Object.entries(icons)) {
    const png = read(path);
    assert.deepEqual(png.subarray(0, 16), signature, path);
    assert.equal(png.readUInt32BE(16), Number(size), path + ' width');
    assert.equal(png.readUInt32BE(20), Number(size), path + ' height');
  }
});

test('popup, chooser and settings use the shared Sleight mark', () => {
  assert.match(read('icons/glyph.svg').toString(), /<svg\b/);
  for (const page of [action.default_popup, 'chooser.html', options_ui.page]) {
    const html = read(page).toString();
    assert.match(html, /<img\b[^>]*\bsrc=["']icons\/glyph\.svg["']/, page);
    for (const [, path] of html.matchAll(/<link\b(?=[^>]*\brel=["']icon["'])[^>]*\bhref=["']([^"']+)["']/g)) {
      assert.ok(Object.values(icons).includes(path), page + ' favicon ' + path);
    }
  }
});
