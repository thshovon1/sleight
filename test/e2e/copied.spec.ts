// Files copied in the system's file manager (File Explorer on Windows) show in
// the clipboard column. Chrome reads that file list from the real system
// clipboard, which headless Chrome does not have: these tests run only in a
// headed run on Linux (`node scripts/e2e-min.mjs <chrome>`), where xclip puts
// a file list on the X clipboard the way a file manager does.
import fs from 'node:fs';
import path from 'node:path';
import {
  canCopyFiles, chooser, copyFiles, countFileChoosers, download, expect, FIXTURES, fixtureDigest, ready, recorded, sha256, stopCopying, test, waitChooserClosed,
} from './lib.ts';

test.skip(!canCopyFiles, 'needs a headed run on Linux with xclip (scripts/e2e-min.mjs)');
test.afterEach(stopCopying);

const fixture = (name: string) => path.join(FIXTURES, name);

async function addManyField(page: import('@playwright/test').Page) {
  await page.evaluate(() => {
    const input = Object.assign(document.createElement('input'), { type: 'file', id: 'many', multiple: true });
    document.body.prepend(input);
    (window as unknown as { __watch(i: HTMLInputElement): void }).__watch(input);
  });
}

test('several copied files: a small grid with a count, and Attach all on a field that takes several', async ({ site, page }) => {
  await ready(page, site.url('/'));
  await addManyField(page);
  await copyFiles([fixture('cv.pdf'), fixture('landscape.jpg')]);
  await page.click('#many');
  const f = await chooser(page);
  await expect(f.locator('#clip-count')).toHaveText('2');
  const tiles = f.locator('#clip-body .clip-grid button.tile');
  await expect(tiles).toHaveCount(2);
  await expect(tiles.nth(0)).toHaveAttribute('aria-label', 'Copied file cv.pdf, PDF, 193 B');
  await expect(tiles.nth(1)).toHaveAttribute('aria-label', /^Copied file landscape\.jpg, JPEG, \d+(\.\d)? KB$/);
  await expect(tiles.nth(1).locator('.thumb')).toBeVisible(); // a preview, not a file icon
  await expect(tiles.nth(0)).toBeFocused();
  // Arrow keys move between them.
  await page.keyboard.press('ArrowRight');
  await expect(tiles.nth(1)).toBeFocused();
  await f.getByRole('button', { name: 'Attach all 2 files from the clipboard' }).click();
  await waitChooserClosed(page);
  const got = (await recorded(page)).files['many']!;
  expect(got.map((g) => [g.name, g.sha256])).toEqual([['cv.pdf', fixtureDigest('cv.pdf')], ['landscape.jpg', fixtureDigest('landscape.jpg')]]);
  expect((await recorded(page)).seq).toEqual(['many:click', 'many:input', 'many:change']);
});

test('a PDF-only field, on a page that blocks clipboard access: the copied PDF shows, the copied photo does not', async ({ site, page }) => {
  await ready(page, site.url('/'));
  await copyFiles([fixture('landscape.jpg'), fixture('cv.pdf')]);
  await page.click('#pdf');
  const f = await chooser(page);
  await expect(f.locator('#clip-sec')).toBeVisible();
  const tile = f.locator('#clip-body button.tile');
  await expect(tile).toHaveCount(1);
  await expect(tile).toHaveAttribute('aria-label', 'Copied file cv.pdf, PDF, 193 B');
  await expect(f.locator('#clip-body .dims')).toHaveText('PDF · 193 B');
  await expect(f.locator('#clip-count')).toBeHidden();
  await expect(tile).toBeFocused();
  await page.keyboard.press('Enter');
  await waitChooserClosed(page);
  expect((await recorded(page)).files['pdf']![0]!.sha256).toBe(fixtureDigest('cv.pdf'));

  // The same on a page whose policy blocks clipboard reads, for a picture field.
  await ready(page, site.url('/policy.html'));
  await page.click('#single');
  const g = await chooser(page);
  await expect(g.locator('#clip-body button.tile')).toHaveAttribute('aria-label', /^Copied file landscape\.jpg, \d+ by \d+, JPEG, /);
});

test('a copied photo keeps its own name, can be cropped, and attaches unchanged', async ({ site, page }) => {
  await ready(page, site.url('/'));
  await copyFiles([fixture('landscape.jpg')]);
  await page.click('#single');
  const f = await chooser(page);
  const tile = f.locator('#clip-body button.tile');
  await expect(tile).toHaveAttribute('aria-label', /^Copied file landscape\.jpg, \d+ by \d+, JPEG, \d+(\.\d)? KB$/);
  await expect(f.locator('#clip-body .name')).toHaveText('landscape.jpg');
  await expect(f.getByRole('button', { name: 'Crop landscape.jpg' })).toBeVisible();
  await expect(f.getByRole('button', { name: 'Save clipboard image to your downloads' })).toHaveCount(0);
  await tile.click();
  await waitChooserClosed(page);
  const file = (await recorded(page)).files['single']![0]!;
  expect([file.name, file.sha256]).toEqual(['landscape.jpg', fixtureDigest('landscape.jpg')]);
});

