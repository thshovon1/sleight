// Core upload paths on a fresh install: what opens Sleight, what stays native,
// and exactly what the page receives.
import path from 'node:path';
import {
  chooser, countFileChoosers, download, downloadAll, downloadNames, downloadTile, expect, FIXTURES, fixtureDigest, gridColor,
  hostPresent, near, pixels, ready, recorded, sessionCount, setClipboardImage, test, waitChooserClosed,
} from './lib.ts';

test('fresh install: the first upload click opens Sleight, with no setup and no prompt', async ({ ext, site, page }) => {
  await download(ext, site, 'landscape.jpg');
  await ready(page, site.url('/'));
  const natives = countFileChoosers(page);
  await page.click('#single');
  const f = await chooser(page);
  await expect(f.locator('#browse')).toHaveText('Show all files');
  await expect(f.locator('#clip-h')).toHaveText('Clipboard');
  await expect(f.locator('#dl-h')).toHaveText('Recent downloads');
  expect(await downloadNames(f)).toEqual(['landscape.jpg']);
  expect(natives()).toBe(0);
  // Nothing was asked of the user: no extra permission, no window, no setup page.
  expect(ext.ctx.pages().map((p) => new URL(p.url()).protocol)).toEqual(['http:']);
  expect(await ext.sw.evaluate(() => chrome.permissions.getAll())).toMatchObject({
    origins: expect.arrayContaining(['<all_urls>']), permissions: expect.arrayContaining(['downloads', 'clipboardRead']),
  });
});

test('clipboard image attaches to an image field: one click, one input and one change event', async ({ ext, site, page }) => {
  const outside: string[] = [];
  ext.ctx.on('request', (r) => {
    const u = new URL(r.url());
    if (!['localhost', '127.0.0.1'].includes(u.hostname) && u.protocol !== 'chrome-extension:' && u.protocol !== 'data:' && u.protocol !== 'blob:') outside.push(r.url());
  });
  await ready(page, site.url('/'));
  await setClipboardImage(ext, page, site, 'grid-400x300.png');
  const natives = countFileChoosers(page);

  await page.click('#single');
  const f = await chooser(page);
  await expect(f.locator('#target')).toHaveText('Profile photo · any image');
  const tile = f.locator('#clip-body button.tile');
  await expect(tile).toHaveAttribute('aria-label', /^Clipboard image Screenshot .+\.png, 400 by 300 pixels$/);
  await expect(f.locator('#browse')).toBeVisible();
  await tile.click();
  await waitChooserClosed(page);

  const r = await recorded(page);
  expect(r.seq).toEqual(['single:click', 'single:input', 'single:change']);
  const file = r.files['single']![0]!;
  expect(file.name).toMatch(/^Screenshot \d{4}-\d\d-\d\d \d{6}\.png$/);
  expect(file.type).toBe('image/png');
  const px = await pixels(page, 'single', [[0, 0], [399, 0], [0, 299], [399, 299], [123, 77]]);
  expect([px.width, px.height]).toEqual([400, 300]);
  near(px.px[0], gridColor(0, 0)); near(px.px[1], gridColor(399, 0)); near(px.px[2], gridColor(0, 299));
  near(px.px[3], gridColor(399, 299)); near(px.px[4], gridColor(123, 77));
  expect(natives()).toBe(0);
  expect(await page.evaluate(() => document.activeElement?.id)).toBe('single');
  expect(await hostPresent(page)).toBe(false);
  await expect.poll(() => sessionCount(ext)).toBe(0);
  expect(outside).toEqual([]);
});

