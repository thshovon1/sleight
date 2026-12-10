import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acceptsFile, acceptsImages, describeAccept, eligibility, formatLabel, imageOutputFor, parseAccept } from '../../src/shared/accept.ts';

const facts = (accept: string, extra: Partial<{ type: string; disabled: boolean; directory: boolean }> = {}) =>
  ({ type: 'file', accept, disabled: false, directory: false, ...extra });

test('every file field opens Sleight: images, documents, any file, video, camera fields', () => {
  for (const accept of ['image/*', 'image/png,image/jpeg', '.jpg, .png', 'IMAGE/PNG', '', '*/*', 'image/*,.pdf,.docx', '.pdf,application/pdf', 'video/*']) {
    const e = eligibility(facts(accept));
    assert.equal(e.mode, 'open', accept);
  }
  assert.equal(parseAccept('image/*,.pdf').kind, 'mixed');
  assert.equal(parseAccept('.pdf').kind, 'none');
});

test('folder pickers, disabled fields and other inputs are left alone', () => {
  assert.deepEqual(eligibility(facts('image/*', { directory: true })), { mode: 'never', reason: 'directory' });
  assert.deepEqual(eligibility(facts('image/*', { disabled: true })), { mode: 'never', reason: 'disabled' });
  assert.deepEqual(eligibility(facts('image/*', { type: 'text' })), { mode: 'never', reason: 'not-file' });
});

test('the clipboard is offered only to fields that take pictures, in a format Sleight can write', () => {
  assert.equal(acceptsImages(parseAccept('image/*')), true);
  assert.equal(acceptsImages(parseAccept('')), true);
  assert.equal(acceptsImages(parseAccept('image/*,.pdf')), true);
  assert.equal(acceptsImages(parseAccept('.pdf')), false);
  assert.equal(acceptsImages(parseAccept('video/*')), false);
  assert.deepEqual(imageOutputFor(parseAccept('image/*')), { type: 'image/png', ext: '.png' });
  assert.deepEqual(imageOutputFor(parseAccept('')), { type: 'image/png', ext: '.png' });
  assert.deepEqual(imageOutputFor(parseAccept('image/jpeg')), { type: 'image/jpeg', ext: '.jpg' });
  assert.deepEqual(imageOutputFor(parseAccept('.jpg,.jpeg')), { type: 'image/jpeg', ext: '.jpg' });
  assert.deepEqual(imageOutputFor(parseAccept('image/webp')), { type: 'image/webp', ext: '.webp' });
  assert.equal(imageOutputFor(parseAccept('image/gif')), null);
  assert.equal(imageOutputFor(parseAccept('.pdf')), null);
});

test('acceptsFile honours MIME types, wildcards, extensions and aliases', () => {
  const jpeg = parseAccept('image/jpeg');
  assert.equal(acceptsFile(jpeg, { name: 'a.jpg', type: 'image/jpeg' }), true);
  assert.equal(acceptsFile(jpeg, { name: 'a.png', type: 'image/png' }), false);
  assert.equal(acceptsFile(parseAccept('image/jpg'), { name: 'a.jpg', type: 'image/jpeg' }), true);
  assert.equal(acceptsFile(parseAccept('image/*'), { name: 'x.webp', type: 'image/webp' }), true);
  assert.equal(acceptsFile(parseAccept('.PNG'), { name: 'Shot.png', type: '' }), true);
  assert.equal(acceptsFile(parseAccept('image/png'), { name: 'noext', type: '' }), false);
  assert.equal(acceptsFile(parseAccept(''), { name: 'x.bin', type: '' }), true);
  assert.equal(acceptsFile(parseAccept('image/png;q=1'), { name: 'a.png', type: 'image/png' }), true);
});

test('labels', () => {
  assert.equal(describeAccept(parseAccept('image/png,image/jpeg,.jpg,.gif')), 'PNG, JPEG, GIF');
  assert.equal(describeAccept(parseAccept('image/*')), 'any image');
  assert.equal(describeAccept(parseAccept('')), 'any file');
  assert.equal(describeAccept(parseAccept('.pdf,application/pdf')), 'PDF');
  assert.equal(describeAccept(parseAccept('image/webp,.webp')), 'WebP');
  assert.equal(formatLabel({ name: 'a.heic', type: '' }), 'HEIC');
  assert.equal(formatLabel({ name: 'a', type: 'image/webp' }), 'WebP');
});
