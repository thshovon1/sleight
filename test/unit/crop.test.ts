import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clampRect, displayToSource, fitSize, moveRect, nudge, rectFromPoints, resizeRect, sourceToDisplay, viewportToBitmap } from '../../src/shared/crop.ts';

test('rectangles stay inside the image with at least one pixel', () => {
  assert.deepEqual(clampRect({ x: -5, y: 290, w: 500, h: 0 }, 400, 300), { x: 0, y: 290, w: 400, h: 1 });
  assert.deepEqual(clampRect({ x: 0, y: 350, w: 10, h: 10 }, 400, 300), { x: 0, y: 290, w: 10, h: 10 });
  assert.deepEqual(moveRect({ x: 10, y: 10, w: 100, h: 100 }, 1000, -1000, 400, 300), { x: 300, y: 0, w: 100, h: 100 });
  assert.deepEqual(resizeRect({ x: 10, y: 10, w: 100, h: 100 }, 'nw', 500, 500, 400, 300), { x: 109, y: 109, w: 1, h: 1 });
  assert.deepEqual(rectFromPoints(250.4, 100.6, 50.2, 20.9, 400, 300), { x: 50, y: 20, w: 201, h: 81 });
});

test('display ↔ source mapping cancels any scaling', () => {
  const p = displayToSource(100, 75, 200, 150, 4000, 3000);
  assert.deepEqual(p, { x: 2000, y: 1500 });
  assert.deepEqual(sourceToDisplay({ x: 2000, y: 1500, w: 400, h: 300 }, 200, 150, 4000, 3000), { x: 100, y: 75, w: 20, h: 15 });
  assert.deepEqual(fitSize(4000, 3000, 380, 320), { w: 380, h: 285 });
  assert.deepEqual(fitSize(100, 50, 380, 320), { w: 100, h: 50 });
});

test('keyboard nudges', () => {
  const r = { x: 0, y: 0, w: 400, h: 300 };
  assert.deepEqual(nudge(r, 'ArrowLeft', { shift: true, alt: true }, 400, 300), { x: 0, y: 0, w: 390, h: 300 });
  assert.deepEqual(nudge({ x: 0, y: 0, w: 390, h: 300 }, 'ArrowRight', { shift: false, alt: false }, 400, 300), { x: 1, y: 0, w: 390, h: 300 });
  assert.equal(nudge(r, 'Enter', { shift: false, alt: false }, 400, 300), null);
});

test('selection in CSS pixels → bitmap pixels at any device scale', () => {
  assert.deepEqual(viewportToBitmap({ x: 150, y: 150, w: 100, h: 100 }, { width: 1280, height: 800 }, { width: 2560, height: 1600 }), { x: 300, y: 300, w: 200, h: 200 });
  assert.deepEqual(viewportToBitmap({ x: 10.3, y: 0, w: 33.4, h: 20 }, { width: 1000, height: 500 }, { width: 1250, height: 625 }), { x: 13, y: 0, w: 42, h: 25 });
});
