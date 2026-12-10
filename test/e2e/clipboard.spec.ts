// Clipboard: empty state, pages that block clipboard access, fresh reads, Ctrl+V, Save.
import fs from 'node:fs';
import {
  chooser, download, downloadNames, expect, gridColor, near, pixels, ready, recorded, setClipboardImage, test, waitChooserClosed,
} from './lib.ts';

test('nothing on the clipboard: a quiet note, and focus starts on the newest download', async ({ ext, site, page }) => {
  await download(ext, site, 'landscape.jpg');
  await ready(page, site.url('/'));
  await page.click('#single');
  const f = await chooser(page);
  await expect(f.locator('#clip-body')).toHaveText('Copy files or take a screenshot, and they show up here.');
  await expect.poll(() => f.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '')).toMatch(/^landscape\.jpg, /);
});

test('text on the clipboard counts as nothing to pick', async ({ ext, site, page }) => {
  await download(ext, site, 'landscape.jpg');
  await ready(page, site.url('/'));
  await ext.ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: site.origin });
  await page.evaluate(() => navigator.clipboard.writeText('just some text'));
  await page.click('#single');
  const f = await chooser(page);
  await expect(f.locator('#clip-body')).toHaveText('Copy files or take a screenshot, and they show up here.');
});

test('a clipboard picture alone is enough: no downloads needed, and it gets focus', async ({ ext, site, page }) => {
  await ready(page, site.url('/'));
  await setClipboardImage(ext, page, site, 'grid-400x300.png');
  await page.click('#single');
  const f = await chooser(page);
  await expect(f.locator('#dl-body')).toHaveText('Image files you download show up here, newest first.');
  await expect(f.locator('#clip-body button.tile')).toBeFocused();
  await expect(f.locator('#clip-body .dims')).toHaveText('400 × 300 · PNG');
  await page.keyboard.press('Enter');
  await waitChooserClosed(page);
  expect((await recorded(page)).files['single']![0]!.name).toMatch(/^Screenshot \d{4}-\d\d-\d\d \d{6}\.png$/);
});

test('a page that blocks clipboard access: the panel still shows the clipboard picture', async ({ ext, site, page }) => {
  await download(ext, site, 'landscape.jpg');
  await ready(page, site.url('/policy.html'));
  await setClipboardImage(ext, page, site, 'grid-400x300.png');
  expect(await page.evaluate(() => navigator.clipboard.read().then(() => 'read', (e: Error) => e.name))).toBe('NotAllowedError');
  await page.click('#single');
  const f = await chooser(page);
  const tile = f.locator('#clip-body button.tile');
  await expect(tile).toHaveAttribute('aria-label', /^Clipboard image Screenshot .+\.png, 400 by 300 pixels$/);
  await expect(tile).toBeFocused();
  await tile.click();
  await waitChooserClosed(page);
  const px = await pixels(page, 'single', [[0, 0], [399, 299], [200, 150]]);
  expect([px.width, px.height]).toEqual([400, 300]);
  near(px.px[0], gridColor(0, 0), 0); near(px.px[1], gridColor(399, 299), 0); near(px.px[2], gridColor(200, 150), 0);
  expect((await recorded(page)).seq).toEqual(['single:click', 'single:input', 'single:change']);
});

