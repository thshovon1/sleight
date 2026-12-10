// Packages the built extension (dist/) for release:
//   release/sleight-<version>/      the unpacked extension folder (Load unpacked)
//   release/sleight-<version>.zip   the same files, manifest.json at the root
//   release/sleight-<version>.zip.sha256
// Run `npm run build` first (or `npm run release`, which builds and packages).
// The ZIP is reproducible: sorted entries and fixed timestamps.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const dist = path.join(root, 'dist');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const fail = (msg) => { console.error(`package: ${msg}`); process.exit(1); };

// ---- check what is about to ship -------------------------------------------------
if (!fs.existsSync(path.join(dist, 'manifest.json'))) fail('dist/ is missing: run npm run build first');
const manifest = JSON.parse(fs.readFileSync(path.join(dist, 'manifest.json'), 'utf8'));
if (manifest.version !== pkg.version) fail(`dist/ was built for ${manifest.version}, package.json says ${pkg.version}: rebuild`);

function listFiles(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? listFiles(p, base) : [path.relative(base, p).split(path.sep).join('/')];
  }).sort();
}
const files = listFiles(dist);

const referenced = [
  manifest.background.service_worker,
  manifest.action.default_popup,
  manifest.options_ui.page,
  ...Object.values(manifest.icons),
  ...Object.values(manifest.action.default_icon),
  ...manifest.web_accessible_resources.flatMap((w) => w.resources),
  ...(manifest.content_scripts ?? []).flatMap((c) => [...(c.js ?? []), ...(c.css ?? [])]),
];
for (const html of files.filter((f) => f.endsWith('.html'))) {
  const text = fs.readFileSync(path.join(dist, html), 'utf8');
  for (const m of text.matchAll(/(?:src|href)="([^"#?]+)"/g)) referenced.push(m[1]);
}
for (const js of files.filter((f) => f.endsWith('.js'))) {
  const text = fs.readFileSync(path.join(dist, js), 'utf8');
  for (const m of text.matchAll(/new (?:Shared)?Worker\(\s*["'`]([^"'`]+)["'`]/g)) referenced.push(m[1]);
}
for (const ref of new Set(referenced)) {
  if (/^[a-z]+:/i.test(ref)) fail(`${ref} is a remote or absolute URL: everything must ship inside the extension`);
  if (!files.includes(ref.replace(/^\//, ''))) fail(`the manifest or a page refers to ${ref}, which is not in dist/`);
}
for (const f of files) {
  if (f.endsWith('.map') || f.endsWith('.ts')) fail(`${f} should not ship`);
  if (/\.(js|css|html)$/.test(f)) {
    const text = fs.readFileSync(path.join(dist, f), 'utf8');
    const remote = text.match(/https?:\/\/(?!\*\/|\*\.)[a-z0-9.-]+\.[a-z]{2,}[^\s"'`)]*/i);
    if (remote) fail(`${f} mentions ${remote[0]}: Sleight loads nothing from the network`);
  }
}

// ---- unpacked folder -------------------------------------------------------------
const name = `sleight-${pkg.version}`;
const outDir = path.join(root, 'release');
const folder = path.join(outDir, name);
fs.rmSync(folder, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
fs.cpSync(dist, folder, { recursive: true });

// ---- ZIP (stored with deflate, fixed timestamps) ---------------------------------
const DOS_TIME = 0;                                // 00:00:00
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1; // 2026-01-01
const locals = [];
const centrals = [];
let offset = 0;
for (const f of files) {
  const data = fs.readFileSync(path.join(dist, f));
  const deflated = zlib.deflateRawSync(data, { level: 9 });
  const useDeflate = deflated.length < data.length;
  const body = useDeflate ? deflated : data;
  const nameBuf = Buffer.from(f, 'utf8');
  const crc = zlib.crc32(data) >>> 0;

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);              // version needed
  local.writeUInt16LE(0x0800, 6);          // UTF-8 names
  local.writeUInt16LE(useDeflate ? 8 : 0, 8);
  local.writeUInt16LE(DOS_TIME, 10);
  local.writeUInt16LE(DOS_DATE, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(body.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  local.writeUInt16LE(0, 28);
  locals.push(local, nameBuf, body);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(0x0314, 4);        // made by: Unix, 2.0
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x0800, 8);
  central.writeUInt16LE(useDeflate ? 8 : 0, 10);
  central.writeUInt16LE(DOS_TIME, 12);
  central.writeUInt16LE(DOS_DATE, 14);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(body.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  central.writeUInt16LE(0, 30);            // extra
  central.writeUInt16LE(0, 32);            // comment
  central.writeUInt16LE(0, 34);            // disk
  central.writeUInt16LE(0, 36);            // internal attributes
  central.writeUInt32LE((0o100644 << 16) >>> 0, 38); // -rw-r--r--
  central.writeUInt32LE(offset, 42);
  centrals.push(central, nameBuf);
  offset += local.length + nameBuf.length + body.length;
}
const centralSize = centrals.reduce((n, b) => n + b.length, 0);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(centralSize, 12);
end.writeUInt32LE(offset, 16);
const zip = Buffer.concat([...locals, ...centrals, end]);
const zipPath = path.join(outDir, `${name}.zip`);
fs.writeFileSync(zipPath, zip);
const sha = crypto.createHash('sha256').update(zip).digest('hex');
fs.writeFileSync(`${zipPath}.sha256`, `${sha}  ${name}.zip\n`);

const rel = (p) => path.relative(root, p).split(path.sep).join('/');
console.log(`Packaged Sleight ${pkg.version} (Chrome ${manifest.minimum_chrome_version}+), ${files.length} files`);
console.log(`  ${rel(folder)}/   unpacked extension (Load unpacked)`);
console.log(`  ${rel(zipPath)}   ${(zip.length / 1024).toFixed(1)} KB, sha256 ${sha}`);
