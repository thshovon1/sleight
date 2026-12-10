import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseAccept } from '../../src/shared/accept.ts';
import { baseNameOfPath, categoryOf, extLabel, fileUrlFromPath, pickEntries, toEntry } from '../../src/shared/downloads.ts';

test('Windows, network and POSIX paths become file:// URLs Chrome can open', () => {
  assert.equal(fileUrlFromPath('C:\\Users\\Ana\\Downloads\\photo.png'), 'file:///C:/Users/Ana/Downloads/photo.png');
  assert.equal(fileUrlFromPath('c:\\Users\\Ana\\Downloads\\a b#1 100%.png'), 'file:///C:/Users/Ana/Downloads/a%20b%231%20100%25.png');
  assert.equal(fileUrlFromPath('D:/Stuff/Café (copy).jpg'), 'file:///D:/Stuff/Caf%C3%A9%20%28copy%29.jpg');
  assert.equal(fileUrlFromPath('\\\\nas\\share\\Downloads\\x.pdf'), 'file://nas/share/Downloads/x.pdf');
  assert.equal(fileUrlFromPath('/home/ana/Downloads/notes?.md'), 'file:///home/ana/Downloads/notes%3F.md');
  assert.equal(fileUrlFromPath('/Users/ana/Downloads/Screen Shot.png'), 'file:///Users/ana/Downloads/Screen%20Shot.png');
  assert.equal(fileUrlFromPath('relative\\path.png'), null);
  assert.equal(fileUrlFromPath(''), null);
});

test('file names from paths', () => {
  assert.equal(baseNameOfPath('C:\\Users\\Ana\\Downloads\\photo.png'), 'photo.png');
  assert.equal(baseNameOfPath('/home/ana/x.tar.gz'), 'x.tar.gz');
});

type Item = chrome.downloads.DownloadItem;
let nextId = 1;
const item = (filename: string, endTime: string, extra: Partial<Item> = {}): Item => ({
  id: nextId++, url: 'https://x/', finalUrl: 'https://x/', referrer: '', filename, incognito: false, danger: 'safe', mime: '',
  startTime: endTime, endTime, state: 'complete', paused: false, canResume: false, bytesReceived: 10, totalBytes: 10,
  fileSize: 10, exists: true, ...extra,
} as Item);

test('only finished downloads that are still there, with a usable type', () => {
  assert.equal(toEntry(item('/d/a.png', '2026-12-01T10:00:00Z', { state: 'in_progress' })), null);
  assert.equal(toEntry(item('/d/a.png', '2026-12-01T10:00:00Z', { state: 'interrupted' })), null);
  assert.equal(toEntry(item('/d/a.png', '2026-12-01T10:00:00Z', { exists: false })), null);
  assert.equal(toEntry(item('/d/a.png.crdownload', '2026-12-01T10:00:00Z')), null);
  assert.equal(toEntry(item('', '2026-12-01T10:00:00Z')), null);
  const png = toEntry(item('C:\\d\\a.png', '2026-12-01T10:00:00Z', { mime: 'application/octet-stream', fileSize: 1234 }))!;
  assert.deepEqual({ name: png.name, type: png.type, size: png.size, time: png.time }, { name: 'a.png', type: 'image/png', size: 1234, time: Date.parse('2026-12-01T10:00:00Z') });
  // The server's type is used when the extension says nothing; octet-stream counts as nothing.
  assert.equal(toEntry(item('/d/README', '2026-12-01T10:00:00Z', { mime: 'text/plain' }))!.type, 'text/plain');
  assert.equal(toEntry(item('/d/blob', '2026-12-01T10:00:00Z', { mime: 'application/octet-stream' }))!.type, '');
});

test('newest first, one entry per file on disk, filtered by the field', () => {
  const items = [
    item('/d/old.jpg', '2026-12-01T10:00:00Z'),
    item('/d/cv.pdf', '2026-12-02T10:00:00Z'),
    item('/d/new.png', '2026-12-03T10:00:00Z'),
    item('/d/OLD.jpg', '2026-12-04T10:00:00Z'), // same file again (Windows paths ignore case): listed once, as the newest
    item('/d/clip.mp4', '2026-12-05T10:00:00Z'),
  ];
  assert.deepEqual(pickEntries(items, parseAccept('image/*')).map((e) => e.name), ['OLD.jpg', 'new.png']);
  assert.deepEqual(pickEntries(items, parseAccept('.pdf')).map((e) => e.name), ['cv.pdf']);
  assert.deepEqual(pickEntries(items, parseAccept('')).map((e) => e.name), ['clip.mp4', 'OLD.jpg', 'new.png', 'cv.pdf']);
  assert.deepEqual(pickEntries(items, parseAccept('video/*,image/png')).map((e) => e.name), ['clip.mp4', 'new.png']);
});

test('file kinds and labels for tiles', () => {
  assert.equal(categoryOf({ name: 'a.PDF', type: '' }), 'pdf');
  assert.equal(categoryOf({ name: 'a.docx', type: '' }), 'doc');
  assert.equal(categoryOf({ name: 'a.xlsx', type: '' }), 'sheet');
  assert.equal(categoryOf({ name: 'a.mp4', type: 'video/mp4' }), 'video');
  assert.equal(categoryOf({ name: 'a.jpg', type: 'image/jpeg' }), 'image');
  assert.equal(categoryOf({ name: 'a.bin', type: '' }), 'other');
  assert.equal(extLabel('report.final.pdf'), 'PDF');
  assert.equal(extLabel('README'), 'FILE');
  assert.equal(extLabel('archive.verylongext'), 'FILE');
});