test('PDF-only CV field: no PDF downloaded yet, so the regular file chooser opens at once', async ({ ext, site, page }) => {
  await download(ext, site, 'landscape.jpg'); // a picture is no use for this field
  await ready(page, site.url('/'));
  const natives = countFileChoosers(page, path.join(FIXTURES, 'cv.pdf'));
  await page.click('label[for="pdf"]');
  await expect.poll(natives).toBe(1);
  await page.waitForTimeout(800);
  expect(natives()).toBe(1);
  expect(await hostPresent(page)).toBe(false);
  const r = await recorded(page);
  expect(r.seq.filter((s) => s === 'pdf:input')).toHaveLength(1);
  expect(r.seq.filter((s) => s === 'pdf:change')).toHaveLength(1);
  expect(r.files['pdf']![0]!.sha256).toBe(fixtureDigest('cv.pdf'));
});

test('PDF-only CV field with a downloaded PDF: only PDFs are offered, no clipboard, and the PDF attaches', async ({ ext, site, page }) => {
  await downloadAll(ext, site, ['cv.pdf', 'landscape.jpg', { name: 'notes.txt', bytes: 40 }]);
  await ready(page, site.url('/'));
  await setClipboardImage(ext, page, site, 'grid-400x300.png');
  const natives = countFileChoosers(page);
  await page.click('label[for="pdf"]');
  const f = await chooser(page);
  await expect(f.locator('#clip-sec')).toBeHidden();
  await expect(f.locator('#target')).toHaveText('Upload your CV · PDF');
  expect(await downloadNames(f)).toEqual(['cv.pdf']);
  await expect(downloadTile(f, 'cv.pdf').locator('.ext')).toHaveText('PDF');
  await downloadTile(f, 'cv.pdf').click();
  await waitChooserClosed(page);
  const r = await recorded(page);
  expect(r.seq).toEqual(['pdf:click', 'pdf:input', 'pdf:change']);
  expect(r.files['pdf']![0]).toMatchObject({ name: 'cv.pdf', type: 'application/pdf', sha256: fixtureDigest('cv.pdf') });
  expect(natives()).toBe(0);
});

