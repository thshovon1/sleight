import test from 'node:test';
import assert from 'node:assert/strict';
import { bounds, constrain, fitTarget, initialScene, moveCrop, resize, rotate } from '../sleight/media/studio-model.js';
import { withCrop } from '../sleight/media/studio-canvas.js';
import { outputFormats } from '../sleight/media/studio-ui.js';
import { paint } from '../sleight/media/studio-render.js';
import { createRequire } from 'node:module';

test('extension-only fields and mixed MIME rules keep the requested JPEG suffix', () => {
  const file = { name: 'Trial (edited).png' };
  for (const accept of ['.jpeg', 'image/jpeg, .JPEG', '.jpg']) {
    const options = outputFormats(file, accept).filter(c => c.allowed);
    assert.equal(options.length, 1);
    assert.equal(options[0].type, 'image/jpeg');
    assert.equal(options[0].name, accept === '.jpg' ? 'Trial (edited).jpg' : 'Trial (edited).jpeg');
  }
  assert.ok(outputFormats(file, 'image/*').every(c => c.allowed));
  assert.ok(outputFormats(file, '.pdf').every(c => !c.allowed));
});

test('crop bounds round outwards, clamp position and retain at least one pixel', () => {
  const scene = initialScene(100, 50);
  assert.deepEqual(bounds({ x: 7.1, y: 16.01 }, { x: 2.8, y: 4.01 }, scene), { x: 2, y: 4, w: 6, h: 13 });
  assert.deepEqual(constrain({ x: 200, y: 50, w: 50, h: 50 }, scene), { x: 99, y: 49, w: 1, h: 1 });
  assert.deepEqual(moveCrop(scene, 'nw', { x: 0, y: 0 }, { x: 160, y: 200 }), { x: 99, y: 49, w: 1, h: 1 });
});

test('crop movement preserves requested output size, undo state and aspect ratio', () => {
  const original = initialScene(100, 60);
  const cropped = withCrop(original, { x: 5, y: 5, w: 50, h: 30 });
  cropped.output = resize(cropped, 'w', 25, true);
  assert.deepEqual(cropped.output, { w: 25, h: 15 });
  assert.deepEqual(resize(cropped, 'h', 500, false), { w: 25, h: 30 });
  const moved = withCrop(cropped, moveCrop(cropped, 'move', { x: 0, y: 0 }, { x: 200, y: -120 }));
  assert.deepEqual(moved.crop, { x: 50, y: 0, w: 50, h: 30 });
  assert.deepEqual(moved.output, cropped.output);
  assert.deepEqual(original, initialScene(100, 60));
});

test('four quarter turns restore crop, resized output, pen strokes and redactions', () => {
  const scene = withCrop(initialScene(100, 70), { x: 4, y: 3, w: 56, h: 42 });
  scene.output = { w: 40, h: 30 };
  scene.marks = [{ x: 4, y: 7, w: 10, h: 11 }, { points: [{ x: 2, y: 6 }], size: 3 }];
  const turned = rotate(scene);
  assert.deepEqual(turned.marks[0], { x: 52, y: 4, w: 11, h: 10 });
  assert.deepEqual(rotate(rotate(rotate(turned))), scene);
});

test('quality search returns an actual verified result without unnecessary resizing', async () => {
  let count = 0;
  const result = await fitTarget({ w: 100, h: 100, type: 'image/jpeg', quality: .95, limit: 7000 }, (w, h, q) => {
    count++;
    return { size: Math.ceil(w * h * q) };
  });
  assert.ok(count <= 7);
  assert.ok(result.blob.size <= 7000 && result.blob.size > 6800);
  assert.equal(result.w, 100);
});

test('PNG limit scales dimensions, impossible caps fail and uncapped output encodes once', async () => {
  const options = { w: 2000, h: 1000, type: 'image/png', quality: 1, limit: 500000 };
  const result = await fitTarget(options, (w, h) => ({ size: w * h }));
  assert.ok(result.blob.size <= options.limit);
  assert.equal(result.w, 2 * result.h);
  await assert.rejects(fitTarget({ ...options, limit: 1 }, () => ({ size: 500 })), /larger target/);
  let count = 0;
  await fitTarget({ ...options, limit: 0 }, () => ({ size: ++count }));
  assert.equal(count, 1);
});

let createCanvas;
try { ({ createCanvas } = createRequire(import.meta.url)('@napi-rs/canvas')); } catch { /* optional pixel test */ }
test('opaque redaction replaces original pixels before resizing, even after rotation', { skip: !createCanvas }, () => {
  const source = createCanvas(20, 10);
  const raw = source.getContext('2d');
  raw.fillStyle = '#fff';
  raw.fillRect(0, 0, 20, 10);
  const scene = initialScene(20, 10);
  scene.marks.push({ x: 0, y: 0, w: 10, h: 10 });
  const output = createCanvas(10, 20).getContext('2d');
  paint(output, source, rotate(scene));
  const pixel = (ctx, x, y) => [...ctx.getImageData(x, y, 1, 1).data];
  assert.deepEqual(pixel(output, 5, 3), [0, 0, 0, 255]);
  assert.deepEqual(pixel(output, 5, 13), [255, 255, 255, 255]);
  assert.deepEqual(pixel(raw, 1, 1), [255, 255, 255, 255]);
});
