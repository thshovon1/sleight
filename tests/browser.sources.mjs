// Where files come from, and who may see them: real downloads, file access,
// saved images, private windows and display settings.
// node tests/browser.sources.mjs [group ...]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchOptions } from '../bench/browser.mjs';
import { png } from '../bench/files.mjs';
import { fixtures } from '../bench/fixtures.mjs';
import { app, binary, browser, dismiss, drop, file, gone, open, paste, received, selected, settle, site, suite, text } from './browser.lab.mjs';

const image = (name, seed) => binary(name, 'image/png', png(320, 240, seed));
const titles = frame => frame.locator('#files .pick, #quick .quick-choose').evaluateAll(all => all.map(node => node.title));

// The browser reloads an extension when its access changes, and only keeps an
// unpacked one if developer mode is on. Applies to this disposable profile.
async function access(context, id, change) {
  const page = await context.newPage();
  await page.goto('chrome://extensions/');
  await page.evaluate(async ([id, change]) => {
    await chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true });
    await chrome.developerPrivate.updateExtensionConfiguration({ extensionId: id, ...change });
    while ((await chrome.developerPrivate.getExtensionInfo(id)).state !== 'ENABLED') await new Promise(done => setTimeout(done, 50));
  }, [id, change]);
  await page.waitForTimeout(300);
  await page.close();
}

async function downloads(pass) {
  const { downloads: [newest, second], profile } = await fixtures(40);
  const copy = await profile();
  try {
    await browser({ profile: copy, prefs: { showDownloads: true } }, async ({ context, page, id }) => {
      let frame = await open(page, '#multi');
      await file(frame, newest.name).waitFor();
      assert.ok((await titles(frame))[0].startsWith(newest.name));
      await file(frame, second.name).click();
      await file(frame, newest.name).click();
      await gone(page, frame, () => frame.locator('#attach').click());
      const sent = await page.locator('#multi').evaluate(input => Promise.all([...input.files].map(async item =>
        [item.name, btoa(Array.from(await item.bytes(), byte => String.fromCharCode(byte)).join(''))])));
      const digest = body => createHash('sha256').update(Buffer.from(body, 'base64')).digest('hex');
      assert.deepEqual(sent.map(([name, body]) => [name, digest(body)]), [second, newest].map(item => [item.name, item.sha256]));
      pass('downloads attach in the chosen order with verified bytes');

      // The same list, as if every file had been saved to a shared folder.
      await page.reload();
      frame = await open(page, '#multi');
      await file(frame, newest.name).waitFor();
      await frame.evaluate(() => {
        const search = chrome.downloads.search.bind(chrome.downloads);
        chrome.downloads.search = async query => (await search(query)).map((entry, i) =>
          ({ ...entry, filename: '\\\\server\\share\\file-' + i + '.txt' }));
        window.contacted = [];
        for (const [owner, name] of [[window, 'fetch'], [XMLHttpRequest.prototype, 'open']]) {
          const original = owner[name];
          owner[name] = function (...args) {
            const url = String(args[name === 'fetch' ? 0 : 1]);
            if (url.startsWith('file://server/')) window.contacted.push(url);
            return original.apply(this, args);
          };
        }
      });
      await frame.locator('#more').click();
      await frame.getByText('Refresh files and clipboard').click();
      await file(frame, 'file-0.txt').waitFor();
      await frame.locator('#peek').click();
      const view = frame.locator('#inspector');
      await view.getByText(/another computer/).waitFor();
      await file(frame, 'file-1.txt').focus();
      await frame.waitForTimeout(300);
      await view.getByText(/another computer/).waitFor();
      assert.deepEqual(await frame.evaluate(() => window.contacted), []);
      await view.getByRole('button', { name: 'Load preview' }).click();
      await frame.waitForFunction(() => window.contacted.length);
      pass('files on another computer are contacted only when someone asks for them');

      await access(context, id, { fileAccess: false });
      await page.reload();
      frame = await open(page, '#multi');
      await frame.getByText('Allow file URL access to open downloads.').waitFor();
      const locked = file(frame, newest.name);
      assert.match(await locked.getAttribute('title'), /Allow file access$/);
      await drop(frame, text('own.txt', 'still works'));
      await file(frame, 'own.txt').click();
      assert.equal(await selected(frame), 1);
      const [details] = await Promise.all([context.waitForEvent('page'), gone(page, frame, () => locked.click())]);
      await details.waitForURL(url => url.protocol === 'chrome:');
      assert.match(details.url(), new RegExp('^chrome://extensions/\\?id=' + id));
      assert.equal(await page.locator('#multi').evaluate(input => input.files.length), 0);
      pass('without file access downloads lead to the setting, and other files still work');
    });
  } finally {
    await rm(copy, { recursive: true, force: true });
  }
}

