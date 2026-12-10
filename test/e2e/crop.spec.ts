// Crop: exact pixels out, orientation, transparency, keyboard and pointer, other formats.
import fs from 'node:fs';
import type { Frame, Page } from '@playwright/test';
import type { Ext } from './harness.ts';
import {
  chooser, downloadAll, downloadNames, expect, fixtureDigest, gridColor, near, pixels, ready, recorded, setClipboardImage, sha256, test,
  waitChooserClosed, type Downloaded,
} from './lib.ts';
import type { Site } from './server.ts';

/** Pictures in Recent downloads, grid-400x300.png the newest. */
function pictures(ext: Ext, site: Site): Promise<Downloaded[]> {
  return downloadAll(ext, site, ['landscape.jpg', 'transparent.png', 'rotated-exif6.jpg', 'grid-400x300.png']);
}

async function openCrop(page: Page, inputSelector: string, name: string): Promise<Frame> {
  await page.click(inputSelector);
  const f = await chooser(page);
  await f.getByRole('button', { name: `Crop ${name}` }).click();
  await expect(f.locator('#crop')).toBeVisible();
  await expect(f.locator('#crop-name')).toHaveText(name);
  return f;
}

async function setRect(f: Frame, r: { x: number; y: number; w: number; h: number }) {
  // Size first, then position, so the rectangle always fits while typing.
  await f.locator('#cw').fill(String(r.w));
  await f.locator('#ch').fill(String(r.h));
  await f.locator('#cx').fill(String(r.x));
  await f.locator('#cy').fill(String(r.y));
}

test('the crop view fits its panel: no scrolling when there is room, and one steady size', async ({ ext, site, page }) => {
  await pictures(ext, site);
  await ready(page, site.url('/'));
  const f = await openCrop(page, '#single', 'landscape.jpg');
  // The panel's height must cover the crop view's padding too, or the view scrolls; its scrollbar then
  // narrows the view, its text rewraps and the panel keeps changing size.
  await expect.poll(() => f.evaluate(() => { const c = document.getElementById('crop')!; return c.scrollHeight - c.clientHeight; })).toBeLessThanOrEqual(0);
  const frame = await f.frameElement();
  await page.waitForTimeout(300); // one adjustment once the picture is in is fine; a loop is not
  const heights: number[] = [];
  for (let i = 0; i < 8; i++) {
    heights.push((await frame.boundingBox())!.height);
    await page.waitForTimeout(70);
  }
  expect(new Set(heights).size).toBe(1);
});

test('typed crop: exact output size and pixels, PNG named after the original, original untouched', async ({ ext, site, page }) => {
  const downloaded = await pictures(ext, site);
  await ready(page, site.url('/'));
  const f = await openCrop(page, '#single', 'grid-400x300.png');
  await expect(f.locator('#crop-out')).toHaveText('400 × 300 px · PNG · from 400 × 300');
  await setRect(f, { x: 100, y: 50, w: 200, h: 100 });
  await expect(f.locator('#crop-out')).toHaveText('200 × 100 px · PNG · from 400 × 300');
  await f.locator('#crop-attach').click();
  await waitChooserClosed(page);
  const r = await recorded(page);
  expect(r.seq).toEqual(['single:click', 'single:input', 'single:change']);
  expect(r.files['single']![0]!.name).toBe('grid-400x300 (crop).png');
  expect(r.files['single']![0]!.type).toBe('image/png');
  const px = await pixels(page, 'single', [[0, 0], [199, 0], [0, 99], [199, 99]]);
  expect([px.width, px.height]).toEqual([200, 100]);
  near(px.px[0], gridColor(100, 50), 0); near(px.px[1], gridColor(299, 50), 0);
  near(px.px[2], gridColor(100, 149), 0); near(px.px[3], gridColor(299, 149), 0);
  const original = downloaded.find((d) => d.name === 'grid-400x300.png')!;
  expect(sha256(fs.readFileSync(original.path))).toBe(fixtureDigest('grid-400x300.png'));
});

test('keyboard crop: arrows move, Alt+arrows resize, Shift steps 10 px, Reset restores', async ({ ext, site, page }) => {
  await pictures(ext, site);
  await ready(page, site.url('/'));
  const f = await openCrop(page, '#single', 'grid-400x300.png');
  await expect(f.locator('#crop-rect')).toBeFocused();
  for (let i = 0; i < 10; i++) await page.keyboard.press('Alt+Shift+ArrowLeft');
  for (let i = 0; i < 5; i++) await page.keyboard.press('Alt+Shift+ArrowUp');
  for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowRight');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
  await expect(f.locator('#crop-out')).toHaveText('300 × 250 px · PNG · from 400 × 300');
  await expect(f.locator('#cx')).toHaveValue('50');
  await expect(f.locator('#cy')).toHaveValue('3');
  await f.locator('#crop-reset').click();
  await expect(f.locator('#crop-out')).toHaveText('400 × 300 px · PNG · from 400 × 300');
  await f.locator('#crop-rect').focus();
  for (let i = 0; i < 10; i++) await page.keyboard.press('Alt+Shift+ArrowLeft');
  for (let i = 0; i < 5; i++) await page.keyboard.press('Alt+Shift+ArrowUp');
  for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowRight');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
  await f.locator('#crop-attach').click();
  await waitChooserClosed(page);
  const px = await pixels(page, 'single', [[0, 0], [299, 249]]);
  expect([px.width, px.height]).toEqual([300, 250]);
  near(px.px[0], gridColor(50, 3), 0); near(px.px[1], gridColor(349, 252), 0);
});

