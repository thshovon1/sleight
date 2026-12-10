// Screenshots of every panel state, in light and dark, for visual review
// (written to test-results/screens). Also checks the layout rules that can be
// measured: width, no horizontal overflow, header and footer in view.
import fs from 'node:fs';
import path from 'node:path';
import type { Frame, Page } from '@playwright/test';
import { openPopup, type Ext } from './harness.ts';
import type { Site } from './server.ts';
import {
  canCopyFiles, chooser, copyFiles, download, downloadAll, downloadTile, expect, FIXTURES, LONG_NAME, ready, setClipboardImage, stopCopying, test,
} from './lib.ts';

test.afterEach(stopCopying);

/** Waits for transitions and entrance animations (not endless ones, like a loading shimmer) to finish. */
const SETTLE = `Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished)).then(() => 0)`;

const OUT = process.env.SLEIGHT_SCREENS_DIR ?? path.join(process.cwd(), 'test-results', 'screens');
fs.mkdirSync(OUT, { recursive: true });

// Downloaded oldest first, so the panel lists them in the reverse order.
const MIXED = [
  { name: 'rotated-exif6.jpg' }, { name: 'animated.gif' }, { name: 'Invoice 2026-11.pdf', from: 'cv.pdf' },
  { name: 'transparent.png' }, { name: 'budget.xlsx', bytes: 18_000 }, { name: 'photo.webp' },
  { name: 'notes.txt', bytes: 900 }, { name: LONG_NAME }, { name: 'meeting.mp4', bytes: 240_000 },
  { name: 'portrait.jpg' }, { name: 'project-files.zip', bytes: 52_000 }, { name: 'landscape.jpg' },
];
const fill = (ext: Ext, site: Site) => downloadAll(ext, site, MIXED);

