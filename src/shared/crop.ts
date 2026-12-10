// Crop rectangle math. All rectangles are in source-pixel space of the
// orientation-corrected image (what createImageBitmap(..., {imageOrientation:
// 'from-image'}) returns), with integer coordinates.

export interface Rect { x: number; y: number; w: number; h: number }
export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

const MIN = 1;
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

export function fullRect(width: number, height: number): Rect {
  return { x: 0, y: 0, w: width, h: height };
}

export function clampRect(r: Rect, width: number, height: number): Rect {
  const w = clamp(Math.round(r.w), MIN, width);
  const h = clamp(Math.round(r.h), MIN, height);
  return { x: clamp(Math.round(r.x), 0, width - w), y: clamp(Math.round(r.y), 0, height - h), w, h };
}

export function moveRect(r: Rect, dx: number, dy: number, width: number, height: number): Rect {
  return clampRect({ ...r, x: r.x + dx, y: r.y + dy }, width, height);
}

export function resizeRect(r: Rect, handle: Handle, dx: number, dy: number, width: number, height: number): Rect {
  let left = r.x, top = r.y, right = r.x + r.w, bottom = r.y + r.h;
  if (handle.includes('w')) left = clamp(Math.round(left + dx), 0, right - MIN);
  if (handle.includes('e')) right = clamp(Math.round(right + dx), left + MIN, width);
  if (handle.includes('n')) top = clamp(Math.round(top + dy), 0, bottom - MIN);
  if (handle.includes('s')) bottom = clamp(Math.round(bottom + dy), top + MIN, height);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** Rectangle spanned by two points (source px), snapped outward to whole pixels. */
export function rectFromPoints(ax: number, ay: number, bx: number, by: number, width: number, height: number): Rect {
  const left = clamp(Math.floor(Math.min(ax, bx)), 0, width - MIN);
  const top = clamp(Math.floor(Math.min(ay, by)), 0, height - MIN);
  const right = clamp(Math.ceil(Math.max(ax, bx)), left + MIN, width);
  const bottom = clamp(Math.ceil(Math.max(ay, by)), top + MIN, height);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * Map a point in a rendered preview (CSS px relative to the preview's
 * top-left) to source pixels. displayWidth/Height are the preview's rendered
 * size, so any scaling — fit-to-box, page zoom, device pixel ratio — cancels.
 */
export function displayToSource(px: number, py: number, displayWidth: number, displayHeight: number, width: number, height: number): { x: number; y: number } {
  return {
    x: clamp((px / displayWidth) * width, 0, width),
    y: clamp((py / displayHeight) * height, 0, height),
  };
}

export function sourceToDisplay(r: Rect, displayWidth: number, displayHeight: number, width: number, height: number): Rect {
  const sx = displayWidth / width, sy = displayHeight / height;
  return { x: r.x * sx, y: r.y * sy, w: r.w * sx, h: r.h * sy };
}

/** Largest size of a width×height box that fits in maxW×maxH without upscaling. */
export function fitSize(width: number, height: number, maxW: number, maxH: number): { w: number; h: number } {
  const s = Math.min(maxW / width, maxH / height, 1);
  return { w: Math.max(1, Math.round(width * s)), h: Math.max(1, Math.round(height * s)) };
}

/**
 * Keyboard adjustment. Arrow keys move the rectangle; with Alt they move the
 * right/bottom edge instead (resize). Shift multiplies the step by 10.
 */
export function nudge(r: Rect, key: string, opts: { shift: boolean; alt: boolean }, width: number, height: number): Rect | null {
  const step = opts.shift ? 10 : 1;
  const d: Record<string, [number, number]> = {
    ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step],
  };
  const delta = d[key];
  if (!delta) return null;
  if (opts.alt) return resizeRect(r, 'se', delta[0], delta[1], width, height);
  return moveRect(r, delta[0], delta[1], width, height);
}

/** Crop rectangle in a captured bitmap for a selection made in CSS pixels. */
export function viewportToBitmap(sel: Rect, viewport: { width: number; height: number }, bitmap: { width: number; height: number }): Rect {
  const sx = bitmap.width / viewport.width;
  const sy = bitmap.height / viewport.height;
  const left = Math.round(sel.x * sx), top = Math.round(sel.y * sy);
  const right = Math.round((sel.x + sel.w) * sx), bottom = Math.round((sel.y + sel.h) * sy);
  return clampRect({ x: left, y: top, w: right - left, h: bottom - top }, bitmap.width, bitmap.height);
}
