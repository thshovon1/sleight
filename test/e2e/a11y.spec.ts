// Keyboard, focus and theme behaviour of the panel.
import type { Frame } from '@playwright/test';
import type { Ext } from './harness.ts';
import { chooser, downloadAll, expect, LONG_NAME, ready, setClipboardImage, test, waitChooserClosed } from './lib.ts';
import type { Site } from './server.ts';

/** landscape.jpg newest … the long-named screenshot oldest. */
const pictures = (ext: Ext, site: Site, extra: Array<string | { name: string; from: string }> = []) =>
  downloadAll(ext, site, [LONG_NAME, ...extra, 'transparent.png', 'portrait.jpg', 'landscape.jpg']);

const describeFocus = (f: Frame) => f.evaluate(() => {
  const a = document.activeElement as HTMLElement | null;
  return a ? (a.id || a.getAttribute('aria-label') || a.textContent || a.tagName).trim().slice(0, 40) : '';
});

test('Tab and Shift+Tab stay inside the panel and visit everything in order; focus is visible', async ({ ext, site, page }) => {
  await pictures(ext, site);
  await ready(page, site.url('/'));
  await setClipboardImage(ext, page, site, 'grid-400x300.png');
  await page.click('#single');
  const f = await chooser(page);
  await expect(f.locator('#clip-body button.tile')).toBeFocused();
  const seen: string[] = [];
  for (let i = 0; i < 12; i++) {
    seen.push(await describeFocus(f));
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('SLEIGHT-CHOOSER');
    await page.keyboard.press('Tab');
  }
  console.log('Tab order:', seen.join(' → '));
  // Clipboard picture, its Crop and Save, the downloads grid (one stop: the tile and its crop
  // button), then Show all files, options and close at the top — and around again.
  expect(seen.slice(0, 8)).toEqual([
    seen[0], 'Crop clipboard image', 'Save clipboard image to your downloads',
    expect.stringMatching(/^landscape\.jpg, /), 'Crop landscape.jpg', 'browse', 'menu-btn', 'close',
  ]);
  expect(seen[0]).toMatch(/^Clipboard image Screenshot /);
  expect(seen[8]).toBe(seen[0]);
  // Keyboard focus is visibly marked.
  expect(await f.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)).not.toBe('none');
  // Shift+Tab from the first stop wraps to the last.
  await f.locator('#clip-body button.tile').focus();
  await page.keyboard.press('Shift+Tab');
  expect(await describeFocus(f)).toBe('close');
});

test('opened with a click, the first tile has focus but no ring until the keyboard is used', async ({ ext, site, page }) => {
  await pictures(ext, site);
  await ready(page, site.url('/'));
  await page.click('#single');
  const f = await chooser(page);
  const tile = f.getByRole('button', { name: /^landscape\.jpg,/ });
  await expect(tile).toBeFocused();
  expect(await tile.evaluate((t) => getComputedStyle(t).outlineStyle)).toBe('none');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  await expect(tile).toBeFocused();
  expect(await tile.evaluate((t) => getComputedStyle(t).outlineStyle)).not.toBe('none');
});

test('arrow keys move through the grid, Enter attaches, Escape closes and restores focus', async ({ ext, site, page }) => {
  await pictures(ext, site);
  await ready(page, site.url('/'));
  await page.focus('#single');
  await page.keyboard.press('Enter');
  const f = await chooser(page);
  await expect(f.getByRole('button', { name: /^landscape\.jpg,/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(f.getByRole('button', { name: /^portrait\.jpg,/ })).toBeFocused();
  await page.keyboard.press('End');
  const last = f.getByRole('button', { name: new RegExp(`^${LONG_NAME.replace(/[()]/g, '\\$&')},`) });
  await expect(last).toBeFocused();
  // The full name is in the tooltip; the tile shows the start of it.
  await expect(last).toHaveAttribute('title', new RegExp(`^${LONG_NAME.replace(/[()]/g, '\\$&')}\\n`));
  await page.keyboard.press('Home');
  await page.keyboard.press('Escape');
  await waitChooserClosed(page);
  await expect(page.locator('#single')).toBeFocused();
});

test('the panel is a labelled dialog with named controls', async ({ ext, site, page }) => {
  await pictures(ext, site);
  await ready(page, site.url('/'));
  await page.click('#single');
  const f = await chooser(page);
  const dialog = f.getByRole('dialog', { name: 'Sleight' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  await expect(f.getByRole('button', { name: 'Show all files' })).toBeVisible();
  await expect(f.getByRole('button', { name: 'Sleight options' })).toHaveAttribute('aria-expanded', 'false');
  await expect(f.getByRole('button', { name: 'Close' })).toBeVisible();
  await expect(f.getByRole('group', { name: 'Recent downloads' })).toBeVisible();
  await expect(f.getByRole('status')).toHaveCount(1);
});

test.describe('dark theme', () => {
  test.use({ browserOpts: { colorScheme: 'dark' } });
  test('follows the system theme', async ({ ext, site, page }) => {
    await pictures(ext, site);
    await ready(page, site.url('/'));
    await page.click('#single');
    const f = await chooser(page);
    const [bg, fg] = await f.evaluate(() => {
      const s = getComputedStyle(document.body);
      return [s.backgroundColor, s.color];
    });
    const lum = (c: string) => { const [r, g, b] = c.match(/\d+/g)!.map(Number); return (0.2126 * r! + 0.7152 * g! + 0.0722 * b!) / 255; };
    expect(lum(bg!)).toBeLessThan(0.2);
    expect(lum(fg!)).toBeGreaterThan(0.75);
  });
});

test.describe('small window at 200% zoom', () => {
  test.use({ browserOpts: { viewport: { width: 640, height: 400 }, deviceScaleFactor: 2 } });
  test('fits, keeps Show all files in view and scrolls its content', async ({ ext, site, page }) => {
    const copies = [1, 2, 3, 4, 5].map((i) => ({ name: `holiday ${i}.jpg`, from: 'landscape.jpg' }));
    await pictures(ext, site, ['photo.webp', 'animated.gif', 'grid-400x300.png', 'rotated-exif6.jpg', ...copies]);
    await ready(page, site.url('/'));
    await setClipboardImage(ext, page, site, 'grid-400x300.png');
    await page.click('#single');
    const f = await chooser(page);
    const frame = (await (await f.frameElement()).boundingBox())!;
    expect(frame.width).toBeLessThanOrEqual(624);
    expect(frame.y).toBeGreaterThanOrEqual(0);
    expect(frame.y + frame.height).toBeLessThanOrEqual(400);
    const browse = (await f.locator('#browse').boundingBox())!;
    expect(browse.y).toBeGreaterThanOrEqual(frame.y);
    expect(await f.locator('#main').evaluate((m) => m.scrollHeight > m.clientHeight)).toBe(true);
    // Everything in the scroll area is still reachable.
    const last = f.getByRole('button', { name: new RegExp(`^${LONG_NAME.replace(/[()]/g, '\\$&')},`) });
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
  });
});
