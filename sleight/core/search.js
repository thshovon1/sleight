import { category, fileType } from '../shared/files.js';

const DAY = 86_400_000;
const MAX_TEXT_FILES = 48;
const typeWords = new Map([
  ['image', 'image'], ['images', 'image'], ['photos', 'image'], ['pictures', 'image'],
  ['pdf', 'pdf'], ['pdfs', 'pdf'], ['documents', 'document'], ['archives', 'archive'],
  ['videos', 'video'], ['audio', 'audio'], ['screenshots', 'screenshot'],
]);
const units = {b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3};
const sizeFilter = /(?:^|\s)(under|below|less than|over|above|larger than|at most|at least|[<>]=?)\s*(\d+(?:\.\d+)?)\s*([kmg]?b)\b/g;

// Fold Latin accents without removing combining marks in scripts such as Bangla.
function fold(value) {
  return value.toLowerCase().normalize('NFKD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1');
}

// Local calendar days stay exactly one day apart even across DST boundaries.
function localDay(date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}

function parseQuery(query, kind) {
  const today = localDay(new Date());
  const filters = [];
  if (kind !== 'all') filters.push(row => row.group === kind);
  const words = fold(query).replace(sizeFilter, (_, op, value, unit) => {
    const bytes = Number(value) * units[unit];
    if (op === 'at most' || op === '<=') filters.push(row => row.size <= bytes);
    else if (op === 'at least' || op === '>=') filters.push(row => row.size >= bytes);
    else if (['under', 'below', 'less than', '<'].includes(op)) filters.push(row => row.size < bytes);
    else filters.push(row => row.size > bytes);
    return ' ';
  }).trim().split(/\s+/);
  const terms = [];
  for (const [i, word] of words.entries()) {
    if (!word) continue;
    const value = word.replace(/^(type|date):/, '');
    const group = typeWords.get(value);
    if (word.startsWith('type:')) {
      const suffix = value.replace(/^\./, '');
      const mime = fileType('file.' + suffix) || fileType('', value);
      filters.push(row => row.group === (group || value) ||
        (mime ? row.mime === mime : Boolean(suffix) && row.suffix === suffix));
    } else if (group && group !== 'screenshot') {
      filters.push(row => row.group === group);
    } else if (value === 'today' || value === 'yesterday') {
      const day = today - (value === 'today' ? 0 : DAY);
      filters.push(row => row.day === day);
    } else if (/^\d{4}-\d\d-\d\d$/.test(value)) {
      filters.push(row => row.iso === value);
    } else if (['from', 'on'].includes(word) && /^(today|yesterday|\d{4}-\d\d-\d\d)$/.test(words[i + 1])) {
      continue;
    } else if (i && i + 1 < words.length && ['about', 'containing'].includes(word)) {
      continue;
    } else {
      terms.push(group || value);
    }
  }
  return { filters, terms };
}

function describe(item) {
  const group = category(item);
  const day = item.time > 0 ? localDay(new Date(item.time)) : NaN;
  const iso = Number.isFinite(day) ? new Date(day).toISOString().slice(0, 10) : '';
  const mime = fileType(item.name, item.type);
  const name = fold(item.name);
  const suffix = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '';
  const tags = [group, mime, iso, item.folderName];
  if (item.source === 'capture') tags.push('screenshot');
  return {
    name, group, mime, suffix, size: item.size, day, iso,
    metadata: fold(tags.join(' ')), content: '',
  };
}

// Prefer filenames, then metadata and scanned text, then short gaps in initials.
function rank(term, {name, metadata, content}) {
  if (name === term) return 100;
  if (name.startsWith(term)) return 60;
  if (name.includes(term)) return 40;
  if (metadata.includes(term)) return 25;
  if (content.includes(term)) return 21;
  if (term.length < 3 || term.length > name.length) return 0;
  let cursor = 0;
  let gaps = 0;
  for (const letter of term) {
    const at = name.indexOf(letter, cursor);
    if (at < 0) return 0;
    if (cursor) gaps += at - cursor;
    cursor = at + letter.length;
  }
  return Math.max(1, 20 - gaps);
}

const unchanged = (item, old) => !item.locked &&
  ['name', 'type', 'size', 'time', 'revision'].every(key => item[key] === old[key]);

// One index per chooser. Index rows hold strings and numbers, never file handles.
export class SearchIndex {
  #rows = new WeakMap();
  #scanned = new Set();

  row(item) {
    let row = this.#rows.get(item);
    if (!row) this.#rows.set(item, row = describe(item));
    return row;
  }

  // Keep indexed text across a tab switch only for unchanged source entries.
  // Two reads of a clipboard image differ in name and time. A verified equal
  // identity still proves equal bytes, so the text moves to the new entry.
  refresh(previous, current) {
    if (!this.#scanned.size) return;
    const kept = new Set(current);
    const next = new Map(current.map(item => [item.identity ?? item.id, item]));
    for (const old of previous) {
      const row = this.#rows.get(old);
      if (!row?.content || kept.has(old)) continue;
      const item = next.get(old.identity ?? old.id);
      if (item && !item.identity && unchanged(item, old)) {
        this.#rows.set(item, row);
        continue;
      }
      const text = row.content;
      row.content = '';
      this.#scanned.delete(row);
      if (item?.identity && item.type === old.type && !this.row(item).content) this.store(item, text);
    }
  }

  store(item, text) {
    const row = this.row(item);
    row.content = fold(text).slice(0, 32768);
    this.#scanned.add(row);
    if (this.#scanned.size > MAX_TEXT_FILES) {
      const oldest = this.#scanned.values().next().value;
      oldest.content = '';
      this.#scanned.delete(oldest);
    }
  }

  clear() {
    this.#rows = new WeakMap();
    this.#scanned.clear();
  }

  filter(items, {query = '', kind = 'all'} = {}) {
    // The initial paint does not need normalized metadata or relevance scores.
    if (!query && kind === 'all') return items.slice().sort((a, b) => (b.time || 0) - (a.time || 0));
    const {terms, filters} = parseQuery(query, kind);
    const results = [];
    for (const item of items) {
      const row = this.row(item);
      if (filters.some(matches => !matches(row))) continue;
      let score = 0;
      for (const term of terms) {
        const points = rank(term, row);
        if (!points) { score = 0; break; }
        score += points;
      }
      if (score || !terms.length) results.push({item, score});
    }
    results.sort((a, b) => b.score - a.score || (b.item.time || 0) - (a.item.time || 0));
    return results.map(result => result.item);
  }
}

export function filterItems(items, options) {
  return new SearchIndex().filter(items, options);
}