test('pointer crop: drag a corner handle, then move the frame; display maps to source pixels', async ({ ext, site, page }) => {
  await pictures(ext, site);
  await ready(page, site.url('/'));
  const f = await openCrop(page, '#single', 'grid-400x300.png');
  const wrap = (await f.locator('#crop-wrap').boundingBox())!;
  const se = (await f.locator('.hdl[data-h="se"]').boundingBox())!;
  await page.mouse.move(se.x + se.width / 2, se.y + se.height / 2);
  await page.mouse.down();
  await page.mouse.move(wrap.x + wrap.width / 2, wrap.y + wrap.height / 2, { steps: 8 });
  await page.mouse.up();
  const read = async () => Promise.all(['cx', 'cy', 'cw', 'ch'].map(async (id) => Number(await f.locator(`#${id}`).inputValue())));
  let [x, y, w, h] = await read();
  expect([x, y]).toEqual([0, 0]);
  expect(Math.abs(w! - 200)).toBeLessThanOrEqual(3);
  expect(Math.abs(h! - 150)).toBeLessThanOrEqual(3);
  // Move by a quarter of the displayed image.
  const rect = (await f.locator('#crop-rect').boundingBox())!;
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width / 2 + wrap.width / 4, rect.y + rect.height / 2 + wrap.height / 4, { steps: 8 });
  await page.mouse.up();
  [x, y, w, h] = await read();
  expect(Math.abs(x! - 100)).toBeLessThanOrEqual(3);
  expect(Math.abs(y! - 75)).toBeLessThanOrEqual(3);
  await f.locator('#crop-attach').click();
  await waitChooserClosed(page);
  const px = await pixels(page, 'single', [[0, 0], [-1, -1]]);
  expect([px.width, px.height]).toEqual([w, h]);
  near(px.px[0], gridColor(x!, y!), 0);
  near(px.px[1], gridColor(x! + w! - 1, y! + h! - 1), 0);
});

test('EXIF orientation: the crop is taken from the picture as it is displayed', async ({ ext, site, page }) => {
  await pictures(ext, site);
  await ready(page, site.url('/'));
  // Stored 320×200 (red, green / blue, yellow), displayed rotated 90° clockwise as 200×320.
  for (const [rect, color] of [
    [{ x: 0, y: 0, w: 100, h: 160 }, [0, 0, 255]],
    [{ x: 100, y: 0, w: 100, h: 160 }, [255, 0, 0]],
    [{ x: 0, y: 160, w: 100, h: 160 }, [255, 255, 0]],
    [{ x: 100, y: 160, w: 100, h: 160 }, [0, 255, 0]],
  ] as const) {
    const f = await openCrop(page, '#single', 'rotated-exif6.jpg');
    await expect(f.locator('#crop-out')).toHaveText('200 × 320 px · PNG · from 200 × 320');
    await setRect(f, rect);
    await f.locator('#crop-attach').click();
    await waitChooserClosed(page);
    const px = await pixels(page, 'single', [[50, 80]]);
    expect([px.width, px.height]).toEqual([100, 160]);
    near(px.px[0], [...color, 255], 24);
  }
});

test('transparency survives cropping', async ({ ext, site, page }) => {
  await pictures(ext, site);
  await ready(page, site.url('/'));
  const f = await openCrop(page, '#single', 'transparent.png');
  await expect(f.locator('#crop-wrap')).toHaveClass(/checker/);
  await setRect(f, { x: 360, y: 100, w: 240, h: 200 });
  await f.locator('#crop-attach').click();
  await waitChooserClosed(page);
  // (0,0) → source (360,100): clear. (60,100) → (420,200): half-transparent orange. (5,140) → (365,240): opaque disc.
  const px = await pixels(page, 'single', [[0, 0], [60, 100], [5, 140]]);
  expect([px.width, px.height]).toEqual([240, 200]);
  expect(px.px[0]![3]).toBe(0);
  near(px.px[1], [240, 140, 40, 128], 3);
  near(px.px[2], [36, 86, 214, 255], 0);
});