test('any-file, mixed and camera fields open Sleight; a folder field keeps the site’s own chooser', async ({ ext, site, page }) => {
  await downloadAll(ext, site, ['cv.pdf', { name: 'budget.xlsx', bytes: 300 }, 'landscape.jpg']);
  await ready(page, site.url('/'));
  const natives = countFileChoosers(page);
  const expected: Record<string, string[]> = {
    generic: ['landscape.jpg', 'budget.xlsx', 'cv.pdf'],
    mixed: ['landscape.jpg', 'cv.pdf'],
    cam: ['landscape.jpg'],
  };
  for (const [id, names] of Object.entries(expected)) {
    await page.click(`#${id}`);
    const f = await chooser(page);
    expect(await downloadNames(f), id).toEqual(names);
    await page.keyboard.press('Escape');
    await waitChooserClosed(page);
  }
  expect(natives()).toBe(0);
  await page.click('#dir');
  await expect.poll(natives).toBe(1);
  await page.waitForTimeout(300);
  expect(await hostPresent(page)).toBe(false);

  // A file of any type attaches to the any-file field with its bytes, name and type.
  await page.click('#generic');
  const f = await chooser(page);
  await downloadTile(f, 'budget.xlsx').click();
  await waitChooserClosed(page);
  const file = (await recorded(page)).files['generic']![0]!;
  expect(file).toMatchObject({ name: 'budget.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size: 300 });
});

test('Show all files opens the native chooser exactly once, and cancelling keeps the previous file', async ({ ext, site, page }) => {
  await download(ext, site, 'portrait.jpg');
  await ready(page, site.url('/'));
  const natives = countFileChoosers(page, path.join(FIXTURES, 'landscape.jpg'));
  await page.click('#single');
  const f = await chooser(page);
  await f.locator('#browse').click();
  await expect.poll(natives).toBe(1);
  await waitChooserClosed(page);
  await page.waitForTimeout(800);
  expect(natives()).toBe(1);
  let r = await recorded(page);
  expect(r.seq).toEqual(['single:click', 'single:input', 'single:change']);
  expect(r.files['single']![0]!.sha256).toBe(fixtureDigest('landscape.jpg'));

  // Open Sleight again and cancel it: it disappears at once, and nothing changes.
  await page.click('#single');
  const frameEl = await (await chooser(page)).frameElement();
  await page.keyboard.press('Escape');
  await expect.poll(() => frameEl.isVisible(), { timeout: 200, intervals: [20] }).toBe(false);
  await waitChooserClosed(page);
  r = await recorded(page);
  expect(r.seq).toEqual(['single:click', 'single:input', 'single:change', 'single:click', 'single:cancel']);
  expect(await page.evaluate(() => (document.getElementById('single') as HTMLInputElement).files![0]!.name)).toBe('landscape.jpg');
  expect(natives()).toBe(1);
  expect(await page.evaluate(() => document.activeElement?.id)).toBe('single');
});

test('keyboard only: Enter on the field opens Sleight, Enter on Show all files opens the native chooser once', async ({ ext, site, page }) => {
  await download(ext, site, 'landscape.jpg');
  await ready(page, site.url('/'));
  const natives = countFileChoosers(page, path.join(FIXTURES, 'portrait.jpg'));
  await page.focus('#single');
  await page.keyboard.press('Enter');
  const f = await chooser(page);
  // Focus starts on the newest download; Shift+Tab reaches Show all files.
  await expect.poll(() => f.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '')).toMatch(/^landscape\.jpg, /);
  for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+Tab'); // close, options, Show all files
  await expect.poll(() => f.evaluate(() => document.activeElement?.id)).toBe('browse');
  await page.keyboard.press('Enter');
  await expect.poll(natives).toBe(1);
  await waitChooserClosed(page);
  await page.waitForTimeout(500);
  expect(natives()).toBe(1);
  expect((await recorded(page)).files['single']![0]!.sha256).toBe(fixtureDigest('portrait.jpg'));
});

test('custom button forwarding to a hidden input, and a label around a hidden input', async ({ ext, site, page }) => {
  await ready(page, site.url('/'));
  await setClipboardImage(ext, page, site, 'grid-400x300.png');

  await page.click('#custom-btn');
  let f = await chooser(page);
  await expect(f.locator('#target')).toContainText('several files');
  await page.keyboard.press('Escape');
  await waitChooserClosed(page);
  expect(await page.evaluate(() => document.activeElement?.id)).toBe('custom-btn');

  await page.click('#custom-btn');
  f = await chooser(page);
  await f.locator('#clip-body button.tile').click();
  await waitChooserClosed(page);

  await page.click('#label-wrap');
  f = await chooser(page);
  await expect(f.locator('#target')).toHaveText(/^Choose cover image · any image$/);
  await f.locator('#clip-body button.tile').click();
  await waitChooserClosed(page);

  const r = await recorded(page);
  expect(r.files['hidden-input']).toHaveLength(1);
  expect(r.files['labelled']).toHaveLength(1);
  expect(r.seq.filter((s) => s.endsWith(':change'))).toEqual(['hidden-input:change', 'labelled:change']);
});

test('the session is bound to the exact input that was clicked', async ({ ext, site, page }) => {
  await ready(page, site.url('/'));
  await setClipboardImage(ext, page, site, 'grid-400x300.png');
  await page.click('#up-b');
  const f = await chooser(page);
  await expect(f.locator('#target')).toHaveText('Back · any image');
  await f.locator('#clip-body button.tile').click();
  await waitChooserClosed(page);
  const r = await recorded(page);
  expect(r.files['up-b']).toHaveLength(1);
  expect(r.files['up-a']).toBeUndefined();
  expect(r.seq).toEqual(['up-b:click', 'up-b:input', 'up-b:change']);
});

test('a field that disappears closes the chooser without attaching anywhere', async ({ ext, site, page }) => {
  await ready(page, site.url('/'));
  await setClipboardImage(ext, page, site, 'grid-400x300.png');
  await page.click('#vanish');
  await chooser(page);
  await page.evaluate(() => document.getElementById('vanish-box')!.remove());
  await waitChooserClosed(page);
  await expect.poll(() => sessionCount(ext)).toBe(0);
  const r = await recorded(page);
  expect(r.seq).toEqual(['vanish:click']);
  expect(Object.keys(r.files)).toEqual([]);
});

test('navigation ends the session: same-document and full page loads', async ({ ext, site, page }) => {
  await download(ext, site, 'landscape.jpg');
  await ready(page, site.url('/'));
  await page.click('#single');
  await chooser(page);
  expect(await sessionCount(ext)).toBe(1);
  await page.evaluate(() => history.pushState({}, '', '/somewhere-else'));
  await waitChooserClosed(page);
  await expect.poll(() => sessionCount(ext)).toBe(0);

  await ready(page, site.url('/'));
  await page.click('#single');
  await chooser(page);
  expect(await sessionCount(ext)).toBe(1);
  await page.goto(site.url('/policy.html'));
  await expect.poll(() => sessionCount(ext)).toBe(0);
});

test('a React uploader keeps re-rendering: the file reaches React once; a re-mounted input cancels', async ({ ext, site, page }) => {
  await ready(page, site.url('/react.html'));
  await setClipboardImage(ext, page, site, 'grid-400x300.png');
  await page.click('#react-btn');
  let f = await chooser(page);
  await page.waitForTimeout(700); // several re-renders while open
  await f.locator('#clip-body button.tile').click();
  await waitChooserClosed(page);
  await expect(page.locator('#react-files li')).toHaveCount(1);
  let changes = await page.evaluate(() => window.__react.changes);
  expect(changes).toHaveLength(1);
  expect(changes[0]!.names[0]).toMatch(/^Screenshot .+\.png$/);

  await page.click('#react-btn');
  f = await chooser(page);
  await page.evaluate(() => (window as unknown as { __remount(): void }).__remount());
  await waitChooserClosed(page);
  changes = await page.evaluate(() => window.__react.changes);
  expect(changes).toHaveLength(1);
  void f;
});

test('frames get Sleight too, from the same site and from another one', async ({ ext, site, page }) => {
  await download(ext, site, 'landscape.jpg');
  await ready(page, site.url('/'));
  await setClipboardImage(ext, page, site, 'grid-400x300.png');
  const same = page.frame({ url: /frame\.html\?same/ })!;
  await same.locator('#frame-input').click();
  let f = await chooser(page);
  expect(f.parentFrame()).toBe(same);
  await f.locator('#clip-body button.tile').click();
  await waitChooserClosed(page);
  expect((await recorded(same)).files['frame-input']).toHaveLength(1);

  // A frame from another site, which may not pass clipboard access on: the panel still sees the
  // clipboard, and downloads work as anywhere else.
  const cross = page.frame({ url: /frame\.html\?cross/ })!;
  await cross.locator('#frame-input').click();
  f = await chooser(page);
  expect(f.parentFrame()).toBe(cross);
  await expect(f.locator('#clip-body button.tile')).toHaveAttribute('aria-label', /, 400 by 300 pixels$/);
  await downloadTile(f, 'landscape.jpg').click();
  await waitChooserClosed(page);
  expect((await recorded(cross)).files['frame-input']![0]!.sha256).toBe(fixtureDigest('landscape.jpg'));

  await cross.locator('#frame-input').click();
  f = await chooser(page);
  await f.locator('#clip-body button.tile').click();
  await waitChooserClosed(page);
  expect((await recorded(cross)).files['frame-input']![0]!.type).toBe('image/png');
});

test('attaching inside a form never submits it', async ({ ext, site, page }) => {
  await ready(page, site.url('/'));
  await setClipboardImage(ext, page, site, 'grid-400x300.png');
  await page.click('#form-input');
  const f = await chooser(page);
  await f.locator('#clip-body button.tile').click();
  await waitChooserClosed(page);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as unknown as { __submits: number }).__submits)).toBe(0);
  expect(new URL(page.url()).pathname).toBe('/');
  expect((await recorded(page)).files['form-input']).toHaveLength(1);
});

