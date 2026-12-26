import { accepts, canEdit, category, imageOutput } from '../shared/files.js';
import { SearchIndex } from './search.js';
import { boundClips, mayMatch, mergeClips, reconcile } from './clip-merge.js';
import { versionHints } from './selection.js';
import { downloads, fromFiles, readCapture, readClipboard } from '../sources/inputs.js';

const saved = ['pinned', 'folder', 'history'];
// Pins, folders and history are not needed until one of them is opened.
const listSaved = async source => (await import('../sources/vault.js')).listSaved(source);
const sameRows = (a, b) => a.length === b.length && a.every((item, i) => item === b[i]);

export class Catalog extends EventTarget {
  #revisions = new Map();
  #items = new Map();
  #errors = new Map();
  #loading = new Set();
  #initialClipboard = true;
  #latestBatch = 0;
  #survivors = new WeakMap();
  #remembered = [];
  #shownClips = '';
  #search = new SearchIndex();
  #prepared = new Map();
  #scan;
  rankItems;
  // The chooser says which rows are selected, focused or being inspected.
  isProtected = () => false;
  isChosen = () => false;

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

  #changed() {
    this.#prepared.clear();
    this.#remembered = this.#rememberedRows();
    this.#shownClips = this.#describeClips();
    this.dispatchEvent(new Event('change'));
  }

  set(source, items) {
    this.#next(source);
    if (source === 'clipboard') {
      this.#initialClipboard = false;
      this.#latestBatch = items.length;
    }
    this.#errors.delete(source);
    this.#search.refresh(this.get(source), items);
    this.#items.set(source, items);
    this.#loading.delete(source);
    this.#changed();
  }

  // Ignore stale reads after paste, refresh, source changes or permission revocation.
  async refresh(source, {verify} = {}) {
    const read = {
      download: downloads,
      clipboard: readClipboard,
      capture: async () => [await readCapture()].filter(Boolean),
    }[source] || (() => listSaved(source));
    const revision = this.#next(source);
    this.#loading.add(source);
    // Background refreshes have no spinner in Recent. Keep existing tiles
    // and thumbnail work intact until their contents actually change.
    if (source !== 'clipboard' && source !== 'history') this.#changed();
    const stale = () => this.#revisions.get(source) !== revision;
    try {
      const items = await read();
      if (stale()) return;
      if (source === 'clipboard') {
        if (verify && this.mayRepeat(items)) await this.#settle(items, verify);
        return stale() ? undefined : this.insertClips(items);
      }
      this.set(source, items);
      return items;
    } catch (error) {
      if (stale()) return;
      this.#loading.delete(source);
      if (source === 'clipboard') this.#initialClipboard = false;
      else {
        this.#search.refresh(this.get(source), []);
        this.#items.delete(source);
      }
      const hint = source === 'clipboard' ? 'Press Ctrl+V to paste a file.' : 'Try refreshing this source.';
      this.#errors.set(source, error?.message || hint);
      this.#changed();
    }
  }

  #repeats(items) {
    const images = items.filter(item => item.type.startsWith('image/'));
    return this.get('clipboard').filter(live => images.some(item => mayMatch(live, item)));
  }

  mayRepeat(items) { return this.#repeats(items).length > 0; }

  // An unchanged clipboard must not add a tile only to take it away again.
  // Wait for both sides of a possible repeat. If a digest is unavailable, the
  // item still appears, on a tile of its own.
  #settle(items, verify) {
    const live = this.#repeats(items).filter(item => item.pending);
    return Promise.allSettled([verify(items), ...live.map(item => item.settled)]);
  }

  // Shows a batch at once and returns the members that were not here before.
  insertClips(batch) {
    const previous = this.get('clipboard');
    const merged = mergeClips(batch, previous);
    if (!this.#initialClipboard && !this.error('clipboard') && sameRows(merged, previous)) {
      this.#next('clipboard');
      this.#loading.delete('clipboard');
    } else this.set('clipboard', merged);
    this.#latestBatch = batch.length;
    return merged.slice(0, batch.length).filter(item => !previous.includes(item));
  }

  // Call once a batch is verified, with every selected item. Repeats collapse
  // into the one in use, or else the newest. `replace(item, live)` moves the
  // choice of a saved copy to its live original before anything is repainted.
  // A read in progress stays valid and merges with the result.
  reconcileClips(isProtected = this.isProtected, selected = [], replace = () => {}) {
    this.isProtected = isProtected;
    const previous = this.get('clipboard');
    const {items, dropped} = reconcile(previous, isProtected, selected);
    for (const [item, survivor] of dropped) this.#survivors.set(item, survivor);
    for (const [, survivor] of dropped) this.#survivors.delete(survivor);
    const next = boundClips(items, this.#latestBatch);
    if (!sameRows(next, previous)) {
      this.#search.refresh(previous, next);
      this.#items.set('clipboard', next);
    }
    for (const item of selected) {
      const live = this.#original(item);
      if (live !== item) replace(item, live);
    }
    this.#prepared.clear();
    this.#remembered = this.#rememberedRows();
    if (this.#shownClips !== this.#describeClips()) this.#changed();
    return dropped;
  }

  // Identity settles inside existing objects. Compare what the strip and the
  // History tab show, to repaint only for a difference the user can see.
  #describeClips() {
    const linked = this.get('history').map(row => this.#original(row));
    const rows = [this.get('clipboard'), this.#remembered, linked];
    return JSON.stringify(rows.map(list => list.map(item => item.id)));
  }

  // A saved image steps aside for its live original, and while a live image
  // that may be the original is pending. One in use never disappears.
  #rememberedRows() {
    const pending = this.get('clipboard').filter(item => item.pending);
    return this.get('history').filter(row => row.automatic && (this.isProtected(row) ||
      this.#original(row) === row && !pending.some(live => mayMatch(live, row))));
  }

  // Follow a collapsed repeat to the tile that stands for it. The History menu
  // still acts on the saved copy, but its selection belongs to the original
  // when that exact image is also present in the live strip.
  #original(item) {
    while (this.#survivors.has(item)) item = this.#survivors.get(item);
    if (item.source !== 'history' || !item.clipKey) return item;
    return this.get('clipboard').find(live =>
      live.identity === item.originalId && live.clipKey === item.clipKey) || item;
  }

  // The entry that selecting this tile adds or removes. A saved copy chosen
  // together with its original keeps its own place, so each can be undone.
  choice(item) { return this.isChosen(item) ? item : this.#original(item); }

  // Sources return new objects for unchanged files. This is the live one, or
  // undefined once the file has left its source.
  current(item) {
    return this.get(item.source === 'edit' ? 'local' : item.source).find(row => row.id === item.id);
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
      const remembered = waiting ? [] : this.#remembered;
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
      const current = item => this.current(item) === item;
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
    this.#changed();
  }

  isAvailable(source, prefs, isPrivate) {
    if (!saved.includes(source)) return source === 'recent';
    return !isPrivate && (source !== 'history' || prefs.rememberClips || prefs.autoClips);
  }
}
