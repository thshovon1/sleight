// Makes the README pictures in docs/media from the real extension.
//
//   npm run media                 capture (test/e2e/media.spec.ts), then compose
//   npm run media -- --compose    compose again from the last capture
//
// Capturing runs Chrome headed (under Xvfb on Linux), because copied files need
// the real system clipboard (xclip). Composing frames the captures: the hero in
// a plain browser window, the panel pictures on matching cards, and the social
// preview. Everything is drawn here; no picture comes from anywhere else.
import { chromium } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const raw = process.env.SLEIGHT_MEDIA_DIR ?? path.join(root, '.cache', 'media'); // test-results/ is emptied by every test run
const out = path.join(root, 'docs', 'media');
const preinstalled = '/opt/pw-browsers/chromium';
const chrome = process.env.CHROME_PATH ?? (fs.existsSync(preinstalled) ? preinstalled : chromium.executablePath());

if (!process.argv.includes('--compose')) {
  const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'e2e-min.mjs'), chrome, 'test/e2e/media.spec.ts'], {
    stdio: 'inherit', cwd: root, env: { ...process.env, SLEIGHT_MEDIA: '1', SLEIGHT_MEDIA_DIR: raw },
  });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

const need = ['hero', 'copied', 'select', 'crop', 'menu'].flatMap((n) => [`${n}-light.png`, `${n}-dark.png`]);
const missing = need.filter((f) => !fs.existsSync(path.join(raw, f)));
if (missing.length) {
  console.error(`Missing captures in ${raw}: ${missing.join(', ')}`);
  process.exit(1);
}
fs.mkdirSync(out, { recursive: true });

const dataUrl = (file, type = 'image/png') => `data:${type};base64,${fs.readFileSync(file).toString('base64')}`;
const icon = dataUrl(path.join(root, 'assets', 'icons', 'sleight.svg'), 'image/svg+xml');
const shot = (name) => dataUrl(path.join(raw, name));

