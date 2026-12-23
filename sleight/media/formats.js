import { accepts } from '../shared/files.js';

export const IMAGE_BYTES = 40 * 1024 ** 2;
const formats = [
  { type: 'image/png', label: 'PNG', ext: '.png' },
  { type: 'image/jpeg', label: 'JPEG', ext: '.jpg' },
  { type: 'image/webp', label: 'WebP', ext: '.webp' }
];

export function outputFormats(file, accept) {
  const base = file.name.replace(/\.[^./]+$/, '').replace(/ \(edited\)$/, '') || 'Image';
  const suffix = accept?.split(',').map(rule => rule.trim().toLowerCase())
    .find(rule => rule === '.jpeg' || rule === '.jpg');
  return formats.map(({ type, ext, label }) => {
    const stem = base + ' (edited)';
    const name = stem + (ext === '.jpg' && suffix ? suffix : ext);
    return { name, type, label, allowed: accepts(accept, { name, type }) };
  });
}
