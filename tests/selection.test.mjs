import test from 'node:test';
import assert from 'node:assert/strict';
import { Selection, prepareAttachment, versionHints } from '../sleight/core/selection.js';

const field = { multiple: true, accept: '.pdf' };
function make(id, text = id, options = {}) {
  const file = new File([text], id + '.pdf', { type: 'application/pdf' });
  return { id, name: file.name, size: file.size, type: file.type, source: 'download',
    time: 100, load: async () => file, ...options };
}
const ids = tray => tray.items.map(row => row.id);

test('single selection toggles and replaces without exposing the tray array', () => {
  const tray = new Selection(false);
  assert.equal(tray.toggle(make('a')), true);
  tray.toggle(make('second'));
  tray.items.length = 0;
  assert.deepEqual(ids(tray), ['second']);
  assert.equal(tray.bytes, 6);
  assert.equal(tray.toggle(make('second')), false);
  assert.equal(tray.size, 0);
});

test('reordering clamps at edges and edited copies keep their place', () => {
  const tray = new Selection(true);
  for (const id of ['a', 'b', 'c']) tray.toggle(make(id));
  tray.move('b', 1);
  assert.deepEqual(ids(tray), ['a', 'c', 'b']);
  tray.move('b', -99);
  tray.move('x', 1);
  tray.move('c', 99);
  tray.replace('missing', make('z'));
  tray.replace('a', make('edited'));
  assert.deepEqual(ids(tray), ['b', 'edited', 'c']);
  assert.equal(tray.has('a'), false);
  assert.equal(tray.bytes, 8);
  tray.remove('b');
  tray.clear();
  assert.equal(tray.size, 0);
  assert.equal(tray.bytes, 0);
});

test('replacing one chosen entry by another chosen entry keeps both, in order and with their bytes', async () => {
  const tray = new Selection(true);
  const [saved, other, live] = ['saved', 'other', 'live'].map(id => make(id));
  for (const item of [saved, other, live]) tray.toggle(item);
  tray.replace('saved', live);
  assert.deepEqual(tray.items, [saved, other, live]);
  tray.remove('live');
  tray.replace('saved', live);
  assert.deepEqual(tray.items, [live, other]);
  // Refreshing an entry in place swaps the object and nothing else.
  const fresh = make('other', 'fresh');
  tray.replace('other', fresh);
  assert.deepEqual(tray.items, [live, fresh]);
  assert.equal(tray.items[1], fresh);
});

test('edited copies replace each original once and never duplicate an entry', () => {
  const tray = new Selection(true);
  const rows = ['a', 'b', 'c'].map(id => make(id));
  for (const row of rows) tray.toggle(row);
  const [b2, d2] = ['b2', 'd2'].map(id => make(id));
  tray.applyCopies(new Map([['b', b2], ['d', d2]]));
  assert.deepEqual(ids(tray), ['a', 'b2', 'c', 'd2']);
  const single = new Selection(false);
  single.toggle(rows[0]);
  single.applyCopies(new Map([['elsewhere', b2]]));
  assert.deepEqual(ids(single), ['b2']);
});

test('validates counts before reading and stops on the first I/O error', async () => {
  let reads = 0;
  const row = make('a', '', { load: async () => { reads++; throw new Error('Moved'); } });
  await assert.rejects(prepareAttachment([], field), /Select/);
  await assert.rejects(prepareAttachment([row, row], { multiple: false }), /one file/);
  assert.equal(reads, 0);
  await assert.rejects(prepareAttachment([row, row], field), /Moved/);
  assert.equal(reads, 1);
});

test('uses fresh contents and catches incompatible extensions and MIME conflicts', async () => {
  function row(name, type) {
    return make('a', 'a', { name, load: async () => new File(['a'], name, { type, lastModified: 10 }) });
  }
  await assert.rejects(prepareAttachment([row('x.jpg', 'image/jpeg')], { accept: '.jpeg' }), /match/);
  await assert.rejects(prepareAttachment([row('x.jpg', 'image/png')], { accept: 'image/*' }), /conflicting/);
  await assert.rejects(prepareAttachment([make('a', '', { name: 'new.pdf' })], field), /changed/);
  const { files: [jpeg] } = await prepareAttachment([row('x.jpeg', '')], { accept: '.jpeg' });
  assert.equal(jpeg.type, 'image/jpeg');
  assert.equal(jpeg.lastModified, 10);
  assert.equal(await jpeg.text(), 'a');
  const { files: [pdf] } = await prepareAttachment([row('doc.pdf', 'application/octet-stream')], field);
  assert.equal(pdf.type, 'application/pdf');
});

test('identical bytes are flagged without removing files, loading in parallel or hashing unique sizes', async () => {
  let active = 0;
  let hashes = 0;
  const rows = ['two', 'one', 'two', 'four', 'two'].map((text, index) => {
    const row = make('file' + index, text);
    const get = row.load;
    row.load = async () => {
      assert.equal(++active, 1);
      const file = await get();
      active--;
      file.arrayBuffer = () => {
        assert.notEqual(file.size, 4);
        hashes++;
        return Blob.prototype.arrayBuffer.call(file);
      };
      return file;
    };
    return row;
  });
  const promise = prepareAttachment(rows, field);
  rows.reverse();
  const result = await promise;
  assert.deepEqual(result.files.map(f => f.name), rows.reverse().map(r => r.name));
  assert.deepEqual(result.duplicates, ['file2.pdf', 'file4.pdf']);
  assert.equal(hashes, 4);
  assert.equal('usedCapture' in result, false);
});

test('large files are never buffered for duplicate checks', async () => {
  const rows = ['a', 'b'].map(id => make(id, id, { load: async () => {
    const file = new File([id], id + '.pdf', { type: 'application/pdf' });
    Object.defineProperty(file, 'size', { value: 32 * 1024 ** 2 + 1 });
    file.arrayBuffer = () => assert.fail('Unexpected read');
    return file;
  }}));
  assert.deepEqual((await prepareAttachment(rows, field)).duplicates, []);
});

test('tracks raw captures and edited copies, respecting the newest capture used', async () => {
  const capture = make('raw', 'a', { source: 'capture', createdAt: 1234 });
  const edit = make('edit', 'b', { source: 'edit', captureTime: 7890 });
  assert.equal((await prepareAttachment([capture], field)).usedCapture, 1234);
  assert.equal((await prepareAttachment([edit, capture], field)).usedCapture, 7890);
});

test('filename hints ignore unrelated formats, use timestamps and never treat names as duplicate content', () => {
  const rows = [make('Report'), make('REPORT (1)', 'same', { time: 200 }),
    make('Report (2)', 'same', { time: 120 }), make('report (2025)'),
    make('doc', 'doc', { name: 'report.docx' })];
  const hints = versionHints(rows);
  assert.equal(hints.size, 3);
  assert.equal(hints.get('Report'), 'Older');
  assert.equal(hints.get('REPORT (1)'), 'Newest');
  assert.equal(versionHints([make('x'), make('x(1)')]).get('x'), 'Similar name');
});