test('a field that can’t take what was copied says so, and the downloads stay', async ({ ext, site, page }) => {
  await download(ext, site, 'landscape.jpg');
  await ready(page, site.url('/'));
  await copyFiles([fixture('cv.pdf')]);
  await page.click('#single');
  const f = await chooser(page);
  await expect(f.locator('#clip-body')).toHaveText('The clipboard has a file this field can’t take.');
  // A PDF-only field with only a copied photo and no PDF downloaded: nothing to offer, so the system dialog opens.
  await page.keyboard.press('Escape');
  await waitChooserClosed(page);
  await copyFiles([fixture('landscape.jpg')]);
  const choosers = countFileChoosers(page);
  await page.click('#pdf');
  await expect.poll(choosers).toBe(1);
});

test('copied folders and files that are gone are left out; names in any script work', async ({ site, page }, info) => {
  const dir = info.outputPath('copied');
  fs.mkdirSync(path.join(dir, 'A folder'), { recursive: true });
  const named = path.join(dir, 'Résumé – 2026 #1.pdf');
  fs.copyFileSync(fixture('cv.pdf'), named);
  await ready(page, site.url('/'));
  await copyFiles([path.join(dir, 'A folder'), path.join(dir, 'gone.pdf'), named]);
  await page.click('#generic');
  const f = await chooser(page);
  const tile = f.locator('#clip-body button.tile');
  await expect(tile).toHaveCount(1);
  await expect(tile).toHaveAttribute('aria-label', 'Copied file Résumé – 2026 #1.pdf, PDF, 193 B');
  await tile.click();
  await waitChooserClosed(page);
  const file = (await recorded(page)).files['generic']![0]!;
  expect([file.name, file.sha256]).toEqual(['Résumé – 2026 #1.pdf', sha256(fs.readFileSync(named))]);
});

test('a copied file deleted while the panel is open: says so instead of handing the page a broken file', async ({ site, page }, info) => {
  const dir = info.outputPath('copied');
  fs.mkdirSync(dir, { recursive: true });
  const temp = path.join(dir, 'draft.pdf');
  fs.copyFileSync(fixture('cv.pdf'), temp);
  await ready(page, site.url('/'));
  await copyFiles([temp]);
  await page.click('#generic');
  const f = await chooser(page);
  const tile = f.locator('#clip-body button.tile');
  await expect(tile).toHaveAttribute('aria-label', 'Copied file draft.pdf, PDF, 193 B');
  fs.rmSync(temp);
  await tile.click();
  await expect(f.locator('#status')).toHaveText('“draft.pdf” can’t be read any more. It may have been moved or deleted.');
  expect((await recorded(page)).seq).toEqual(['generic:click']);
});

test('copy something new in another window and come back: the panel shows it', async ({ site, page }) => {
  await ready(page, site.url('/'));
  await copyFiles([fixture('cv.pdf')]);
  await page.click('#generic');
  const f = await chooser(page);
  const tile = f.locator('#clip-body button.tile');
  await expect(tile).toHaveAttribute('aria-label', 'Copied file cv.pdf, PDF, 193 B');
  // Another window takes focus, the files are copied there, and the user comes back.
  const other = await page.context().newPage();
  await other.bringToFront();
  await copyFiles([fixture('landscape.jpg')]);
  await page.bringToFront();
  await page.mouse.move(5, 5);
  await expect(tile).toHaveAttribute('aria-label', /^Copied file landscape\.jpg, /);
  await other.close();
});

test('a whole folder’s worth copied: the column shows the first 100, quickly, and no Attach all on a one-file field', async ({ site, page }, info) => {
  const dir = info.outputPath('many');
  fs.mkdirSync(dir, { recursive: true });
  const paths = Array.from({ length: 150 }, (_, i) => {
    const p = path.join(dir, `note ${String(i + 1).padStart(3, '0')}.txt`);
    fs.writeFileSync(p, `note ${i + 1}\n`);
    return p;
  });
  await ready(page, site.url('/'));
  await copyFiles(paths);
  const t0 = Date.now();
  await page.click('#generic');
  const f = await chooser(page);
  await expect(f.locator('#clip-count')).toHaveText('100');
  expect(Date.now() - t0).toBeLessThan(2000);
  await expect(f.locator('#clip-body .clip-grid button.tile')).toHaveCount(100);
  await expect(f.locator('#clip-body .clip-grid button.tile').first()).toHaveAttribute('aria-label', 'Copied file note 001.txt, TXT, 7 B');
  await expect(f.getByRole('button', { name: /^Attach all/ })).toHaveCount(0);
  await f.locator('#clip-body .clip-grid button.tile').nth(4).click();
  await waitChooserClosed(page);
  expect((await recorded(page)).files['generic']![0]!.name).toBe('note 005.txt');
});