async function history(pass) {
  await browser({ prefs: { autoClips: true } }, async ({ page, worker }) => {
    const saved = () => worker.evaluate(async () => JSON.stringify(await chrome.storage.session.get()));
    let frame = await open(page, '#photos');
    await paste(frame, image('kept.png', 7));
    for (let i = 0; i < 40 && !(await saved()).includes('kept.png'); i++) await page.waitForTimeout(50);
    await dismiss(page, frame);
    frame = await open(page, '#photos');
    await frame.locator('#quick .quick-choose[title*="kept.png"]').waitFor();
    pass('an opted-in image is offered again in the next picker');
    await dismiss(page, frame);

    const expired = await worker.evaluate(async () => {
      const everything = await chrome.storage.session.get();
      let count = 0;
      const visit = value => {
        if (!value || typeof value !== 'object') return;
        if (typeof value.expires === 'number') { value.expires = Date.now() - 1; count++; }
        Object.values(value).forEach(visit);
      };
      visit(everything);
      await chrome.storage.session.set(everything);
      return count;
    });
    assert.equal(expired, 1);
    frame = await open(page, '#photos');
    await frame.waitForTimeout(300);
    assert.deepEqual(await titles(frame), []);
    assert.equal((await saved()).includes('kept.png'), false, 'the expired image is still stored');
    pass('an expired image is gone from the picker and from storage');
  });
}

// Playwright follows the ordinary windows only. This speaks to the others.
class Tools {
  #next = 0;
  #calls = new Map();

  static async connect(profile) {
    const [port, path] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n');
    const tools = new Tools();
    const socket = tools.socket = new WebSocket('ws://127.0.0.1:' + port + path);
    await new Promise((resolve, reject) => Object.assign(socket, { onopen: resolve, onerror: reject }));
    socket.onmessage = ({ data }) => {
      const { id, result, error, method, params, sessionId } = JSON.parse(data);
      if (id) {
        const { resolve, reject } = tools.#calls.get(id);
        error ? reject(new Error(error.message)) : resolve(result);
      } else tools.event?.(method, params, sessionId);
    };
    return tools;
  }

  send(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
      this.#calls.set(++this.#next, { resolve, reject });
      this.socket.send(JSON.stringify({ id: this.#next, method, params, sessionId }));
    });
  }

  async attach(matches) {
    for (let i = 0; i < 100; i++) {
      const { targetInfos } = await this.send('Target.getTargets', { filter: [{}] });
      const target = targetInfos.find(matches);
      if (target) return (await this.send('Target.attachToTarget', { targetId: target.targetId, flatten: true })).sessionId;
      await new Promise(done => setTimeout(done, 50));
    }
    throw new Error('The target never appeared');
  }

  async run(session, action, argument) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', { awaitPromise: true, returnByValue: true,
      userGesture: true, expression: '(' + action + ')(' + JSON.stringify(argument ?? null) + ')' }, session);
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  }

  async until(session, action) {
    for (let i = 0; i < 100; i++) {
      const value = await this.run(session, action).catch(() => null);
      if (value) return value;
      await new Promise(done => setTimeout(done, 50));
    }
    throw new Error('Timed out waiting for ' + action);
  }
}

