// Screenshots of the real extension in Chromium, with generated files only.
// node bench/screens.mjs <output directory> [scene ...]
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { launchOptions } from './browser.mjs';
import { pdf, png } from './files.mjs';
import { app, binary, browser, drop, file, isPicker, open, openEmbedded, paste, settle, text } from '../tests/browser.lab.mjs';

const [target, ...wanted] = process.argv.slice(2);
const output = resolve(target || 'screens');
await mkdir(output, { recursive: true });
const day = 86400000;
const now = Date.UTC(2026, 11, 24, 9, 30);
const photo = (name, seed, age = 0, width = 1200, height = 900) =>
  binary(name, 'image/png', png(width, height, seed, 0), now - age * day);

const papers = [
  binary('Climate adaptation field report 2026 final v4.pdf', 'application/pdf', pdf(6, 'Field report'), now),
  binary('Climate adaptation field report 2026 final v3.pdf', 'application/pdf', pdf(5, 'Field report'), now - day),
  binary('ভ্রমণ পরিকল্পনা ও বাজেট ২০২৬ চূড়ান্ত সংস্করণ.pdf', 'application/pdf', pdf(2, 'Plan'), now - 2 * day),
  text('Interview notes.txt', 'Interview notes\n\nThe group met on Thursday to review the draft.\n'.repeat(12), now - 3 * day),
  binary('Budget summary.csv', 'text/csv', Buffer.from('item,amount\nTravel,420\nPrinting,65\n'), now - 4 * day),
  binary('Consent form signed.pdf', 'application/pdf', pdf(1, 'Consent form'), now - 9 * day),
  binary('Slides archive.zip', 'application/zip', Buffer.alloc(48000, 7), now - 12 * day),
];
const photos = ['Harbor morning', 'Old town wall', 'Market street', 'Ferry crossing', 'Hillside', 'Tide pools',
  'Workshop', 'Night train', 'Orchard', 'Bridge detail', 'Rooftops', 'Lighthouse']
  .map((name, i) => photo(name + '.png', i + 1, i, i % 3 ? 1200 : 900, i % 3 ? 900 : 1200));
const clips = Array.from({ length: 6 }, (_, i) => photo('Copied ' + (i + 1) + '.png', 40 + i, 0, 1000, 700));

// Fields that accept PDF and text files get no others, so no message appears.
const documents = async frame => {
  await drop(frame, ...papers.filter(paper => /\.(pdf|txt)$/.test(paper.name)));
  await file(frame, 'Consent').waitFor();
};
const gallery = async (frame, count = 3) => {
  await drop(frame, ...photos);
  await paste(frame, ...clips.slice(0, count));
  await file(frame, 'Harbor').waitFor();
};
const inspect = async (frame, name) => {
  await file(frame, name).focus();
  await frame.page().keyboard.press('Space');
  await frame.locator('#panel[data-pane]').waitFor();
};

// name: [field, browser options, steps]
const scenes = {
  'documents': ['#papers', {}, documents],
  'documents-selected': ['#papers', {}, async frame => {
    await documents(frame);
    await file(frame, 'v4').click();
    await file(frame, 'Interview').click();
  }],
  'documents-preview': ['#papers', {}, async frame => {
    await documents(frame);
    await file(frame, 'v4').click();
    await inspect(frame, 'v3');
    await frame.locator('#inspector canvas').waitFor();
  }],
  'images': ['#photos', {}, async frame => gallery(frame)],
  'images-many-clips': ['#photos', {}, async frame => {
    await gallery(frame, 6);
    await file(frame, 'Copied 1').click();
    await file(frame, 'Harbor').click();
    await file(frame, 'Market').click();
  }],
  'images-one-clip': ['#photo', {}, async frame => gallery(frame, 1)],
  'images-preview': ['#photos', {}, async frame => {
    await gallery(frame);
    await file(frame, 'Old town').click();
    await inspect(frame, 'Harbor');
    await frame.locator('#inspector img[alt]').waitFor();
  }],
  'empty': ['#papers', {}, async () => {}],
  'no-match': ['#papers', {}, async frame => {
    await documents(frame);
    await frame.locator('#query').fill('zzz');
  }],
  'more': ['#photos', {}, async frame => {
    await gallery(frame);
    await frame.locator('#more').click();
    await frame.locator('dialog[open]').waitFor();
  }],
  'review-order': ['#papers', {}, async frame => {
    await documents(frame);
    for (const name of ['v4', 'v3', 'Interview']) await file(frame, name).click();
    await frame.locator('#review').click();
    await frame.locator('dialog[open]').waitFor();
  }],
  'prepare': ['#photos', {}, async frame => {
    await gallery(frame);
    await file(frame, 'Harbor').click();
    await file(frame, 'Market').click();
    await frame.locator('#prepare').click();
    await frame.locator('dialog.prepare').waitFor();
  }],
  'editor': ['#photos', {}, async frame => {
    await gallery(frame);
    await file(frame, 'Harbor').click({ button: 'right' });
    await frame.getByRole('button', { name: 'Edit, resize or convert' }).click();
    await frame.locator('dialog canvas').first().waitFor();
  }],
  'quick-look': ['#papers', {}, async frame => {
    await documents(frame);
    await inspect(frame, 'v4');
    await frame.locator('#inspector').getByRole('button', { name: /full/i }).click();
    await frame.locator('dialog.preview-dialog canvas').waitFor();
  }],
  'oversized': ['#limited', {}, async frame => {
    await drop(frame, ...photos.slice(0, 5));
    await file(frame, 'Harbor').click();
    await frame.locator('#attach').click();
    await frame.locator('dialog[open]').waitFor();
  }],
  'unavailable': ['#multi', {}, async frame => {
    await drop(frame, binary('Damaged scan.pdf', 'application/pdf', Buffer.from('%PDF-1.4 broken')), ...papers);
    await inspect(frame, 'Damaged');
    await frame.waitForTimeout(400);
  }],
  'foreign': ['#single', { outer: true }, async frame => {
    await documents(frame);
    await file(frame, 'Consent').click();
  }],
  'laptop-preview': ['#papers', { viewport: { width: 900, height: 620 } }, async frame => {
    await documents(frame);
    await inspect(frame, 'v4');
    await frame.locator('#inspector canvas').waitFor();
  }],
  'narrow': ['#photos', { viewport: { width: 420, height: 700 } }, async frame => {
    await gallery(frame, 4);
    await file(frame, 'Old town').click();
  }],
  'narrow-list': ['#papers', { viewport: { width: 420, height: 640 } }, async frame => {
    await documents(frame);
    await file(frame, 'v4').click();
  }],
  'narrow-preview': ['#papers', { viewport: { width: 420, height: 640 } }, async frame => {
    await documents(frame);
    await inspect(frame, 'v4');
    await frame.locator('#inspector canvas').waitFor();
  }],
  'tiny': ['#single', { viewport: { width: 340, height: 300 } }, documents],
  // Browser zoom of 125 to 200 percent gives the page fewer CSS pixels.
  'zoom-125': ['#papers', { viewport: { width: 1024, height: 640 } }, async frame => {
    await documents(frame);
    await inspect(frame, 'v4');
    await frame.locator('#inspector canvas').waitFor();
  }],
  'zoom-200': ['#photos', { viewport: { width: 640, height: 400 } }, async frame => {
    await gallery(frame, 3);
    await file(frame, 'Copied 1').click();
  }],
  'forced-colors': ['#photos', { forcedColors: 'active' }, async frame => {
    await gallery(frame);
    await file(frame, 'Old town').click();
    await inspect(frame, 'Harbor');
  }],
};

