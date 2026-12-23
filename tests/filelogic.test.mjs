import test from 'node:test';
import assert from 'node:assert/strict';
import { fileType, category, formatSize, accepts, imageOutput, canEdit } from '../sleight/shared/files.js';
import { filterItems } from '../sleight/core/search.js';

test('known download suffix overrides ambiguous headers, unknown suffix uses clean MIME', () => {
  assert.equal(fileType('Document.PDF', 'application/octet-stream'), 'application/pdf');
  assert.equal(fileType('lecture.pptx', 'application/zip'), 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
  assert.equal(fileType('audio', 'Audio/X-WAV; charset=utf-8'), 'audio/wav');
  assert.equal(fileType('unknown', 'application/octet-stream'), '');
  assert.equal(fileType('unknown', 'bad type'), '');
  assert.equal(fileType('constructor'), '');
  assert.equal(fileType('image.constructor'), '');
});

test('uses one canonical category per file', () => {
  for (const [name, expected] of Object.entries({
    'IMG.HEIC': 'image', 'paper.pdf': 'pdf', 'film.mkv': 'video', 'song.mp3': 'audio',
    'note.txt': 'text', 'code.js': 'text', 'list.csv': 'text', 'sheet.xlsx': 'document',
    'poster.pptx': 'document', 'archive.tar.gz': 'archive', 'unknown.xyz': 'other'
  })) assert.equal(category({name}), expected, name);
});

test('bytes, fractional sizes and unknown values are concise', () => {
  assert.equal(formatSize(0), '0 B');
  assert.equal(formatSize(1024), '1 KB');
  assert.equal(formatSize(1.5 * 1024 ** 2), '1.5 MB');
  assert.equal(formatSize(2 * 1024 ** 3), '2 GB');
  assert.equal(formatSize(-1), '—');
});

test('accept validates literal extensions, MIME aliases, wildcards and compound suffixes', () => {
  const file = {name:'photo.JPG', type:'image/jpeg'};
  for (const rule of ['', '*', '*/*', '  , ', '.Jpg', 'image/jpeg', 'image/*', 'IMAGE/JPG', 'image/pjpeg', '.gif, image/jpeg; q=0.8']) {
    assert.equal(accepts(rule, file), true, rule);
  }
  for (const rule of ['.jpeg', 'video/*', '.gif', 'image/png', '.png, application/pdf']) {
    assert.equal(accepts(rule, file), false, rule);
  }
  assert.equal(accepts('.tar.gz', {name: 'source.TAR.GZ'}), true);
  assert.equal(accepts('.tar.gz', {name: 'source.TAR.GZ.txt'}), false);
  assert.equal(accepts('image/png', {name:'clipboard', type:'image/x-png'}), true);
  assert.equal(accepts('image/*', {name:'unknown'}), false);
  assert.equal(accepts('application/zip', {name:'sample.rar'}), false);
});

test('image export always produces an accepted filename and MIME, honoring .jpeg', () => {
  for (const [rule, ext] of [
    ['', '.png'], ['.jpg', '.jpg'], ['.jpeg', '.jpeg'], ['IMAGE/JPEG, .JPEG', '.jpeg'],
    ['.pdf, .webp', '.webp'], ['image/jpg', '.jpg'], ['image/*', '.png'], ['image/x-png', '.png'],
  ]) {
    const output = imageOutput(rule);
    assert.equal(output.ext, ext);
    const file = {name: 'prepared' + ext, type: output.type};
    assert.equal(fileType(file.name), file.type);
    assert.equal(accepts(rule, file), true);
  }
  for (const rule of ['application/pdf', 'video/*', '.gif,.svg', 'image/avif']) assert.equal(imageOutput(rule), null);
});

test('editing is restricted to candidate raster images without conflicting type hints', () => {
  for (const name of ['a.png', 'image.jpeg', 'sample.webp', 'image.avif', 'a.bmp']) assert.equal(canEdit({name}), true);
  for (const name of ['a.svg', 'a.gif', 'image.heic', 'a.pdf', 'page.html', 'a.apng']) assert.equal(canEdit({name}), false);
  assert.equal(canEdit({name:'photo.jpg',type:'image/jpg'}), true);
  assert.equal(canEdit({name:'photo.jpg',type:'text/html'}), false);
});

test('filtering is stable, Unicode-friendly and never mutates the caller', () => {
  const files = Object.freeze([
    {name: 'résumé-2025.pdf', time: 2},
    {name: 'Resume.docx', time: 5},
    {name: 'second.png', time: 5},
    {name: 'বাংলা.png', time: 6},
    {name: 'my_resume.txt', time: 10},
  ].map(Object.freeze));
  assert.deepEqual(filterItems(files), [files[4], files[3], files[1], files[2], files[0]]);
  assert.deepEqual(filterItems(files, {query: 'RESUME'}), [files[1], files[0], files[4]]);
  assert.deepEqual(filterItems(files, {query: 'rsm pdf'}), [files[0]]);
  assert.deepEqual(filterItems(files, {query: 'বাংলা', kind:'image'}), [files[3]]);
  assert.deepEqual(filterItems(files, {query: 'wrong', kind:'pdf'}), []);
  assert.deepEqual(filterItems(files, {query: 'image'}), [files[3], files[2]]);
});

test('local dates use calendar days across month and year boundaries', () => {
  const today = new Date();
  const previous = new Date(today.getFullYear(), today.getMonth(), today.getDate()-1, 12);
  const files = [
    {name:'s.png', time:today.getTime()},
    {name:'t.png', time:previous.getTime()},
    {name:'u.png', time:new Date(2020,0,1,0,1).getTime()},
  ];
  assert.deepEqual(filterItems(files, {query:'today'}), [files[0]]);
  assert.deepEqual(filterItems(files, {query:'yesterday png'}), [files[1]]);
  assert.deepEqual(filterItems(files, {query:'2020-01-01'}), [files[2]]);
});
