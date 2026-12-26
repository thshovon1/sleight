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
const fixtureURL = 'https://sleight.test/fixture.html';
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
  // The controls mount before the parent has acknowledged the handshake.
  await frame.locator('#files > *').first().waitFor({ state: 'attached' });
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

async function importSamples(frame) {
  await frame.locator('#import-files').setInputFiles(samples);
  await frame.locator('#files .pick').nth(1).waitFor();
}

const option = (frame, name) => frame.getByRole('button', {name, exact:true});
const tile = (frame, name) => frame.locator('#files .pick').filter({hasText:name});

async function checkQuickLook(frame) {
  const names = await frame.locator('#files .filename').allTextContents();
  const text = new Map(samples.map(sample => [sample.name, sample.buffer.toString()]));
  await frame.locator('#files .pick').first().press('Space');
  const pane = frame.locator('#inspector');
  await pane.locator('pre').filter({hasText:text.get(names[0])}).waitFor();
  await frame.locator('#files .pick').first().press('ArrowDown');
  await pane.locator('pre').filter({hasText:text.get(names[1])}).waitFor();
  await frame.locator('#files .pick').nth(1).press('ArrowUp');
  await pane.locator('pre').filter({hasText:text.get(names[0])}).waitFor();
  await pane.getByRole('button', {name:'Open full preview'}).click();
  const dialog = frame.locator('dialog.preview-dialog');
  for (const [index, key] of [[0, null], [1, 'ArrowRight'], [0, 'ArrowLeft']]) {
    if (key) await dialog.locator('.preview-stage').press(key);
    await dialog.locator('pre').filter({hasText:text.get(names[index])}).waitFor();
    assert.equal(await dialog.locator('.preview-caption bdi').textContent(), names[index]);
    assert.equal(await dialog.locator('.preview-files output').textContent(), (index + 1) + ' / 2');
  }
  await dialog.locator('.preview-stage').press('Escape');
  await dialog.waitFor({state:'detached'});
  assert.equal(await pane.isVisible(), true, 'closing the full preview also closed the pane');
  await frame.locator('#files .pick').first().press('Escape');
  await pane.waitFor({state:'hidden'});
  assert.equal(await frame.locator('#tray').isVisible(), false, 'preview selected a file');
}

async function checkSearch(frame) {
  const search = frame.locator('#query');
  await search.fill('alpha under 1 KB');
  await frame.locator('#files .empty').waitFor();
  await frame.locator('#more').click();
  await option(frame, 'Search inside files').click();
  await option(frame, 'Read files locally').click();
  await tile(frame, 'one.txt').waitFor();
  assert.equal(await frame.locator('#files .pick').count(), 1);
  await frame.locator('#index-state').click();
  await frame.locator('#files .empty').waitFor();
  await search.press('Escape');
  await frame.locator('#files .pick').nth(1).waitFor();
}

async function checkMultiple(page) {
  const frame = await openPicker(page, '#multi');
  await importSamples(frame);
  await frame.locator('#files.rows .pick').first().waitFor();
  await checkQuickLook(frame);
  await checkSearch(frame);
  await tile(frame, 'two.txt').click();
  await frame.locator('#grid').click();
  await frame.locator('#files:not(.rows) .pick[aria-pressed=true]').waitFor();
  await tile(frame, 'one.txt').click();
  assert.equal(await tile(frame, 'two.txt').locator('.check').textContent(), '1');
  assert.equal(await tile(frame, 'one.txt').locator('.check').textContent(), '2');
  await frame.locator('#list').click();
  await frame.locator('#files.rows .pick[aria-pressed=true]').nth(1).waitFor();
  const field = page.locator('#multi');
  assert.equal(await field.evaluate(input => input.files.length), 0, 'selection attached prematurely');
  await frame.locator('#attach').click();
  await page.waitForFunction(() => document.getElementById('multi').files.length === 2);
  const attached = await field.evaluate(input =>
    Promise.all([...input.files].map(async f => [f.name, await f.text()])));
  assert.deepEqual(attached, [['two.txt', 'beta'], ['one.txt', 'alpha']]);
  assert.equal(await page.locator('#events').textContent(), 'multi input\nmulti change\n');
}

