// Raw pictures of the real extension for the README (docs/media). Not part of the
// test run: `npm run media` sets SLEIGHT_MEDIA and then composes the final images
// with scripts/make-media.mjs. Copied-file pictures need a headed run with xclip.
import fs from 'node:fs';
import path from 'node:path';
import type { Frame, Page } from '@playwright/test';
import type { Ext } from './harness.ts';
import type { Site } from './server.ts';
import { canCopyFiles, chooser, copyFiles, downloadAll, downloadTile, expect, FIXTURES, ready, setClipboardImage, stopCopying, test } from './lib.ts';

test.skip(!process.env.SLEIGHT_MEDIA, 'makes README pictures: run `npm run media`');
test.afterEach(stopCopying);

// Not under test-results/, which Playwright empties at the start of every run.
const OUT = process.env.SLEIGHT_MEDIA_DIR ?? path.join(process.cwd(), '.cache', 'media');
fs.mkdirSync(OUT, { recursive: true });

const SETTLE = `Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished)).then(() => 0)`;

/** Renders a small made-up picture (HTML) to PNG bytes, at the context's pixel density. */
async function picture(ext: Ext, width: number, height: number, html: string, transparent = false): Promise<Buffer> {
  const p = await ext.ctx.newPage();
  await p.setViewportSize({ width, height });
  await p.setContent(`<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}html,body{margin:0;height:100%;font:14px/1.4 Inter,system-ui,sans-serif}</style>${html}`);
  const buf = await p.screenshot({ omitBackground: transparent });
  await p.close();
  return buf;
}

/** A screenshot of a made-up sync app showing an error: what a user would snip and attach. */
const snip = (ext: Ext) => picture(ext, 800, 450, `
<div style="height:100%;background:#f4f6f9;display:grid;grid-template-columns:180px 1fr;color:#1a1d23">
  <aside style="background:#fff;border-right:1px solid #e2e6ec;padding:18px 14px">
    <div style="display:flex;gap:8px;align-items:center;font-weight:650;margin-bottom:18px"><span style="width:18px;height:18px;border-radius:5px;background:linear-gradient(135deg,#6366f1,#0ea5e9)"></span>Driftbox</div>
    ${['Home', 'Files', 'Shared', 'Activity', 'Settings'].map((s, i) => `<div style="padding:7px 10px;border-radius:7px;margin-bottom:2px;${i === 1 ? 'background:#eef2ff;color:#4338ca;font-weight:600' : 'color:#5d6470'}">${s}</div>`).join('')}
  </aside>
  <main style="padding:22px 26px">
    <div style="font-size:20px;font-weight:650;letter-spacing:-.01em;margin-bottom:14px">Files</div>
    <div style="display:flex;gap:10px;align-items:flex-start;background:#fef2f2;border:1px solid #fecaca;color:#991b1b;border-radius:10px;padding:12px 14px;margin-bottom:16px">
      <span style="flex:none;width:18px;height:18px;border-radius:50%;background:#dc2626;color:#fff;font-weight:700;font-size:12px;display:grid;place-items:center">!</span>
      <div><b>Sync stopped.</b> The server answered 502 Bad Gateway. Your changes are safe on this device.<div style="margin-top:8px"><span style="background:#dc2626;color:#fff;border-radius:6px;padding:4px 10px;font-weight:600;font-size:12px">Try again</span></div></div>
    </div>
    ${['Roadmap 2027.pdf', 'Brand guidelines.pdf', 'Team photos', 'Budget 2027.xlsx', 'Launch plan.docx'].map((n, i) => `
      <div style="display:flex;align-items:center;gap:12px;padding:9px 4px;border-bottom:1px solid #e7eaef">
        <span style="width:22px;height:22px;border-radius:5px;background:${['#fee2e2', '#e0e7ff', '#fef3c7', '#dcfce7', '#dbeafe'][i]}"></span>
        <span style="flex:1">${n}</span><span style="color:#8a909b;font-size:12px">${i < 2 ? 'Waiting to sync' : 'Synced'}</span>
      </div>`).join('')}
  </main>
</div>`);

/** A bar chart someone downloaded. */
const chart = (ext: Ext) => picture(ext, 360, 360, `
<div style="height:100%;background:#fff;padding:22px 24px;color:#1a1d23">
  <div style="font-weight:650;margin-bottom:2px">Revenue by quarter</div><div style="color:#8a909b;font-size:12px;margin-bottom:16px">2026, in thousands</div>
  <div style="display:flex;align-items:flex-end;gap:14px;height:240px;border-bottom:1px solid #e2e6ec">
    ${[46, 58, 52, 74, 69, 88].map((v, i) => `<div style="flex:1;height:${v * 2.6}px;border-radius:6px 6px 0 0;background:${i === 5 ? 'linear-gradient(#5a8dff,#5b3fea)' : '#dfe5f2'}"></div>`).join('')}
  </div>
</div>`);

/** A logo sketch on a transparent background. */
const logo = (ext: Ext) => picture(ext, 320, 320, `
<div style="height:100%;display:grid;place-items:center"><div style="width:180px;height:180px;border-radius:44px;background:conic-gradient(from 210deg,#f59e0b,#ef4444,#8b5cf6,#0ea5e9,#f59e0b);display:grid;place-items:center">
<div style="width:96px;height:96px;border-radius:50%;background:#fff;opacity:.92"></div></div></div>`, true);

