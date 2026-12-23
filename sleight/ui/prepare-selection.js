import { IMAGE_BYTES } from '../media/formats.js';
import { accepts, canEdit, imageOutput } from '../shared/files.js';
import { notify } from './elements.js';

// Validate every result before touching the selection. Saved originals remain
// intact and any selected capture keeps its cleanup token through conversion.
export function applyPrepared(app, items, results) {
  if (results.length !== items.length || results.some(file =>
    file !== null && (!(file instanceof File) || !accepts(app.session.field.accept, file)))) {
    throw new Error('Check the formats before using the prepared copies.');
  }
  const originals = [];
  const files = [];
  const captures = [];
  for (const [index, file] of results.entries()) {
    if (!file) continue;
    const item = items[index];
    originals.push(app.catalog.choice(item).id);
    files.push(file);
    captures.push(item.source === 'capture' ? item.createdAt : item.captureTime);
  }
  if (!files.length) return 0;
  const copies = app.catalog.add(files, 'edit', captures);
  app.selection.applyCopies(new Map(originals.map((id, i) => [id, copies[i]])));
  return files.length;
}

export async function prepareSelection(app, items = app.selection.items) {
  if (!items.length) return;
  const {prepareFiles} = await import('./prepare.js');
  app.session.resize(true);
  try {
    const results = await prepareFiles(items, {field: app.session.field});
    if (!results) return;
    const count = applyPrepared(app, items, results);
    if (count) {
      app.go('recent');
      notify(count === 1 ? 'Prepared copy selected.' : count + ' prepared copies selected.');
    }
  } finally {
    app.session.resize(false);
  }
}

export function needsPreparation(field, item) {
  return field.maxBytes >= 1000 && item.size > field.maxBytes && item.size <= IMAGE_BYTES &&
    canEdit(item) && Boolean(imageOutput(field.accept));
}