test('Ctrl+V in the panel reads the clipboard again, and an unchanged clipboard keeps its tile', async ({ ext, site, page }) => {
  await ready(page, site.url('/'));
  await setClipboardImage(ext, page, site, 'grid-400x300.png');
  await page.click('#multi');
  const f = await chooser(page);
  const tile = f.locator('#clip-body button.tile');
  await expect(tile).toHaveAttribute('aria-label', /400 by 300 pixels$/);
  const name = await f.locator('#clip-body .name').textContent();
  // Pick it, paste the same picture again: same name, still picked.
  await f.locator('#clip-body .tile .check').click();
  await expect(tile).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(1100); // a new read a second later would name a new picture differently
  await page.keyboard.press('Control+V');
  await page.waitForTimeout(300);
  await expect(f.locator('#clip-body .name')).toHaveText(name!);
  await expect(tile).toHaveAttribute('aria-pressed', 'true');
  // Something else on the clipboard: Ctrl+V shows it, and the old pick goes.
  await page.evaluate(async () => {
    const c = new OffscreenCanvas(64, 48);
    c.getContext('2d')!.fillRect(0, 0, 64, 48);
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': await c.convertToBlob() })]);
  });
  await page.keyboard.press('Control+V');
  await expect(tile).toHaveAttribute('aria-label', /64 by 48 pixels$/);
  await expect(tile).toHaveAttribute('aria-pressed', 'false');
  await expect(f.locator('#foot')).toBeHidden();
  // Text only: Ctrl+V says there is nothing to paste.
  await page.evaluate(() => navigator.clipboard.writeText('words'));
  await page.keyboard.press('Control+V');
  await expect(f.locator('#status')).toHaveText('The clipboard has no picture or files to paste.');
  await expect(f.locator('#clip-body')).toHaveText('Copy files or take a screenshot, and they show up here.');
});

test('coming back to the panel reads the clipboard again', async ({ ext, site, page }) => {
  await ready(page, site.url('/'));
  await setClipboardImage(ext, page, site, 'grid-400x300.png');
  await page.click('#single');
  const f = await chooser(page);
  const tile = f.locator('#clip-body button.tile');
  await expect(tile).toHaveAttribute('aria-label', /400 by 300 pixels$/);
  await page.evaluate(async () => {
    const c = new OffscreenCanvas(64, 48);
    c.getContext('2d')!.fillRect(0, 0, 64, 48);
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': await c.convertToBlob() })]);
  });
  // Still the old picture while the panel has not been left.
  await page.waitForTimeout(300);
  await expect(tile).toHaveAttribute('aria-label', /400 by 300 pixels$/);
  // The user switches to another window and back (the panel's frame loses focus, then gets it again).
  await f.evaluate(() => { window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus')); });
  await expect(tile).toHaveAttribute('aria-label', /64 by 48 pixels$/);
});

test('the clipboard is read each time Sleight opens (it never watches it while closed)', async ({ ext, site, page }) => {
  await ready(page, site.url('/'));
  await setClipboardImage(ext, page, site, 'grid-400x300.png');
  await page.click('#single');
  let f = await chooser(page);
  await expect(f.locator('#clip-body button.tile')).toHaveAttribute('aria-label', /400 by 300 pixels$/);
  await page.keyboard.press('Escape');
  await waitChooserClosed(page);
  await page.evaluate(async () => {
    const c = new OffscreenCanvas(64, 48);
    c.getContext('2d')!.fillRect(0, 0, 64, 48);
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': await c.convertToBlob() })]);
  });
  await page.click('#single');
  f = await chooser(page);
  await expect(f.locator('#clip-body button.tile')).toHaveAttribute('aria-label', /64 by 48 pixels$/);
});

test('Save keeps the clipboard picture in downloads, where it shows up at once', async ({ ext, site, page }) => {
  await download(ext, site, 'landscape.jpg');
  await ready(page, site.url('/'));
  await setClipboardImage(ext, page, site, 'grid-400x300.png');
  await page.click('#single');
  const f = await chooser(page);
  await f.getByRole('button', { name: 'Save clipboard image to your downloads' }).click();
  await expect(f.locator('#status')).toHaveText(/^Saved “Screenshot \d{4}-\d\d-\d\d \d{6}\.png” to your downloads\.$/);
  await expect.poll(async () => (await downloadNames(f))[0] ?? '').toMatch(/^Screenshot .+\.png$/);
  const name = (await downloadNames(f))[0]!;
  const bytes = fs.readFileSync(`${ext.downloadDir}/${name}`);
  expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([400, 300]);
  expect((await recorded(page)).seq).toEqual(['single:click']);
});
