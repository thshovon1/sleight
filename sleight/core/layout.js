import { fileType } from '../shared/files.js';

const visual = type => /^(image|video)\//.test(type);

// Use the field's declared formats first. An unrestricted form should never
// flip layouts as an asynchronous source finishes loading underneath a click.
export function layoutFor(accept, filter = 'all', preference = 'auto') {
  if (preference === 'grid' || preference === 'list') return preference;
  if (filter !== 'all') return ['image', 'video'].includes(filter) ? 'grid' : 'list';
  const types = (accept || '').toLowerCase().split(',').map(value => value.trim())
    .map(value => value.startsWith('.') ? fileType('file' + value) : value)
    .filter(type => type.includes('/') && type !== '*/*');
  return types.length && !types.some(visual) ? 'list' : 'grid';
}

// Limit both extremes. Reserve a full row below the clipboard for photos,
// and leave the title, search and footer in place throughout a search.
export function pickerHeight(view, count, clips) {
  const header = 168;
  const filmstrip = clips > 1 ? 184 : clips ? 100 : 0;
  const results = count === 0 ? 144 : view === 'list'
    ? Math.min(count, 5) * 76 : Math.min(2, Math.ceil(count / 4)) * 164;
  return Math.min(650, Math.max(392, header + filmstrip + results + 80));
}
