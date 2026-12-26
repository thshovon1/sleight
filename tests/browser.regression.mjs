// Real-browser regressions for 4.0 behaviour. Run from a directory where
// Playwright resolves: node tests/browser.regression.mjs [group ...]
// SLEIGHT_APP selects another unpacked build. HEADED=1 shows the window.
import assert from 'node:assert/strict';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lockedPdf, pdf, png } from '../bench/files.mjs';
import { webm } from '../bench/fixtures.mjs';
import {
  app, binary, box, browser, dismiss, drop, embedded, file, gone, holdDigests, isPicker, open, openEmbedded, paste, received,
  selected, settle, site, suite, text,
} from './browser.lab.mjs';

const image = (name, seed, size = 24) => binary(name, 'image/png', png(size, size, seed));
const many = count => Array.from({ length: count }, (_, i) =>
  text('sample-' + i + '.txt', 'item ' + i, 1700000000000 - i * 1000));
const button = (frame, name) => frame.locator('#inspector').getByRole('button', { name });
const pane = frame => frame.locator('#panel').getAttribute('data-pane');
// Well inside the 500 ms fallback, so a layout that waits for it fails here.
const closed = frame => frame.locator('#panel:not([data-pane])').waitFor({ timeout: 300 });
const log = page => page.locator('#log').textContent();
const inspected = frame => frame.locator('#inspector bdi').first().textContent();

// Copies a picture in a second tab. Headless Chromium keeps its own clipboard,
// so the clipboard of the machine that runs the suite is never involved.
async function copier(context) {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(site).origin });
  const other = await context.newPage();
  await other.goto(site);
  return async seed => {
    await other.bringToFront();
    await other.evaluate(async body => {
      const blob = new Blob([Uint8Array.from(atob(body), c => c.charCodeAt(0))], { type: 'image/png' });
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    }, png(64, 48, seed).toString('base64'));
  };
}

