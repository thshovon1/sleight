// Regenerate all toolbar PNGs directly from the SVG used by extension pages.
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const dir = join(__dirname, '../sleight/icons');
const manifest = require('../sleight/manifest.json');

async function build() {
  const source = readFileSync(join(dir, 'glyph.svg'), 'utf8');
  for (const [key, path] of Object.entries(manifest.icons)) {
    const size = Number(key);
    const svg = source.replace('width="128" height="128"', 'width="' + size + '" height="' + size + '"');
    const canvas = createCanvas(size, size);
    canvas.getContext('2d').drawImage(await loadImage(Buffer.from(svg)), 0, 0);
    writeFileSync(join(dir, '..', path), canvas.toBuffer('image/png'));
  }
}
build().catch(error => { console.error(error); process.exitCode = 1; });