const scale = Number(process.env.SCALE || 1);
// Playwright's emulated density gives embedded frames the wrong size in this
// Chromium. The browser's own setting behaves like a real display.
const dense = ({ viewport = { width: 1280, height: 800 }, ...options }, use) => {
  const { args } = launchOptions(app);
  return browser({ ...options, viewport: null, deviceScaleFactor: undefined,
    ignoreDefaultArgs: ['--disable-extensions', '--hide-scrollbars'],
    args: [...args, '--force-device-scale-factor=' + scale, '--window-size=1280,887'] }, async lab => {
    const cdp = await lab.context.newCDPSession(lab.page);
    await cdp.send('Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor: 0, mobile: false });
    return use(lab);
  });
};
const pages = {
  // The real toolbar popup. Its background page refuses a copy opened in a tab,
  // and Playwright does not list popups, so DevTools takes the picture.
  async popup({ context, page, worker }) {
    const cdp = await context.newCDPSession(page);
    await worker.evaluate(() => chrome.action.openPopup());
    await page.waitForTimeout(500);
    const { targetInfos } = await cdp.send('Target.getTargets');
    const { targetId } = targetInfos.find(({ url }) => url.endsWith('/popup.html'));
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: false });
    const ask = (method, params) => new Promise(done => {
      cdp.once('Target.receivedMessageFromTarget', ({ message }) => done(JSON.parse(message).result));
      cdp.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id: 1, method, params }) });
    });
    const { cssContentSize: { width, height } } = await ask('Page.getLayoutMetrics', {});
    return Buffer.from((await ask('Page.captureScreenshot', { clip: { x: 0, y: 0, width, height, scale } })).data, 'base64');
  },
  async settings({ context, id }) {
    const page = await context.newPage();
    await page.goto('chrome-extension://' + id + '/settings.html');
    await page.waitForTimeout(400);
    return page.screenshot();
  },
};
const own = (name, theme) => browser(
  { viewport: { width: 900, height: 1500 }, deviceScaleFactor: scale, colorScheme: theme, prefs: { theme } },
  async lab => writeFile(join(output, name + '-' + theme + '.png'), await pages[name](lab)));

const themes = (process.env.THEMES || 'dark,light').split(',');
const list = wanted.length ? wanted : [...Object.keys(scenes), ...Object.keys(pages)];
for (const theme of themes) {
  for (const name of list) {
    try {
      if (pages[name]) {
        await own(name, theme);
        console.log('saved', name, theme);
        continue;
      }
      const [field, { outer, ...options }, steps] = scenes[name];
      await dense({ ...options, colorScheme: theme, prefs: { theme } },
        async ({ page }) => {
          const frame = await (outer ? openEmbedded : open)(page, field);
          await steps(frame);
          await settle(frame);
          // Messages clear themselves. Let them go before the picture is taken.
          await frame.locator('#status:empty').waitFor({ state: 'attached' });
          await frame.waitForTimeout(300);
          const path = join(output, name + '-' + theme + '.png');
          if (options.viewport) await page.screenshot({ path });
          else {
            const area = await (await page.frames().find(isPicker).frameElement()).boundingBox();
            await page.screenshot({ path, clip: { x: Math.max(0, area.x - 24), y: Math.max(0, area.y - 24),
              width: Math.min(1280 - Math.max(0, area.x - 24), area.width + 48),
              height: Math.min(800 - Math.max(0, area.y - 24), area.height + 48) } });
          }
        });
      console.log('saved', name, theme);
    } catch (error) {
      console.log('failed', name, theme, error.message.split('\n')[0]);
    }
  }
}
