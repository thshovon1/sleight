import { fromFiles, verifyClips } from '../sources/inputs.js';
import { HISTORY_INDEX } from '../shared/prefs.js';

// Each instance belongs to a single, revealed chooser. No background watcher.
export class ClipboardSession {
  #abort = new AbortController();
  // Turning the clipboard off or closing the picker ends a generation. Work
  // that began in it can no longer change the catalog, selection or history.
  #generation = new AbortController();
  #saves = Promise.resolve();
  #focusTimer;
  #expiryTimer;

  constructor(catalog, selection, prefs, active, notify, isFocused = () => false) {
    this.catalog = catalog;
    this.selection = selection;
    this.prefs = prefs;
    this.notify = notify;
    catalog.isChosen = item => selection.has(item.id);
    catalog.isProtected = item => catalog.isChosen(item) || isFocused(item);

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

  // Identify a batch in the background, and reserve its place among the saves.
  // Anything that needs a settled identity can wait for item.settled.
  #identify(items, signal) {
    const settled = verifyClips(items, { allowed: item => this.catalog.allowed(item), signal });
    for (const item of items) item.settled = settled;
    const saved = Promise.withResolvers();
    const batch = { settled, signal, earlier: this.#saves, saved: saved.resolve };
    this.#saves = saved.promise;
    return batch;
  }

  // Digests may settle a later batch first. History keeps the order in which
  // the images were copied. A discarded read passes no items and saves nothing.
  #finish({ signal, earlier, saved }, items = []) {
    if (items.length && !signal.aborted) this.#reconcile();
    earlier.then(() => {
      if (!signal.aborted) this.#remember(items);
      saved();
    });
  }

  // Digests have shown which tiles hold the same image. One in use outlives
  // its copy, and a chosen saved row hands its place to the live original.
  #reconcile() {
    const { catalog, selection } = this;
    catalog.reconcileClips(catalog.isProtected, selection.items,
      (item, live) => selection.replace(item.id, live));
  }

  #remember(items) {
    if (!this.prefs.autoClips || !items.length) return;
    const visible = items.filter(item => this.catalog.allowed(item));
    import('../sources/vault.js').then(({ rememberImages }) => rememberImages(visible)).then(({ skipped }) => {
      if (skipped && !this.#abort.signal.aborted) {
        this.notify('Some images are available only in this picker. History holds up to 8 files and 2 MB total.');
      }
    }).catch(() => {
      if (!this.#abort.signal.aborted) this.notify('Images are available only in this picker. History is unavailable.');
    });
  }

  // An automatic read shows its files at once, unless one could repeat a live
  // tile. The catalog then asks for identities first, so no copy flashes up.
  async read() {
    if (!this.prefs.showClipboard || this.#abort.signal.aborted) return;
    const { signal } = this.#generation;
    let batch;
    const incoming = await this.catalog.refresh('clipboard', {
      verify: items => {
        batch = this.#identify(items, signal);
        return batch.settled;
      },
    });
    if (!batch) {
      if (!incoming?.length || signal.aborted) return;
      batch = this.#identify(incoming, signal);
      await batch.settled;
    }
    this.#finish(batch, incoming);
  }

  // An explicit paste is visible and selectable before any of its bytes are
  // read. No background refresh or later paste can cancel it.
  publish(files) {
    if (this.#abort.signal.aborted) return { items: [], settled: Promise.resolve() };
    clearTimeout(this.#focusTimer);
    const items = fromFiles(files, 'clipboard');
    this.catalog.insertClips(items);
    const batch = this.#identify(items, this.#generation.signal);
    return { items, settled: batch.settled.then(() => this.#finish(batch, items)) };
  }

  async paste(files) {
    const { items, settled } = this.publish(files);
    await settled;
    return items;
  }

  // Emptying the source also discards a read that has not reached the catalog.
  #endGeneration() {
    this.#generation.abort();
    this.catalog.set('clipboard', []);
  }

  configure(next) {
    const before = this.prefs;
    this.prefs = next;
    if (before.autoClips !== next.autoClips || before.rememberClips !== next.rememberClips) this.refreshHistory();
    if (before.showClipboard === next.showClipboard) return;
    if (next.showClipboard) return this.read();
    this.#endGeneration();
    this.#generation = new AbortController();
    for (const item of this.selection.items) {
      if (item.source === 'clipboard') this.selection.remove(item.id);
    }
  }

  destroy() {
    this.#abort.abort();
    this.#endGeneration();
    clearTimeout(this.#focusTimer);
    clearTimeout(this.#expiryTimer);
    chrome.storage.session.onChanged?.removeListener(this.#changed);
  }
}
