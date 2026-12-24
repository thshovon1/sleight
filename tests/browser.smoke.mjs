// Optional independent browser checks. From a directory with Playwright installed:
// node tests/browser.smoke.mjs [path-to-extracted-extension]
// CHROMIUM_PATH selects an extension-capable binary. HEADED=1 shows the test window.
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const extension = resolve(process.argv[2] || fileURLToPath(new URL('../sleight/', import.meta.url)));
const manifest = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'));
assert.equal(manifest.name, 'Sleight');
assert.equal(manifest.manifest_version, 3);
const fixture = await readFile(new URL('fixture.html', import.meta.url));
const fixtureURL = 'http://sleight.test/fixture.html';
const timeout = 10000;
const file = (name, text) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
const samples = [file('one.txt', 'alpha'), file('two.txt', 'beta')];
const isChooser = frame => /^chrome-extension:\/\/[^/]+\/chooser\.html#[a-f\d]{32}$/.test(frame.url());

async function openPicker(page, trigger) {
  // The embedder uses a closed shadow root. Observe the frame itself.
  const [frame] = await Promise.all([
    page.waitForEvent('framenavigated', { predicate: isChooser }),
    page.locator(trigger).click(),
  ]);
  await frame.locator('#browse').waitFor({ state: 'visible' });
  return frame;
}

async function closePicker(page, frame) {
  await Promise.all([
    page.waitForEvent('framedetached', { predicate: detached => detached === frame }),
    frame.locator('#close').click(),
  ]);
}

async function checkNative(page, trigger, name) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), trigger()]);
  assert.equal(await chooser.element().getAttribute('id'), 'single');
  assert.equal(chooser.isMultiple(), false);
  await chooser.setFiles(file(name, 'native'));
  assert.equal(await page.locator('#single').evaluate(field => field.files[0].name), name);
  assert.equal(page.frames().some(isChooser), false);
}

async function checkMultiple(page) {
  const frame = await openPicker(page, '#multi');
  await frame.locator('#import-files').setInputFiles(samples);
  const tiles = frame.locator('.pick');
  await tiles.nth(1).waitFor({ state: 'visible' });
  // Imports may already be selected. Click a tile off and back on to check both states.
  const first = tiles.first();
  const selected = () => first.evaluate(tile =>
    tile.matches('[aria-pressed="true"],[aria-checked="true"]') || !!tile.closest('.selected'));
  if (await selected()) await first.click();
  for (let i = 0; i < 2; i++) {
    const tile = tiles.nth(i);
    const active = await tile.evaluate(el =>
      el.matches('[aria-pressed="true"],[aria-checked="true"]') || !!el.closest('.selected'));
    if (!active) await tile.click();
  }
  const field = page.locator('#multi');
  assert.equal(await field.evaluate(input => input.files.length), 0, 'selection attached prematurely');
  await frame.locator('#attach').click();
  await page.waitForFunction(() => document.getElementById('multi').files.length === 2);
  const attached = await field.evaluate(input =>
    Promise.all([...input.files].map(async f => [f.name, await f.text()])));
  assert.deepEqual(attached.sort(), [['one.txt', 'alpha'], ['two.txt', 'beta']]);
  assert.equal(await page.locator('#events').textContent(), 'multi input\nmulti change\n');
}

// A synthetic paste exercises Chromium's real iframe, grid and FileList while
// leaving the user's system clipboard completely untouched.
async function checkPastes(page) {
  const frame = await openPicker(page, '#pictures');
  const strip = frame.locator('#quick .quick-choose');
  for (const color of ['red', 'blue', 'green']) {
    await frame.evaluate(async color => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 16;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 16, 16);
      const image = await new Promise(resolve => canvas.toBlob(resolve));
      const data = new DataTransfer();
      data.items.add(new File([image], color + '.png', {type:'image/png'}));
      document.dispatchEvent(new ClipboardEvent('paste', {clipboardData:data, cancelable:true}));
    }, color);
    await frame.locator('#quick .quick-choose[title*="' + color + '.png"]').waitFor({state:'visible'});
    if (color === 'red') await strip.first().click();
  }
  assert.equal(await strip.count(), 3);
  assert.equal(await strip.last().getAttribute('aria-pressed'), 'true');
  await strip.first().click();
  assert.equal(await page.locator('#pictures').evaluate(input => input.files.length), 0);
  assert.equal(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await frame.locator('#attach').click();
  await page.waitForFunction(() => document.querySelector('#pictures').files.length === 2);
  const names = await page.locator('#pictures').evaluate(input => [...input.files].map(file => file.name));
  assert.deepEqual(names, ['red.png', 'green.png']);
}

async function run(context) {
  context.setDefaultTimeout(timeout);
  const workerURL = worker => worker.url().endsWith('/' + manifest.background.service_worker);
  const worker = context.serviceWorkers().find(workerURL) ||
    await context.waitForEvent('serviceworker', { predicate: workerURL, timeout });
  // Fresh profile only. No host clipboard, personal files or downloads are needed.
  await worker.evaluate(() => chrome.storage.local.set({showClipboard: false, showDownloads: false}));
  const page = context.pages()[0] || await context.newPage();
  // Serve the fixture directly from memory. No web server, upload, or live site is involved.
  await context.route(/^https?:/, route => {
    const req = route.request();
    if (req.method() === 'GET' && req.url() === fixtureURL) {
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: fixture });
    }
    return route.abort();
  });
  await page.goto(fixtureURL);
  const events = page.locator('#events');
  await closePicker(page, await openPicker(page, '#single'));
  assert.equal(await events.textContent(), 'single cancel\n');
  assert.equal(await page.locator('#single').evaluate(input => input.files.length), 0);
  console.log('PASS direct input and cancellation');
  await checkNative(page, () => page.locator('#single').click({modifiers:['Shift']}), 'shift.txt');
  console.log('PASS Shift bypass');
  const frame = await openPicker(page, '#picker');
  await checkNative(page, () => frame.locator('#browse').click(), 'browse.txt');
  console.log('PASS showPicker and Browse PC');
  await events.evaluate(el => { el.textContent = ''; });
  await checkMultiple(page);
  console.log('PASS selection, file bytes, explicit attachment and input/change sequence');
  await page.setViewportSize({width: 360, height: 520});
  const narrow = await openPicker(page, '#multi');
  assert.equal(await narrow.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await closePicker(page, narrow);
  console.log('PASS narrow viewport');
  await checkPastes(page);
  console.log('PASS repeated pastes and retained image selection in a narrow viewport');
}

const profile = await mkdtemp(join(tmpdir(), 'sleight-smoke-'));
try {
  const context = await chromium.launchPersistentContext(profile, {
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chromium' }),
    headless: process.env.HEADED !== '1',
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
  });
  try {
    await run(context);
  } finally {
    await context.close();
  }
} finally {
  await rm(profile, {recursive:true, force:true});
}
