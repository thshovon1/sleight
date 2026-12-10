// Recent downloads: what is listed, in what order, and what reaches the page.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { liveWorker } from './harness.ts';
import {
  chooser, download, downloadAll, downloadNames, downloadTile, expect, fixtureDigest, keptPreviews, ready, recorded,
  near, setClipboardImage, test, thumbQuarters, waitChooserClosed,
} from './lib.ts';

/** The made-up contents the test server sends for /gen/<name>?bytes=N. */
function genBytes(name: string, bytes: number): Buffer {
  const b = Buffer.alloc(bytes);
  for (let i = 0; i < bytes; i++) b[i] = (name.charCodeAt(i % name.length) + i) & 255;
  return b;
}
const digest = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');

test('newest first, only what the field takes, one entry per file; the picked file arrives byte for byte', async ({ ext, site, page }) => {
  await downloadAll(ext, site, [
    'landscape.jpg', 'cv.pdf', { name: 'notes.md', bytes: 120 }, 'portrait.jpg', 'photo.webp',
    'landscape.jpg', // downloaded again: listed once, as the newest
  ]);
  await ready(page, site.url('/'));
  await page.click('#single');
  const f = await chooser(page);
  expect(await downloadNames(f)).toEqual(['landscape.jpg', 'photo.webp', 'portrait.jpg']);
  // Focus starts on the newest download when the clipboard has nothing.
  await expect.poll(() => f.evaluate(() => document.activeElement?.getAttribute('data-key') ?? '')).toMatch(/^dl:/);
  await expect(downloadTile(f, 'portrait.jpg')).toHaveAttribute('aria-label', /^portrait\.jpg, JPEG, [\d.]+ KB, Today /);
  await downloadTile(f, 'portrait.jpg').click();
  await waitChooserClosed(page);
  const r = await recorded(page);
  expect(r.seq).toEqual(['single:click', 'single:input', 'single:change']);
  expect(r.files['single']).toEqual([{ name: 'portrait.jpg', type: 'image/jpeg', size: fs.statSync(`test/fixtures/portrait.jpg`).size, sha256: fixtureDigest('portrait.jpg') }]);
});

test('every kind of picture reaches the page byte for byte, with its name and type, in one change event', async ({ ext, site, page }) => {
  const pics: Array<[string, string]> = [
    ['landscape.jpg', 'image/jpeg'], ['transparent.png', 'image/png'], ['animated.gif', 'image/gif'],
    ['photo.webp', 'image/webp'], ['rotated-exif6.jpg', 'image/jpeg'],
  ];
  await downloadAll(ext, site, pics.map(([n]) => n));
  await ready(page, site.url('/'));
  await page.click('#multi');
  const f = await chooser(page);
  await expect(f.locator('#dl-note')).toHaveText('Ctrl+click to pick several');
  for (const [n] of pics) await downloadTile(f, n).click({ modifiers: ['Control'] });
  await expect(f.locator('#sel-attach')).toHaveText('Attach 5 files');
  await expect(f.locator('#sel-count')).toHaveText('5 selected');
  await f.locator('#sel-attach').click();
  await waitChooserClosed(page);
  const r = await recorded(page);
  expect(r.seq).toEqual(['multi:click', 'multi:input', 'multi:change']);
  expect(r.files['multi']!.map((x) => [x.name, x.type, x.sha256]).sort()).toEqual(
    pics.map(([n, t]) => [n, t, fixtureDigest(n)]).sort(),
  );
});

test('multi-select mixes the clipboard and downloads; Clear empties the selection', async ({ ext, site, page }) => {
  await downloadAll(ext, site, ['landscape.jpg', 'portrait.jpg']);
  await ready(page, site.url('/'));
  await setClipboardImage(ext, page, site, 'grid-400x300.png');
  await page.click('#multi');
  const f = await chooser(page);
  // The check circle selects without attaching; so does Ctrl+click.
  await f.locator('#clip-body .tile .check').click();
  await downloadTile(f, 'portrait.jpg').click({ modifiers: ['Control'] });
  await expect(f.locator('#sel-attach')).toHaveText('Attach 2 files');
  await f.locator('#sel-clear').click();
  await expect(f.locator('#foot')).toBeHidden();
  await f.locator('#clip-body .tile .check').click();
  await downloadTile(f, 'landscape.jpg').click(); // with a selection going, a plain click adds to it
  await f.locator('#sel-attach').click();
  await waitChooserClosed(page);
  const files = (await recorded(page)).files['multi']!;
  expect(files.map((x) => x.name).sort()).toEqual([expect.stringMatching(/^Screenshot .+\.png$/), 'landscape.jpg'].sort());
});

