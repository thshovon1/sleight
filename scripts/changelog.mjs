// Prints one version's section of CHANGELOG.md, for release notes.
//
//   node scripts/changelog.mjs 1.4.1
//
// Exits with an error if the version has no section, so a release can't go out
// without notes.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error('Usage: node scripts/changelog.mjs <x.y.z>');
  process.exit(2);
}

const lines = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8').split('\n');
const heading = new RegExp(`^## \\[?${version.replace(/\./g, '\\.')}\\]?(\\s|$)`);
const start = lines.findIndex((l) => heading.test(l));
if (start < 0) {
  console.error(`CHANGELOG.md has no section for ${version}.`);
  process.exit(1);
}
let end = lines.findIndex((l, i) => i > start && (/^## /.test(l) || /^\[[^\]]+\]: /.test(l)));
if (end < 0) end = lines.length;
process.stdout.write(`${lines.slice(start + 1, end).join('\n').trim()}\n`);
