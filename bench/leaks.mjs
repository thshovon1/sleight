// Opens, previews and closes the picker repeatedly, then compares what remains.
//   node bench/leaks.mjs <extension> [--cycles 50] [--out <file.json>]
// Counts come from the live renderer after a forced collection. A closed picker
// must leave no frame, worker or document behind, and memory must level off.
import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fixtures } from './fixtures.mjs';
import { host, launch } from './browser.mjs';

const { values: options, positionals: [app] } = parseArgs({ allowPositionals: true, options: {
  cycles: { type: 'string', default: '50' }, out: { type: 'string' },
} });
const cycles = Number(options.cycles);
assert.ok(app && Number.isInteger(cycles) && cycles >= 10, 'Usage: leaks.mjs <extension> [--cycles 50]');

// A finished preview shows one of these, in a dialog or beside the results.
const previews = { png: 'img', pdf: 'canvas', webm: 'video', txt: 'pre' };
const shown = kind => ['dialog[open]', '#inspector:not([hidden])']
  .map(root => root + ' ' + previews[kind]).join(', ');

async function counters(session) {
  await session.send('HeapProfiler.enable');
  for (let i = 0; i < 3; i++) await session.send('HeapProfiler.collectGarbage');
  const { usedSize } = await session.send('Runtime.getHeapUsage');
  const { documents, nodes, jsEventListeners } = await session.send('Memory.getDOMCounters');
  return { heapKiB: Math.round(usedSize / 1024), documents, nodes, listeners: jsEventListeners };
}

// Proportional memory of the whole browser. Linux only, null elsewhere.
async function browserMiB(profile) {
  if (process.platform !== 'linux') return null;
  const parents = new Map();
  let main;
  for (const pid of (await readdir('/proc')).filter(name => /^\d+$/.test(name))) {
    try {
      const command = await readFile('/proc/' + pid + '/cmdline', 'utf8');
      const stat = await readFile('/proc/' + pid + '/stat', 'utf8');
      parents.set(pid, stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
      if (command.includes('--user-data-dir=' + profile) && !command.includes('--type=')) main = pid;
    } catch { /* The process ended while it was being read. */ }
  }
  const within = pid => pid === main || (parents.has(pid) && within(parents.get(pid)));
  let total = 0;
  for (const pid of parents.keys()) {
    if (!main || !within(pid)) continue;
    const rollup = await readFile('/proc/' + pid + '/smaps_rollup', 'utf8').catch(() => '');
    total += Number(/^Pss:\s+(\d+)/m.exec(rollup)?.[1] || 0);
  }
  return Math.round(total / 1024);
}

const files = await fixtures(40);
const profile = await files.profile();
const browser = await launch(resolve(app), { profile, prefs: { view: 'list' } });
const { page, cdp, context } = browser;
const samples = [];
try {
  const targets = async type => (await cdp.send('Target.getTargets', { filter: [{}] })).targetInfos
    .filter(target => target.type === type).length;
  const remaining = async () => ({
    frames: page.frames().length - 1, iframes: await targets('iframe'), workers: await targets('worker'),
  });
  // Chromium ends the workers of a removed frame shortly after the frame.
  const settled = async () => {
    const start = performance.now();
    let counts = await remaining();
    while (Object.values(counts).some(Boolean) && performance.now() - start < 2000) {
      await new Promise(done => setTimeout(done, 20));
      counts = await remaining();
    }
    return counts;
  };
  const sample = async cycle => {
    const closed = await settled();
    const outer = await counters(cdp);
    const { frame } = await browser.open();
    await frame.evaluate(() => bench.first());
    const session = await context.newCDPSession(frame);
    const picker = await counters(session);
    await session.detach();
    await browser.dismiss(frame);
    samples.push({ cycle, closed, page: outer, picker, browserMiB: await browserMiB(profile) });
    console.log(JSON.stringify(samples.at(-1)));
  };
  const kinds = Object.keys(previews);
  await sample(0);
  for (let i = 1; i <= cycles; i++) {
    const { frame } = await browser.open();
    const kind = kinds[i % kinds.length];
    await frame.evaluate(async kind => {
      await bench.first();
      const names = [...document.querySelectorAll('#files .pick .filename')];
      names.find(name => name.textContent.endsWith('.' + kind)).closest('.pick').focus();
    }, kind);
    await page.keyboard.press('Space');
    await frame.locator(shown(kind)).first().waitFor();
    await page.keyboard.press('Escape');
    await frame.locator(shown(kind)).first().waitFor({ state: 'detached' });
    await browser.dismiss(frame);
    if (i % 10 === 0) await sample(i);
  }
  assert.deepEqual(browser.errors, []);
  for (const { closed } of samples) {
    assert.deepEqual(closed, { frames: 0, iframes: 0, workers: 0 }, 'a closed picker left a frame or worker');
  }
  if (options.out) {
    await writeFile(options.out, JSON.stringify({ version: browser.version, engine: browser.engine,
      host: host(), cycles, samples }, null, 1) + '\n');
  }
} finally {
  await browser.close();
}
