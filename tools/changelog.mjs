// Prints one version's section of CHANGELOG.md, for release notes.
//
//   node tools/changelog.mjs 3.0.0
//
// Exits with an error if the version has no section, so a release can't go out without notes.
import { readFileSync } from 'node:fs';

const version = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(version || '')) {
  console.error('Usage: node tools/changelog.mjs <x.y.z>');
  process.exit(2);
}
const lines = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8').split('\n');
const start = lines.findIndex(line => line.replace(/[[\]]/g, '').startsWith(`## ${version} `));
if (start < 0) {
  console.error(`CHANGELOG.md has no section for ${version}.`);
  process.exit(1);
}
const length = lines.slice(start + 1).findIndex(line => /^(## |\[[^\]]+\]: )/.test(line));
console.log(lines.slice(start + 1, length < 0 ? undefined : start + 1 + length).join('\n').trim());
