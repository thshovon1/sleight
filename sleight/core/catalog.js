import { accepts, canEdit, filterItems, imageOutput } from '../shared/files.js';
import { versionHints } from './selection.js';
import { downloads, fromFiles, readCapture, readClipboard } from '../sources/inputs.js';
import { listSaved } from '../sources/vault.js';

const saved = ['pinned', 'folder', 'history'];

export class Catalog extends EventTarget {
  #revisions = new Map();
  #items = new Map();
  #errors = new Map();
  #loading = new Set();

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
    this.#errors.delete(source);
    return version;
  }

  set(source, items) {
    this.#next(source);
    this.#items.set(source, items);
    this.#loading.delete(source);
    this.dispatchEvent(new Event('change'));
  }

  // Ignore stale reads after paste, refresh, source changes or permission revocation.
  async refresh(source) {
    const read = {
      download: downloads,
      clipboard: readClipboard,
      capture: async () => [await readCapture()].filter(Boolean),
    }[source] || (() => listSaved(source));
    const revision = this.#next(source);
    this.#loading.add(source);
    this.dispatchEvent(new Event('change'));
    try {
      const items = await read();
      if (this.#revisions.get(source) === revision) this.set(source, items);
    } catch (error) {
      if (this.#revisions.get(source) !== revision) return;
      this.#loading.delete(source);
      this.#items.delete(source);
      const hint = source === 'clipboard' ? 'Press Ctrl+V to paste a file.' : 'Try refreshing this source.';
      this.#errors.set(source, error?.message || hint);
      this.dispatchEvent(new Event('change'));
    }
  }

  add(files, source, captureTime) {
    const added = fromFiles(files, source).map(item => ({
      ...item, id: source + ':' + crypto.randomUUID(), captureTime,
    }));
    if (source === 'clipboard') this.set(source, added);
    else this.set('local', [...added, ...this.get('local')]);
    return added;
  }

  view(source, query, kind) {
    const recent = source === 'recent';
    const extra = [...this.get('capture'), ...this.get('clipboard')].filter(x => this.allowed(x));
    const quick = recent && !query && kind === 'all' ? extra.slice(0, 2) : [];
    const relevant = recent
      ? [...extra.slice(quick.length), ...this.get('local'), ...this.get('download')]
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
    return !isPrivate && (source !== 'history' || prefs.rememberClips);
  }
}
