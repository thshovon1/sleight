import assert from 'node:assert/strict';
import { test } from 'node:test';
import { captureFileName, clipboardFileName, cropFileName, isDecodable, isImageName, isPartialDownload, mayHaveAlpha, mimeFromName, withExtension } from '../../src/shared/names.ts';

test('partial and temporary downloads are recognised', () => {
  for (const n of ['a.jpg.crdownload', 'Unconfirmed 123.crdownload', 'x.png.part', 'y.download', '.DS_Store', '~$doc.png', 'z.tmp', 'w.opdownload']) {
    assert.equal(isPartialDownload(n), true, n);
  }
  for (const n of ['photo.jpg', 'Screenshot 2026-12-09 101010.png', 'part.png']) assert.equal(isPartialDownload(n), false, n);
});

test('image names and MIME types', () => {
  assert.equal(isImageName('A.JPEG'), true);
  assert.equal(isImageName('cv.pdf'), false);
  assert.equal(isImageName('.png'), false);
  assert.equal(mimeFromName('x.jfif'), 'image/jpeg');
  assert.equal(mimeFromName('x.unknown'), '');
  assert.equal(isDecodable('x.heic', ''), false);
  assert.equal(isDecodable('x.png', 'image/png'), true);
  assert.equal(mayHaveAlpha('x.jpg', 'image/jpeg'), false);
  assert.equal(mayHaveAlpha('x.webp', ''), true);
});

test('generated names', () => {
  const d = new Date(2026, 11, 9, 7, 5, 3);
  assert.equal(clipboardFileName(d), 'Screenshot 2026-12-09 070503.png');
  assert.equal(captureFileName(d), 'Capture 2026-12-09 070503.png');
  assert.equal(cropFileName('holiday.jpg'), 'holiday (crop).png');
  assert.equal(cropFileName('holiday (crop).png'), 'holiday (crop).png');
  assert.equal(cropFileName('no-extension'), 'no-extension (crop).png');
  assert.equal(clipboardFileName(d, '.jpg'), 'Screenshot 2026-12-09 070503.jpg');
  assert.equal(cropFileName('holiday.png', '.webp'), 'holiday (crop).webp');
  assert.equal(withExtension('Screenshot 1.png', '.jpg'), 'Screenshot 1.jpg');
  assert.equal(withExtension('photo.JPG', '.jpg'), 'photo.jpg');
  assert.equal(withExtension('no-extension', '.png'), 'no-extension.png');
});

test('document and media types', () => {
  assert.equal(mimeFromName('cv.pdf'), 'application/pdf');
  assert.equal(mimeFromName('budget.xlsx'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.equal(mimeFromName('clip.MP4'), 'video/mp4');
});