test('the panel sizes itself by its layout, not by its entrance animation', async ({ ext, site, page }) => {
  await downloadAll(ext, site, ['landscape.jpg', 'portrait.jpg', 'transparent.png', 'grid-400x300.png']);
  await ready(page, site.url('/'));
  await page.click('#single');
  const f = await chooser(page);
  // As if caught mid-entrance (the panel scales up from 0.992): a size measured now must still fit later.
  await f.evaluate(() => { document.querySelector<HTMLElement>('.panel')!.style.transform = 'scale(0.9)'; });
  await download(ext, site, 'photo.webp'); // a fifth picture starts a second row
  await expect.poll(() => downloadNames(f)).toContain('photo.webp');
  await expect.poll(() => f.evaluate(() => { const m = document.getElementById('main')!; return m.scrollHeight - m.clientHeight; })).toBeLessThanOrEqual(0);
});

test.describe('at 2x', () => {
  // Tile sizes round differently on a high-density screen; this is where a scrollbar used to stay behind.
  test.use({ browserOpts: { deviceScaleFactor: 2, viewport: { width: 1200, height: 800 } } });
  test('when the selection bar appears, the panel grows to fit it and leaves no scrollbar behind', async ({ ext, site, page }) => {
    await downloadAll(ext, site, [
      { name: 'Brand assets.zip', bytes: 52_000 }, { name: 'Meeting notes.txt', bytes: 900 }, { name: 'Logo draft.png', from: 'transparent.png' },
      { name: 'Budget 2027.xlsx', bytes: 18_000 }, { name: 'Demo recording.mp4', bytes: 240_000 }, { name: 'Revenue chart.png', from: 'grid-400x300.png' },
      { name: 'Invoice 2026-11.pdf', from: 'cv.pdf' }, { name: 'Team offsite.jpg', from: 'landscape.jpg' },
    ]);
    await ready(page, site.url('/'));
    await setClipboardImage(ext, page, site, 'grid-400x300.png');
    await page.evaluate(() => document.body.prepend(Object.assign(document.createElement('input'), { type: 'file', id: 'many', multiple: true })));
    await page.click('#many');
    const f = await chooser(page);
    const frame = await f.frameElement();
    const before = (await frame.boundingBox())!.height;
    await downloadTile(f, 'Team offsite.jpg').click({ modifiers: ['Control'] });
    await expect(f.locator('#foot')).toBeVisible();
    await expect.poll(async () => (await frame.boundingBox())!.height).toBeGreaterThan(before);
    // With classic scrollbars (as on Windows) a scrollbar that showed for a moment must go again.
    await expect.poll(() => f.evaluate(() => {
      const m = document.getElementById('main')!;
      return { bar: m.offsetWidth - m.clientWidth, over: m.scrollHeight - m.clientHeight };
    })).toEqual({ bar: 0, over: 0 });
  });
});

test('a download that finishes while Sleight is open appears at the top', async ({ ext, site, page }) => {
  await download(ext, site, 'landscape.jpg');
  await ready(page, site.url('/'));
  await page.click('#single');
  const f = await chooser(page);
  expect(await downloadNames(f)).toEqual(['landscape.jpg']);
  await download(ext, site, 'portrait.jpg');
  await expect.poll(() => downloadNames(f)).toEqual(['portrait.jpg', 'landscape.jpg']);
  await downloadTile(f, 'portrait.jpg').click();
  await waitChooserClosed(page);
  expect((await recorded(page)).files['single']![0]!.sha256).toBe(fixtureDigest('portrait.jpg'));
});

