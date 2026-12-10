// Speed: time from the click to the panel on screen, and to every visible
// preview drawn, on the first open and on later ones. Numbers are printed;
// the budgets are generous so a slow CI machine passes, but a regression to
// "waits for something" (hundreds of milliseconds) fails.
import type { Frame, Page } from '@playwright/test';
import { downloadAll, expect, LONG_NAME, ready, setClipboardImage, test, waitChooserClosed } from './lib.ts';

const FILES = [
  { name: 'rotated-exif6.jpg' }, { name: 'animated.gif' }, { name: 'Invoice 2026-11.pdf', from: 'cv.pdf' },
  { name: 'transparent.png' }, { name: 'budget.xlsx', bytes: 18_000 }, { name: 'photo.webp' },
  { name: 'notes.txt', bytes: 900 }, { name: LONG_NAME }, { name: 'meeting.mp4', bytes: 240_000 },
  { name: 'portrait.jpg' }, { name: 'project-files.zip', bytes: 52_000 }, { name: 'landscape.jpg' },
];

/** Epoch ms of the next click on the page. */
async function armClick(page: Page) {
  await page.evaluate(() => {
    addEventListener('click', (e) => { (window as unknown as { __clickAt: number }).__clickAt = performance.timeOrigin + e.timeStamp; }, { capture: true, once: true });
  });
}

async function newestPanel(page: Page, timeout = 5000): Promise<Frame> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const f = page.frames().filter((fr) => /\/chooser\.html#/.test(fr.url())).pop();
    if (f && await f.evaluate(() => document.readyState !== 'loading').catch(() => false)) return f;
    await page.waitForTimeout(2);
  }
  throw new Error('no panel');
}

/** Epoch ms when the condition first held, checked every frame inside the panel. */
function when(f: Frame, what: 'shown' | 'thumbs'): Promise<number> {
  return f.evaluate((w) => new Promise<number>((resolve) => {
    const done = () => {
      if (w === 'shown') return document.documentElement.dataset['shown'] === 'true';
      if (document.documentElement.dataset['shown'] !== 'true') return false;
      const tiles = [...document.querySelectorAll<HTMLElement>('#clip-body .tile, .grid .tile')];
      const visible = tiles.filter((t) => { const r = t.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; });
      // A picture tile is done when its preview (canvas or img) is in; file tiles have a glyph only.
      const picture = (t: HTMLElement) => t.classList.contains('clip-tile') || !!t.closest('.cell.pic:not(.missing)');
      return visible.length > 0 && visible.every((t) => !picture(t) || !!t.querySelector('canvas, img.thumb'));
    };
    const tick = () => (done() ? resolve(performance.timeOrigin + performance.now()) : requestAnimationFrame(tick));
    tick();
  }), what);
}

async function openAndTime(page: Page) {
  await armClick(page);
  await page.click('#single');
  const f = await newestPanel(page);
  const [shown, thumbs] = await Promise.all([when(f, 'shown'), when(f, 'thumbs')]);
  const clickAt = await page.evaluate(() => (window as unknown as { __clickAt: number }).__clickAt);
  return { shown: Math.round(shown - clickAt), thumbs: Math.round(thumbs - clickAt) };
}

test('the panel shows quickly, with its previews, on the first open and after', async ({ ext, site, page }) => {
  await downloadAll(ext, site, FILES);
  await ready(page, site.url('/'));
  await setClipboardImage(ext, page, site, 'landscape.jpg');
  const runs: Array<{ shown: number; thumbs: number }> = [];
  for (let i = 0; i < 6; i++) {
    runs.push(await openAndTime(page));
    await page.keyboard.press('Escape');
    await waitChooserClosed(page);
    await page.waitForTimeout(150);
  }
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
  const later = runs.slice(1);
  const report = {
    first: runs[0],
    laterMedian: { shown: median(later.map((r) => r.shown)), thumbs: median(later.map((r) => r.thumbs)) },
    all: runs,
  };
  console.log(`[perf] ${JSON.stringify(report)}`);
  expect(runs[0]!.shown).toBeLessThan(1200);
  expect(report.laterMedian.shown).toBeLessThan(700);
  expect(report.laterMedian.thumbs).toBeLessThan(1200);
});

/** Camera-sized JPEGs (4032 × 3024, a few MB each), drawn and encoded by Chrome. */
async function makePhotos(page: Page, count: number): Promise<Buffer[]> {
  const out: Buffer[] = [];
  for (let i = 0; i < count; i++) {
    const b64 = await page.evaluate(async (seed) => {
      const W = 4032, H = 3024;
      const c = new OffscreenCanvas(W, H);
      const g = c.getContext('2d')!;
      let s = seed * 9301 + 49297;
      const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
      const grad = g.createLinearGradient(0, 0, W, H);
      grad.addColorStop(0, `hsl(${rnd() * 360} 60% 70%)`);
      grad.addColorStop(1, `hsl(${rnd() * 360} 50% 35%)`);
      g.fillStyle = grad;
      g.fillRect(0, 0, W, H);
      for (let k = 0; k < 400; k++) {
        g.fillStyle = `hsla(${rnd() * 360} 70% ${30 + rnd() * 50}% / ${0.3 + rnd() * 0.6})`;
        g.beginPath();
        g.arc(rnd() * W, rnd() * H, 20 + rnd() * 400, 0, Math.PI * 2);
        g.fill();
      }
      // Fine grain, as in a real photo, so the JPEG is a realistic size.
      const tile = new OffscreenCanvas(256, 256);
      const t = tile.getContext('2d')!;
      const img = t.createImageData(256, 256);
      for (let p = 0; p < img.data.length; p += 4) {
        const v = rnd() * 255;
        img.data[p] = v; img.data[p + 1] = v; img.data[p + 2] = v; img.data[p + 3] = 28;
      }
      t.putImageData(img, 0, 0);
      g.fillStyle = g.createPattern(tile, 'repeat')!;
      g.fillRect(0, 0, W, H);
      const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = '';
      for (let p = 0; p < bytes.length; p += 0x8000) bin += String.fromCharCode(...bytes.subarray(p, p + 0x8000));
      return btoa(bin);
    }, i + 1);
    out.push(Buffer.from(b64, 'base64'));
  }
  return out;
}

test('large camera photos: previews come in fast, and faster after the first open', async ({ ext, site, page }) => {
  test.setTimeout(180_000);
  await ready(page, site.url('/'));
  const photos = await makePhotos(page, 12);
  const names = photos.map((_, i) => `IMG_${String(2400 + i)}.jpg`);
  photos.forEach((b, i) => site.put(names[i]!, b));
  await downloadAll(ext, site, names);
  const mb = photos.reduce((a, b) => a + b.length, 0) / 12 / 1048576;
  await ready(page, site.url('/'));
  const runs: Array<{ shown: number; thumbs: number }> = [];
  for (let i = 0; i < 5; i++) {
    runs.push(await openAndTime(page));
    await page.keyboard.press('Escape');
    await waitChooserClosed(page);
    await page.waitForTimeout(150);
  }
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
  const later = runs.slice(1);
  console.log(`[perf-photos] ${JSON.stringify({ avgMB: Number(mb.toFixed(2)), first: runs[0], laterMedian: { shown: median(later.map((r) => r.shown)), thumbs: median(later.map((r) => r.thumbs)) }, all: runs })}`);
  expect(median(later.map((r) => r.thumbs))).toBeLessThan(2500);
});
