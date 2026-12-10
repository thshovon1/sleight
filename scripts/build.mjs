// Bundles the extension into dist/ (the unpacked extension folder).
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const src = path.join(root, 'src');
const out = path.join(root, 'dist');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(src, 'manifest.json'), 'utf8'));
const target = `chrome${manifest.minimum_chrome_version}`;

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

await build({
  entryPoints: {
    sw: path.join(src, 'background/sw.ts'),
    content: path.join(src, 'content/content.ts'),
    hook: path.join(src, 'content/hook.ts'),
    capture: path.join(src, 'content/capture.ts'),
    chooser: path.join(src, 'chooser/chooser.ts'),
    encoder: path.join(src, 'chooser/encoder.ts'),
    settings: path.join(src, 'settings/settings.ts'),
    popup: path.join(src, 'popup/popup.ts'),
  },
  outdir: out,
  bundle: true,
  format: 'iife',
  target,
  minify: true,
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'warning',
  define: { __FP_VERSION__: JSON.stringify(pkg.version) },
});

manifest.version = pkg.version;
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

const copy = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); };
for (const page of ['chooser/chooser.html', 'chooser/chooser.css', 'settings/settings.html', 'settings/settings.css', 'popup/popup.html', 'popup/popup.css', 'ui/tokens.css']) {
  copy(path.join(src, page), path.join(out, path.basename(page)));
}
const iconDir = path.join(root, 'assets/icons');
for (const size of [16, 32, 48, 128]) {
  const file = `sleight-${size}.png`;
  const from = path.join(iconDir, 'png', file);
  if (!fs.existsSync(from)) throw new Error(`Missing ${from}. Run npm run icons.`);
  copy(from, path.join(out, 'icons', file));
}
copy(path.join(iconDir, 'glyph.svg'), path.join(out, 'icons', 'glyph.svg'));
console.log(`Built Sleight ${pkg.version} → ${path.relative(root, out)}/ (target ${target})`);