/** Width and height of a PNG, in pixels. */
function pngSize(file) {
  const b = fs.readFileSync(file);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

const THEME = {
  light: {
    canvas: 'radial-gradient(1200px 600px at 12% -10%, rgba(90,141,255,.20), transparent 60%), radial-gradient(900px 600px at 105% 110%, rgba(91,63,234,.16), transparent 60%), linear-gradient(180deg, #f7f8fc, #eef1f8)',
    card: 'radial-gradient(700px 400px at 0% 0%, rgba(90,141,255,.13), transparent 60%), radial-gradient(600px 400px at 100% 100%, rgba(91,63,234,.10), transparent 60%), linear-gradient(180deg, #f6f7fb, #eef0f6)',
    chrome: '#e9ecf2', chromeLine: 'rgba(17,24,39,.08)', tab: '#ffffff', toolbar: '#ffffff', field: '#f1f3f7',
    text: '#1a1d23', text2: '#5d6470', glyph: '#5d6470', windowShadow: '0 0 0 1px rgba(17,24,39,.10), 0 24px 60px -12px rgba(17,24,39,.28), 0 60px 120px -40px rgba(60,72,140,.35)',
  },
  dark: {
    canvas: 'radial-gradient(1200px 600px at 12% -10%, rgba(90,141,255,.22), transparent 60%), radial-gradient(900px 600px at 105% 110%, rgba(91,63,234,.22), transparent 60%), linear-gradient(180deg, #0f1116, #0b0c10)',
    card: 'radial-gradient(700px 400px at 0% 0%, rgba(90,141,255,.16), transparent 60%), radial-gradient(600px 400px at 100% 100%, rgba(91,63,234,.16), transparent 60%), linear-gradient(180deg, #14161c, #0f1014)',
    chrome: '#1d1f25', chromeLine: 'rgba(255,255,255,.07)', tab: '#2a2d34', toolbar: '#2a2d34', field: '#1d1f25',
    text: '#e8eaee', text2: '#9aa1ad', glyph: '#aab0bb', windowShadow: '0 0 0 1px rgba(255,255,255,.08), 0 24px 60px -12px rgba(0,0,0,.6), 0 60px 120px -40px rgba(40,50,140,.5)',
  },
};

const BASE = `*{box-sizing:border-box;margin:0}html,body{width:100%;height:100%}body{font:14px/1.4 Inter,"Segoe UI",system-ui,sans-serif;-webkit-font-smoothing:antialiased}`;
const svg = (d, t, w = 16) => `<svg width="${w}" height="${w}" viewBox="0 0 16 16" fill="none" stroke="${t.glyph}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

/** The hero: the capture in a plain, made-up browser window (no real browser's look). */
function heroHtml(scheme) {
  const t = THEME[scheme];
  const W = 1200, H = 800; // the capture's size in CSS pixels
  return `<style>${BASE}
  body{background:transparent}
  .canvas{width:100%;height:100%;border-radius:24px;background:${t.canvas};display:grid;place-items:center;overflow:hidden}
  .win{width:${W}px;border-radius:14px;overflow:hidden;box-shadow:${t.windowShadow};background:${t.toolbar}}
  .tabs{height:40px;background:${t.chrome};display:flex;align-items:flex-end;padding:0 0 0 10px;gap:6px}
  .tab{height:32px;width:240px;background:${t.tab};border-radius:10px 10px 0 0;display:flex;align-items:center;gap:9px;padding:0 12px;color:${t.text};font-size:12.5px}
  .fav{width:14px;height:14px;border-radius:4px;background:linear-gradient(135deg,#0f766e,#0e7490)}
  .tab span{flex:1}
  .plus{height:32px;display:grid;place-items:center;width:28px}
  .ctl{margin-left:auto;display:flex;align-self:stretch}
  .ctl div{width:46px;display:grid;place-items:center}
  .bar{height:44px;display:flex;align-items:center;gap:6px;padding:0 10px;border-bottom:1px solid ${t.chromeLine}}
  .bar .b{width:30px;height:30px;display:grid;place-items:center;border-radius:8px}
  .url{flex:1;height:32px;border-radius:16px;background:${t.field};display:flex;align-items:center;gap:8px;padding:0 14px;color:${t.text};font-size:13px;margin:0 6px}
  .url i{font-style:normal;color:${t.text2}}
  .ext{width:30px;height:30px;display:grid;place-items:center;border-radius:8px}
  .ext img{width:18px;height:18px}
  .me{width:24px;height:24px;border-radius:50%;background:linear-gradient(135deg,#a3bbff,#9a86f4);margin:0 4px 0 2px}
  .page{display:block;width:${W}px;height:${H}px}
  </style>
  <div class="canvas"><div class="win">
    <div class="tabs">
      <div class="tab"><div class="fav"></div><span>Report a problem</span>${svg('<path d="M5 5l6 6M11 5l-6 6"/>', t, 12)}</div>
      <div class="plus">${svg('<path d="M8 3.5v9M3.5 8h9"/>', t, 14)}</div>
      <div class="ctl"><div>${svg('<path d="M4 8h8"/>', t, 14)}</div><div>${svg('<rect x="4" y="4" width="8" height="8" rx="1.5"/>', t, 13)}</div><div>${svg('<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>', t, 14)}</div></div>
    </div>
    <div class="bar">
      <div class="b">${svg('<path d="M9.5 3.5L5 8l4.5 4.5"/>', t)}</div>
      <div class="b">${svg('<path d="M6.5 3.5L11 8l-4.5 4.5"/>', t)}</div>
      <div class="b">${svg('<path d="M12.5 8a4.5 4.5 0 1 1-1.3-3.2M12.5 3v2.5H10"/>', t)}</div>
      <div class="url">${svg('<rect x="4" y="7" width="8" height="6" rx="1.5"/><path d="M5.8 7V5.5a2.2 2.2 0 0 1 4.4 0V7"/>', t, 13)}<span>helpdesk.example<i>/new</i></span></div>
      <div class="ext"><img src="${icon}" alt=""></div>
      <div class="me"></div>
    </div>
    <img class="page" src="${shot(`hero-${scheme}.png`)}">
  </div></div>`;
}

/** A panel capture (transparent, with its own shadow) centred on a card. */
function cardHtml(name, scheme, W, H) {
  const t = THEME[scheme];
  const { w, h } = pngSize(path.join(raw, `${name}-${scheme}.png`));
  const pad = 28;
  const scale = Math.min((W - 2 * pad) / (w / 2), (H - 2 * pad) / (h / 2), 1);
  return `<style>${BASE}
  body{background:transparent}
  .card{width:${W}px;height:${H}px;border-radius:20px;background:${t.card};display:grid;place-items:center;overflow:hidden;box-shadow:inset 0 0 0 1px ${t.chromeLine}}
  img{width:${(w / 2) * scale}px;height:${(h / 2) * scale}px}
  </style><div class="card"><img src="${shot(`${name}-${scheme}.png`)}"></div>`;
}

/** The repository's social preview (Settings, Social preview): 1280 by 640. */
function socialHtml() {
  const t = THEME.dark;
  const { w, h } = pngSize(path.join(raw, 'copied-dark.png'));
  return `<style>${BASE}
  body{background:${t.canvas};color:#fff;overflow:hidden;position:relative}
  .copy{position:absolute;left:84px;top:0;bottom:0;width:500px;display:flex;flex-direction:column;justify-content:center}
  .mark{width:84px;height:84px;margin:0 0 26px -6px;filter:drop-shadow(0 10px 24px rgba(91,63,234,.45))}
  h1{font:700 72px/1 "Inter Display",Inter,sans-serif;letter-spacing:-.035em}
  p{margin-top:20px;font-size:25px;line-height:1.38;color:#c3c8d2;letter-spacing:-.01em}
  .chips{display:flex;flex-wrap:wrap;gap:10px;margin-top:30px}
  .chips span{font-size:15px;color:#dfe3ea;padding:7px 13px;border-radius:999px;background:rgba(255,255,255,.07);box-shadow:inset 0 0 0 1px rgba(255,255,255,.10)}
  .shot{position:absolute;left:600px;top:50%;transform:translateY(-50%);width:${w / 2}px;height:${h / 2}px}
  </style>
  <div class="copy">
    <img class="mark" src="${icon}">
    <h1>Sleight</h1>
    <p>Your clipboard and recent downloads, one click away from every upload button.</p>
    <div class="chips"><span>Screenshots</span><span>Copied files</span><span>Downloads</span><span>Private</span></div>
  </div>
  <img class="shot" src="${shot('copied-dark.png')}">`;
}

const browser = await chromium.launch({ executablePath: chrome });
async function render(html, width, height, file, { scale = 2, transparent = false } = {}) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  await page.setContent(`<!doctype html><meta charset="utf-8">${html}`);
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  await page.screenshot({ path: path.join(out, file), omitBackground: transparent });
  await page.close();
  console.log(`docs/media/${file}`);
}

for (const scheme of ['light', 'dark']) {
  await render(heroHtml(scheme), 1344, 980, `hero-${scheme}.png`, { transparent: true });
  for (const name of ['copied', 'select', 'crop', 'menu']) {
    await render(cardHtml(name, scheme, 640, 460), 640, 460, `${name}-${scheme}.png`, { transparent: true });
  }
}
await render(socialHtml(), 1280, 640, 'social-preview.png', { scale: 1 });
await browser.close();
