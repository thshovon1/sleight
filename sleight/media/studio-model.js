// Geometry stays in oriented source pixels. The preview is only a scaled view.
export const clamp = (n, low, high) => Math.min(high, Math.max(low, n));

export function initialScene(width, height) {
  return {
    width, height, turns: 0, marks: [],
    crop: { x: 0, y: 0, w: width, h: height },
    output: { w: width, h: height }
  };
}

export function constrain(box, { width, height }) {
  const x = clamp(Math.round(box.x), 0, width - 1);
  const y = clamp(Math.round(box.y), 0, height - 1);
  return {
    x, y,
    w: clamp(Math.round(box.w), 1, width - x),
    h: clamp(Math.round(box.h), 1, height - y)
  };
}

export function bounds(a, b, scene) {
  const x = Math.floor(Math.min(a.x, b.x));
  const y = Math.floor(Math.min(a.y, b.y));
  return constrain({
    x, y, w: Math.ceil(Math.max(a.x, b.x)) - x, h: Math.ceil(Math.max(a.y, b.y)) - y
  }, scene);
}

export function moveCrop(scene, mode, start, end) {
  if (mode === 'new') return bounds(start, end, scene);
  const { crop, width, height } = scene;
  const dx = Math.round(end.x - start.x);
  const dy = Math.round(end.y - start.y);
  if (mode === 'move') {
    return {
      ...crop, x: clamp(crop.x + dx, 0, width - crop.w),
      y: clamp(crop.y + dy, 0, height - crop.h)
    };
  }
  const right = crop.x + crop.w, bottom = crop.y + crop.h;
  const x = mode.includes('w') ? clamp(crop.x + dx, 0, right - 1) : crop.x;
  const y = mode.includes('n') ? clamp(crop.y + dy, 0, bottom - 1) : crop.y;
  const r = mode.includes('e') ? clamp(right + dx, x + 1, width) : right;
  const b = mode.includes('s') ? clamp(bottom + dy, y + 1, height) : bottom;
  return { x, y, w: r - x, h: b - y };
}

export function resize(scene, key, value, locked) {
  const { output, crop } = scene;
  const other = key === 'w' ? 'h' : 'w';
  const n = clamp(Math.round(value), 1, crop[key]);
  const scaled = Math.max(1, Math.round(crop[other] * n / crop[key]));
  return { ...output, [key]: n, [other]: locked ? scaled : output[other] };
}

export function rotate(scene) {
  const { width, height, crop, marks, turns, output } = scene;
  const turnRect = ({ x, y, w, h }) => ({ x: height - y - h, y: x, w: h, h: w });
  const turnPoint = ({ x, y }) => ({ x: height - y, y: x });
  return {
    width: height, height: width, turns: (turns + 1) % 4,
    crop: turnRect(crop), output: { w: output.h, h: output.w },
    marks: marks.map(mark => mark.points
      ? { ...mark, points: mark.points.map(turnPoint) }
      : turnRect(mark))
  };
}

// Try the requested quality, then find the highest fitting quality at the
// current size. Only reduce dimensions if quality alone cannot meet the cap.
export async function fitTarget({ w, h, type, quality, limit }, encode) {
  const min = type === 'image/png' ? quality : Math.min(quality, 0.42);
  for (let pass = 0; pass < 6; pass++) {
    let blob = await encode(w, h, quality);
    if (!limit || blob.size <= limit) return { blob, w, h, quality };
    if (min < quality) {
      blob = await encode(w, h, min);
      if (blob.size <= limit) {
        let low = min, high = quality;
        for (let i = 0; i < 5; i++) {
          const mid = (low + high) / 2;
          const candidate = await encode(w, h, mid);
          if (candidate.size <= limit) {
            blob = candidate;
            low = mid;
          } else high = mid;
        }
        return { blob, w, h, quality: low };
      }
    }
    if (w === 1 && h === 1) break;
    const factor = Math.min(0.85, 0.92 * Math.sqrt(limit / blob.size));
    w = Math.max(1, Math.floor(w * factor));
    h = Math.max(1, Math.floor(h * factor));
  }
  throw new Error('Try a larger target or a smaller image.');
}