test('a JPEG-only field gets its crop as a JPEG; Save image… stores it in downloads, where it shows up', async ({ ext, site, page }) => {
  await pictures(ext, site);
  await ready(page, site.url('/'));
  let f = await openCrop(page, '#jpeg-only', 'landscape.jpg');
  await expect(f.locator('#crop-warn')).toBeHidden();
  await setRect(f, { x: 0, y: 0, w: 160, h: 90 });
  await expect(f.locator('#crop-out')).toHaveText('160 × 90 px · JPEG · from 1600 × 900');
  await f.locator('#crop-save').click();
  await expect(f.locator('#status')).toHaveText('Saved “landscape (crop).jpg” to your downloads.');
  const saved = `${ext.downloadDir}/landscape (crop).jpg`;
  await expect.poll(() => fs.existsSync(saved)).toBe(true);
  const bytes = fs.readFileSync(saved);
  expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]); // JPEG
  await f.locator('#crop-attach').click();
  await waitChooserClosed(page);
  const file = (await recorded(page)).files['jpeg-only']![0]!;
  expect(file).toMatchObject({ name: 'landscape (crop).jpg', type: 'image/jpeg' });
  const px = await pixels(page, 'jpeg-only', [[10, 80]]);
  expect([px.width, px.height]).toEqual([160, 90]);

  // The saved crop is now a recent download like any other.
  await page.click('#jpeg-only');
  f = await chooser(page);
  expect((await downloadNames(f))[0]).toBe('landscape (crop).jpg');
});

test('cropping a transparent picture for a JPEG-only field says clear areas turn white, and they do', async ({ ext, site, page }) => {
  await ready(page, site.url('/'));
  await setClipboardImage(ext, page, site, 'transparent.png');
  await page.click('#jpeg-only');
  const f = await chooser(page);
  await f.getByRole('button', { name: 'Crop clipboard image' }).click();
  await expect(f.locator('#crop-warn')).toHaveText('This field takes JPEG, so transparent areas will turn white.');
  await expect(f.locator('#crop-attach')).toBeEnabled();
  await setRect(f, { x: 0, y: 0, w: 120, h: 80 });
  await f.locator('#crop-attach').click();
  await waitChooserClosed(page);
  expect((await recorded(page)).files['jpeg-only']![0]!.type).toBe('image/jpeg');
  const px = await pixels(page, 'jpeg-only', [[4, 4]]);
  near(px.px[0], [255, 255, 255, 255], 2);
});

test('near the bottom of the window the crop view slides into view whole, and the panel returns after Back', async ({ ext, site, page }) => {
  await downloadAll(ext, site, ['portrait.jpg', 'landscape.jpg']);
  await ready(page, site.url('/'));
  // Room for the grid below the field, not for the taller crop view.
  await page.evaluate(() => window.scrollBy(0, document.getElementById('jpeg-only')!.getBoundingClientRect().bottom - 380));
  await page.click('#jpeg-only');
  const f = await chooser(page);
  const frame = await f.frameElement();
  const before = (await frame.boundingBox())!;
  expect(before.y).toBeGreaterThan(380);
  await f.getByRole('button', { name: 'Crop portrait.jpg' }).click();
  await expect(f.locator('#crop')).toBeVisible();
  await expect.poll(async () => (await frame.boundingBox())!.y).toBeLessThan(before.y);
  const box = (await frame.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(800);
  // Nothing scrolled out of sight inside the panel.
  expect(await f.evaluate(() => document.scrollingElement!.scrollHeight <= document.scrollingElement!.clientHeight + 1)).toBe(true);
  for (const id of ['#crop-name', '#cx', '#crop-out', '#crop-attach']) await expect(f.locator(id)).toBeInViewport();
  await f.locator('#crop-cancel').click();
  await expect.poll(async () => (await frame.boundingBox())!.y).toBeCloseTo(before.y, 0);
});

test('a field that takes no format Sleight can write explains why a crop can’t be attached', async ({ ext, site, page }) => {
  await downloadAll(ext, site, ['animated.gif']);
  await ready(page, site.url('/'));
  await page.evaluate(() => { (document.getElementById('single') as HTMLInputElement).accept = 'image/gif'; });
  const f = await openCrop(page, '#single', 'animated.gif');
  await expect(f.locator('#crop-warn')).toHaveText('This field takes GIF. Sleight saves crops as PNG, JPEG or WebP, so this one can’t be attached here. You can still save it.');
  await expect(f.locator('#crop-attach')).toBeDisabled();
});

test('Escape and Cancel leave the crop without closing the chooser; focus returns to the crop button', async ({ ext, site, page }) => {
  await pictures(ext, site);
  await ready(page, site.url('/'));
  let f = await openCrop(page, '#single', 'grid-400x300.png');
  await page.keyboard.press('Escape');
  await expect(f.locator('#crop')).toBeHidden();
  await expect(f.locator('#main')).toBeVisible();
  await expect(f.getByRole('button', { name: 'Crop grid-400x300.png' })).toBeFocused();
  await f.getByRole('button', { name: 'Crop grid-400x300.png' }).click();
  await expect(f.locator('#crop-cancel')).toHaveText('Back');
  await f.locator('#crop-cancel').click();
  await expect(f.locator('#crop')).toBeHidden();
  await page.keyboard.press('Escape');
  await waitChooserClosed(page);
  expect((await recorded(page)).seq).toEqual(['single:click', 'single:cancel']);
  void f;
  f = undefined as unknown as Frame;
});
