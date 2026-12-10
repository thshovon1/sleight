// Capture area from the toolbar: viewport math, overlay excluded, Escape, kept for the next upload.
import type { Page } from '@playwright/test';
import { openPopup, type Ext } from './harness.ts';
import { chooser, download, expect, near, pixels, ready, recorded, test, waitChooserClosed } from './lib.ts';

const RED = [255, 0, 0, 255], GREEN = [0, 255, 0, 255], BLUE = [0, 0, 255, 255], YELLOW = [255, 255, 0, 255];

async function storedCapture(ext: Ext) {
  return ext.sw.evaluate(async () => {
    const c = (await chrome.storage.session.get('capture')).capture as { width: number; height: number; name: string } | undefined;
    return c ? { width: c.width, height: c.height, name: c.name } : null;
  });
}

async function startCapture(ext: Ext, page: Page) {
  const popup = await openPopup(ext, page);
  await popup.click('#capture-btn');
  await expect.poll(() => page.evaluate(() => !!document.querySelector('sleight-capture'))).toBe(true);
}

async function drag(page: Page, from: [number, number], to: [number, number]) {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 6 });
  await page.mouse.up();
}

test('capture an area, then attach it on another tab: exact pixels, no Sleight UI in it', async ({ ext, site, page }) => {
  await ready(page, site.url('/capture.html'));
  await startCapture(ext, page);
  await drag(page, [150, 150], [250, 250]);
  await expect.poll(() => storedCapture(ext)).toMatchObject({ width: 100, height: 100 });
  expect(await page.evaluate(() => !!document.querySelector('sleight-capture'))).toBe(false);

  // The toolbar shows it waiting for the next upload.
  const popup = await openPopup(ext, page);
  await popup.waitFor('#cap:not([hidden])');
  expect(await popup.text('#cap-dims')).toBe('100 × 100 · ready for your next upload');
  await popup.close();

  const other = await ext.ctx.newPage();
  await ready(other, site.url('/'));
  await other.click('#single');
  const f = await chooser(other);
  const tile = f.locator('#cap-body button.tile');
  await expect(tile).toHaveAttribute('aria-label', 'Captured area, 100 by 100 pixels');
  await tile.click();
  await waitChooserClosed(other);
  const file = (await recorded(other)).files['single']![0]!;
  expect(file.name).toMatch(/^Capture \d{4}-\d\d-\d\d \d{6}\.png$/);
  const px = await pixels(other, 'single', [[0, 0], [99, 0], [0, 99], [99, 99], [49, 49], [50, 50]]);
  expect([px.width, px.height]).toEqual([100, 100]);
  near(px.px[0], RED, 2); near(px.px[1], GREEN, 2); near(px.px[2], BLUE, 2); near(px.px[3], YELLOW, 2);
  near(px.px[4], RED, 2); near(px.px[5], YELLOW, 2);
  // Used once, then gone.
  await expect.poll(() => storedCapture(ext)).toBeNull();
});

test.describe('on a high-density display', () => {
  test.use({ browserOpts: { deviceScaleFactor: 2 } });
  test('CSS pixels map to device pixels exactly', async ({ ext, site, page }) => {
    await ready(page, site.url('/capture.html'));
    await startCapture(ext, page);
    await drag(page, [150, 150], [250, 250]);
    await expect.poll(() => storedCapture(ext)).toMatchObject({ width: 200, height: 200 });
    await ready(page, site.url('/'));
    await page.click('#single');
    const f = await chooser(page);
    await f.locator('#cap-body button.tile').click();
    await waitChooserClosed(page);
    const px = await pixels(page, 'single', [[0, 0], [99, 0], [100, 0], [199, 199], [0, 100], [99, 99]]);
    expect([px.width, px.height]).toEqual([200, 200]);
    near(px.px[0], RED, 2); near(px.px[1], RED, 2); near(px.px[2], GREEN, 2); near(px.px[3], YELLOW, 2); near(px.px[4], BLUE, 2); near(px.px[5], RED, 2);
  });
});

test('Escape cancels without keeping anything; Enter captures the whole view', async ({ ext, site, page }) => {
  await ready(page, site.url('/capture.html'));
  await startCapture(ext, page);
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => !!document.querySelector('sleight-capture'))).toBe(false);
  await page.waitForTimeout(300);
  expect(await storedCapture(ext)).toBeNull();

  await startCapture(ext, page);
  await page.keyboard.press('Enter');
  await expect.poll(() => storedCapture(ext)).toMatchObject({ width: 1280, height: 800 });
});

test('a capture can be discarded from the toolbar', async ({ ext, site, page }) => {
  await download(ext, site, 'landscape.jpg');
  await ready(page, site.url('/capture.html'));
  await startCapture(ext, page);
  await drag(page, [120, 120], [180, 160]);
  await expect.poll(() => storedCapture(ext)).toMatchObject({ width: 60, height: 40 });
  const popup = await openPopup(ext, page);
  await popup.click('#cap-discard');
  await expect.poll(() => storedCapture(ext)).toBeNull();
  await popup.close();
  await ready(page, site.url('/'));
  await page.click('#single');
  const f = await chooser(page);
  await expect(f.locator('#cap-sec')).toBeHidden();
});

test('a captured area is offered to a JPEG-only field as a JPEG', async ({ ext, site, page }) => {
  await ready(page, site.url('/capture.html'));
  await startCapture(ext, page);
  await drag(page, [150, 150], [250, 250]);
  await expect.poll(() => storedCapture(ext)).toMatchObject({ width: 100, height: 100 });
  await ready(page, site.url('/'));
  await page.click('#jpeg-only');
  const f = await chooser(page);
  await f.locator('#cap-body button.tile').click();
  await waitChooserClosed(page);
  const file = (await recorded(page)).files['jpeg-only']![0]!;
  expect(file).toMatchObject({ name: expect.stringMatching(/^Capture .+\.jpg$/), type: 'image/jpeg' });
  const px = await pixels(page, 'jpeg-only', [[10, 10], [89, 89]]);
  expect([px.width, px.height]).toEqual([100, 100]);
  near(px.px[0], RED, 12); near(px.px[1], YELLOW, 12);
});

test('a capture can be cropped before attaching', async ({ ext, site, page }) => {
  await ready(page, site.url('/capture.html'));
  await startCapture(ext, page);
  await drag(page, [150, 150], [250, 250]);
  await expect.poll(() => storedCapture(ext)).toMatchObject({ width: 100, height: 100 });
  await ready(page, site.url('/'));
  await page.click('#single');
  const f = await chooser(page);
  await f.getByRole('button', { name: 'Crop captured area' }).click();
  await f.locator('#cw').fill('50');
  await f.locator('#ch').fill('50');
  await f.locator('#cx').fill('50');
  await f.locator('#crop-attach').click();
  await waitChooserClosed(page);
  const file = (await recorded(page)).files['single']![0]!;
  expect(file.name).toMatch(/^Capture .+ \(crop\)\.png$/);
  const px = await pixels(page, 'single', [[0, 0], [49, 49]]);
  expect([px.width, px.height]).toEqual([50, 50]);
  near(px.px[0], GREEN, 2); near(px.px[1], GREEN, 2);
  await expect.poll(() => storedCapture(ext)).toBeNull();
});