async function shoot(page: Page, f: Frame, name: string) {
  await page.waitForTimeout(300); // previews drawn
  const box = (await (await f.frameElement()).boundingBox())!;
  const vw = page.viewportSize()!;
  // Measurable layout rules.
  expect(box.width).toBeLessThanOrEqual(Math.min(600, vw.width - 16) + 0.5);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(vw.width);
  expect(await f.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  const browse = (await f.locator('#browse').boundingBox())!;
  expect(browse.y).toBeGreaterThanOrEqual(box.y - 0.5);
  if (await f.locator('#foot').isVisible()) {
    const foot = (await f.locator('#foot').boundingBox())!;
    expect(foot.y + foot.height).toBeLessThanOrEqual(box.y + box.height + 0.5);
  }
  await f.evaluate(SETTLE);
  const pad = 16;
  const x = Math.max(0, box.x - pad);
  const y = Math.max(0, box.y - pad);
  const clip = { x, y, width: Math.min(vw.width - x, box.width + pad * 2), height: Math.min(vw.height - y, box.height + pad * 2) };
  await page.screenshot({ path: path.join(OUT, `${name}.png`), clip });
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme}`, () => {
    test.use({ browserOpts: { colorScheme: scheme } });

    test(`clipboard and downloads (${scheme})`, async ({ ext, site, page }) => {
      await fill(ext, site);
      await ready(page, site.url('/'));
      await setClipboardImage(ext, page, site, 'landscape.jpg');
      await page.click('#single');
      const f = await chooser(page);
      await shoot(page, f, `populated-${scheme}`);
      await downloadTile(f, LONG_NAME).hover();
      await shoot(page, f, `hover-long-name-${scheme}`);
      await page.keyboard.press('Escape');
      await page.click('#generic');
      await shoot(page, await chooser(page), `any-file-${scheme}`);
    });

    test(`empty clipboard, few downloads (${scheme})`, async ({ ext, site, page }) => {
      await downloadAll(ext, site, ['portrait.jpg', 'transparent.png']);
      await ready(page, site.url('/'));
      await page.click('#single');
      await shoot(page, await chooser(page), `empty-clipboard-${scheme}`);
    });

    test(`clipboard only, no downloads yet (${scheme})`, async ({ ext, site, page }) => {
      await ready(page, site.url('/'));
      await setClipboardImage(ext, page, site, 'transparent.png');
      await page.click('#single');
      await shoot(page, await chooser(page), `clipboard-only-${scheme}`);
    });

    // Files copied in the file manager need the real system clipboard: headed runs with xclip only.
    test(`copied files (${scheme})`, async ({ ext, site, page }, info) => {
      test.skip(!canCopyFiles, 'needs a headed run on Linux with xclip');
      await fill(ext, site);
      const dir = info.outputPath('copied');
      fs.mkdirSync(dir, { recursive: true });
      const put = (name: string, from: string | number) => {
        const to = path.join(dir, name);
        if (typeof from === 'string') fs.copyFileSync(path.join(FIXTURES, from), to); else fs.writeFileSync(to, Buffer.alloc(from, 7));
        return to;
      };
      const several = [put('Team offsite.jpg', 'landscape.jpg'), put('Signed contract.pdf', 'cv.pdf'), put('Q4 report.docx', 48_000), put('Budget 2027.xlsx', 21_000)];
      await ready(page, site.url('/'));
      await page.evaluate(() => {
        const input = Object.assign(document.createElement('input'), { type: 'file', id: 'many', multiple: true });
        document.body.prepend(input);
      });
      await copyFiles(several);
      await page.click('#many');
      let f = await chooser(page);
      await expect(f.locator('#clip-count')).toHaveText('4');
      await shoot(page, f, `copied-several-${scheme}`);
      await page.keyboard.press('Escape');

      await copyFiles([several[1]!]);
      await page.click('#pdf');
      f = await chooser(page);
      await expect(f.locator('#clip-body button.tile')).toHaveAttribute('aria-label', /Signed contract/);
      await shoot(page, f, `copied-pdf-${scheme}`);
      await page.keyboard.press('Escape');

      await page.click('#single');
      f = await chooser(page);
      await expect(f.locator('#clip-body')).toContainText('can’t take');
      await shoot(page, f, `copied-unusable-${scheme}`);
    });

    test(`PDF field (${scheme})`, async ({ ext, site, page }) => {
      await fill(ext, site);
      await download(ext, site, 'CV Ana Lima 2026.pdf', { from: 'cv.pdf' });
      await ready(page, site.url('/'));
      await page.click('#pdf');
      await shoot(page, await chooser(page), `pdf-field-${scheme}`);
    });

    test(`multi-select and a missing file (${scheme})`, async ({ ext, site, page }) => {
      const files = await fill(ext, site);
      await ready(page, site.url('/'));
      await page.click('#multi');
      let f = await chooser(page);
      await downloadTile(f, 'landscape.jpg').click({ modifiers: ['Control'] });
      await downloadTile(f, 'portrait.jpg').click({ modifiers: ['Control'] });
      await shoot(page, f, `multi-select-${scheme}`);
      await page.keyboard.press('Escape');
      fs.rmSync(files.find((d) => d.name === 'photo.webp')!.path);
      await page.click('#single');
      f = await chooser(page);
      await expect(f.locator('.cell.missing')).toHaveCount(1);
      await shoot(page, f, `missing-${scheme}`);
    });

    test(`any-file field that takes several, documents and a captured area (${scheme})`, async ({ ext, site, page }) => {
      await downloadAll(ext, site, [
        { name: 'Design_and_Development_Report.docx', bytes: 40_000 }, { name: 'HVSNet_handoff.zip', bytes: 60_000 },
        { name: 'HANDOFF.md', bytes: 2_000 }, { name: 'Capstone Project Book (final).docx', bytes: 52_000 },
        { name: 'Design_and_Development_Slides.pdf', from: 'cv.pdf' }, 'landscape.jpg',
        { name: 'Amphibious_Drone_Proposal.docx', bytes: 30_000 }, { name: 'framepick-1.1.0.zip', bytes: 64_000 },
        { name: '20261209 - nothing to report.docx', bytes: 12_000 }, 'portrait.jpg',
      ]);
      await ready(page, site.url('/capture.html'));
      const popup = await openPopup(ext, page);
      await popup.click('#capture-btn');
      await expect.poll(() => page.evaluate(() => !!document.querySelector('sleight-capture'))).toBe(true);
      await page.mouse.move(120, 120);
      await page.mouse.down();
      await page.mouse.move(520, 360, { steps: 6 });
      await page.mouse.up();
      await expect.poll(() => ext.sw.evaluate(async () => !!(await chrome.storage.session.get('capture')).capture)).toBe(true);
      await ready(page, site.url('/'));
      await page.evaluate(() => {
        const label = Object.assign(document.createElement('label'), { htmlFor: 'many', textContent: 'Attach a file up to 100 MB' });
        const input = Object.assign(document.createElement('input'), { type: 'file', id: 'many', multiple: true });
        document.body.prepend(label, input);
      });
      await page.click('#many');
      const f = await chooser(page);
      await page.mouse.move(2, 2); // the pointer off the panel: no tile hovered
      await shoot(page, f, `several-files-${scheme}`);
      await downloadTile(f, 'HANDOFF.md').hover();
      await shoot(page, f, `several-files-hover-${scheme}`);
      await downloadTile(f, 'HANDOFF.md').click({ modifiers: ['Control'] });
      await downloadTile(f, 'portrait.jpg').click({ modifiers: ['Control'] });
      await page.mouse.move(2, 2);
      await shoot(page, f, `several-files-picking-${scheme}`);
    });

    test(`crop views (${scheme})`, async ({ ext, site, page }) => {
      await fill(ext, site);
      await ready(page, site.url('/'));
      await page.click('#single');
      let f = await chooser(page);
      await f.getByRole('button', { name: 'Crop portrait.jpg' }).click();
      await f.locator('#cw').fill('600');
      await f.locator('#ch').fill('600');
      await f.locator('#cy').fill('500');
      await shoot(page, f, `crop-portrait-${scheme}`);
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      // A JPEG-only field lists only JPEG downloads; a transparent clipboard image is cropped to JPEG.
      await setClipboardImage(ext, page, site, 'transparent.png');
      await page.click('#jpeg-only');
      f = await chooser(page);
      await f.getByRole('button', { name: 'Crop clipboard image' }).click();
      await shoot(page, f, `crop-to-jpeg-${scheme}`);
    });

    test(`options menu, popup and settings (${scheme})`, async ({ ext, site, page }) => {
      await fill(ext, site);
      await ready(page, site.url('/'));
      await page.click('#single');
      const f = await chooser(page);
      await f.locator('#menu-btn').click();
      await expect(f.locator('#menu')).toBeVisible();
      await shoot(page, f, `menu-${scheme}`);
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');

      let popup = await openPopup(ext, page);
      await popup.colorScheme(scheme);
      await popup.eval(SETTLE);
      await popup.screenshot(path.join(OUT, `popup-on-${scheme}.png`));
      await popup.click('#site-switch');
      await expect.poll(() => popup.eval(`document.querySelector('#site-switch').getAttribute('aria-checked')`)).toBe('false');
      await popup.waitFor('#status:not(:empty)');
      await popup.eval(SETTLE);
      await popup.screenshot(path.join(OUT, `popup-off-${scheme}.png`));
      await popup.close();
      await page.goto('chrome://version');
      popup = await openPopup(ext, page);
      await popup.colorScheme(scheme);
      await popup.eval(SETTLE);
      await popup.screenshot(path.join(OUT, `popup-browser-page-${scheme}.png`));
      await popup.close();

      await ext.sw.evaluate(() => chrome.storage.local.set({ offSites: ['127.0.0.1', 'mail.example.com', 'www.bank.example'] }));
      const opts = await ext.ctx.newPage();
      await opts.setViewportSize({ width: 860, height: 900 });
      await opts.goto(`chrome-extension://${ext.id}/settings.html`);
      await expect(opts.locator('#sites li')).toHaveCount(3);
      await opts.screenshot({ path: path.join(OUT, `settings-${scheme}.png`), fullPage: true });
    });
  });
}