test('clicking outside the chooser closes it and keeps the page as it was', async ({ ext, site, page }) => {
  await download(ext, site, 'landscape.jpg');
  await ready(page, site.url('/'));
  await page.click('#single');
  await chooser(page);
  await page.mouse.click(1200, 760);
  await waitChooserClosed(page);
  // As when the system dialog is dismissed, the field hears that the pick was cancelled.
  expect((await recorded(page)).seq).toEqual(['single:click', 'single:cancel']);
});

test('a page with a strict Content-Security-Policy still gets the chooser and the file', async ({ ext, site, page }) => {
  const violations: string[] = [];
  page.on('console', (m) => { if (/Content Security Policy/.test(m.text())) violations.push(m.text()); });
  await ready(page, site.url('/csp.html'));
  await setClipboardImage(ext, page, site, 'grid-400x300.png');
  await page.click('#single');
  const f = await chooser(page);
  await f.locator('#clip-body button.tile').click();
  await waitChooserClosed(page);
  expect((await recorded(page)).seq).toEqual(['single:click', 'single:input', 'single:change']);
  expect(violations).toEqual([]);
});

test('Show all files on a hidden input behind a custom button opens the native chooser once', async ({ ext, site, page }) => {
  await download(ext, site, 'landscape.jpg');
  await ready(page, site.url('/'));
  const natives = countFileChoosers(page, [path.join(FIXTURES, 'landscape.jpg'), path.join(FIXTURES, 'photo.webp')]);
  await page.click('#custom-btn');
  const f = await chooser(page);
  await f.locator('#browse').click();
  await expect.poll(natives).toBe(1);
  await waitChooserClosed(page);
  await page.waitForTimeout(600);
  expect(natives()).toBe(1);
  const r = await recorded(page);
  expect(r.seq).toEqual(['hidden-input:click', 'hidden-input:input', 'hidden-input:change']);
  expect(r.files['hidden-input']!.map((x) => x.sha256)).toEqual([fixtureDigest('landscape.jpg'), fixtureDigest('photo.webp')]);
});