async function clipboard(pass) {
  // The browser reads copied documents through a synthetic paste. Answer it
  // with the same file each time, as an unchanged clipboard would.
  await browser({ prefs: { showClipboard: true } }, async ({ page, worker }) => {
    const frame = await open(page, '#multi', { settled: false });
    const report = pdf(2, 'Report');
    await frame.evaluate(body => {
      const bytes = Uint8Array.from(atob(body), char => char.charCodeAt(0));
      window.reads = 0;
      document.execCommand = () => {
        window.reads++;
        const data = new DataTransfer();
        data.items.add(new File([bytes], 'report.pdf', { type: 'application/pdf', lastModified: 1700000000000 }));
        document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, cancelable: true, bubbles: true }));
        return true;
      };
    }, report.toString('base64'));
    const refocus = async () => {
      const before = await frame.evaluate(() => { window.dispatchEvent(new Event('focus')); return window.reads; });
      await frame.waitForFunction(before => window.reads > before, before);
      await settle(frame);
    };
    await refocus();
    await frame.locator('#quick .quick-choose').first().press('Space');
    await frame.locator('#inspector canvas').waitFor();
    await refocus();
    const act = frame.locator('.inspector-action');
    assert.equal(await act.isDisabled(), false, 'the previewed document was given up');
    await act.click();
    await gone(page, frame, () => frame.locator('#attach').click());
    assert.deepEqual(await page.locator('#multi').evaluate(input => [...input.files].map(({ name, size }) => [name, size])), [['report.pdf', report.length]]);

    const next = await open(page, '#multi', { settled: false });
    await paste(next, binary('own.pdf', 'application/pdf', report));
    await next.locator('#quick .quick-choose').first().press('Space');
    await next.locator('#inspector canvas').waitFor();
    await worker.evaluate(() => chrome.storage.local.set({ showClipboard: false }));
    await closed(next);
    pass('a previewed document survives new clipboard reads, but not turning the clipboard off');
    await dismiss(page, next);
  });

  await browser({ prefs: { autoClips: true } }, async ({ page }) => {
    const picture = image('one.png', 1, 200);
    let frame = await open(page, '#photos');
    await paste(frame, picture);
    await frame.waitForTimeout(500);
    await dismiss(page, frame);
    const strip = () => frame.locator('#quick .quick-choose');
    const both = async () => {
      frame = await open(page, '#photos', { settled: false });
      await strip().first().click();
      const release = await holdDigests(frame);
      await paste(frame, picture);
      await frame.waitForFunction(() => document.querySelectorAll('#quick .quick-choose').length === 2);
      await strip().first().click();
      await release();
      await frame.waitForTimeout(300);
      assert.equal(await frame.locator('#count').textContent(), '2 selected');
    };
    await both();
    await frame.locator('#prepare').click();
    const dialog = frame.locator('dialog.prepare');
    await dialog.getByLabel('New name').fill('Trip');
    await frame.getByRole('button', { name: 'Preview changes', exact: true }).click();
    await frame.getByRole('button', { name: 'Use copies', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    await frame.locator('#attach').click();
    const anyway = frame.getByRole('button', { name: 'Attach all anyway', exact: true });
    await gone(page, frame, () => anyway.click());
    assert.deepEqual(await page.locator('#photos').evaluate(input => [...input.files].map(({ name }) => name)), ['Trip-01.png', 'Trip-02.png']);

    await both();
    await strip().last().click();
    assert.equal(await frame.locator('#count').textContent(), '1 selected');
    await strip().last().click();
    await frame.locator('#tray').waitFor({ state: 'hidden' });
    pass('a saved picture chosen together with its pasted original can be prepared and undone separately');
    await dismiss(page, frame);
  });

  await browser({}, async ({ page }) => {
    let frame = await open(page, '#photos');
    const release = await holdDigests(frame);
    const batch = Array.from({ length: 8 }, (_, i) => image('shot-' + i + '.png', i, 20 + i));
    await paste(frame, ...batch);
    await file(frame, 'shot-0.png').click();
    await file(frame, 'shot-3.png').click();
    assert.equal(await selected(frame), 2);
    assert.ok(await frame.evaluate(() => window.digests) > 0, 'no digest was pending, so the gate proves nothing');
    await gone(page, frame, () => frame.locator('#attach').click());
    const bytes = await page.locator('#photos').evaluate(input =>
      Promise.all([...input.files].map(async item => [item.name, btoa(String.fromCharCode(...await item.bytes()))])));
    assert.deepEqual(bytes, [['shot-0.png', batch[0].body], ['shot-3.png', batch[3].body]]);
    assert.equal(await log(page), 'photos input\nphotos change\n');
    await release().catch(() => {});
    pass('files attach with exact bytes while every digest is blocked');

    await page.reload();
    frame = await open(page, '#photos');
    const free = await holdDigests(frame);
    await paste(frame, image('one.png', 1), image('two.png', 2), image('three.png', 3));
    await file(frame, 'two.png').click();
    await file(frame, 'two.png').focus();
    const before = await frame.locator('#quick .quick-choose').evaluateAll(tiles => {
      window.tiles = tiles;
      return tiles.map(tile => tile.dataset.item);
    });
    await free();
    await frame.waitForTimeout(150);
    assert.deepEqual(await frame.locator('#quick .quick-choose').evaluateAll(tiles => tiles.map(tile => tile.dataset.item)), before);
    assert.ok(await frame.evaluate(() => window.tiles.every(tile => tile.isConnected)), 'verification rebuilt a tile');
    assert.equal(await frame.evaluate(() => document.activeElement.title.includes('two.png')), true);
    assert.equal(await selected(frame), 1);
    pass('verification keeps tiles, focus, order and selection');

    // Equal name, size and time with different bytes must never be merged.
    await paste(frame, text('same.png', 'aaaa'), text('same.png', 'bbbb'));
    await dismiss(page, frame);
    frame = await open(page, '#multi');
    await paste(frame, text('same.txt', 'aaaa'), text('same.txt', 'bbbb'));
    const twins = frame.locator('#quick .quick-choose[title*="same.txt"], #files .pick[title*="same.txt"]');
    await twins.nth(1).waitFor();
    await twins.nth(0).click();
    await twins.nth(1).click();
    await gone(page, frame, () => frame.locator('#attach').click());
    assert.deepEqual((await received(page, '#multi')).map(([, body]) => body).sort(), ['aaaa', 'bbbb']);
    pass('files with identical metadata stay separate');
  });

  await browser({ prefs: { showClipboard: true } }, async ({ page, context }) => {
    const copy = await copier(context);
    await copy(5);
    await page.bringToFront();
    const frame = await open(page, '#photos', { settled: false });
    const tiles = frame.locator('#quick .quick-choose');
    await tiles.first().waitFor();
    await tiles.first().click();
    const chosen = await tiles.first().getAttribute('data-item');
    for (let i = 0; i < 3; i++) {
      await frame.evaluate(() => window.dispatchEvent(new Event('focus')));
      await frame.waitForTimeout(220);
      assert.equal(await tiles.count(), 1, 'an automatic re-read duplicated the image');
    }
    assert.equal(await tiles.first().getAttribute('data-item'), chosen);
    assert.equal(await tiles.first().getAttribute('aria-pressed'), 'true');
    pass('automatic re-reads of one copied image keep a single selected tile');
    await dismiss(page, frame);
  });
}

async function geometry(pass) {
  await browser({ viewport: { width: 700, height: 640 } }, async ({ page }) => {
    const frame = await open(page, '#multi');
    await drop(frame, ...many(3));
    const covered = async () => {
      await file(frame, 'sample-0.txt').press('Space');
      await frame.locator('#panel[data-pane=single]').waitFor();
    };
    const actions = {
      'a tab': () => frame.locator('[data-source=folder]').click(),
      'the type filter': () => frame.locator('#kind').selectOption('text'),
      'the grid button': () => frame.locator('#grid').click(),
      'a dropped file': () => drop(frame, text('dropped.txt', 'new')),
    };
    for (const [name, act] of Object.entries(actions)) {
      await covered();
      await act();
      await closed(frame).catch(() => assert.fail(name + ' changed results that stayed covered'));
      await frame.locator('[data-source=recent]').click();
      await file(frame, 'sample-0.txt').waitFor();
    }
    await covered();
    await frame.locator('#inspector').getByRole('button', { name: /Back/ }).focus();
    await page.setViewportSize({ width: 1280, height: 800 });
    await frame.locator('#panel[data-pane=split]').waitFor();
    assert.equal(await frame.evaluate(() => document.activeElement.title.split(',')[0].startsWith('sample-0.txt')), true, 'focus was lost while widening');
    pass('in a narrow window every change to the results uncovers them, and widening keeps the focus');
    await dismiss(page, frame);
  });

  await browser({}, async ({ page }) => {
    for (const trigger of ['#multi', '#tl', '#tr', '#bl', '#br']) {
      const frame = await open(page, trigger);
      const start = await box(page, frame);
      assert.ok(start.width === 698 && start.height >= 540 && start.height <= 620, JSON.stringify(start));
      await paste(frame, image('a.png', 1));
      await paste(frame, image('b.png', 2), image('c.png', 3));
      await drop(frame, ...many(30));
      await file(frame, 'sample-0.txt').waitFor();
      assert.deepEqual(await box(page, frame), start, trigger + ' moved for late files');
      await file(frame, 'sample-0.txt').click();
      assert.deepEqual(await box(page, frame), start, trigger + ' moved for a selection');
      await file(frame, 'sample-1.txt').press('Space');
      await frame.locator('#panel[data-pane=split]').waitFor();
      const wide = await box(page, frame);
      assert.ok(wide.width >= 920 && wide.width <= 960, 'pane width ' + wide.width);
      assert.ok(wide.x >= 0 && wide.y >= 0 && wide.x + wide.width <= 1280 && wide.y + wide.height <= 800, JSON.stringify(wide));
      assert.equal(wide.y, start.y);
      const [list, view] = await Promise.all(['#scroll', '#inspector'].map(id => frame.locator(id).boundingBox()));
      assert.ok(list.width >= 480, 'list ' + list.width);
      assert.ok(view.width >= 310 && view.width <= 360, 'preview ' + view.width);
      await frame.locator('#query').focus();
      await file(frame, 'sample-1.txt').press('Space');
      await frame.locator('#panel:not([data-pane])').waitFor();
      assert.deepEqual(await box(page, frame), start, trigger + ' did not return to its place');
      await dismiss(page, frame);
    }
    pass('late files never move the panel, and the pane opens and closes in place from every corner');
  });

  await browser({ viewport: { width: 760, height: 620 } }, async ({ page }) => {
    const frame = await open(page, '#multi');
    await drop(frame, ...many(6));
    const start = await box(page, frame);
    await file(frame, 'sample-2.txt').press('Space');
    await frame.locator('#panel[data-pane=single]').waitFor();
    assert.deepEqual(await box(page, frame), start);
    assert.equal(await frame.locator('#scroll').evaluate(node => node.inert), true);
    assert.equal(await frame.evaluate(() => document.getElementById('inspector').contains(document.activeElement)), true);
    await frame.locator('#inspector').press('Escape');
    await frame.locator('#panel:not([data-pane])').waitFor();
    assert.match(await frame.evaluate(() => document.activeElement.title), /^sample-2\.txt/);
    await dismiss(page, frame);
    await page.setViewportSize({ width: 340, height: 300 });
    const small = await open(page, page.locator('#single'));
    for (const control of ['#query', '#close', '#browse']) {
      const area = await small.locator(control).boundingBox();
      assert.ok(area && area.width > 0 && area.y >= 0, control + ' is out of reach at 340 by 300');
    }
    assert.equal(await small.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await dismiss(page, small);
    pass('a narrow window previews in place, and 340 by 300 keeps every way out');
  });

  // The buttons that appear on hover may never cover the middle of a tile.
  for (const [width, height] of [[1280, 800], [640, 400], [420, 640], [340, 300]]) {
    await browser({ viewport: { width, height } }, async ({ page }) => {
      const frame = await open(page, '#photos');
      await paste(frame, ...Array.from({ length: 6 }, (_, i) => image('clip-' + i + '.png', i)));
      await drop(frame, ...Array.from({ length: 12 }, (_, i) => image('photo-' + i + '.png', i + 20)));
      const outer = await box(page, frame);
      for (const name of ['clip-0.png', 'clip-1.png', 'photo-0.png', 'photo-1.png']) {
        const tile = file(frame, name);
        await tile.scrollIntoViewIfNeeded();
        const area = await tile.boundingBox();
        const [x, y] = [area.x + area.width / 2, area.y + area.height / 2];
        await page.mouse.move(x, y);
        await frame.waitForTimeout(160);
        assert.ok(await tile.evaluate((node, [x, y]) => node.contains(document.elementFromPoint(x, y)), [x - outer.x, y - outer.y]),
          name + ' is covered at ' + width + ' by ' + height);
      }
      await file(frame, 'photo-0.png').press('Space');
      await frame.locator('#panel[data-pane]').waitFor();
      await drop(frame, image('more.png', 40));
      const covered = await frame.evaluate(() => {
        const toast = document.getElementById('status').getBoundingClientRect();
        if (!toast.width) return ['no message was shown'];
        return [...document.querySelectorAll('#inspector button, .header button, .tools button, .dock button, #query')].filter(node => {
          const area = node.getBoundingClientRect();
          return node.checkVisibility() && area.left < toast.right && area.right > toast.left && area.top < toast.bottom && area.bottom > toast.top;
        }).map(node => node.title || node.id);
      });
      assert.deepEqual(covered, [], 'the message covers a control at ' + width + ' by ' + height);
    });
  }
  pass('hover buttons and messages never cover what they belong to');
}

async function stability(pass) {
  await browser({}, async ({ page }) => {
    const frame = await open(page, '#photos');
    await drop(frame, ...Array.from({ length: 60 }, (_, i) => image('photo-' + i + '.png', i)));
    const target = file(frame, 'photo-2.png');
    await target.waitFor();
    const area = await target.boundingBox();
    const outer = await box(page, frame);
    // boundingBox() is already relative to the page.
    await page.mouse.move(area.x + area.width / 2, area.y + 40);
    await page.mouse.down();
    await paste(frame, image('late.png', 90), image('later.png', 91));
    await frame.waitForTimeout(120);
    await page.mouse.up();
    await frame.locator('#files .pick[aria-pressed=true]').waitFor();
    assert.match(await frame.locator('#files .pick[aria-pressed=true]').getAttribute('title'), /^photo-2\.png/);
    assert.equal(await selected(frame), 1);
    assert.deepEqual(await box(page, frame), outer);

    await page.mouse.wheel(0, 900);
    await frame.waitForTimeout(200);
    const under = () => frame.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('.pick')?.title,
      [area.x + area.width / 2 - outer.x, area.y + 40 - outer.y]);
    const aimed = await under();
    assert.ok(aimed && !aimed.startsWith('photo-2.'), 'the list did not scroll');
    await page.mouse.down();
    await paste(frame, image('last.png', 92));
    await frame.waitForTimeout(120);
    assert.equal(await under(), aimed, 'a paste moved the list during a press');
    await page.mouse.up();
    await frame.waitForTimeout(120);
    assert.equal(await selected(frame), 1, 'the paste brings the start of the list back');
    assert.equal(await frame.locator('#count').textContent(), '2 selected');
    pass('a file arriving between press and release never changes what the click chooses');

    await dismiss(page, frame);
  });

  await browser({ prefs: { showClipboard: true } }, async ({ page, context }) => {
    const copy = await copier(context);
    await copy(1);
    await page.bringToFront();
    const frame = await open(page, '#photos', { settled: false });
    await frame.locator('#quick .quick-choose').first().waitFor();
    await drop(frame, ...Array.from({ length: 60 }, (_, i) => image('photo-' + i + '.png', i)));
    await file(frame, 'photo-2.png').waitFor();
    const area = await file(frame, 'photo-2.png').boundingBox();
    await page.mouse.move(area.x + 30, area.y + 30);
    await page.mouse.wheel(0, 700);
    await frame.waitForTimeout(200);
    const place = () => frame.evaluate(() => {
      const root = document.getElementById('scroll').getBoundingClientRect();
      const tile = [...document.querySelectorAll('#files .pick')].find(node => node.getBoundingClientRect().top >= root.top);
      return [tile.dataset.item, Math.round(tile.getBoundingClientRect().top)];
    });
    const before = await place();
    // Copy in another tab and come back, as a person would.
    await copy(2);
    await page.bringToFront();
    await frame.locator('#fresh').waitFor();
    await settle(frame);
    assert.deepEqual(await place(), before, 'a new clip moved the visible rows');
    await frame.locator('#fresh').click();
    await settle(frame);
    assert.equal(await frame.locator('#scroll').evaluate(node => node.scrollTop), 0);
    assert.equal(await frame.locator('#fresh').isVisible(), false);
    assert.equal(await frame.locator('#quick .quick-choose').count(), 2);
    pass('an image copied elsewhere keeps the visible rows still and offers a way to reach it');
    await dismiss(page, frame);
  });

  await browser({ prefs: { showClipboard: true } }, async ({ page, context }) => {
    const frame = await open(page, '#photo', { settled: false });
    await drop(frame, image('left.png', 7), image('right.png', 8));
    const area = await file(frame, 'right.png').boundingBox();
    await page.mouse.move(area.x + 20, area.y + 20);
    await page.mouse.move(area.x + 30, area.y + 30);
    const copy = await copier(context);
    await copy(3);
    await page.bringToFront();
    await frame.locator('#quick .quick-choose').first().waitFor({ state: 'attached' });
    await settle(frame);
    const after = await file(frame, 'right.png').boundingBox();
    assert.deepEqual([after.x, after.y], [area.x, area.y], 'the hovered file moved in a short list');
    await gone(page, frame, () => page.mouse.click(area.x + 30, area.y + 30));
    assert.equal(await page.locator('#photo').evaluate(input => input.files[0].name), 'right.png');
    pass('a clip arriving above a short list never moves the file under the pointer');
  });
}

async function keyboard(pass) {
  await browser({}, async ({ page }) => {
    const frame = await open(page, '#multi');
    await drop(frame, ...many(5));
    await frame.locator('#query').fill('sample');
    await file(frame, 'sample-1.txt').focus();
    await Promise.all([page.keyboard.press('Space'), page.keyboard.press('Escape')]);
    await frame.waitForTimeout(400);
    assert.equal(await pane(frame), null, 'the preview opened after Escape');
    assert.equal(await frame.locator('#query').inputValue(), 'sample', 'Escape cleared the search instead');
    await page.keyboard.press('Space');
    await frame.locator('#panel[data-pane]').waitFor();
    pass('Escape stops a preview that is still loading, and nothing else');
    await dismiss(page, frame);
  });

  await browser({}, async ({ page }) => {
    const frame = await open(page, '#multi');
    await drop(frame, ...many(400));
    await frame.locator('#query').fill('sample');
    await frame.locator('#query').press('ArrowDown');
    const active = () => frame.evaluate(() => document.activeElement.title);
    assert.match(await active(), /^sample-0\.txt/);
    await page.keyboard.press('Space');
    await frame.locator('#panel[data-pane]').waitFor();
    assert.equal(await inspected(frame), 'sample-0.txt');
    for (let i = 1; i <= 30; i++) await page.keyboard.press('ArrowRight');
    assert.match(await active(), /^sample-30\.txt/);
    await frame.locator('#inspector pre').filter({ hasText: /^item 30$/ }).waitFor();
    assert.equal(await inspected(frame), 'sample-30.txt');
    await page.keyboard.press('End');
    await frame.locator('#inspector pre').filter({ hasText: /^item 399$/ }).waitFor();
    await page.keyboard.press('Home');
    await frame.locator('#inspector pre').filter({ hasText: /^item 0$/ }).waitFor();
    assert.equal(await selected(frame), 0, 'moving through files selected one');
    assert.equal(await frame.locator('#query').inputValue(), 'sample');
    pass('arrows, Home and End move the preview through 400 files without selecting');

    await page.keyboard.press('Enter');
    assert.equal(await selected(frame), 1);
    await button(frame, /Remove from selection/).click();
    assert.equal(await selected(frame), 0);
    await button(frame, /Add to selection/).click();
    assert.equal(await selected(frame), 1);
    assert.equal(await page.locator('#multi').evaluate(input => input.files.length), 0);
    pass('Enter and the pane button edit one selection and never attach');

    await frame.locator('#files .pick').first().focus();
    // Holding the key repeats keydown. One press may take only one step.
    await page.keyboard.down('Escape');
    await page.keyboard.down('Escape');
    await page.keyboard.up('Escape');
    await closed(frame);
    assert.equal(await frame.locator('#query').inputValue(), 'sample');
    await page.keyboard.press('Escape');
    assert.equal(await frame.locator('#query').inputValue(), '');
    assert.equal(await selected(frame), 1);
    await gone(page, frame, () => page.keyboard.press('Escape'));
    assert.equal(await log(page), 'multi cancel\n');
    pass('each Escape closes one level: preview, filters, picker');
  });
}

async function preview(pass) {
  await browser({}, async ({ page }) => {
    const frame = await open(page, '#multi');
    await drop(frame, binary('report.pdf', 'application/pdf', pdf(3, 'Report'), 1700000009000),
      ...['b', 'c'].map((name, i) => text(name + '.txt', name, 1700000008000 - i)), ...many(40));
    const eye = async name => {
      const tile = frame.locator('.entry', { hasText: name });
      await tile.hover();
      await tile.locator('.actions .icon-btn').first().click();
    };
    for (const name of ['report.pdf', 'b.txt', 'c.txt']) {
      await eye(name);
      await frame.waitForFunction(name => document.querySelector('#inspector bdi')?.textContent === name, name);
      await settle(frame);
      assert.equal(await pane(frame), 'split', 'the eye on ' + name + ' closed the pane');
    }
    await eye('c.txt');
    await closed(frame);
    pass('the eye on another file shows that file, and on the same file closes the pane');

    const view = frame.locator('#inspector');
    const offset = () => frame.evaluate(() => document.getElementById('scroll').scrollTop);
    await file(frame, 'report.pdf').press('Space');
    await view.getByText('Page 1 / 3').waitFor();
    await page.keyboard.press('PageDown');
    await view.getByText('Page 2 / 3').waitFor();
    await page.keyboard.press('+');
    await view.getByText('1.5×').waitFor();
    await page.keyboard.press('0');
    await view.getByText('Fit', { exact: true }).waitFor();
    assert.equal(await offset(), 0, 'turning a page scrolled the list');
    await frame.locator('#query').focus();
    await page.keyboard.type('+0-');
    assert.equal(await frame.locator('#query').inputValue(), '+0-');
    assert.equal(await view.getByText('Fit', { exact: true }).count(), 1);
    await frame.locator('#query').fill('');
    await page.keyboard.press('Escape');
    await closed(frame);
    await file(frame, 'report.pdf').press('PageDown');
    await frame.waitForFunction(() => document.getElementById('scroll').scrollTop > 0);
    pass('page and zoom keys work from the file list while a PDF is previewed');
    await dismiss(page, frame);
  });

  await browser({}, async ({ page }) => {
    const frame = await open(page, '#multi');
    const broken = binary('broken.pdf', 'application/pdf', Buffer.from('%PDF-1.4 not really'));
    await drop(frame, binary('report.pdf', 'application/pdf', pdf(3, 'Report'), 1700000005000),
      binary('photo.png', 'image/png', png(640, 480, 3), 1700000004000), broken,
      text('ভ্রমণের নোট ও পরিকল্পনা.txt', 'বাংলা লেখা', 1699999990000),
      binary('archive.zip', 'application/zip', Buffer.from('PK'), 1699999980000));
    await file(frame, 'report.pdf').press('Space');
    const view = frame.locator('#inspector');
    await view.getByText('Page 1 / 3').waitFor();
    const ink = () => view.locator('canvas').evaluate(canvas => {
      const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      let dark = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] < 120 && data[i + 3] > 200) dark++;
      return dark;
    });
    assert.ok(await ink() > 500, 'the PDF page is blank');
    await view.getByRole('button', { name: /Next page/ }).click();
    await view.getByText('Page 2 / 3').waitFor();
    await file(frame, 'photo.png').focus();
    await view.locator('img[alt="photo.png"]').waitFor();
    assert.equal(await view.locator('canvas').count(), 0);
    await file(frame, 'broken.pdf').focus();
    await view.getByText('This PDF is damaged and cannot be shown.').waitFor();
    await file(frame, 'নোট').focus();
    await view.locator('pre').filter({ hasText: 'বাংলা লেখা' }).waitFor();
    await file(frame, 'archive.zip').focus();
    await view.getByText(/unavailable for this file type/).waitFor();
    pass('PDF pages, images, Bangla text, broken and unsupported files');

    await file(frame, 'photo.png').focus();
    await view.locator('img[alt="photo.png"]').waitFor();
    await view.getByRole('button', { name: /full/i }).click();
    const dialog = frame.locator('dialog.preview-dialog');
    await dialog.locator('img[alt="photo.png"]').waitFor();
    await dialog.locator('.preview-stage').press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await pane(frame), 'split', 'closing the full preview also closed the pane');
    await view.getByRole('button', { name: /Close preview/ }).click();
    await closed(frame);
    await dismiss(page, frame);
    pass('full preview opens over the pane and returns to it');
  });

  await browser({}, async ({ page }) => {
    const frame = await open(page, '#multi');
    await drop(frame, ...Array.from({ length: 100 }, (_, i) => i % 5 === 0 ?
      binary('n-' + i + '.pdf', 'application/pdf', pdf(2, 'Paper ' + i), 1700000000000 - i) :
      i % 5 === 1 ? binary('n-' + i + '.png', 'image/png', png(800, 600, i), 1700000000000 - i) :
        i % 5 === 2 ? binary('n-' + i + '.pdf', 'application/pdf', Buffer.from('bad'), 1700000000000 - i) :
          text('n-' + i + '.txt', 'body ' + i, 1700000000000 - i)));
    await file(frame, 'n-0.pdf').press('Space');
    await frame.evaluate(() => {
      window.stale = 0;
      new MutationObserver(() => {
        const shown = document.querySelector('#inspector pre')?.textContent;
        const name = document.querySelector('#inspector bdi')?.textContent;
        if (shown && name && !name.startsWith('n-' + shown.replace('body ', '') + '.')) window.stale++;
      }).observe(document.getElementById('inspector'), { subtree: true, childList: true });
    });
    for (let i = 0; i < 99; i++) await page.keyboard.press('ArrowRight');
    await frame.locator('#inspector pre').filter({ hasText: /^body 99$/ }).waitFor();
    assert.equal(await inspected(frame), 'n-99.txt');
    assert.equal(await frame.evaluate(() => window.stale), 0, 'an earlier file painted over a later one');
    pass('100 fast steps show only the current file');
    await dismiss(page, frame);
  });
}

