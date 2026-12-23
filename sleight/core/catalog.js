import { accepts, canEdit, category, imageOutput } from '../shared/files.js';
import { SearchIndex } from './search.js';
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
  #search = new SearchIndex();
  #prepared = new Map();
  #scan;
  rankItems;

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
    this.#search.refresh(this.get(source), items);
    this.#prepared.clear();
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
      else {
        this.#search.refresh(this.get(source), []);
        this.#items.delete(source);
      }
      this.#prepared.clear();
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

  add(files, source, captures = []) {
    const added = fromFiles(files, source).map((item, i) => ({
      ...item, captureTime: captures[i],
    }));
    this.set('local', [...added, ...this.get('local')]);
    return added;
  }

  #prepare(source) {
    const waiting = this.#initialClipboard && this.loading('clipboard');
    const cached = this.#prepared.get(source);
    if (cached && cached.waiting === waiting) return cached;
    let rows = this.get(source);
    let quick = [];
    if (source === 'recent') {
      const remembered = waiting ? [] : this.get('history').filter(row =>
        row.automatic && this.choice(row) === row);
      const clips = [...this.get('capture'), ...this.get('clipboard'), ...remembered];
      const allowed = clips.filter(item => this.allowed(item));
      quick = allowed.filter(item => category(item) === 'image').slice(0, 9);
      if (!quick.length) quick = allowed.slice(0, 1);
      rows = [...clips, ...this.get('local'), ...this.get('download')];
    }
    const shown = rows.filter(item => this.allowed(item));
    const prepared = {shown, quick, waiting, hints: versionHints(shown), excluded: rows.length - shown.length};
    this.#prepared.set(source, prepared);
    return prepared;
  }

  view(source, query = '', kind = 'all') {
    const recent = source === 'recent';
    const base = this.#prepare(source);
    const quick = !query && kind === 'all' ? base.quick : [];
    const shown = quick.length ? base.shown.filter(item => !quick.includes(item)) : base.shown;
    let items = this.#search.filter(shown, {query, kind});
    // Local imports and prepared copies stay above earlier browser downloads.
    if (recent && !query) {
      const priority = item => item.source === 'download' ? 1 : 0;
      items.sort((a, b) => priority(a) - priority(b));
    }
    if (this.rankItems) items = this.rankItems(items, {source, query, kind});
    const current = recent ? 'download' : source;
    return {
      quick, items, hints: base.hints, loading: this.loading(current),
      error: this.error(current), locked: items.some(item => item.locked),
      excluded: base.excluded,
    };
  }

  itemsForSource(source, query = '', kind = 'all') {
    const {quick, items} = this.view(source, query, kind);
    return [...quick, ...items];
  }

  // Only an explicit scan can open a file. Changes to a search field use
  // metadata and in-memory excerpts already indexed for this picker.
  async indexContents(source, {signal, onProgress, query = '', kind = 'all', recognizeImages = false} = {}) {
    this.#scan?.abort();
    const scan = this.#scan = new AbortController();
    const lifetime = signal ? AbortSignal.any([signal, scan.signal]) : scan.signal;
    try {
      lifetime.throwIfAborted();
      const items = this.itemsForSource(source, query, kind);
      const {scanContents} = await import('../media/content-index.js');
      lifetime.throwIfAborted();
      const current = item => this.get(item.source === 'edit' ? 'local' : item.source).includes(item);
      const results = [];
      const summary = await scanContents(items, {
        signal: lifetime, onProgress, current, recognizeImages,
        store: (item, text) => results.push({item, text}),
      });
      lifetime.throwIfAborted();
      for (const {item, text} of results) if (current(item)) this.#search.store(item, text);
      this.dispatchEvent(new Event('change'));
      return summary;
    } finally {
      if (this.#scan === scan) this.#scan = null;
    }
  }

  clearIndex() {
    this.#scan?.abort();
    this.#search.clear();
    this.#prepared.clear();
    this.dispatchEvent(new Event('change'));
  }

  isAvailable(source, prefs, isPrivate) {
    if (!saved.includes(source)) return source === 'recent';
    return !isPrivate && (source !== 'history' || prefs.rememberClips || prefs.autoClips);
  }
}
