// Generates the deterministic image fixtures used by the tests and screenshots.
// PNG/GIF are encoded here; JPEG/WebP are encoded by Chromium's canvas.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { encodeGif, encodePng, withExifOrientation } from './lib/png.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(root, 'test/fixtures');
fs.mkdirSync(out, { recursive: true });
const write = (name, buf) => fs.writeFileSync(path.join(out, name), buf);

// Known-pixel grid for crop verification: every pixel encodes its own coordinates.
export const gridColor = (x, y) => [x & 255, y & 255, ((x >> 8) << 7) | ((y >> 8) << 6) | 0x15];
write('grid-400x300.png', encodePng(400, 300, gridColor));

// Transparent PNG: clear background, opaque cobalt disc, half-transparent orange square.
write('transparent.png', encodePng(640, 480, (x, y) => {
  const dx = x - 250, dy = y - 240;
  if (dx * dx + dy * dy < 150 * 150) return [36, 86, 214, 255];
  if (x > 380 && x < 580 && y > 140 && y < 340) return [240, 140, 40, 128];
  return [0, 0, 0, 0];
}, { alpha: true }));

// Long file name, landscape screenshot-like PNG.
write('Quarterly review screenshot - final draft (v3) with the very long descriptive file name from the meeting notes 2026-12-09.png',
  encodePng(1200, 800, (x, y) => (y < 60 ? [32, 36, 44] : x < 220 ? [236, 239, 243] : ((x >> 5) + (y >> 5)) % 2 ? [250, 250, 250] : [242, 244, 247])));

// Two-frame animated GIF (red, then blue).
write('animated.gif', encodeGif(64, 64, [0, 1], [[220, 40, 40], [40, 80, 220], [255, 255, 255], [0, 0, 0]]));

// Minimal valid one-page PDF.
const pdf = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj
trailer<</Root 1 0 R>>
%%EOF
`;
write('cv.pdf', Buffer.from(pdf));

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined) });
const page = await browser.newPage();
async function encode(width, height, draw, type, quality = 0.92) {
  const b64 = await page.evaluate(async ({ width, height, draw, type, quality }) => {
    const c = new OffscreenCanvas(width, height);
    const ctx = c.getContext('2d');
    new Function('ctx', 'w', 'h', draw)(ctx, width, height);
    const blob = await c.convertToBlob({ type, quality });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = ''; for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  }, { width, height, draw: draw.toString().replace(/^[^{]*{|}$/g, ''), type, quality });
  return Buffer.from(b64, 'base64');
}

// Photo-like landscape and portrait scenes.
const scene = (ctx, w, h) => {
  ctx.fillStyle = '#9cc3e6'; ctx.fillRect(0, 0, w, h * 0.6);
  ctx.fillStyle = '#5c8a4a'; ctx.fillRect(0, h * 0.6, w, h * 0.4);
  ctx.fillStyle = '#f2c14e'; ctx.beginPath(); ctx.arc(w * 0.78, h * 0.22, Math.min(w, h) * 0.1, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#6b7a8f'; ctx.beginPath(); ctx.moveTo(0, h * 0.6); ctx.lineTo(w * 0.3, h * 0.25); ctx.lineTo(w * 0.6, h * 0.6); ctx.fill();
  ctx.fillStyle = '#7d8ca3'; ctx.beginPath(); ctx.moveTo(w * 0.35, h * 0.6); ctx.lineTo(w * 0.65, h * 0.3); ctx.lineTo(w, h * 0.6); ctx.fill();
  ctx.fillStyle = '#b5473a'; ctx.fillRect(w * 0.1, h * 0.68, w * 0.18, h * 0.16);
};
write('landscape.jpg', await encode(1600, 900, scene, 'image/jpeg'));
write('portrait.jpg', await encode(900, 1600, scene, 'image/jpeg'));
write('photo.webp', await encode(400, 300, scene, 'image/webp'));

// Stored 320×200 with solid quadrants; EXIF orientation 6 displays it rotated 90° clockwise (200×320).
const quadrants = (ctx, w, h) => {
  ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, w / 2, h / 2);
  ctx.fillStyle = '#00ff00'; ctx.fillRect(w / 2, 0, w / 2, h / 2);
  ctx.fillStyle = '#0000ff'; ctx.fillRect(0, h / 2, w / 2, h / 2);
  ctx.fillStyle = '#ffff00'; ctx.fillRect(w / 2, h / 2, w / 2, h / 2);
};
write('rotated-exif6.jpg', withExifOrientation(await encode(320, 200, quadrants, 'image/jpeg', 0.95), 6));
// The same, big enough that its preview is shrunk.
write('rotated-exif6-large.jpg', withExifOrientation(await encode(1600, 1000, quadrants, 'image/jpeg', 0.95), 6));

await browser.close();
console.log('Fixtures written to', path.relative(root, out));
for (const f of fs.readdirSync(out)) console.log(' ', f, fs.statSync(path.join(out, f)).size);