test('a download deleted from disk is marked missing and nothing is attached', async ({ ext, site, page }) => {
  const [gone] = await downloadAll(ext, site, ['portrait.jpg', 'landscape.jpg']);
  fs.rmSync(gone!.path);
  await ready(page, site.url('/'));
  await page.click('#single');
  const f = await chooser(page);
  // Drawing its preview already finds it gone.
  await expect(f.locator('.cell.missing')).toHaveCount(1);
  await expect(f.locator('.cell.missing .name')).toHaveText('portrait.jpg');
  await downloadTile(f, 'portrait.jpg').click();
  await expect(f.locator('#status')).toHaveText('“portrait.jpg” isn’t in your downloads folder any more.');
  expect((await recorded(page)).seq).toEqual(['single:click']);
  // The other download still works.
  await downloadTile(f, 'landscape.jpg').click();
  await waitChooserClosed(page);
  expect((await recorded(page)).files['single']![0]!.name).toBe('landscape.jpg');
});

test('previews are kept for the next open; a file deleted since is still marked missing', async ({ ext, site, page }) => {
  const [gone] = await downloadAll(ext, site, ['portrait.jpg', 'landscape.jpg', 'transparent.png', { name: 'notes.txt', bytes: 80 }]);
  await ready(page, site.url('/'));
  await page.click('#generic');
  let f = await chooser(page);
  await expect(f.locator('.cell.pic canvas.thumb')).toHaveCount(3);
  // Pictures only: a text file has no preview to keep.
  await expect.poll(() => keptPreviews(f)).toBe(3);
  await page.keyboard.press('Escape');
  await waitChooserClosed(page);

  fs.rmSync(gone!.path);
  await page.click('#generic');
  f = await chooser(page);
  await expect(f.locator('.cell.missing .name')).toHaveText('portrait.jpg');
  await expect(f.locator('.cell.pic:not(.missing) canvas.thumb')).toHaveCount(2);
  // The kept preview of a transparent picture still shows it as transparent.
  await expect(f.locator('.cell.pic', { hasText: 'transparent.png' }).locator('.tile')).toHaveClass(/has-alpha/);
  await downloadTile(f, 'portrait.jpg').click();
  await expect(f.locator('#status')).toHaveText('“portrait.jpg” isn’t in your downloads folder any more.');
  expect((await recorded(page)).seq).toEqual(['generic:click', 'generic:cancel', 'generic:click']);
});

test('previews of EXIF-rotated photos are upright, the first time and from the kept previews', async ({ ext, site, page }) => {
  // Stored landscape (red, green / blue, yellow); EXIF says to show it turned a quarter clockwise.
  await downloadAll(ext, site, ['rotated-exif6.jpg', 'rotated-exif6-large.jpg']);
  await ready(page, site.url('/'));
  const upright = [[0, 0, 255, 255], [255, 0, 0, 255], [255, 255, 0, 255], [0, 255, 0, 255]];
  for (const round of ['first', 'kept']) {
    await page.click('#generic');
    const f = await chooser(page);
    for (const name of ['rotated-exif6.jpg', 'rotated-exif6-large.jpg']) {
      const tile = downloadTile(f, name);
      await expect(tile.locator('canvas.thumb')).toHaveCount(1);
      const seen = await thumbQuarters(tile);
      upright.forEach((c, i) => near(seen[i], c, 40));
    }
    if (round === 'first') await expect.poll(() => keptPreviews(f)).toBe(2);
    await page.keyboard.press('Escape');
    await waitChooserClosed(page);
  }
});

test('a download erased from Chrome’s list takes its preview along; Clear previews in settings empties the rest', async ({ ext, site, page }) => {
  const [erased] = await downloadAll(ext, site, ['landscape.jpg', 'portrait.jpg', 'photo.webp']);
  await ready(page, site.url('/'));
  await page.click('#generic');
  const f = await chooser(page);
  await expect(f.locator('.cell.pic canvas.thumb')).toHaveCount(3);
  await expect.poll(() => keptPreviews(f)).toBe(3);
  await page.keyboard.press('Escape');
  await waitChooserClosed(page);

  await (await liveWorker(ext)).evaluate((id) => chrome.downloads.erase({ id }), erased!.id);
  await expect.poll(async () => keptPreviews(await liveWorker(ext))).toBe(2);

  const opts = await ext.ctx.newPage();
  await opts.goto(`chrome-extension://${ext.id}/settings.html`);
  await expect(opts.locator('#previews-count')).toHaveText('2 previews kept.');
  await opts.locator('#previews-clear').click();
  await expect(opts.locator('#previews-count')).toHaveText('No previews kept right now.');
  await expect(opts.locator('#previews-clear')).toBeDisabled();
  await expect(opts.locator('#status')).toHaveText('Previews cleared. Sleight makes new ones the next time it shows your downloads.');
  expect(await keptPreviews(opts)).toBe(0);
  await opts.close();
});

