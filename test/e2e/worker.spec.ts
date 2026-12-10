// The service worker can stop at any time: sessions and captures survive, abandoned sessions are cleared.
import { liveWorker, openPopup, stopServiceWorker } from './harness.ts';
import { chooser, download, expect, ready, recorded, sessionCount, setClipboardImage, test, waitChooserClosed } from './lib.ts';

test('the worker stopped before the click: Sleight still opens and attaches', async ({ ext, site, page }) => {
  await ready(page, site.url('/'));
  await setClipboardImage(ext, page, site, 'grid-400x300.png');
  await stopServiceWorker(ext);
  await page.click('#single');
  const f = await chooser(page);
  await f.locator('#clip-body button.tile').click();
  await waitChooserClosed(page);
  expect((await recorded(page)).seq).toEqual(['single:click', 'single:input', 'single:change']);
});

test('the worker stopped while the chooser is open: attaching still works and the session is cleared', async ({ ext, site, page }) => {
  await ready(page, site.url('/'));
  await setClipboardImage(ext, page, site, 'grid-400x300.png');
  await page.click('#single');
  const f = await chooser(page);
  await stopServiceWorker(ext);
  await f.locator('#clip-body button.tile').click();
  await waitChooserClosed(page);
  expect((await recorded(page)).files['single']).toHaveLength(1);
  ext.sw = await liveWorker(ext);
  await expect.poll(() => sessionCount(ext)).toBe(0);
});

test('a pending capture survives a worker restart', async ({ ext, site, page }) => {
  await ready(page, site.url('/capture.html'));
  const popup = await openPopup(ext, page);
  await popup.click('#capture-btn');
  await expect.poll(() => page.evaluate(() => !!document.querySelector('sleight-capture'))).toBe(true);
  await page.keyboard.press('Enter');
  await expect.poll(() => ext.sw.evaluate(async () => !!(await chrome.storage.session.get('capture')).capture)).toBe(true);
  await stopServiceWorker(ext);
  await ready(page, site.url('/'));
  await page.click('#single');
  const f = await chooser(page);
  await expect(f.locator('#cap-body button.tile')).toHaveAttribute('aria-label', 'Captured area, 1280 by 800 pixels');
});

test('closing the tab clears its session; a session can be claimed only once', async ({ ext, site, page }) => {
  await download(ext, site, 'landscape.jpg');
  await ready(page, site.url('/'));
  await page.click('#single');
  const f = await chooser(page);
  const sessionId = new URL(f.url()).hash.slice(1);
  const again = await f.evaluate((id) => chrome.runtime.sendMessage({ type: 'fp:claim-session', sessionId: id }), sessionId);
  expect(again).toEqual({ ok: false });
  expect(await sessionCount(ext)).toBe(1);
  // Another tab stays open: closing a window's last tab can quit a headed Chrome.
  await ext.ctx.newPage();
  await page.close();
  await expect.poll(() => sessionCount(ext)).toBe(0);
});

test('the worker stopped before the click on a field that needs a downloads check: it still opens', async ({ ext, site, page }) => {
  await download(ext, site, 'cv.pdf');
  await ready(page, site.url('/'));
  await stopServiceWorker(ext);
  await page.click('#pdf');
  const f = await chooser(page);
  await f.locator('.grid .tile').first().click();
  await waitChooserClosed(page);
  expect((await recorded(page)).files['pdf']![0]!.name).toBe('cv.pdf');
});
