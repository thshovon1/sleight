// Sites that open their picker from script: a field made in memory and clicked
// (chat and mail apps), and showPicker(). Sleight's page hook offers these to the
// content script; the page must end up exactly as the site left it.
import path from 'node:path';
import type { Page } from '@playwright/test';
import {
  chooser, countFileChoosers, download, downloadAll, downloadNames, downloadTile, expect, FIXTURES, fixtureDigest,
  hostPresent, ready, recorded, test, waitChooserClosed,
} from './lib.ts';

const inPage = (page: Page) => page.evaluate(() => (window as unknown as { __inPage(): boolean }).__inPage());
const clicks = (page: Page) => page.evaluate(() => (window as unknown as { __clicks: number }).__clicks);

async function openFromMenu(page: Page) {
  await page.click('#attach-btn');
  await page.click('#upload-device');
}

test('a field made in memory, opened from a menu like Teams: Sleight opens next to the button and attaches', async ({ ext, site, page }) => {
  await downloadAll(ext, site, [{ name: 'Report.docx', bytes: 20_000 }, 'landscape.jpg']);
  await ready(page, site.url('/dynamic.html'));
  const natives = countFileChoosers(page);
  await openFromMenu(page);
  const f = await chooser(page);
  await expect(f.locator('#target')).toContainText('Attach file');
  await expect(f.locator('#target')).toContainText('several files');
  expect(await downloadNames(f)).toEqual(['landscape.jpg', 'Report.docx']);
  // Placed by the button the menu handed focus back to, not in the middle of the page.
  const btn = (await page.locator('#attach-btn').boundingBox())!;
  const box = (await (await f.frameElement()).boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(btn.y + btn.height);
  expect(box.y).toBeLessThan(btn.y + btn.height + 20);

  await downloadTile(f, 'landscape.jpg').click();
  await waitChooserClosed(page);
  const r = await recorded(page);
  expect(r.seq).toEqual(['detached:click', 'detached:input', 'detached:change']);
  expect(r.files['detached']![0]!.sha256).toBe(fixtureDigest('landscape.jpg'));
  expect(await clicks(page)).toBe(1); // the site's own click handler ran, as without Sleight
  expect(await inPage(page)).toBe(false); // the field is out of the page again
  expect(natives()).toBe(0);
});

test('a field made in memory: several files at once', async ({ ext, site, page }) => {
  await downloadAll(ext, site, ['portrait.jpg', { name: 'notes.txt', bytes: 900 }]);
  await ready(page, site.url('/dynamic.html'));
  await openFromMenu(page);
  const f = await chooser(page);
  await downloadTile(f, 'portrait.jpg').click({ modifiers: ['Control'] });
  await downloadTile(f, 'notes.txt').click({ modifiers: ['Control'] });
  await f.locator('#sel-attach').click();
  await waitChooserClosed(page);
  const r = await recorded(page);
  expect(r.files['detached']!.map((x) => x.name).sort()).toEqual(['notes.txt', 'portrait.jpg']);
  expect(await inPage(page)).toBe(false);
});

test('a field made in memory: Show all files opens the system dialog once and the site gets that file', async ({ ext, site, page }) => {
  await download(ext, site, 'landscape.jpg');
  await ready(page, site.url('/dynamic.html'));
  const natives = countFileChoosers(page, path.join(FIXTURES, 'cv.pdf'));
  await openFromMenu(page);
  const f = await chooser(page);
  await f.locator('#browse').click();
  await expect.poll(natives).toBe(1);
  await waitChooserClosed(page);
  await expect.poll(async () => (await recorded(page)).files['detached']?.[0]?.name).toBe('cv.pdf');
  expect((await recorded(page)).files['detached']![0]!.sha256).toBe(fixtureDigest('cv.pdf'));
  expect(await inPage(page)).toBe(false);
  await page.waitForTimeout(500);
  expect(natives()).toBe(1);
});

test('a field made in memory: closing Sleight tells the site the pick was cancelled, as the system dialog does', async ({ ext, site, page }) => {
  await download(ext, site, 'landscape.jpg');
  await ready(page, site.url('/dynamic.html'));
  const natives = countFileChoosers(page);
  await openFromMenu(page);
  await chooser(page);
  await page.keyboard.press('Escape');
  await waitChooserClosed(page);
  expect((await recorded(page)).seq).toEqual(['detached:click', 'detached:cancel']);
  expect(await inPage(page)).toBe(false);
  expect(natives()).toBe(0);
  // And it opens again on the next click.
  await openFromMenu(page);
  await chooser(page);
});

test('a picture-only field made in memory lists only pictures it takes', async ({ ext, site, page }) => {
  await downloadAll(ext, site, [{ name: 'Report.docx', bytes: 20_000 }, 'animated.gif', 'portrait.jpg']);
  await ready(page, site.url('/dynamic.html'));
  await page.click('#detached-image-btn');
  const f = await chooser(page);
  expect(await downloadNames(f)).toEqual(['portrait.jpg']);
  await downloadTile(f, 'portrait.jpg').click();
  await waitChooserClosed(page);
  expect((await recorded(page)).files['detached-image']![0]!.name).toBe('portrait.jpg');
  expect(await inPage(page)).toBe(false);
});

test('showPicker() on a field in the page opens Sleight', async ({ ext, site, page }) => {
  await download(ext, site, 'landscape.jpg');
  await ready(page, site.url('/dynamic.html'));
  const natives = countFileChoosers(page);
  await page.click('#picker-btn');
  const f = await chooser(page);
  await downloadTile(f, 'landscape.jpg').click();
  await waitChooserClosed(page);
  const r = await recorded(page);
  expect(r.seq).toEqual(['picker-input:input', 'picker-input:change']);
  expect(r.files['picker-input']![0]!.name).toBe('landscape.jpg');
  expect(await page.evaluate(() => document.getElementById('picker-input')!.parentElement!.localName)).toBe('section');
  expect(natives()).toBe(0);
});

test('showPicker() on a field made in memory opens Sleight', async ({ ext, site, page }) => {
  await download(ext, site, 'portrait.jpg');
  await ready(page, site.url('/dynamic.html'));
  const natives = countFileChoosers(page);
  await page.click('#detached-picker-btn');
  const f = await chooser(page);
  await downloadTile(f, 'portrait.jpg').click();
  await waitChooserClosed(page);
  expect((await recorded(page)).files['detached-picker']![0]!.name).toBe('portrait.jpg');
  expect(await inPage(page)).toBe(false);
  expect(natives()).toBe(0);
});

test('with Sleight off for the site, these fields get the system dialog as before and stay out of the page', async ({ ext, site, page }) => {
  await download(ext, site, 'landscape.jpg');
  await ready(page, site.url('/dynamic.html'));
  const host = new URL(page.url()).hostname;
  await ext.sw.evaluate((h) => chrome.storage.local.set({ offSites: [h] }), host);
  await page.waitForTimeout(150);
  const natives = countFileChoosers(page, path.join(FIXTURES, 'portrait.jpg'));
  await openFromMenu(page);
  await expect.poll(natives).toBe(1);
  await expect.poll(async () => (await recorded(page)).files['detached']?.[0]?.name).toBe('portrait.jpg');
  expect(await inPage(page)).toBe(false);
  await page.click('#detached-picker-btn');
  await expect.poll(natives).toBe(2);
  await page.click('#picker-btn');
  await expect.poll(natives).toBe(3);
  expect(await hostPresent(page)).toBe(false);
  expect(await inPage(page)).toBe(false);
});

test('without a user gesture nothing changes: no panel, and Chrome refuses showPicker() as usual', async ({ ext, site, page }) => {
  const natives = countFileChoosers(page);
  await ready(page, site.url('/dynamic.html#no-gesture'));
  expect(await page.evaluate(() => (window as unknown as { __noGesture: string }).__noGesture)).toBe('NotAllowedError');
  expect((await recorded(page)).seq).toEqual(['no-gesture:click']);
  await page.waitForTimeout(300);
  expect(await hostPresent(page)).toBe(false);
  expect(await page.evaluate(() => !!document.querySelector('sleight-holder'))).toBe(false);
  expect(natives()).toBe(0);
  void ext;
});

test("the hook keeps Chrome's methods as they were for everything else", async ({ ext, site, page }) => {
  await ready(page, site.url('/dynamic.html'));
  const res = await page.evaluate(() => {
    let clicked = 0;
    const b = document.createElement('button');
    b.addEventListener('click', () => clicked++);
    b.click(); // not in the page, not a file field
    document.body.append(b);
    b.click();
    b.remove();
    return {
      clicked,
      clickName: HTMLElement.prototype.click.name, clickLength: HTMLElement.prototype.click.length,
      pickerName: HTMLInputElement.prototype.showPicker.name, pickerLength: HTMLInputElement.prototype.showPicker.length,
      ownClick: Object.prototype.hasOwnProperty.call(HTMLInputElement.prototype, 'click'),
      enumerable: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'click')!.enumerable,
    };
  });
  expect(res).toEqual({ clicked: 2, clickName: 'click', clickLength: 0, pickerName: 'showPicker', pickerLength: 0, ownClick: false, enumerable: true });
  void ext;
});

test('injecting the hook again, as after an update, changes nothing and everything still works', async ({ ext, site, page }) => {
  await download(ext, site, 'landscape.jpg');
  await ready(page, site.url('/dynamic.html'));
  await page.evaluate(() => { (window as unknown as { __before: unknown }).__before = HTMLElement.prototype.click; });
  const url = page.url();
  await ext.sw.evaluate(async (u) => {
    const [tab] = await chrome.tabs.query({ url: u });
    await chrome.scripting.executeScript({ target: { tabId: tab!.id!, allFrames: true }, files: ['hook.js'], world: 'MAIN' });
  }, url);
  expect(await page.evaluate(() => HTMLElement.prototype.click === (window as unknown as { __before: unknown }).__before)).toBe(true);
  await openFromMenu(page);
  const f = await chooser(page);
  await downloadTile(f, 'landscape.jpg').click();
  await waitChooserClosed(page);
  expect((await recorded(page)).seq).toEqual(['detached:click', 'detached:input', 'detached:change']);
  expect(await clicks(page)).toBe(1);
});