async function privacy(pass) {
  const profile = await mkdtemp(join(tmpdir(), 'sleight-private-'));
  const args = [...launchOptions(app).args, '--remote-debugging-port=0'];
  let tools;
  try {
    await browser({ profile, args, prefs: { showDownloads: true, autoClips: true, rememberClips: true } }, async ({ context, page, id }) => {
      let frame = await open(page, '#photos');
      await paste(frame, image('ordinary.png', 3));
      await frame.locator('#quick .quick-choose').click({ button: 'right' });
      await frame.getByRole('button', { name: 'Pin a copy on this device' }).click();
      await frame.locator('#tabs [data-source=pinned]').click();
      await file(frame, 'ordinary.png').waitFor();
      await dismiss(page, frame);

      await access(context, id, { incognitoAccess: true });
      const own = await context.newPage();
      await own.goto('chrome-extension://' + id + '/settings.html');
      // The one-time claims of open pickers live in memory, apart per window
      // kind. Once a picker has closed, its claim must be gone.
      const session = async () => {
        const { chooserSessionsPrivate = {}, ...rest } = await own.evaluate(() => chrome.storage.session.get());
        assert.deepEqual(chooserSessionsPrivate, {});
        return rest;
      };
      const stored = async () => JSON.stringify([await session(), await own.evaluate(async () => [await chrome.storage.local.get(),
        await Promise.all((await indexedDB.databases()).map(({ name }) => new Promise(done => {
          const request = indexedDB.open(name);
          request.onsuccess = () => {
            const base = request.result;
            const stores = [...base.objectStoreNames];
            if (!stores.length) return done([name]);
            const reads = base.transaction(stores);
            Promise.all(stores.map(store => new Promise(end => {
              const all = reads.objectStore(store).getAllKeys();
              all.onsuccess = () => end([store, all.result.map(String)]);
            }))).then(rows => { base.close(); done([name, rows]); });
          };
        }))), await caches.keys()])]);
      const before = await stored();

      tools = await Tools.connect(profile);
      await page.reload();
      const markup = await page.content();
      tools.event = (method, params, session) => {
        if (method === 'Fetch.requestPaused') tools.send('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 200,
          responseHeaders: [{ name: 'content-type', value: 'text/html' }], body: Buffer.from(markup).toString('base64') }, session);
      };
      await own.evaluate(() => { chrome.windows.create({ incognito: true, url: 'about:blank' }); });
      const tab = await tools.attach(info => info.type === 'page' && info.url === 'about:blank');
      await tools.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, tab);
      await tools.send('Page.navigate', { url: site }, tab);
      const point = await tools.until(tab, () => {
        const box = document.querySelector('#photos')?.getBoundingClientRect();
        return box && document.readyState === 'complete' && { x: box.x + 20, y: box.y + 10 };
      });
      await new Promise(done => setTimeout(done, 300));
      for (const type of ['mousePressed', 'mouseReleased']) {
        await tools.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 }, tab);
      }
      const picker = await tools.attach(info => info.url.includes('/chooser.html#'));
      await tools.until(picker, () => document.activeElement?.id === 'query');
      assert.equal(await tools.run(picker, () => chrome.extension.inIncognitoContext), true);
      const tabs = await tools.run(picker, () => [...document.querySelectorAll('#tabs button')].filter(tab => tab.checkVisibility()).map(tab => tab.dataset.source));
      assert.deepEqual(tabs, ['recent'], 'a private window lists saved sources');
      const listed = await tools.run(picker, () => document.getElementById('scroll').innerText);
      assert.doesNotMatch(listed, /ordinary/);

      await tools.run(picker, ({ body }) => {
        const data = new DataTransfer();
        data.items.add(new File([Uint8Array.from(atob(body), c => c.charCodeAt(0))], 'secret.png', { type: 'image/png', lastModified: 5 }));
        document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, cancelable: true, bubbles: true }));
      }, image('secret.png', 9));
      await tools.until(picker, () => document.querySelector('.quick-choose[title*="secret.png"]'));
      await tools.run(picker, () => { document.querySelector('.quick-choose').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); });
      const options = await tools.until(picker, () => document.querySelector('dialog[open]')?.innerText);
      assert.doesNotMatch(options, /Pin|Remember|Keep/);
      await tools.run(picker, () => document.querySelector('dialog[open]').close());
      await tools.until(picker, () => !document.querySelector('dialog, #panel.busy'));
      await tools.run(picker, () => { document.querySelector('.quick-choose').click(); });
      await tools.until(picker, () => document.querySelector('.quick-choose[aria-pressed=true]'));
      await tools.run(picker, () => { document.getElementById('attach').click(); });
      assert.equal(await tools.until(tab, () => document.querySelector('#photos').files[0]?.name), 'secret.png');
      await new Promise(done => setTimeout(done, 400));
      assert.equal(await stored(), before, 'a private window changed what is stored');
      pass('a private window shows no saved file, offers no saving and stores nothing');
    });
  } finally {
    tools?.socket.close();
    await rm(profile, { recursive: true, force: true });
  }
}