test('a download that finishes while the panel is open joins the list; previews already shown are kept as they are', async ({ ext, site, page }) => {
  await downloadAll(ext, site, ['landscape.jpg', 'portrait.jpg']);
  await ready(page, site.url('/'));
  await page.click('#generic');
  const f = await chooser(page);
  await expect(f.locator('.cell.pic canvas.thumb')).toHaveCount(2);
  await f.evaluate(() => { for (const c of document.querySelectorAll<HTMLElement>('canvas.thumb')) c.dataset['early'] = '1'; });
  await download(ext, site, 'photo.webp');
  await expect.poll(() => downloadNames(f)).toEqual(['photo.webp', 'portrait.jpg', 'landscape.jpg']);
  await expect(downloadTile(f, 'photo.webp').locator('canvas.thumb')).toHaveCount(1);
  for (const name of ['portrait.jpg', 'landscape.jpg']) await expect(downloadTile(f, name).locator('canvas.thumb[data-early="1"]')).toHaveCount(1);
  await downloadTile(f, 'portrait.jpg').click();
  await waitChooserClosed(page);
  expect((await recorded(page)).files['generic']![0]).toMatchObject({ name: 'portrait.jpg', sha256: fixtureDigest('portrait.jpg') });
});

test('a picture that can’t be decoded shows its type, can’t be cropped, and still attaches as it is', async ({ ext, site, page }) => {
  await downloadAll(ext, site, ['landscape.jpg', { name: 'broken.jpg', bytes: 5000 }]);
  await ready(page, site.url('/'));
  await page.click('#generic');
  const f = await chooser(page);
  await expect(downloadTile(f, 'landscape.jpg').locator('canvas.thumb')).toHaveCount(1);
  await expect(downloadTile(f, 'broken.jpg').locator('.glyph')).toHaveCount(1);
  await expect(downloadTile(f, 'broken.jpg').locator('.thumb')).toHaveCount(0);
  await expect.poll(() => keptPreviews(f)).toBe(1);
  await f.locator('.cell', { has: f.locator('.name', { hasText: 'broken.jpg' }) }).locator('.tool').click();
  await expect(f.locator('#status')).toHaveText('Sleight can’t open “broken.jpg” for cropping.');
  await expect(f.locator('#crop')).toBeHidden();
  await downloadTile(f, 'broken.jpg').click();
  await waitChooserClosed(page);
  expect((await recorded(page)).files['generic']![0]).toMatchObject({ name: 'broken.jpg', size: 5000, sha256: digest(genBytes('broken.jpg', 5000)) });
});

test('the file is read when picked: a download changed on disk arrives as it is now', async ({ ext, site, page }) => {
  const [d] = await downloadAll(ext, site, [{ name: 'report.pdf', bytes: 500 }]);
  await ready(page, site.url('/'));
  await page.click('#generic');
  const f = await chooser(page);
  const now = genBytes('edited', 777);
  fs.writeFileSync(d!.path, now);
  await downloadTile(f, 'report.pdf').click();
  await waitChooserClosed(page);
  expect((await recorded(page)).files['generic']![0]).toMatchObject({ name: 'report.pdf', type: 'application/pdf', size: 777, sha256: digest(now) });
});

