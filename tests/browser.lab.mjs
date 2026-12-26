// Shared helpers for the browser regression suite. Disposable profiles and
// generated files only. Every request outside the fixture pages is aborted.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, launchOptions } from '../bench/browser.mjs';

export const app = resolve(process.env.SLEIGHT_APP || fileURLToPath(new URL('../sleight/', import.meta.url)));
export const site = 'https://sleight.test/';
export const embedded = 'https://embedded.test/';

const corners = { tl: 'top:12px;left:12px', tr: 'top:12px;right:12px', bl: 'bottom:12px;left:12px', br: 'bottom:12px;right:12px' };
const fields = '<!doctype html><meta charset="utf-8"><title>Fields</title>' +
  '<style>body{margin:120px 40px;font:16px system-ui}div{margin:14px 0}</style>' +
  '<div><input type="file" id="single"></div>' +
  '<div><input type="file" id="multi" multiple></div>' +
  '<div><input type="file" id="photo" accept="image/*"></div>' +
  '<div><input type="file" id="photos" accept="image/*" multiple></div>' +
  '<div><input type="file" id="papers" accept=".pdf,.txt" multiple></div>' +
  '<div><input type="file" id="limited" accept="image/*" multiple data-max-file-size-bytes="4000"></div>' +
  '<div><label id="label">Labelled <input type="file" id="labelled" hidden></label></div>' +
  '<div><button id="show">showPicker</button> <button id="dynamic">Dynamic input</button></div>' +
  '<div><input type="file" id="folder" webkitdirectory></div>' +
  Object.entries(corners).map(([id, css]) =>
    '<input type="file" multiple id="' + id + '" style="position:fixed;width:110px;' + css + '">').join('') +
  '<pre id="log"></pre><script>' +
  'const log=document.getElementById("log");' +
  'for(const type of["input","change","cancel"])document.addEventListener(type,e=>{if(e.target.type==="file"&&e.target!==window.made)log.textContent+=(e.target.id||"dynamic")+" "+type+"\\n"},true);' +
  'document.getElementById("show").onclick=()=>document.getElementById("single").showPicker();' +
  'document.getElementById("dynamic").onclick=()=>{const i=document.createElement("input");i.type="file";window.made=i;' +
  'for(const type of["input","change","cancel"])i.addEventListener(type,()=>{log.textContent+="dynamic "+type+"\\n"});i.click()};</script>';
const outer = '<!doctype html><title>Outer</title><iframe src="' + embedded + '" width="1100" height="760" allow="clipboard-read"></iframe>';

const pages = { [site]: fields, [site + 'outer']: outer, [embedded]: fields };
export const isPicker = frame => /^chrome-extension:\/\/[^/]+\/chooser\.html#[a-f\d]{32}$/.test(frame.url());

// Automatic sources are off unless a test turns them on, so no test ever reads
// the clipboard or the download list of the machine that runs it.
const quiet = { showClipboard: false, showDownloads: false };

export async function browser(options, use) {
  const { extension = app, prefs = {}, profile, viewport, ...context } = options;
  const directory = profile || await mkdtemp(join(tmpdir(), 'sleight-check-'));
  const manifest = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'));
  const opened = await chromium.launchPersistentContext(directory, {
    ...launchOptions(extension), ...(viewport !== undefined && { viewport }), ...context,
  });
  try {
    opened.setDefaultTimeout(10000);
    const own = worker => worker.url().endsWith('/' + manifest.background.service_worker);
    const worker = opened.serviceWorkers().find(own) || await opened.waitForEvent('serviceworker', { predicate: own });
    await worker.evaluate(values => chrome.storage.local.set(values), { ...quiet, ...prefs });
    await opened.route(/^https?:/, route => {
      const body = pages[route.request().url()];
      return body ? route.fulfill({ contentType: 'text/html', body }) : route.abort();
    });
    const errors = [];
    const page = opened.pages()[0] || await opened.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(site);
    const result = await use({ context: opened, page, worker, extension, id: new URL(worker.url()).host });
    assert.deepEqual(errors, [], 'the page or the picker reported an error');
    return result;
  } finally {
    await opened.close();
    if (!profile) await rm(directory, { recursive: true, force: true });
  }
}