async function delivery(pass) {
  await browser({}, async ({ page }) => {
    let frame = await open(page, '#single');
    await drop(frame, text('cv.txt', 'one'));
    await gone(page, frame, () => file(frame, 'cv.txt').click());
    assert.deepEqual(await received(page, '#single'), [['cv.txt', 'one']]);
    assert.equal(await log(page), 'single input\nsingle change\n');
    pass('one click attaches with one input and one change event');

    await page.reload();
    frame = await open(page, '#single');
    await drop(frame, text('cv.txt', 'one'));
    await file(frame, 'cv.txt').press('Space');
    await button(frame, /^Select/).click();
    assert.equal(await selected(frame), 1);
    assert.equal(await page.locator('#single').evaluate(input => input.files.length), 0, 'the pane attached by itself');
    await gone(page, frame, () => frame.locator('#attach').click());
    assert.deepEqual(await received(page, '#single'), [['cv.txt', 'one']]);
    pass('selecting inside the preview never triggers a one-click transfer');

    for (const trigger of ['#label', '#show', '#dynamic']) {
      await page.reload();
      frame = await open(page, trigger);
      await drop(frame, text('linked.txt', trigger));
      await gone(page, frame, () => file(frame, 'linked.txt').click());
      assert.match(await log(page), /^\w+ input\n\w+ change\n$/, trigger);
    }
    pass('labels, showPicker and inputs outside the document');

    await page.reload();
    frame = await open(page, '#multi');
    await drop(frame, text('a.txt', 'a'), text('b.txt', 'b'));
    await file(frame, 'b.txt').click();
    await file(frame, 'a.txt').click();
    await Promise.all([
      page.waitForEvent('framedetached', { predicate: detached => detached === frame }),
      page.locator('#multi').evaluate(input => { input.accept = '.png'; }),
    ]);
    assert.equal(await page.locator('#multi').evaluate(input => input.files.length), 0);
    assert.equal(await log(page), '');
    pass('a field that changes underneath the picker receives nothing');

    for (const trigger of ['#folder']) {
      const [native] = await Promise.all([page.waitForEvent('filechooser'), page.locator(trigger).click()]);
      assert.ok(native);
      assert.equal(page.frames().some(isPicker), false);
    }
    pass('folder inputs keep the browser picker');
  });

  await browser({}, async ({ page, context }) => {
    const frame = await openEmbedded(page, '#single');
    const inner = page.frames().find(frame => frame.url() === embedded);
    assert.match(await frame.locator('#destination').textContent(), /embedded\.test on sleight\.test/);
    await drop(frame, text('cv.txt', 'one'));
    await file(frame, 'cv.txt').click();
    await frame.locator('#attach').click();
    await frame.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.equal(await inner.locator('#single').evaluate(input => input.files.length), 0);
    await frame.locator('#attach').click();
    await gone(page, frame, () => frame.getByRole('button', { name: 'Attach files', exact: true }).click());
    assert.equal(await inner.locator('#single').evaluate(input => input.files[0].name), 'cv.txt');
    pass('an embedded field on another origin always asks first');
  });
}

