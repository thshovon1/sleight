import assert from 'node:assert/strict';
import { runInContext } from 'node:vm';
import { test } from 'node:test';
import { flush, openPage as setup, source } from './bridge-page.mjs';

test('passes only explicit per-file byte or unit hints to the chooser session', async () => {
  const page = await setup({multiple: true});
  for (const [attrs, label, expected] of [
    [{'data-max-file-size-bytes': '1048576'}, 'Max 2 MB', 1048576],
    [{'data-max-bytes': ' 5000 '}, '', 5000],
    [{'data-max-file-size': '2.5 mb'}, '', 2_500_000],
    [{'data-max-file-size': '128KiB'}, '', 131072],
    [{}, 'Avatar (max. 750 KB)', 750000],
    [{}, 'Maximum file size is 1.5 MiB each', 1572864],
    [{}, 'Maximum size: 3 MB', 3_000_000],
    [{}, 'Example image (5 MB)', undefined],
    [{}, 'Max 10 MB total', undefined],
    [{}, 'Total max file size 1 MB', undefined],
    [{}, 'Documents max 3 MB, photos max 1 MB', undefined],
    [{}, 'Maximum file size 2 MB or 10 MB for premium', undefined],
    [{}, 'Max 20 MBps', undefined],
    [{'data-max-file-size': '200'}, '', undefined],
    [{'data-max-bytes': '3.5'}, '', undefined],
    [{'data-max-bytes': '0'}, '', undefined],
    [{'data-max-file-size': '1025 MiB'}, '', undefined],
  ]) {
    page.input.getAttribute = key => attrs[key] ?? null;
    page.input.labels = [{ textContent: label }];
    assert.ok(await page.start());
    assert.equal(page.field.maxBytes, expected, label || JSON.stringify(attrs));
    assert.equal('maxBytes' in page.field, expected !== undefined);
    page.reply({type: 'close'});
  }
});

test('Shift, opt-out, directory, disabled and inactive fields use native flow', async () => {
  assert.equal(await (await setup({disabled:true})).start(), false);
  const { input, ctx, start, log } = await setup();
  assert.equal(await start(true), false);
  input.directory = true;
  assert.equal(await start(), false);
  input.directory = false;
  input.disabled = true;
  assert.equal(await start(), false);
  input.disabled = false;
  ctx.navigator.userActivation.isActive = false;
  assert.equal(await start(), false);
  assert.deepEqual(log, []);
});

test('revalidates count and format, emits one input then change in the selected order', async () => {
  const { start, input, reply, log } = await setup({ multiple:true });
  assert.ok(await start());
  reply({ type: 'attach', files: [] });
  reply({ type: 'attach', files: [new File([], 'bad.txt')] });
  assert.ok(log.includes('attach-resultcount'));
  assert.ok(log.includes('attach-resulttype'));
  assert.equal(input.files, undefined);
  const files = [new File([], '2.png'), new File([], '1.jpg')];
  reply({ type: 'attach', files, usedCapture: 4 });
  reply({ type: 'attach', files });
  assert.deepEqual(input.files, files);
  assert.deepEqual(log.slice(-5), ['input', 'change', 'attach-result', 'fp:discard-capture', 'fp:end-session']);
});

test('capture returns to the same picker and cancel preserves old files', async () => {
  const { start, reply, input, log } = await setup();
  const previous = input.files = [new File([], 'old.png')];
  assert.ok(await start());
  reply({ type: 'capture' });
  await flush();
  reply({ type: 'close' });
  assert.equal(input.files, previous);
  assert.deepEqual(log, ['fp:open-session', 'revealed', 'fp:capture-start', 'capture-result', 'cancel', 'fp:end-session']);
});

test('single field rejects two files, then delegates to native picker once', async () => {
  const { start, reply, log } = await setup();
  assert.ok(await start());
  reply({ type: 'attach', files: [new File([], 'a.png'), new File([], 'b.png')] });
  reply({ type: 'native' });
  reply({ type: 'native' });
  assert.deepEqual(log.slice(-3), ['attach-resultcount','showPicker','fp:end-session']);
});

test('MAIN hook restores a temporary detached input after the bridge releases it', async () => {
  const { input, ctx, log } = await setup();
  runInContext(source('hook'), ctx);
  runInContext(source('hook'), ctx);
  input.remove();
  input.addEventListener('sleight-pick', e => {
    assert.ok(input.isConnected);
    e.preventDefault();
    input.dispatchEvent(new Event('sleight-taken'));
  });
  input.showPicker();
  assert.ok(input.isConnected);
  input.dispatchEvent(new Event('sleight-release'));
  assert.ok(!input.isConnected);
  assert.deepEqual(log, []);
});

test('changing an open field invalidates the session and prevents file assignment', async () => {
  const { start, input, reply, log } = await setup();
  assert.ok(await start());
  input.accept = 'application/pdf';
  reply({ type: 'attach', files: [new File([], 'wrong.png')] });
  assert.equal(input.files, undefined);
  assert.deepEqual(log.slice(-2), ['attach-resulttarget-lost', 'fp:end-session']);
});

test('the bridge reports usage IDs only after assigning accepted files to the target input', async () => {
  const page = await setup();
  await page.start();
  const ids = ['download:12'];
  page.reply({type:'attach', files:[new File(['a'],'note.txt')], usage:ids});
  assert.equal(page.ended,undefined);
  page.reply({type:'close'});
  assert.equal(page.ended.usage,undefined);
  const active = await setup();
  await active.start();
  active.reply({type:'attach', files:[new File(['a'],'photo.png')], usage:ids});
  assert.deepEqual([...active.ended.usage],ids);
});