async function fill(ext: Ext, site: Site) {
  site.put('Revenue chart.png', await chart(ext));
  site.put('Logo draft.png', await logo(ext));
  // Oldest first: the panel lists them newest first.
  return downloadAll(ext, site, [
    { name: 'Brand assets.zip', bytes: 52_000 }, { name: 'Meeting notes.txt', bytes: 900 }, 'Logo draft.png',
    { name: 'Budget 2027.xlsx', bytes: 18_000 }, { name: 'Demo recording.mp4', bytes: 240_000 }, 'Revenue chart.png',
    { name: 'Invoice 2026-11.pdf', from: 'cv.pdf' }, { name: 'Team offsite.jpg', from: 'landscape.jpg' },
  ]);
}

async function settle(page: Page, f: Frame) {
  await page.mouse.move(4, page.viewportSize()!.height - 4); // pointer off the panel
  await page.waitForTimeout(500); // previews drawn
  await f.evaluate(SETTLE);
  // Under Xvfb at 2x, a frame that just grew can keep its old picture: make it paint once more.
  await f.evaluate(() => new Promise((done) => {
    document.body.style.outline = '1px solid transparent';
    requestAnimationFrame(() => requestAnimationFrame(() => { document.body.style.outline = ''; requestAnimationFrame(() => done(0)); }));
  }));
}

/** Only the panel, on a transparent background, with room for its shadow. */
async function panelShot(page: Page, f: Frame, name: string) {
  await settle(page, f);
  await page.addStyleTag({ content: 'html,body{background:transparent!important}body{visibility:hidden!important}' });
  const box = (await (await f.frameElement()).boundingBox())!;
  const vw = page.viewportSize()!;
  const m = 48;
  const x = Math.max(0, box.x - m);
  const y = Math.max(0, box.y - m);
  const clip = { x, y, width: Math.min(vw.width - x, box.width + 2 * m), height: Math.min(vw.height - y, box.height + 2 * m) };
  await page.screenshot({ path: path.join(OUT, `${name}.png`), clip, omitBackground: true });
}

/** Adds a file field at the top of the page, as a site would. */
function addField(page: Page, id: string, attrs: { accept?: string; multiple?: boolean }) {
  return page.evaluate(([i, a]) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', id: i, multiple: !!a.multiple });
    if (a.accept) input.accept = a.accept;
    input.style.cssText = 'position:fixed;left:40px;top:24px';
    document.body.append(input);
  }, [id, attrs] as const);
}

// A made-up host (the reserved .example domain) instead of "localhost" in the panel's header.
const HOST = 'helpdesk.example';
const showcase = (site: Site) => `http://${HOST}:${site.port}/showcase.html`;

for (const scheme of ['light', 'dark'] as const) {
  test.describe(scheme, () => {
    test.use({ browserOpts: { colorScheme: scheme, viewport: { width: 1200, height: 800 }, deviceScaleFactor: 2, args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1`] } });

    test(`hero and panel pictures (${scheme})`, async ({ ext, site, page }) => {
      const shot = await snip(ext);
      await fill(ext, site);
      await ready(page, site.url('/showcase.html'));
      await setClipboardImage(ext, page, site, shot); // the clipboard is browser-wide; writing it needs a secure page
      await ready(page, showcase(site));

      // The hero: the whole page, the panel open beside "Add files".
      await page.click('#attach');
      let f = await chooser(page);
      await expect(f.locator('#clip-body button.tile')).toHaveCount(1);
      await settle(page, f);
      await page.screenshot({ path: path.join(OUT, `hero-${scheme}.png`) });

      // Pick several: two downloads selected next to the clipboard picture.
      await downloadTile(f, 'Team offsite.jpg').click({ modifiers: ['Control'] });
      await downloadTile(f, 'Invoice 2026-11.pdf').click({ modifiers: ['Control'] });
      await downloadTile(f, 'Revenue chart.png').click({ modifiers: ['Control'] });
      await panelShot(page, f, `select-${scheme}`);
      await page.keyboard.press('Escape');

      // Crop the snip before attaching it.
      await page.setViewportSize({ width: 1200, height: 1000 }); // room for the whole crop view
      await ready(page, showcase(site));
      await addField(page, 'photo', { accept: 'image/*' });
      await page.click('#photo');
      f = await chooser(page);
      await f.getByRole('button', { name: 'Crop clipboard image' }).click();
      await f.locator('#cw').fill('1200');
      await f.locator('#ch').fill('300');
      await f.locator('#cx').fill('360');
      await f.locator('#cy').fill('36');
      await f.locator('#crop-h').click(); // the fields keep their values; no caret in the picture
      await panelShot(page, f, `crop-${scheme}`);
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');

      // Only what fits: a PDF field lists PDFs; the menu turns Sleight off for a site.
      await page.setViewportSize({ width: 1200, height: 800 });
      await ready(page, showcase(site));
      await addField(page, 'pdf', { accept: '.pdf,application/pdf' });
      await page.click('#pdf');
      f = await chooser(page);
      await f.locator('#menu-btn').click();
      await expect(f.locator('#menu')).toBeVisible();
      await panelShot(page, f, `menu-${scheme}`);
    });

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
      const files = [put('Team offsite.jpg', 'landscape.jpg'), put('Signed contract.pdf', 'cv.pdf'), put('Q4 report.docx', 48_000), put('Budget 2027.xlsx', 21_000)];
      await ready(page, showcase(site));
      await copyFiles(files);
      await page.click('#attach');
      const f = await chooser(page);
      await expect(f.locator('#clip-count')).toHaveText('4');
      await panelShot(page, f, `copied-${scheme}`);
    });
  });
}
