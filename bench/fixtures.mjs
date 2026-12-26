// Synthetic files and reusable profiles for the browser benchmarks. Everything
// here is generated. Nothing is read from the user's machine or a real website.
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, launchOptions, site } from './browser.mjs';
import { pdf, png, text } from './files.mjs';

const VERSION = 3;
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

// A real browser recording. Its bytes differ between machines, unlike the rest.
export async function webm(page, milliseconds = 900) {
  const encoded = await page.evaluate(async duration => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 320, height: 180 });
    const context = canvas.getContext('2d');
    const recorder = new MediaRecorder(canvas.captureStream(15), { mimeType: 'video/webm;codecs=vp8' });
    const parts = [];
    recorder.ondataavailable = event => parts.push(event.data);
    const stopped = new Promise(resolve => { recorder.onstop = resolve; });
    let frame = 0;
    const paint = setInterval(() => {
      context.fillStyle = 'hsl(' + frame * 24 + ' 70% 45%)';
      context.fillRect(0, 0, 320, 180);
      context.fillStyle = 'white';
      context.fillRect(frame++ * 18 % 300, 70, 40, 40);
    }, 66);
    recorder.start();
    await new Promise(resolve => setTimeout(resolve, duration));
    clearInterval(paint);
    recorder.stop();
    await stopped;
    const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
    let result = '';
    for (let i = 0; i < bytes.length; i += 32768) result += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(result);
  }, milliseconds);
  return Buffer.from(encoded, 'base64');
}

// Each first letter identifies one group, and no letter used by the filter
// scenario (q, k) appears in a type name, a MIME type or a date.
function plan(count, video) {
  return Array.from({ length: count }, (_, i) => {
    const n = String(i).padStart(3, '0');
    switch (i % 10) {
      case 0: case 4: return ['harbor-' + n + '.png', png(i % 40 ? 480 : 1600, i % 40 ? 360 : 1200, i)];
      case 1: case 6: return ['kestrel-' + n + '.png', png(480, 360, i)];
      case 2: case 7: return ['quartz-' + n + '.png', png(360, 480, i)];
      case 3: return ['invoice-' + n + '.pdf', pdf(1 + i % 5, 'Invoice ' + n)];
      case 5: return ['memo-' + n + '.txt', text(20 + i, 'Memo ' + n)];
      case 8: return ['ledger-' + n + '.csv', text(12, 'row,' + n + ',4')];
      default: return ['walk-' + n + '.webm', video];
    }
  });
}

const types = { png: 'image/png', pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv', webm: 'video/webm' };

// Completed downloads are made by the browser itself, so its history, sizes
// and paths are real. Every benchmark run then copies the finished profile.
async function build(root, count) {
  const work = await mkdtemp(root + '-new-');
  const profile = join(work, 'profile');
  const files = join(root, 'files');
  await mkdir(files, { recursive: true });
  const context = await chromium.launchPersistentContext(profile, launchOptions());
  const index = [];
  try {
    const page = context.pages()[0] || await context.newPage();
    const served = new Map();
    await context.route(/^https?:/, route => {
      const url = new URL(route.request().url());
      if (url.origin !== site) return route.abort();
      const name = decodeURIComponent(url.pathname.slice(1));
      if (!name) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Fixtures</title>' });
      return route.fulfill({ contentType: types[name.split('.').pop()], body: served.get(name),
        headers: { 'content-disposition': 'attachment; filename="' + name + '"' } });
    });
    await page.goto(site + '/');
    const cdp = await context.newCDPSession(page);
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: files, eventsEnabled: true });
    for (const [name, bytes] of plan(count, await webm(page))) {
      served.set(name, bytes);
      const finished = new Promise((resolve, reject) => {
        cdp.on('Browser.downloadProgress', function listen({ state }) {
          if (state === 'inProgress') return;
          cdp.off('Browser.downloadProgress', listen);
          state === 'completed' ? resolve() : reject(new Error(name + ' ' + state));
        });
      });
      await page.evaluate(href => Object.assign(document.createElement('a'), { href }).click(), '/' + name);
      await finished;
      served.delete(name);
      index.unshift({ name, size: bytes.length, sha256: sha256(bytes) });
    }
  } finally {
    await context.close();
  }
  const pasted = join(root, 'pasted');
  await mkdir(pasted, { recursive: true });
  for (let i = 0; i < 8; i++) await writeFile(join(pasted, 'sample-' + i + '.png'), png(1024, 768, 900 + i, 256));
  for (const cache of ['Cache', 'Code Cache', 'GPUCache']) {
    await rm(join(profile, 'Default', cache), { recursive: true, force: true });
  }
  await rename(profile, join(root, 'profile'));
  await rm(work, { recursive: true, force: true });
  await writeFile(join(root, 'index.json'), JSON.stringify(index));
}

// Newest first, as Downloads reports them. Built once per machine and count.
export async function fixtures(count) {
  const root = join(tmpdir(), 'sleight-bench-v' + VERSION + '-' + count);
  if (!existsSync(join(root, 'index.json'))) {
    await rm(root, { recursive: true, force: true });
    await mkdir(root, { recursive: true });
    await build(root, count);
  }
  return {
    downloads: JSON.parse(await readFile(join(root, 'index.json'), 'utf8')),
    pasted: Array.from({ length: 8 }, (_, i) => join(root, 'pasted', 'sample-' + i + '.png')),
    async profile() {
      const copy = await mkdtemp(join(tmpdir(), 'sleight-run-'));
      await cp(join(root, 'profile'), copy, { recursive: true });
      return copy;
    },
  };
}
