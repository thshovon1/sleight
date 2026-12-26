// Measures one or two builds in real Chromium under identical conditions.
//   node bench/compare.mjs --a <extension> [--b <extension>] --out <file.json>
//     [--only open,paste] [--rounds 10] [--blocks 3]
// Blocks alternate as A B, B A, A B in fresh copies of one profile. Only one
// browser exists at a time. Round 0 of each block warms it up and is discarded.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fixtures } from './fixtures.mjs';
import { host, launch, load, quiet, site } from './browser.mjs';

const list = { view: 'list' };

// Each scenario returns one observation, or several that share an open picker.
const scenarios = {
  open: {
    about: 'Click to focused, usable search with default settings and no downloads',
    async round(browser) {
      const { frame, ready } = await browser.open();
      await browser.dismiss(frame);
      return { ready };
    },
  },
  sleep: {
    about: 'The same click after the background worker was stopped',
    async round(browser) {
      await browser.sleep();
      const { frame, ready } = await browser.open();
      assert.equal(await browser.running(), true, 'the background worker did not restart');
      await browser.dismiss(frame);
      return { ready };
    },
  },
  downloads: {
    about: 'Click to the newest of 400 real downloads under the pointer, then its verified attachment',
    files: 400,
    async round(browser, { downloads: [newest] }) {
      const { frame, clicked, ready } = await browser.open();
      const { at, result } = await frame.evaluate(() => bench.first());
      assert.equal(result, newest.name, 'the first file was not the newest download');
      await frame.locator('#files .pick').first().click();
      const attach = await frame.locator('#attach').elementHandle();
      await attach.waitForElementState('visible');
      await attach.waitForElementState('stable');
      const steady = await frame.evaluate(() => bench.sinceClick());
      // A person needs a moment too. Without it, the build whose button stands
      // still first would be measured in the middle of loading thumbnails.
      await frame.waitForTimeout(400);
      await attach.click();
      await browser.page.waitForFunction(() => document.getElementById('target').files.length === 1);
      const attached = await browser.page.locator('#target').evaluate(async input => {
        const [file] = input.files;
        const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
        const result = { name: file.name, took: window.changed - window.sent,
          sha256: Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('') };
        input.value = '';
        return result;
      });
      assert.deepEqual([attached.name, attached.sha256], [newest.name, newest.sha256], 'attached bytes differ');
      return { ready, first: at - clicked, steady, attach: attached.took };
    },
  },
  paste: {
    about: 'Eight noisy 1024 x 768 PNG files pasted from disk',
    async round(browser, { pasted }) {
      const { frame } = await browser.open();
      const input = await frame.evaluateHandle(() => Object.assign(document.createElement('input'),
        { type: 'file', multiple: true }));
      await input.setInputFiles(pasted);
      const result = await frame.evaluate(input => bench.paste(input), input);
      await browser.dismiss(frame);
      return result;
    },
  },
  clipboard: {
    about: 'Click to one large image that was already on the clipboard',
    async prepare(browser) {
      assert.notEqual(process.env.HEADED, '1', 'a visible browser would replace the desktop clipboard');
      await browser.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: site });
      await browser.page.evaluate(async () => {
        const canvas = Object.assign(document.createElement('canvas'), { width: 1920, height: 1080 });
        const context = canvas.getContext('2d');
        const image = context.createImageData(1920, 1080);
        let state = 42;
        for (let i = 0; i < image.data.length; i++) {
          state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
          image.data[i] = i % 4 === 3 ? 255 : state >>> 24;
        }
        context.putImageData(image, 0, 0);
        const blob = await new Promise(done => canvas.toBlob(done));
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      });
    },
    async round(browser) {
      const { frame, clicked } = await browser.open();
      const { at } = await frame.evaluate(() => bench.clip());
      await browser.dismiss(frame);
      return { first: at - clicked };
    },
  },
  select: {
    about: 'Mouse click to a numbered selection badge',
    files: 400,
    prefs: list,
    async round(browser) {
      const { frame } = await browser.open();
      await frame.evaluate(() => bench.first());
      const results = [];
      for (let i = 0; i < 4; i++) {
        await frame.evaluate(() => bench.armSelect());
        await frame.locator('#files .pick').nth(i).click();
        results.push({ shown: await frame.evaluate(() => bench.result()) });
      }
      await browser.dismiss(frame);
      return results;
    },
  },
  keys: {
    about: 'Arrow key to a newly focused row among 400 files',
    files: 400,
    prefs: list,
    async round(browser) {
      const { frame } = await browser.open();
      await frame.evaluate(() => bench.first());
      await frame.locator('#files .pick').first().focus();
      const results = [];
      for (let i = 0; i < 20; i++) {
        await frame.evaluate(() => bench.armFocus());
        await browser.page.keyboard.press('ArrowDown');
        results.push({ shown: await frame.evaluate(() => bench.result()) });
      }
      await browser.dismiss(frame);
      return results;
    },
  },
  preview: {
    about: 'Space to the original picture, first in a new picker and then for another file',
    files: 400,
    prefs: list,
    async round(browser) {
      const { frame } = await browser.open();
      await frame.evaluate(() => bench.first());
      const result = {};
      for (const [field, name, ...size] of [['first', 'quartz-397', 360, 480], ['another', 'kestrel-396', 480, 360]]) {
        await frame.locator('#files .pick', { hasText: name }).focus();
        await frame.waitForTimeout(300);
        await frame.evaluate(([width, height]) => bench.armPreview(width, height), size);
        await browser.page.keyboard.press('Space');
        result[field] = await frame.evaluate(() => bench.result());
        await browser.page.keyboard.press('Escape');
        await frame.locator('dialog[open], #inspector:not([hidden])').waitFor({ state: 'detached' });
      }
      await browser.dismiss(frame);
      return result;
    },
  },
  filter: {
    about: 'Search keystroke to the first frame that shows only matches from 400 files',
    files: 400,
    prefs: list,
    async round(browser) {
      const { frame } = await browser.open();
      await frame.evaluate(() => bench.first());
      const results = [];
      for (const letter of 'qkqkqk') {
        await frame.evaluate(value => bench.armFilter(value), letter);
        await browser.page.keyboard.press(letter);
        results.push({ shown: await frame.evaluate(() => bench.result()) });
      }
      // The first Escape clears the search. The picker must stay open.
      await browser.page.keyboard.press('Escape');
      await browser.dismiss(frame);
      return results;
    },
  },
  scroll: {
    about: 'A 9,000 px wheel gesture through 400 rows with thumbnails, one second after opening',
    pause: 1000,
    files: 400,
    prefs: list,
    async round(browser) {
      const { pause = 0 } = this;
      const { frame } = await browser.open();
      await frame.evaluate(() => bench.first());
      await frame.waitForTimeout(pause);
      const box = await (await frame.frameElement()).boundingBox();
      const process = await browser.context.newCDPSession(frame);
      await process.send('Performance.enable');
      const busy = async () => Object.fromEntries((await process.send('Performance.getMetrics')).metrics
        .map(({ name, value }) => [name, value * 1000])).TaskDuration;
      const before = await busy();
      const recording = await frame.evaluateHandle(() => bench.record());
      await browser.cdp.send('Input.synthesizeScrollGesture', {
        x: Math.round(box.x + 240), y: Math.round(box.y + box.height * 0.6),
        yDistance: -9000, speed: 4000, gestureSourceType: 'mouse',
      });
      const { frames, tasks, distance } = await recording.evaluate(stop => stop());
      const work = await busy() - before;
      await browser.dismiss(frame);
      assert.ok(distance > 8000, 'the list scrolled only ' + distance + ' px');
      return { frameP50: rank(frames, 0.5), frameP95: rank(frames, 0.95), late: frames.filter(ms => ms > 25).length,
        longTasks: tasks.length, longest: Math.max(0, ...tasks), busy: work, frames };
    },
  },
};

