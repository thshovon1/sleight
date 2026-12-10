// The per-site off switch (toolbar popup and the panel's options menu), the
// settings page, and pages Sleight can't run on.
import path from 'node:path';
import { openPopup } from './harness.ts';
import {
  chooser, countFileChoosers, download, expect, FIXTURES, fixtureDigest, hostPresent, ready, recorded, test, waitChooserClosed,
} from './lib.ts';

test('the toolbar switch turns Sleight off for a site at once, it sticks after reload, and turns back on', async ({ ext, site, page }) => {
  await download(ext, site, 'landscape.jpg');
  await ready(page, site.url('/'));
  const natives = countFileChoosers(page);
  let popup = await openPopup(ext, page);
  expect(await popup.text('#site-name')).toBe('localhost');
  expect(await popup.text('#site-sub')).toBe('Uploads on this site open Sleight.');
  expect(await popup.eval<string>(`document.getElementById('site-switch').getAttribute('aria-checked')`)).toBe('true');
  await popup.click('#site-switch');
  await expect.poll(() => popup.text('#status')).toBe('Sleight is off for localhost.');
  expect(await popup.text('#site-sub')).toBe('Off here. Uploads open your computer’s file dialog.');
  await popup.close();

  // The open tab follows straight away, without a reload.
  await page.bringToFront();
  await page.click('#single');
  await expect.poll(natives).toBe(1);
  expect(await hostPresent(page)).toBe(false);

  // Still off after a reload; other sites are not affected.
  await ready(page, site.url('/'));
  const natives2 = countFileChoosers(page);
  await page.click('#single');
  await expect.poll(natives2).toBe(1);
  expect(await hostPresent(page)).toBe(false);
  await ready(page, `${site.otherOrigin}/`);
  await page.click('#single');
  await chooser(page);
  await page.keyboard.press('Escape');
  await waitChooserClosed(page);

  // On again.
  await ready(page, site.url('/'));
  popup = await openPopup(ext, page);
  expect(await popup.eval<string>(`document.getElementById('site-switch').getAttribute('aria-checked')`)).toBe('false');
  await popup.click('#site-switch');
  await expect.poll(() => popup.text('#status')).toBe('Sleight is on for localhost.');
  await popup.close();
  await page.bringToFront();
  await page.click('#single');
  await chooser(page);
});

test('the panel’s options menu: “Don’t open Sleight on this site” opens the regular chooser once and switches off', async ({ ext, site, page }) => {
  await download(ext, site, 'landscape.jpg');
  await ready(page, site.url('/'));
  const natives = countFileChoosers(page, path.join(FIXTURES, 'portrait.jpg'));
  await page.click('#single');
  const f = await chooser(page);
  await f.locator('#menu-btn').click();
  await expect(f.locator('#menu')).toBeVisible();
  await expect(f.getByRole('menuitem')).toHaveText(['Don’t open Sleight on localhost', 'Sleight settings']);
  await f.getByRole('menuitem', { name: 'Don’t open Sleight on localhost' }).click();
  await expect.poll(natives).toBe(1);
  await waitChooserClosed(page);
  expect((await recorded(page)).files['single']![0]!.sha256).toBe(fixtureDigest('portrait.jpg'));
  expect(await ext.sw.evaluate(async () => (await chrome.storage.local.get('offSites')).offSites)).toEqual(['localhost']);

  await page.click('#up-a');
  await expect.poll(natives).toBe(2);
  expect(await hostPresent(page)).toBe(false);
});

test('a site switched off covers upload widgets from other sites shown on it; their menu names the site in the address bar', async ({ ext, site, page }) => {
  await download(ext, site, 'landscape.jpg');
  await ready(page, site.url('/'));
  const cross = page.frame({ url: /frame\.html\?cross/ })!;
  await cross.locator('#frame-input').click();
  const f = await chooser(page);
  await f.locator('#menu-btn').click();
  await expect(f.getByRole('menuitem')).toHaveText(['Don’t open Sleight on localhost', 'Sleight settings']);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await waitChooserClosed(page);

  await ext.sw.evaluate(() => chrome.storage.local.set({ offSites: ['localhost'] }));
  const natives = countFileChoosers(page);
  await cross.locator('#frame-input').click();
  await expect.poll(natives).toBe(1);
  expect(await hostPresent(cross)).toBe(false);
  expect(await hostPresent(page)).toBe(false);
});

test('the options menu opens and closes from the keyboard', async ({ ext, site, page }) => {
  await download(ext, site, 'landscape.jpg');
  await ready(page, site.url('/'));
  await page.click('#single');
  const f = await chooser(page);
  await f.locator('#menu-btn').focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => f.evaluate(() => document.activeElement?.id)).toBe('site-off');
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => f.evaluate(() => document.activeElement?.id)).toBe('open-settings');
  await page.keyboard.press('Escape'); // closes the menu, not the panel
  await expect(f.locator('#menu')).toBeHidden();
  await expect.poll(() => f.evaluate(() => document.activeElement?.id)).toBe('menu-btn');
  await page.keyboard.press('Escape');
  await waitChooserClosed(page);
});

test('settings lists the sites where Sleight is off, and turns them back on', async ({ ext, site, page }) => {
  await ext.sw.evaluate(() => chrome.storage.local.set({ offSites: ['localhost', 'www.example.com'] }));
  const opts = await ext.ctx.newPage();
  await opts.goto(`chrome-extension://${ext.id}/settings.html`);
  await opts.locator('html[data-ready="true"]').waitFor();
  await expect(opts.locator('#access-pill')).toHaveText('On');
  await expect(opts.locator('#access-text')).toHaveText('Sleight can show and attach your recent downloads.');
  await expect(opts.locator('#sites .host')).toHaveText(['localhost', 'www.example.com']);
  await opts.locator('#sites li', { hasText: 'localhost' }).getByRole('button', { name: 'Turn on' }).click();
  await expect(opts.locator('#sites .host')).toHaveText(['www.example.com']);
  await expect(opts.locator('#status')).toHaveText('Sleight is on for localhost again.');

  await download(ext, site, 'landscape.jpg');
  await ready(page, site.url('/'));
  await page.click('#single');
  await chooser(page);
});

test('Sleight settings from the panel opens the settings page and closes the panel', async ({ ext, site, page }) => {
  await download(ext, site, 'landscape.jpg');
  await ready(page, site.url('/'));
  await page.click('#single');
  const f = await chooser(page);
  await f.locator('#menu-btn').click();
  const opened = ext.ctx.waitForEvent('page', { predicate: (p) => p.url().endsWith('/settings.html') });
  await f.getByRole('menuitem', { name: 'Sleight settings' }).click();
  await opened;
  await waitChooserClosed(page);
});

test('on a browser page the popup says Sleight can’t run there', async ({ ext, page }) => {
  await page.goto('about:blank');
  const popup = await openPopup(ext, page);
  expect(await popup.text('#site-reason')).toBe('Sleight can’t run on this page.');
  expect(await popup.eval<boolean>(`document.getElementById('site-row').hidden`)).toBe(true);
  expect(await popup.eval<boolean>(`document.getElementById('capture-btn').disabled`)).toBe(true);
  expect(await popup.eval<boolean>(`document.getElementById('access').hidden`)).toBe(true);
});