test('a double click on Show all files still opens the native chooser exactly once', async ({ ext, site, page }) => {
  await download(ext, site, 'landscape.jpg');
  await ready(page, site.url('/'));
  const natives = countFileChoosers(page, path.join(FIXTURES, 'landscape.jpg'));
  await page.click('#single');
  const f = await chooser(page);
  await f.locator('#browse').dblclick();
  await expect.poll(natives).toBe(1);
  await waitChooserClosed(page);
  await page.waitForTimeout(800);
  expect(natives()).toBe(1);
  expect((await recorded(page)).seq).toEqual(['single:click', 'single:input', 'single:change']);
  expect(await hostPresent(page)).toBe(false);
});

test('nothing to offer (no picture on the clipboard, no downloads): the regular chooser opens, Sleight never shows', async ({ site, page }) => {
  await ready(page, site.url('/'));
  const natives = countFileChoosers(page, path.join(FIXTURES, 'portrait.jpg'));
  await page.click('#single');
  await expect.poll(natives).toBe(1);
  await page.waitForTimeout(500);
  expect(natives()).toBe(1);
  // The panel may have loaded to look at the clipboard, but it was never shown.
  const shown = await Promise.all(page.frames().filter((fr) => /chooser\.html/.test(fr.url()))
    .map((fr) => fr.evaluate(() => document.documentElement.dataset['shown'] === 'true').catch(() => false)));
  expect(shown.every((v) => !v)).toBe(true);
  expect(await hostPresent(page)).toBe(false);
  expect((await recorded(page)).files['single']![0]!.sha256).toBe(fixtureDigest('portrait.jpg'));
});