// The first thumbnails and the PDF reader still load at this moment.
scenarios.scrollAtOnce = { ...scenarios.scroll, pause: 0,
  about: 'The same gesture in the instant the first file appears' };

const rank = (values, share) => values.toSorted((a, b) => a - b)[Math.ceil(values.length * share) - 1];
const round = value => Math.round(value * 10) / 10;

function summarize(observations) {
  const fields = Object.keys(observations[0]).filter(key => typeof observations[0][key] === 'number');
  return Object.fromEntries(fields.map(key => {
    const values = observations.map(entry => entry[key]);
    return [key, { n: values.length, p50: round(rank(values, 0.5)), p95: round(rank(values, 0.95)),
      min: round(Math.min(...values)), max: round(Math.max(...values)) }];
  }));
}

async function block(app, scenario, rounds) {
  const files = await fixtures(scenario.files || 0);
  const browser = await launch(app, { profile: await files.profile(), prefs: scenario.prefs });
  const observations = [];
  const before = load();
  let noisy = 0;
  try {
    await scenario.prepare?.(browser);
    // The only sample in which this browser has never shown the picker.
    const { frame, ready: fresh } = await browser.open();
    const skew = await browser.skew(frame);
    await browser.dismiss(frame);
    for (let i = 0; i <= rounds; i++) {
      if (!await quiet() && i) noisy++;
      const results = [await scenario.round(browser, files)].flat();
      if (i) observations.push(...results);
    }
    assert.deepEqual(browser.errors, [], 'the page reported errors');
    return { version: browser.version, engine: browser.engine, load: [before, load()], noisy, skew, fresh, observations };
  } finally {
    await browser.close();
  }
}