test.describe('200% zoom', () => {
  test.use({ browserOpts: { viewport: { width: 640, height: 420 }, deviceScaleFactor: 2 } });
  test('populated at 200%', async ({ ext, site, page }) => {
    await fill(ext, site);
    await ready(page, site.url('/'));
    await setClipboardImage(ext, page, site, 'portrait.jpg');
    await page.click('#single');
    await shoot(page, await chooser(page), 'zoom-200');
  });
});

test('capture overlay while dragging', async ({ ext, site, page }) => {
  await ready(page, site.url('/capture.html'));
  const popup = await openPopup(ext, page);
  await popup.click('#capture-btn');
  await expect.poll(() => page.evaluate(() => !!document.querySelector('sleight-capture'))).toBe(true);
  await page.mouse.move(150, 150);
  await page.mouse.down();
  await page.mouse.move(330, 260, { steps: 5 });
  await page.screenshot({ path: path.join(OUT, 'capture-overlay.png') });
  await page.mouse.up();
});

test('panel opened above a field near the bottom', async ({ ext, site, page }) => {
  await fill(ext, site);
  await ready(page, site.url('/'));
  await page.evaluate(() => document.getElementById('form-input')!.scrollIntoView({ block: 'end' }));
  await page.click('#form-input');
  const f = await chooser(page);
  const field = (await page.locator('#form-input').boundingBox())!;
  const box = (await (await f.frameElement()).boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(field.y + 1);
  await shoot(page, f, 'above-field');
});
