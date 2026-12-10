// Rasterises the SVG icon sources to the PNG sizes Chrome uses, with Chromium.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const dir = path.join(root, 'assets/icons');
const outDir = path.join(dir, 'png');
fs.mkdirSync(outDir, { recursive: true });
const master = fs.readFileSync(path.join(dir, 'sleight.svg'), 'utf8');
const small = fs.readFileSync(path.join(dir, 'sleight-16.svg'), 'utf8');

// size → [source, inset in px]. The 128 px store icon keeps a margin, per Chrome Web Store guidance.
const jobs = { 16: [small, 0], 32: [master, 0], 48: [master, 0], 128: [master, 8] };

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/opt/pw-browsers/chromium' });
const page = await browser.newPage();
for (const [size, [svg, inset]] of Object.entries(jobs)) {
  const b64 = await page.evaluate(async ({ svg, size, inset }) => {
    const img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await img.decode();
    const c = document.createElement('canvas');
    c.width = c.height = size;
    c.getContext('2d').drawImage(img, inset, inset, size - inset * 2, size - inset * 2);
    return c.toDataURL('image/png').split(',')[1];
  }, { svg, size: Number(size), inset });
  fs.writeFileSync(path.join(outDir, `sleight-${size}.png`), Buffer.from(b64, 'base64'));
}
await browser.close();
// The in-page glyph used by Sleight's own pages.
fs.copyFileSync(path.join(dir, 'sleight.svg'), path.join(dir, 'glyph.svg'));
console.log('Icons written to', path.relative(root, outDir));