const { values: options } = parseArgs({ options: {
  a: { type: 'string' }, b: { type: 'string' }, out: { type: 'string' }, only: { type: 'string' },
  rounds: { type: 'string', default: '10' }, blocks: { type: 'string', default: '3' },
} });
const names = options.only ? options.only.split(',') : Object.keys(scenarios);
const rounds = Number(options.rounds), blocks = Number(options.blocks);
assert.ok(options.a && options.out, 'Usage: compare.mjs --a <extension> [--b <extension>] --out <file.json>');
assert.ok(names.every(name => Object.hasOwn(scenarios, name)), 'Scenarios: ' + Object.keys(scenarios).join(', '));
assert.ok(Number.isInteger(rounds) && rounds > 0 && Number.isInteger(blocks) && blocks > 0);

const builds = ['a', 'b'].filter(key => options[key]).map(key => ({ key, app: resolve(options[key]) }));
const report = { measured: new Date().toISOString(), host: host(), builds: {}, scenarios: {},
  method: 'Milliseconds from the input event to the end of the first frame that showed the result. ' +
    'Clicks and keys are real browser input. Pasting is a scripted event. ' +
    'p95 is nearest rank. Load is the one minute average around each block. ' +
    'Noisy counts rounds that began while other programs kept the processor busy.' };
for (const name of names) {
  const scenario = scenarios[name];
  const result = report.scenarios[name] = { about: scenario.about, downloads: scenario.files || 0,
    prefs: scenario.prefs || {}, rounds, blocks };
  for (const { key } of builds) result[key] = { blocks: [] };
  for (let i = 0; i < blocks; i++) {
    for (const { key, app } of i % 2 ? builds.toReversed() : builds) {
      const { version, engine, ...measured } = await block(app, scenario, rounds);
      report.builds[key] = version;
      report.engine = engine;
      result[key].blocks.push(measured);
    }
  }
  for (const { key } of builds) {
    result[key].summary = { ...summarize(result[key].blocks.flatMap(({ observations }) => observations)),
      ...summarize(result[key].blocks.map(({ fresh }) => ({ fresh }))) };
    for (const [metric, { n, p50, p95, max }] of Object.entries(result[key].summary)) {
      console.log([name, metric, report.builds[key], 'n=' + n, 'p50=' + p50, 'p95=' + p95, 'max=' + max].join('  '));
    }
  }
  await writeFile(options.out, JSON.stringify(report) + '\n');
}
