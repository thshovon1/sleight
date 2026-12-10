// Test helpers on top of the harness: the test site, the chooser frame, real downloads.
import { expect, test as base, type Frame, type Locator, type Page, type Worker } from '@playwright/test';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { launchFresh, liveWorker, ROOT, type Ext, type LaunchOptions } from './harness.ts';
import { startSite, type Site } from './server.ts';

export const FIXTURES = path.join(ROOT, 'test/fixtures');
export const LONG_NAME = 'Quarterly review screenshot - final draft (v3) with the very long descriptive file name from the meeting notes 2026-12-09.png';

export const sha256 = (buf: Buffer | Uint8Array) => crypto.createHash('sha256').update(buf).digest('hex');
export const fixtureDigest = (name: string) => sha256(fs.readFileSync(path.join(FIXTURES, name)));

interface Fixtures { site: Site; ext: Ext; page: Page; browserOpts: Omit<LaunchOptions, 'userDataDir' | 'headless'> }

/** Each test gets the test site, a fresh profile with Sleight just installed, and one page. */
export const test = base.extend<Fixtures>({
  browserOpts: [{}, { option: true }],
  // eslint-disable-next-line no-empty-pattern
  site: async ({}, use) => { const s = await startSite(); await use(s); await s.close(); },
  ext: async ({ browserOpts }, use) => {
    const ext = await launchFresh(browserOpts);
    await use(ext);
    await ext.close();
    fs.rmSync(ext.userDataDir, { recursive: true, force: true });
  },
  page: async ({ ext }, use) => {
    // A new tab, as a user's tab would be: the persistent context's initial
    // blank tab is never treated as focused in automation.
    const page = await ext.ctx.newPage();
    for (const p of ext.ctx.pages()) if (p !== page) await p.close();
    await use(page);
  },
});
export { expect };

/** Wait until the content script is ready in the page (it registers at document_idle). */
export async function ready(page: Page, url: string) {
  await page.bringToFront(); // the tab the user is looking at (background tabs are unfocused and throttled)
  await page.goto(url);
  await page.waitForFunction(() => document.readyState === 'complete');
  await page.waitForTimeout(150);
}

/** The open chooser frame, once it has claimed its session and the page shows it. */
export async function chooser(page: Page, timeout = 8000): Promise<Frame> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    // Newest first. A chooser that just closed stays in the page, hidden, for a moment.
    const frames = page.frames().filter((fr) => /\/chooser\.html#/.test(fr.url())).reverse();
    for (const f of frames) {
      const shown = await f.evaluate(() => document.documentElement.dataset['shown'] === 'true').catch(() => false);
      if (shown && await f.frameElement().then((e) => e.isVisible()).catch(() => false)) return f;
    }
    await page.waitForTimeout(50);
  }
  throw new Error('chooser did not open');
}

export function chooserOpen(page: Page): boolean {
  return page.frames().some((fr) => /\/chooser\.html#/.test(fr.url()));
}

export async function waitChooserClosed(page: Page, timeout = 5000) {
  await expect.poll(() => chooserOpen(page), { timeout }).toBe(false);
}

/** Whether Sleight's host element is in the page (it lives in a closed shadow root). */
export async function hostPresent(page: Page | Frame): Promise<boolean> {
  return page.evaluate(() => !!document.querySelector('sleight-chooser'));
}

export interface Recorded { seq: string[]; files: Record<string, Array<{ name: string; type: string; size: number; sha256: string }>> }
export async function recorded(page: Page | Frame): Promise<Recorded> {
  return page.evaluate(() => (window as unknown as { __settled(): Promise<Recorded> }).__settled());
}

/** Count real file-chooser openings for the page; returns a getter. Completes each with the given file, if any. */
export function countFileChoosers(page: Page, complete?: string | string[]) {
  let n = 0;
  page.on('filechooser', async (fc) => {
    n++;
    if (complete) await fc.setFiles(complete).catch(() => undefined); // page may already be closing
  });
  return () => n;
}

/** Put an image on the (browser-wide) clipboard by writing it from the page. */
export async function setClipboardImage(ext: Ext, page: Page, site: Site, file: string | Buffer) {
  const bytes = typeof file === 'string' ? fs.readFileSync(path.join(FIXTURES, file)) : file;
  await ext.ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });
  await page.bringToFront();
  const res = await page.evaluate(async (b64) => {
    const bin = atob(b64);
    const buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': new Blob([buf], { type: 'image/png' }) })]);
      return 'ok';
    } catch (e) { return String(e); }
  }, bytes.toString('base64'));
  expect(res).toBe('ok');
  void site;
}

/**
 * Whether files can be put on the system clipboard the way a file manager's Copy does:
 * a headed run on Linux, with xclip (headless Chrome has a clipboard of its own).
 */
export const canCopyFiles = !!process.env.SLEIGHT_HEADED && process.platform === 'linux' && !!process.env.DISPLAY &&
  spawnSync('sh', ['-c', 'command -v xclip'], { stdio: 'ignore' }).status === 0;

let clipboardOwner: ChildProcess | null = null;

/** Put files on the system clipboard as a file manager's Copy does (a list of file URLs). */
export async function copyFiles(paths: string[]) {
  const list = paths.map((p) => `file://${encodeURI(p).replace(/#/g, '%23').replace(/\?/g, '%3F')}`).join('\r\n') + '\r\n';
  stopCopying();
  clipboardOwner = spawn('xclip', ['-quiet', '-selection', 'clipboard', '-t', 'text/uri-list', '-i'], { stdio: ['pipe', 'ignore', 'ignore'] });
  clipboardOwner.stdin!.end(list);
  await expect.poll(() => spawnSync('xclip', ['-selection', 'clipboard', '-t', 'TARGETS', '-o']).stdout?.toString() ?? '').toContain('text/uri-list');
}