test('pictures get previews; other files show their type', async ({ ext, site, page }) => {
  await downloadAll(ext, site, [
    'transparent.png', { name: 'notes.md', bytes: 50 }, { name: 'budget.xlsx', bytes: 50 }, { name: 'clip.mp4', bytes: 50 },
    { name: 'archive.zip', bytes: 50 }, { name: 'README', bytes: 50 }, 'cv.pdf', 'landscape.jpg',
  ]);
  await ready(page, site.url('/'));
  await page.click('#generic');
  const f = await chooser(page);
  await expect(downloadTile(f, 'landscape.jpg').locator('canvas')).toHaveCount(1);
  await expect(downloadTile(f, 'transparent.png')).toHaveClass(/has-alpha/);
  const labels: Record<string, [string, string]> = {
    'notes.md': ['MD', 'text'], 'budget.xlsx': ['XLSX', 'sheet'], 'clip.mp4': ['MP4', 'video'],
    'archive.zip': ['ZIP', 'archive'], 'README': ['FILE', 'other'], 'cv.pdf': ['PDF', 'pdf'],
  };
  for (const [name, [ext_, cat]] of Object.entries(labels)) {
    await expect(downloadTile(f, name).locator('.glyph .ext'), name).toHaveText(ext_);
    await expect(downloadTile(f, name).locator('.glyph'), name).toHaveAttribute('data-cat', cat);
  }
  // Pictures can be cropped; other files can't.
  await expect(f.locator('.cell .tool')).toHaveCount(2);
});

test('odd file names (spaces, #, %, accents) are read from disk correctly', async ({ ext, site, page }) => {
  const name = 'Café menu #2 – 100% final (copy).jpg';
  await download(ext, site, name, { from: 'landscape.jpg' });
  await ready(page, site.url('/'));
  await page.click('#single');
  const f = await chooser(page);
  expect(await downloadNames(f)).toEqual([name]);
  await expect(downloadTile(f, name).locator('canvas')).toHaveCount(1);
  await downloadTile(f, name).click();
  await waitChooserClosed(page);
  expect((await recorded(page)).files['single']![0]).toMatchObject({ name, type: 'image/jpeg', sha256: fixtureDigest('landscape.jpg') });
});

test('a 30 MB download arrives intact', async ({ ext, site, page }) => {
  const size = 30 * 1024 * 1024;
  await download(ext, site, 'screen recording.mp4', { bytes: size });
  await ready(page, site.url('/'));
  await page.click('#generic');
  const f = await chooser(page);
  await downloadTile(f, 'screen recording.mp4').click();
  await waitChooserClosed(page, 20_000);
  expect((await recorded(page)).files['generic']![0]).toMatchObject({
    name: 'screen recording.mp4', type: 'video/mp4', size, sha256: digest(genBytes('screen recording.mp4', size)),
  });
});

test('80 downloads: shown 48 at a time, opens quickly, arrow keys walk the grid', async ({ ext, site, page }) => {
  test.setTimeout(120_000);
  const names = Array.from({ length: 80 }, (_, i) => `file-${String(i).padStart(2, '0')}.txt`);
  await downloadAll(ext, site, names.map((name) => ({ name, bytes: 10 })));
  await ready(page, site.url('/'));
  const t0 = Date.now();
  await page.click('#generic');
  const f = await chooser(page);
  const openMs = Date.now() - t0;
  expect(openMs).toBeLessThan(2500);
  const shown = await downloadNames(f);
  expect(shown).toHaveLength(48);
  expect(shown[0]).toBe('file-79.txt');
  await f.getByRole('button', { name: 'Show more' }).click();
  await expect(f.locator('.grid .cell')).toHaveCount(80);
  await expect(f.getByRole('button', { name: 'Show more' })).toHaveCount(0);
  await downloadTile(f, 'file-79.txt').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  const cols = await f.evaluate(() => getComputedStyle(document.querySelector('.grid')!).gridTemplateColumns.split(' ').length);
  await expect.poll(() => f.evaluate(() => document.activeElement?.getAttribute('aria-label')?.split(',')[0])).toBe(`file-${79 - 1 - cols}.txt`);
  await page.keyboard.press('End');
  await expect.poll(() => f.evaluate(() => document.activeElement?.getAttribute('aria-label')?.split(',')[0])).toBe('file-00.txt');
  await page.keyboard.press('Enter');
  await waitChooserClosed(page);
  expect((await recorded(page)).files['generic']![0]!.name).toBe('file-00.txt');
});