async function checkPreparedCopies(page) {
  const frame = await openPicker(page, '#batch');
  await importSamples(frame);
  await tile(frame, 'one.txt').click();
  await tile(frame, 'two.txt').click();
  await frame.locator('#review').click();
  await option(frame, 'Move later').first().click();
  await option(frame, 'Done').click();
  await frame.locator('#prepare').click();
  const dialog = frame.locator('dialog.prepare');
  await dialog.getByLabel('New name').fill('Trip');
  await option(frame, 'Preview changes').click();
  const filenames = dialog.locator('.prep-pair bdi');
  await filenames.first().waitFor();
  assert.deepEqual(await filenames.allTextContents(), ['two.txt', 'Trip-01.txt']);
  await option(frame, 'Next copy').click();
  assert.deepEqual(await filenames.allTextContents(), ['one.txt', 'Trip-02.txt']);
  await option(frame, 'Use copies').click();
  await tile(frame, 'Trip-02.txt').waitFor();
  assert.equal(await frame.locator('#files .pick').count(), 4, 'originals must remain available');
  assert.equal(await tile(frame, 'one.txt').getAttribute('aria-pressed'), 'false');
  const field = page.locator('#batch');
  assert.equal(await field.evaluate(input => input.files.length), 0, 'preview attached prematurely');
  await frame.locator('#attach').click();
  await page.waitForFunction(() => document.getElementById('batch').files.length === 2);
  assert.deepEqual(await field.evaluate(input =>
    Promise.all([...input.files].map(async f => [f.name, await f.text()]))),
    [['Trip-01.txt', 'beta'], ['Trip-02.txt', 'alpha']]);
}

async function checkLongList(page) {
  const frame = await openPicker(page, '#multi');
  // Pin modification times so keyboard end points are deterministic.
  await frame.evaluate(() => {
    const data = new DataTransfer();
    for (let i = 0; i < 120; i++) {
      data.items.add(new File(['item ' + i], 'sample-' + i + '.txt',
        {type:'text/plain', lastModified:1700000000000 - i}));
    }
    document.dispatchEvent(new DragEvent('drop', {dataTransfer:data, cancelable:true}));
  });
  const first = tile(frame, 'sample-0.txt');
  await first.waitFor();
  assert.ok(await frame.locator('#files .pick').count() < 40, 'offscreen results stayed mounted');
  await first.press('End');
  await frame.locator('.pick:focus').filter({hasText:'sample-119.txt'}).waitFor();
  await frame.locator('.pick:focus').press('Home');
  await frame.locator('.pick:focus').filter({hasText:'sample-0.txt'}).waitFor();
  await closePicker(page, frame);
}

async function checkWorkspace(page) {
  const frame = await openPicker(page, '#multi');
  await frame.locator('#list[aria-pressed=true]').waitFor();
  await frame.locator('#more').click();
  await option(frame, 'Workspace & collections').click();
  assert.equal(await frame.getByRole('switch', {name:'Frequently used files first'}).isChecked(), false);
  await frame.getByLabel('File layout for this site').selectOption('grid');
  await frame.locator('#grid[aria-pressed=true]').waitFor();
  await option(frame, 'Close workspace').click();
  await closePicker(page, frame);
  const next = await openPicker(page, '#multi');
  await next.locator('#grid[aria-pressed=true]').waitFor();
  await closePicker(page, next);
}

// A synthetic paste exercises Chromium's real iframe, grid and FileList while
// leaving the user's system clipboard completely untouched.
async function checkPastes(page) {
  const frame = await openPicker(page, '#pictures');
  await frame.locator('#grid[aria-pressed=true]').waitFor();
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
  assert.equal(await frame.locator('#attach span').textContent(), 'Attach 2 photos');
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
  console.log('PASS preview pane, Quick Look, content search, layouts, ordered selection and input/change sequence');
  await checkPreparedCopies(page);
  console.log('PASS review order, batch rename, original preservation and copy bytes');
  await checkLongList(page);
  console.log('PASS virtual scrolling and keyboard navigation over 120 files');
  await page.setViewportSize({width: 360, height: 520});
  const narrow = await openPicker(page, '#multi');
  assert.equal(await narrow.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await closePicker(page, narrow);
  console.log('PASS narrow viewport');
  await checkPastes(page);
  console.log('PASS repeated pastes and retained image selection in a narrow viewport');
  await page.setViewportSize({width: 1280, height: 720});
  await checkWorkspace(page);
  console.log('PASS site layout persistence and opt-in ranking default');
}

const profile = await mkdtemp(join(tmpdir(), 'sleight-smoke-'));
try {
  const context = await chromium.launchPersistentContext(profile, {
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chromium' }),
    headless: process.env.HEADED !== '1',
    ignoreDefaultArgs: ['--disable-extensions'],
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