// The same unpacked folder keeps the extension ID, so its data must survive an
// update to 4.0 and a return to 3.0. Needs the preserved 3.0 folder.
async function upgrade(pass) {
  const previous = process.env.SLEIGHT_PREVIOUS;
  if (!previous) return console.log('SKIP upgrade · set SLEIGHT_PREVIOUS to an unpacked 3.0.0 folder');
  const root = await mkdtemp(join(tmpdir(), 'sleight-update-'));
  const extension = join(root, 'extension');
  const profile = join(root, 'profile');
  const install = async from => {
    await rm(extension, { recursive: true, force: true });
    await cp(from, extension, { recursive: true });
  };
  const options = { extension, profile, prefs: {} };
  const pinned = async (page, name) => {
    const frame = await open(page, '#multi');
    await frame.locator('#tabs [data-source=pinned]').click();
    await file(frame, name).click();
    await gone(page, frame, () => frame.locator('#attach').click());
    return received(page, '#multi');
  };
  const pin = async (page, name, body) => {
    const frame = await open(page, '#multi');
    await drop(frame, text(name, body));
    await file(frame, name).click({ button: 'right' });
    await frame.getByRole('button', { name: 'Pin a copy on this device', exact: true }).click();
    await frame.locator('#status').getByText('Pinned a local copy.').waitFor();
    await dismiss(page, frame);
  };
  const settings = worker => worker.evaluate(() => chrome.storage.local.get(['theme', 'quickAttach', 'offSites', 'view']));
  try {
    await install(previous);
    const saved = { theme: 'dark', quickAttach: false, offSites: ['off.test'], view: 'list' };
    const before = await browser({ ...options, prefs: saved }, async ({ page, id }) => {
      await pin(page, 'contract.txt', 'from three');
      return id;
    });
    await install(app);
    await browser(options, async ({ page, worker, id }) => {
      assert.equal(id, before);
      assert.deepEqual(await settings(worker), saved);
      assert.deepEqual(await pinned(page, 'contract.txt'), [['contract.txt', 'from three']]);
      await page.reload();
      await pin(page, 'addendum.txt', 'from four');
    });
    pass('3.0 pins, settings and extension ID survive the update');
    await install(previous);
    await browser(options, async ({ page, worker }) => {
      assert.deepEqual(await settings(worker), saved);
      assert.deepEqual(await pinned(page, 'addendum.txt'), [['addendum.txt', 'from four']]);
    });
    pass('a rollback to 3.0 reads everything 4.0 saved');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

// Heavy and locked files, with the browser's own decoders.
async function media(pass) {
  await browser({}, async ({ page }) => {
    const film = await webm(page);
    const frame = await open(page, '#multi');
    await drop(frame, binary('secret.pdf', 'application/pdf', lockedPdf(), 1700000009000),
      binary('walk.webm', 'video/webm', film, 1700000008000),
      binary('poster.png', 'image/png', png(7000, 5000, 5, 0), 1700000007000),
      binary('gigantic.png', 'image/png', png(9000, 6000, 6, 0), 1700000006000),
      text('after.txt', 'still here', 1700000005000));
    const view = frame.locator('#inspector');
    await file(frame, 'secret.pdf').press('Space');
    await view.getByText('This PDF is password protected.').waitFor();
    await page.keyboard.press('ArrowRight');
    const video = view.locator('video');
    await video.waitFor();
    assert.deepEqual(await video.evaluate(async clip => {
      if (clip.readyState < 1) await new Promise(done => clip.addEventListener('loadedmetadata', done, { once: true }));
      return [clip.videoWidth, clip.videoHeight, clip.paused, clip.controls];
    }), [320, 180, true, true]);
    await video.evaluate(clip => { window.clip = clip; return clip.play(); });
    await file(frame, 'poster.png').focus();
    await view.locator('img[alt="poster.png"]').waitFor();
    assert.deepEqual(await frame.evaluate(() => [window.clip.paused, window.clip.isConnected, window.clip.getAttribute('src')]), [true, false, null]);
    await view.getByText(/7000 × 5000/).waitFor();
    await file(frame, 'gigantic.png').focus();
    await view.getByText('This image has too many pixels to preview.').waitFor();
    await file(frame, 'after.txt').focus();
    await view.locator('pre').filter({ hasText: 'still here' }).waitFor();
    pass('locked PDFs, playing videos, 35 megapixel images and images over the limit');

    // Step back and forth while the heavy files are still being opened.
    for (let i = 0; i < 40; i++) await page.keyboard.press(i % 8 < 4 ? 'ArrowLeft' : 'ArrowRight');
    await view.locator('pre').filter({ hasText: 'still here' }).waitFor();
    assert.equal(await view.locator('video, img, canvas').count(), 0);
    await file(frame, 'secret.pdf').click();
    await gone(page, frame, () => frame.locator('#attach').click());
    assert.equal(await page.locator('#multi').evaluate(input => input.files[0].size), lockedPdf().length);
    pass('fast steps across heavy files end on the right one, and a locked PDF still attaches');
  });
}

await suite({ clipboard, geometry, stability, keyboard, preview, media, delivery, upgrade });
