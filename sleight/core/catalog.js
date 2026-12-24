import { accepts, canEdit, category, filterItems, imageOutput } from '../shared/files.js';
import { mergeClips } from './clips.js';
import { versionHints } from './selection.js';
import { downloads, fromFiles, readCapture, readClipboard } from '../sources/inputs.js';
import { listSaved } from '../sources/vault.js';

const saved = ['pinned', 'folder', 'history'];

export class Catalog extends EventTarget {
  #revisions = new Map();
  #items = new Map();
  #errors = new Map();
  #loading = new Set();
  #initialClipboard = true;

  constructor(field) {
    super();
    this.field = field;
    this.output = imageOutput(field.accept);
  }

  // A format restriction can be resolved by the editor, but never silently.
  allowed(item) {
    return accepts(this.field.accept, item) || Boolean(this.output && canEdit(item));
  }

  get(source) { return this.#items.get(source) || []; }
  error(source) { return this.#errors.get(source); }
  loading(source) { return this.#loading.has(source); }

  #next(source) {
    const version = (this.#revisions.get(source) || 0) + 1;
    this.#revisions.set(source, version);
    return version;
  }

  set(source, items) {
    this.#next(source);
    if (source === 'clipboard') this.#initialClipboard = false;
    this.#errors.delete(source);
    this.#items.set(source, items);
    this.#loading.delete(source);
    this.dispatchEvent(new Event('change'));
  }

  // Ignore stale reads after paste, refresh, source changes or permission revocation.
  async refresh(source) {
    const read = {
      download: downloads,
      clipboard: () => readClipboard(item => this.allowed(item)),
      capture: async () => [await readCapture()].filter(Boolean),
    }[source] || (() => listSaved(source));
    const revision = this.#next(source);
    this.#loading.add(source);
    // Background refreshes have no spinner in Recent. Keep existing tiles
    // and thumbnail work intact until their contents actually change.
    if (source !== 'clipboard' && source !== 'history') this.dispatchEvent(new Event('change'));
    try {
      const items = await read();
      if (this.#revisions.get(source) !== revision) return;
      if (source === 'clipboard') return this.insertClips(items);
      this.set(source, items);
      return items;
    } catch (error) {
      if (this.#revisions.get(source) !== revision) return;
      this.#loading.delete(source);
      if (source === 'clipboard') this.#initialClipboard = false;
      else this.#items.delete(source);
      const hint = source === 'clipboard' ? 'Press Ctrl+V to paste a file.' : 'Try refreshing this source.';
      this.#errors.set(source, error?.message || hint);
      this.dispatchEvent(new Event('change'));
    }
  }

  insertClips(batch) {
    const previous = this.get('clipboard');
    const ids = new Set(previous.map(item => item.id));
    const newItems = batch.filter(item => !ids.has(item.id));
    const merged = mergeClips(batch, previous);
    if (!this.#initialClipboard && !this.error('clipboard') && merged.length === previous.length &&
        merged.every((item, i) => item === previous[i])) {
      this.#next('clipboard');
      this.#loading.delete('clipboard');
    } else this.set('clipboard', merged);
    return newItems;
  }

  // The History menu still acts on the saved copy, but its selection belongs
  // to the original when that exact image is also present in the live strip.
  choice(item) {
    if (item.source !== 'history' || !item.clipKey) return item;
    return this.get('clipboard').find(live =>
      live.id === item.originalId && live.clipKey === item.clipKey) || item;
  }

  add(files, source, captureTime) {
    const added = fromFiles(files, source).map(item => ({
      ...item, id: source + ':' + crypto.randomUUID(), captureTime,
    }));
    this.set('local', [...added, ...this.get('local')]);
    return added;
  }

  view(source, query, kind) {
    const recent = source === 'recent';
    const live = this.get('clipboard');
    const waiting = this.#initialClipboard && this.loading('clipboard');
    const remembered = waiting ? [] : this.get('history').filter(row =>
      row.automatic && this.choice(row) === row);
    const extra = [...this.get('capture'), ...live, ...remembered].filter(x => this.allowed(x));
    // A strip of thumbnails works for pictures. Documents need readable names.
    let quick = [];
    if (recent && !query && kind === 'all') {
      quick = extra.filter(item => category(item) === 'image').slice(0, 9);
      if (!quick.length) quick = extra.slice(0, 1);
    }
    const relevant = recent
      ? [...extra.filter(item => !quick.includes(item)), ...this.get('local'), ...this.get('download')]
      : this.get(source);
    const shown = relevant.filter(item => this.allowed(item));
    const items = filterItems(shown, { query, kind });
    // Local imports and prepared copies stay above earlier browser downloads.
    if (recent && !query) {
      const priority = item => item.source === 'download' ? 1 : 0;
      items.sort((a, b) => priority(a) - priority(b));
    }
    const current = recent ? 'download' : source;
    return {
      quick, items, hints: versionHints(shown), loading: this.loading(current),
      error: this.error(current), locked: items.some(item => item.locked),
      excluded: relevant.length - shown.length,
    };
  }

  isAvailable(source, prefs, isPrivate) {
    if (!saved.includes(source)) return source === 'recent';
    return !isPrivate && (source !== 'history' || prefs.rememberClips || prefs.autoClips);
  }
}