/** Empty the system clipboard again (its owner goes). */
export function stopCopying() {
  clipboardOwner?.kill();
  clipboardOwner = null;
}

export interface Downloaded { id: number; name: string; path: string }

/**
 * Download a file through Chrome, as a user would, and wait until it has finished.
 * from: a fixture to download (default: the fixture called name); bytes: made-up contents instead.
 */
export async function download(ext: Ext, site: Site, name: string, opts: { from?: string; bytes?: number } = {}): Promise<Downloaded> {
  // Chrome names the file from the server's answer, as for a download from a website.
  const query = opts.bytes !== undefined ? `bytes=${opts.bytes}` : `from=${encodeURIComponent(opts.from ?? name)}`;
  const url = site.url(`/gen/${encodeURIComponent(name)}?${query}`);
  const sw = await liveWorker(ext);
  const id = await sw.evaluate(([u, n]) => chrome.downloads.download({ url: u, filename: n, conflictAction: 'overwrite' }), [url, name] as const);
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const [item] = await (await liveWorker(ext)).evaluate((i) => chrome.downloads.search({ id: i }), id);
    if (item?.state === 'complete') return { id, name, path: item.filename };
    if (item?.state === 'interrupted') throw new Error(`download of ${name} failed: ${item.error}`);
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`download of ${name} did not finish`);
}

/** Download several files one after another (the last one is the newest). */
export async function downloadAll(ext: Ext, site: Site, names: Array<string | { name: string; from?: string; bytes?: number }>): Promise<Downloaded[]> {
  const out: Downloaded[] = [];
  for (const n of names) {
    const spec = typeof n === 'string' ? { name: n } : n;
    out.push(await download(ext, site, spec.name, spec));
    await new Promise((r) => setTimeout(r, 15)); // distinct finish times
  }
  return out;
}

/** File names in the panel's Recent downloads, in the order shown. */
export async function downloadNames(frame: Frame): Promise<string[]> {
  return frame.locator('.grid .cell .name').allTextContents();
}

/** The tile of a download, by file name. */
export function downloadTile(frame: Frame, name: string) {
  return frame.locator('.grid .cell').filter({ has: frame.locator('.name', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) }).locator('.tile');
}

export async function pixels(page: Page | Frame, inputId: string, points: Array<[number, number]>, index = 0) {
  return page.evaluate(([id, pts, i]) => (window as unknown as {
    __pixels(id: string, p: Array<[number, number]>, i: number): Promise<{ width: number; height: number; px: number[][] }>;
  }).__pixels(id, pts, i), [inputId, points, index] as const);
}

export function near(actual: number[] | undefined, expected: number[], tol = 3) {
  expect(actual, `pixel ${JSON.stringify(actual)} ≈ ${JSON.stringify(expected)}`).toBeDefined();
  for (let i = 0; i < expected.length; i++) expect(Math.abs(actual![i]! - expected[i]!), `channel ${i} of ${JSON.stringify(actual)} vs ${JSON.stringify(expected)}`).toBeLessThanOrEqual(tol);
}

/** The grid fixture encodes each pixel's coordinates. */
export const gridColor = (x: number, y: number) => [x & 255, y & 255, ((x >> 8) << 7) | ((y >> 8) << 6) | 0x15, 255];

export async function sessionCount(ext: Ext): Promise<number> {
  for (let attempt = 0; ; attempt++) {
    const sw = ext.ctx.serviceWorkers().find((w) => w.url().endsWith('/sw.js'));
    if (!sw) return 0;
    try {
      return await sw.evaluate(async () => Object.keys(((await chrome.storage.session.get('sessions')).sessions ?? {}) as object).length);
    } catch (err) {
      // Chrome may be replacing the worker right now: ask the live one.
      if (attempt >= 3 || !/closed/.test(String(err))) throw err;
      await new Promise((r) => setTimeout(r, 150));
    }
  }
}

/** How many previews the preview cache holds (read from an extension frame, page or the service worker). */
export function keptPreviews(where: Page | Frame | Worker): Promise<number> {
  return (where as Page).evaluate(() => new Promise<number>((resolve) => {
    const req = indexedDB.open('sleight-previews');
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('previews')) { db.close(); resolve(0); return; }
      const q = db.transaction('previews').objectStore('previews').count();
      q.onsuccess = () => { db.close(); resolve(q.result); };
      q.onerror = () => { db.close(); resolve(-1); };
    };
    req.onerror = () => resolve(-1);
  }));
}

/**
 * Colours at the centres of a preview's four quarters (top left, top right, bottom left, bottom right),
 * read from the picture the tile shows, not from the screen.
 */
export function thumbQuarters(tile: Locator): Promise<number[][]> {
  return tile.locator('canvas.thumb').evaluate(async (c: HTMLCanvasElement) => {
    const img = new Image();
    img.src = c.toDataURL('image/png');
    await img.decode();
    const out = new OffscreenCanvas(img.width, img.height);
    const ctx = out.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    return [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]
      .map(([x, y]) => [...ctx.getImageData(Math.floor(img.width * x!), Math.floor(img.height * y!), 1, 1).data]);
  });
}
