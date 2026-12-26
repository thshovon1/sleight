import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { glyphs } from '../sleight/shared/glyphs.js';

const root = fileURLToPath(new URL('../sleight/', import.meta.url));
const files = readdirSync(root, {recursive:true}).filter(p => statSync(join(root,p)).isFile());
const read = path => readFileSync(join(root, path), 'utf8');
const manifest = JSON.parse(read('manifest.json'));
function local(ref, owner = 'manifest.json') {
  const path = resolve(root, dirname(owner), ref);
  assert.ok(path.startsWith(root) && statSync(path).isFile(), owner + ' references ' + ref);
}

test('MV3 entry points and minimal existing permission list stay consistent', () => {
  assert.equal(manifest.version, '4.0.0');
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.description.length <= 132);
  assert.deepEqual([...manifest.permissions].sort(), ['clipboardRead','downloads','scripting','storage']);
  assert.deepEqual(manifest.host_permissions,['<all_urls>']);
  assert.equal(manifest.incognito,'split');
  assert.equal(manifest.background.type, 'module');
  assert.deepEqual(manifest.web_accessible_resources.flatMap(x => x.resources), ['chooser.html']);
  for (const path of [manifest.background.service_worker, manifest.options_ui.page, manifest.action.default_popup,
      ...Object.values(manifest.icons),...Object.values(manifest.action.default_icon),
      ...manifest.content_scripts.flatMap(script => script.js), 'capture.js','chooser.html']) local(path);
  assert.deepEqual(manifest.content_scripts[1].js,['bridge/match.js','bridge/content.js']);
  assert.doesNotMatch(manifest.content_security_policy.extension_pages, /unsafe|https?:/);
});

test('every UI document has unique IDs, local resources, and valid glyphs', () => {
  for (const page of files.filter(f => f.endsWith('.html'))) {
    const html = read(page);
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
    assert.equal(new Set(ids).size,ids.length);
    assert.doesNotMatch(html, /\bon\w+\s*=|<script(?![^>]*\bsrc=)/i);
    for (const [,ref] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      if (ref.startsWith('#')) assert.ok(ids.includes(ref.slice(1)), ref);
      else local(ref,page);
    }
    for (const [,name] of html.matchAll(/data-icon="([^"]+)"/g)) assert.ok(glyphs[name], name);
  }
});

test('module graph and worker assets resolve, without injected or downloaded executable code', () => {
  for (const file of files.filter(p => p.endsWith('.js'))) {
    const src = read(file);
    for (const [,ref] of src.matchAll(/(?:from\s+|import\(|new URL\()['"](\.{1,2}\/[^'"]+)['"]/g)) local(ref,file);
    assert.doesNotMatch(src, /\beval\(|new Function\(|\.innerHTML\s*=|\bfetch\(['"]https?:/);
  }
  for (const file of ['vendor/pdf.mjs', 'vendor/pdf.worker.mjs', 'vendor/LICENSE-PDFJS.txt','vendor/LICENSE-LUCIDE.txt']) local(file);
  assert.equal(files.filter(f=>f.split(sep).includes('node_modules')).length,0);
});

test('chooser references existing controls and usable page structure', () => {
  const html = read('chooser.html');
  for (const file of files.filter(p => p === 'chooser.js' || p.startsWith('ui'+sep) && p.endsWith('.js'))) {
    for (const [,id] of read(file).matchAll(/byId\('([^']+)'\)/g)) assert.ok(html.includes('id="'+id+'"'), file + ' #' + id);
  }
  for (const name of ['grid', 'list','attach','browse','review','query','quick','files']) assert.ok(html.includes('id="'+name+'"'));
});

// The eager graph is a budget. A secondary view must arrive through import()
// and loadStyle(), or every upload click pays for it.
function eager(entry, seen = new Set()) {
  if (seen.has(entry)) return seen;
  seen.add(entry);
  for (const [, ref] of read(entry).matchAll(/^(?:import|export)\s[^;]*?from\s*['"](\.{1,2}\/[^'"]+)['"]/gm)) {
    eager(join(dirname(entry), ref), seen);
  }
  return seen;
}

test('opening the picker loads no menu, dialog, preview, editor, decoder or saved-file code', () => {
  const graph = [...eager('chooser.js')].map(path => path.split(sep).join('/'));
  for (const path of ['ui/commands.js', 'ui/sheets.js', 'ui/inspector.js', 'ui/prepare-selection.js',
    'media/preview.js', 'media/viewer.js', 'media/quick-shell.js', 'media/posters.js', 'media/pdf-source.js', 'sources/vault.js']) {
    assert.ok(!graph.includes(path), path + ' must load on first use');
  }
  const styles = [...read('chooser.html').matchAll(/rel="stylesheet" href="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(styles, ['shared/base.css', 'ui/chooser.css']);
});

test('every deferred stylesheet is requested by the view that needs it', () => {
  const source = files.filter(path => path.endsWith('.js')).map(read).join('\n');
  const linked = files.filter(path => path.endsWith('.html')).map(read).join('\n');
  for (const path of files.filter(path => path.endsWith('.css'))) {
    const name = path.split(sep).at(-1);
    assert.ok(source.includes("'./" + name + "'") || linked.includes(name), path + ' is never loaded');
  }
});

test('no remote endpoint, telemetry or test hook ships in the runtime', () => {
  for (const file of files.filter(path => path.endsWith('.js') && !path.startsWith('vendor'))) {
    const source = read(file);
    assert.doesNotMatch(source, /\b(?:XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts\(['"]https?:)/, file);
    assert.doesNotMatch(source, /performance\.(?:mark|measure)\(|__test|console\.(?:log|debug|info)\(/, file);
  }
});