async function display(pass) {
  await browser({ reducedMotion: 'reduce' }, async ({ page }) => {
    const frame = await open(page, '#photos');
    await drop(frame, image('a.png', 1), image('b.png', 2));
    await file(frame, 'a.png').press('Space');
    await frame.locator('#panel[data-pane]').waitFor();
    await frame.locator('#more').click();
    await frame.locator('dialog[open]').waitFor();
    const moving = await frame.evaluate(() => [...document.querySelectorAll('*')].filter(node => {
      const { transitionDuration, animationName, transitionProperty } = getComputedStyle(node);
      return animationName !== 'none' || (transitionProperty !== 'none' && transitionDuration.split(', ').some(time => parseFloat(time) > 0));
    }).map(node => node.tagName + '.' + node.className));
    assert.deepEqual(moving, []);
    pass('reduced motion removes every transition and animation');
  });

  // Windows laptops commonly use these. The browser's own setting is needed:
  // the emulated one cannot take a mouse click in an embedded frame.
  for (const density of [1.25, 1.5, 2]) {
    const { args } = launchOptions(app);
    await browser({ viewport: null, deviceScaleFactor: undefined, args: [...args, '--force-device-scale-factor=' + density, '--window-size=1280,887'] },
      async ({ page }) => {
        assert.ok(Math.abs(await page.evaluate(() => devicePixelRatio) - density) < 0.01);
        const frame = await open(page, '#multi');
        const { width, height } = await (await frame.frameElement()).boundingBox();
        assert.deepEqual(await frame.evaluate(() => [innerWidth, innerHeight]), [width, height]);
        await drop(frame, image('a.png', 1), image('b.png', 2));
        for (const name of ['b.png', 'a.png']) await file(frame, name).click();
        await gone(page, frame, () => frame.locator('#attach').click());
        assert.deepEqual(await page.locator('#multi').evaluate(input => [...input.files].map(({ name }) => name)), ['b.png', 'a.png']);
      });
  }
  pass('displays at 125, 150 and 200 percent take real clicks and attach in order');

  // Playwright hides scrollbars by default, but people on Windows see them.
  await browser({ ignoreDefaultArgs: ['--disable-extensions', '--hide-scrollbars'] }, async ({ page }) => {
    await page.evaluate(() => { document.body.style.minHeight = '3000px'; });
    const frame = await open(page, '#photos');
    await drop(frame, ...Array.from({ length: 40 }, (_, i) => image('photo-' + i + '.png', i)));
    await file(frame, 'photo-0.png').waitFor();
    await settle(frame);
    const edges = () => frame.evaluate(() => {
      const right = selector => document.querySelector(selector).getBoundingClientRect().right;
      const scroll = document.getElementById('scroll');
      return { search: right('.search'), files: right('#files'), bar: scroll.offsetWidth - scroll.clientWidth, wide: document.documentElement.scrollWidth - innerWidth };
    });
    const closed = await edges();
    assert.ok(closed.bar > 0, 'this run has no classic scrollbars, so it proves nothing');
    assert.ok(Math.abs(closed.files - closed.search) <= 6, 'files and search end at different edges: ' + JSON.stringify(closed));
    await file(frame, 'photo-0.png').press('Space');
    await frame.locator('#panel[data-pane]').waitFor();
    assert.equal((await edges()).wide, 0);
    const outer = await (await frame.frameElement()).boundingBox();
    const usable = await page.evaluate(() => document.documentElement.clientWidth);
    assert.ok(outer.x >= 0 && outer.x + outer.width <= usable, 'the panel sits under the page scrollbar');
    pass('classic scrollbars keep both edges aligned and stay uncovered');
  });
}

