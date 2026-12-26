// Shared Chromium control for the benchmarks. Uses disposable profiles and one
// synthetic page. Every other network request is aborted.
import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { cpus, loadavg, platform, release, totalmem } from 'node:os';
import { join } from 'node:path';
import { agent } from './agent.mjs';

export const { chromium } = createRequire(import.meta.url)('playwright');
export const site = 'https://sleight.test';
export const viewport = { width: 1280, height: 800 };

const field = '<!doctype html><meta charset="utf-8"><title>Upload</title><style>body{margin:40px;font:16px system-ui}</style>' +
  '<label>Files <input type="file" multiple id="target"></label>';
const isPicker = frame => /^chrome-extension:\/\/[^/]+\/chooser\.html#[a-f\d]{32}$/.test(frame.url());

export function launchOptions(app, scale = 1) {
  return {
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chromium' }),
    headless: process.env.HEADED !== '1', viewport, deviceScaleFactor: scale,
    env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' },
    // Request routing does not cover speculative connections. Resolve nothing.
    args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND',
      ...(app ? ['--disable-extensions-except=' + app, '--load-extension=' + app] : [])],
    ...(app && { ignoreDefaultArgs: ['--disable-extensions'] }),
  };
}

export function host() {
  return { os: platform(), release: release(), cpu: cpus()[0]?.model, cores: cpus().length,
    memoryGiB: Math.round(totalmem() / 1024 ** 3), viewport, headless: process.env.HEADED !== '1' };
}

export const load = () => loadavg()[0];

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function processorTime() {
  const times = cpus().map(cpu => cpu.times);
  const idle = times.reduce((sum, time) => sum + time.idle, 0);
  return { idle, total: times.reduce((sum, time) => sum + Object.values(time).reduce((a, b) => a + b), 0) };
}

// Waits for the machine to go quiet, so that unrelated work does not land in
// one build's numbers. False means that the limit passed without a quiet spell.
export async function quiet(limit = 8000) {
  for (const end = Date.now() + limit; Date.now() < end; await pause(100)) {
    const before = processorTime();
    await pause(100);
    const after = processorTime();
    if (after.idle - before.idle > 0.85 * (after.total - before.total)) return true;
  }
  return false;
}

// One disposable browser with one build installed. Close it before another
// starts, so that two builds never compete for the same cores.
export async function launch(app, { profile, prefs = {}, scale } = {}) {
  const manifest = JSON.parse(await readFile(join(app, 'manifest.json'), 'utf8'));
  assert.equal(manifest.name, 'Sleight');
  const context = await chromium.launchPersistentContext(profile, launchOptions(app, scale));
  const errors = [];
  try {
    context.setDefaultTimeout(10000);
    const own = worker => worker.url().endsWith('/' + manifest.background.service_worker);
    const worker = context.serviceWorkers().find(own) || await context.waitForEvent('serviceworker', { predicate: own });
    await worker.evaluate(values => chrome.storage.local.set(values), prefs);
    await context.addInitScript(agent);
    await context.route(/^https?:/, route => route.request().url() === site + '/' ?
      route.fulfill({ contentType: 'text/html', body: field }) : route.abort());
    const page = context.pages()[0] || await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(site + '/');
    const cdp = await context.newCDPSession(page);
    const running = async () => (await cdp.send('Target.getTargets')).targetInfos
      .some(target => target.type === 'service_worker' && target.url.startsWith('chrome-extension:'));

    return {
      context, page, cdp, errors, running, version: manifest.version,
      engine: await page.evaluate(() => navigator.userAgent),

      // A trusted click on the page's own field, as a visitor would make it.
      async open() {
        const [frame] = await Promise.all([
          page.waitForEvent('framenavigated', { predicate: isPicker }),
          page.locator('#target').click(),
        ]);
        const clicked = await page.evaluate(() => window.clicked);
        const { at } = await frame.evaluate(() => bench.ready());
        assert.ok(at > clicked, 'the picker was ready before it was requested');
        return { frame, clicked, ready: at - clicked };
      },

      // Clocks of the page and the picker must agree for times to be comparable.
      async skew(frame) {
        const outer = await page.evaluate(() => performance.timeOrigin + performance.now() - Date.now());
        return outer - await frame.evaluate(() => bench.skew());
      },

      // Clicks from inside. A Playwright click resolves the owning iframe and
      // keeps a handle to it, which would look like a leak in the page.
      async dismiss(frame) {
        await Promise.all([
          page.waitForEvent('framedetached', { predicate: detached => detached === frame }),
          frame.evaluate(() => { setTimeout(() => document.querySelector('#close').click(), 0); }),
        ]);
      },

      // Terminates the background process immediately, as an idle timeout would.
      async sleep() {
        await cdp.send('ServiceWorker.enable');
        await cdp.send('ServiceWorker.stopAllWorkers');
        for (let i = 0; i < 100 && await running(); i++) await pause(20);
        assert.equal(await running(), false, 'the background worker kept running');
      },

      async close() {
        await context.close();
        await rm(profile, { recursive: true, force: true });
      },
    };
  } catch (error) {
    await context.close();
    throw error;
  }
}