// Chromium drops input sent to an embedded page that it has not drawn yet.
export async function openEmbedded(page, field, options) {
  await page.goto(site + 'outer');
  const inner = page.frames().find(frame => frame.url() === embedded);
  await inner.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.waitForTimeout(250);
  return open(page, inner.locator(field), options);
}

export async function open(page, trigger, { settled = true } = {}) {
  const target = typeof trigger === 'string' ? page.locator(trigger) : trigger;
  const [frame] = await Promise.all([page.waitForEvent('framenavigated', { predicate: isPicker }), target.click()]);
  await frame.locator('#query:focus').waitFor();
  if (settled) await frame.locator('#files > *').first().waitFor({ state: 'attached' });
  return frame;
}

// The click that closes the picker can lose its own answer with the frame, so
// only the frame has to go. An action that fails before that is still an error.
export const gone = async (page, frame, action) => {
  const detached = page.waitForEvent('framedetached', { predicate: other => other === frame });
  await Promise.race([detached, action().then(() => detached)]);
};
export const dismiss = (page, frame) => gone(page, frame, () => frame.locator('#close').click());

export const text = (name, body, lastModified = 1700000000000) =>
  ({ name, type: 'text/plain', body: Buffer.from(body).toString('base64'), lastModified });
export const binary = (name, type, bytes, lastModified = 1700000000000) =>
  ({ name, type, body: Buffer.from(bytes).toString('base64'), lastModified });

// Build the files inside the chooser and hand them over as one synthetic event.
export function give(frame, event, files) {
  return frame.evaluate(({ event, files }) => {
    const data = new DataTransfer();
    for (const { name, type, body, lastModified } of files) {
      data.items.add(new File([Uint8Array.from(atob(body), c => c.charCodeAt(0))], name, { type, lastModified }));
    }
    document.dispatchEvent(event === 'paste' ?
      new ClipboardEvent('paste', { clipboardData: data, cancelable: true, bubbles: true }) :
      new DragEvent('drop', { dataTransfer: data, cancelable: true, bubbles: true }));
  }, { event, files });
}
export const paste = (frame, ...files) => give(frame, 'paste', files);
export const drop = (frame, ...files) => give(frame, 'drop', files);

// Hold every digest in this chooser until release() is called.
export async function holdDigests(frame) {
  await frame.evaluate(() => {
    const digest = SubtleCrypto.prototype.digest;
    const { promise, resolve } = Promise.withResolvers();
    window.digests = 0;
    window.releaseDigests = resolve;
    SubtleCrypto.prototype.digest = async function (...args) {
      window.digests++;
      await promise;
      return digest.apply(this, args);
    };
  });
  return () => frame.evaluate(() => window.releaseDigests());
}

export const settle = frame => frame.evaluate(() =>
  new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
export const file = (frame, name) => frame.locator('#files .pick, #quick .quick-choose').filter({ hasText: name })
  .or(frame.locator('#quick .quick-choose[title*="' + name + '"]')).first();
export const selected = frame => frame.locator('#files .pick[aria-pressed=true], #quick .quick-choose[aria-pressed=true]').count();
export const received = (page, field) => page.locator(field).evaluate(input =>
  Promise.all([...input.files].map(async item => [item.name, await item.text()])));
export const box = async (page, frame) => (await (await frame.frameElement()).boundingBox());

// Run named groups, or all of them. Groups share nothing, so several processes
// can run different ones at the same time.
export async function suite(groups) {
  const wanted = process.argv.slice(2);
  for (const name of wanted) assert.ok(groups[name], 'Unknown group ' + name + '. Choose ' + Object.keys(groups).join(', '));
  let failed = 0;
  for (const [name, check] of Object.entries(groups)) {
    if (wanted.length && !wanted.includes(name)) continue;
    const pass = message => console.log('PASS ' + name + ' · ' + message);
    try { await check(pass); }
    catch (error) {
      failed++;
      console.log('FAIL ' + name + ' · ' + error.stack);
    }
  }
  process.exitCode = failed ? 1 : 0;
}