// A folder can only be connected through the system dialog. These directories
// live in the profile's private file system and use the same handles.
async function folders(pass) {
  await browser({}, async ({ context, page, id }) => {
    const settings = await context.newPage();
    await settings.goto('chrome-extension://' + id + '/settings.html');
    await settings.evaluate(async () => {
      const { store } = await import('./sources/vault-db.js');
      const root = await navigator.storage.getDirectory();
      for (const label of ['alpha', 'beta', 'gamma', 'delta']) {
        const handle = await root.getDirectoryHandle(label, { create: true });
        await Promise.all(Array.from({ length: 160 }, async (_, i) => {
          const entry = await handle.getFileHandle(label + '-' + String(i).padStart(3, '0') + '.txt', { create: true });
          const writer = await entry.createWritable();
          await writer.write(label + ' ' + i);
          await writer.close();
        }));
        await store('folders', 'put', { id: label, handle });
      }
    });
    await page.bringToFront();
    let frame = await open(page, '#multi', { settled: false });
    await frame.locator('[data-source=folder]').click();
    await file(frame, 'delta-').waitFor();
    const mounted = await frame.locator('#files .pick').count();
    assert.ok(mounted < 60, mounted + ' cards were built for the whole list');
    const seen = new Set();
    for (const label of ['alpha', 'beta', 'gamma', 'delta']) {
      await frame.locator('#query').fill(label);
      await file(frame, label + '-').waitFor();
      await file(frame, label + '-').press('End');
      await settle(frame);
      seen.add(await frame.evaluate(() => document.activeElement.title.split('-')[0]));
    }
    assert.equal(seen.size, 4);
    await frame.locator('#query').fill('gamma-07');
    await file(frame, 'gamma-073.txt').click();
    await frame.locator('#query').fill('beta-11');
    await file(frame, 'beta-110.txt').click();
    await gone(page, frame, () => frame.locator('#attach').click());
    assert.deepEqual(await received(page, '#multi'), [['gamma-073.txt', 'gamma 73'], ['beta-110.txt', 'beta 110']]);
    pass('four connected folders at their limit list, search and attach exact bytes');

    frame = await open(page, '#papers', { settled: false });
    await frame.locator('[data-source=folder]').click();
    await file(frame, 'delta-').waitFor();
    await settings.evaluate(async () => {
      const { store } = await import('./sources/vault-db.js');
      await Promise.all(['alpha', 'beta', 'gamma', 'delta'].map(label => store('folders', 'delete', label)));
    });
    await frame.locator('#files .pick').first().click();
    await frame.locator('#attach').click();
    await frame.locator('#status', { hasText: /\S/ }).waitFor();
    assert.equal(await page.locator('#papers').evaluate(input => input.files.length), 0);
    pass('a folder disconnected meanwhile hands over nothing and says why');
  });
}

// The page is painted in four colours, so the pixels prove which area was taken.
async function capture(pass) {
  await browser({}, async ({ page, worker }) => {
    await page.evaluate(() => {
      document.body.style.background = 'linear-gradient(90deg,#c81e1e 50%,#1e50c8 50%) fixed';
      document.body.style.minHeight = '100vh';
    });
    const start = async () => {
      const frame = await open(page, '#photos', { settled: false });
      await frame.locator('#more').click();
      await frame.getByText('Capture area').click();
      await page.locator('sleight-capture').waitFor({ state: 'attached' });
      await page.waitForTimeout(150);
      return frame;
    };
    const pending = () => worker.evaluate(async () => Object.keys(await chrome.storage.session.get(null)).filter(key => key.startsWith('capture')));
    let frame = await start();
    await page.keyboard.press('Escape');
    await page.locator('sleight-capture').waitFor({ state: 'detached' });
    await frame.locator('#files .pick, #quick .quick-choose').first().waitFor({ state: 'attached', timeout: 1000 }).then(
      () => assert.fail('a cancelled capture added a file'), () => {});
    await dismiss(page, frame);

    frame = await start();
    await page.mouse.move(700, 600);
    await page.mouse.down();
    await page.mouse.move(760, 640, { steps: 4 });
    await page.mouse.move(820, 660, { steps: 4 });
    await page.mouse.up();
    await file(frame, 'Captured area').click();
    assert.equal(await selected(frame), 1);
    await gone(page, frame, () => frame.locator('#attach').click());
    const shot = await page.locator('#photos').evaluate(async input => {
      const bitmap = await createImageBitmap(input.files[0]);
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
      canvas.drawImage(bitmap, 0, 0);
      return { count: input.files.length, type: input.files[0].type, size: [bitmap.width, bitmap.height], pixel: [...canvas.getImageData(60, 30, 1, 1).data] };
    });
    assert.deepEqual(shot, { count: 1, type: 'image/png', size: [120, 60], pixel: [30, 80, 200, 255] });
    assert.deepEqual(await pending(), []);
    pass('a captured area returns to the same picker, attaches its pixels and leaves no copy');
  });
}

await suite({ downloads, history, privacy, display, folders, capture });
