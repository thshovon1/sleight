import { clipboardItems } from '../sources/inputs.js';
import { HISTORY_INDEX, rememberImages } from '../sources/vault.js';

// A multi-file copy is one batch. Always offer that batch in full. Previous
// images only live in this picker, separately from opt-in session history.
export function mergeClips(batch, previous) {
  const prior = new Map(previous.map(item => [item.id, item]));
  const merged = batch.map(item => {
    const existing = prior.get(item.id);
    prior.delete(item.id);
    return item.clipKey && existing ? existing : item;
  });
  let bytes = merged.reduce((sum, item) => sum + item.size, 0);
  for (const item of prior.values()) {
    if (merged.length >= 8) break;
    if (!item.type.startsWith('image/') || bytes + item.size > 64 * 1024 ** 2) continue;
    bytes += item.size;
    merged.push(item);
  }
  return merged;
}

// Each instance belongs to a single, revealed chooser. No background watcher.
export class ClipboardSession {
  #abort = new AbortController();
  #pastes = Promise.resolve();
  #focusTimer;
  #expiryTimer;
  #generation = 0;

  constructor(catalog, selection, prefs, active, notify) {
    this.catalog = catalog;
    this.selection = selection;
    this.prefs = prefs;
    this.notify = notify;

    const schedule = () => {
      if (!this.prefs.showClipboard || !active()) return;
      clearTimeout(this.#focusTimer);
      this.#focusTimer = setTimeout(() => {
        if (document.hasFocus() && !document.hidden && active()) this.read();
      }, 120);
    };
    const { signal } = this.#abort;
    window.addEventListener('focus', schedule, { signal });
    navigator.clipboard?.addEventListener?.('clipboardchange', event => {
      if (!event.types || Array.from(event.types).some(type => type.startsWith('image/'))) schedule();
    }, { signal });
    chrome.storage.session.onChanged?.addListener(this.#changed);
    this.refreshHistory();
  }

  #changed = changes => {
    if (changes[HISTORY_INDEX]) this.refreshHistory();
  };

  async refreshHistory() {
    clearTimeout(this.#expiryTimer);
    if (!this.catalog.isAvailable('history', this.prefs, chrome.extension.inIncognitoContext)) {
      if (this.catalog.get('history').length || this.catalog.loading('history')) this.catalog.set('history', []);
    } else {
      const result = await this.catalog.refresh('history');
      if (!result || this.#abort.signal.aborted) return;
    }
    const kept = this.catalog.get('history');
    for (const item of this.selection.items) {
      if (item.source === 'history' && !kept.some(row => row.id === item.id)) this.selection.remove(item.id);
    }
    if (kept.length) {
      const expires = Math.min(...kept.map(item => item.expires));
      this.#expiryTimer = setTimeout(() => this.refreshHistory(), Math.max(1, expires - Date.now()));
    }
  }

  #ingested(items) {
    if (this.#abort.signal.aborted || !items.length) return;
    for (const item of this.selection.items) {
      const live = this.catalog.choice(item);
      if (live !== item) this.selection.replace(item.id, live);
    }
    if (!this.prefs.autoClips) return;
    const visible = items.filter(item => this.catalog.allowed(item));
    rememberImages(visible).then(({ skipped }) => {
      if (skipped && !this.#abort.signal.aborted) {
        this.notify('Some images are available only in this picker. History holds up to 8 files and 2 MB total.');
      }
    }).catch(() => {
      if (!this.#abort.signal.aborted) this.notify('Images are available only in this picker. History is unavailable.');
    });
  }

  async read() {
    if (!this.prefs.showClipboard || this.#abort.signal.aborted) return;
    const incoming = await this.catalog.refresh('clipboard');
    if (incoming) this.#ingested(incoming);
  }

  paste(files) {
    clearTimeout(this.#focusTimer);
    const generation = this.#generation;
    // Serializing explicit pastes preserves user order even when the first
    // image takes longer to hash. A background refresh never cancels a paste.
    const work = this.#pastes.then(async () => {
      if (generation !== this.#generation) return [];
      const items = await clipboardItems(files, item => this.catalog.allowed(item));
      if (generation !== this.#generation) return [];
      // Explicit file pastes with the same name and metadata can differ.
      for (const item of items) if (!item.clipKey) item.id = 'clipboard:' + crypto.randomUUID();
      this.catalog.insertClips(items);
      this.#ingested(items);
      return items;
    });
    this.#pastes = work.catch(() => {});
    return work;
  }

  configure(next) {
    const before = this.prefs;
    this.prefs = next;
    if (before.autoClips !== next.autoClips || before.rememberClips !== next.rememberClips) this.refreshHistory();
    if (before.showClipboard === next.showClipboard) return;
    if (next.showClipboard) return this.read();
    this.#generation++;
    this.catalog.set('clipboard', []);
    for (const item of this.selection.items) {
      if (item.source === 'clipboard') this.selection.remove(item.id);
    }
  }

  destroy() {
    this.#generation++;
    this.#abort.abort();
    clearTimeout(this.#focusTimer);
    clearTimeout(this.#expiryTimer);
    chrome.storage.session.onChanged?.removeListener(this.#changed);
  }
}
