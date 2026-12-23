import { claim } from './core/session.js';
import { ClipboardSession } from './core/clips.js';
import { Catalog } from './core/catalog.js';
import { Selection, prepareAttachment } from './core/selection.js';
import { initWorkspace } from './core/workspace.js';
import { layoutFor, pickerHeight } from './core/layout.js';
import { prepareSelection, needsPreparation } from './ui/prepare-selection.js';
import { accepts } from './shared/files.js';
import { icons } from './shared/icons.js';
import { applyTheme, getPrefs, openFileAccess, watchPrefs } from './shared/prefs.js';
import { byId, notify } from './ui/elements.js';
import { Gallery } from './ui/gallery.js';
import { inspect, showOptions, showItemOptions } from './ui/commands.js';
import { bindKeys, bindImports } from './ui/keyboard.js';
import { confirmAction, menu, reviewOrder } from './ui/sheets.js';

class Chooser {
  #busy = false;
  #frame = 0;
  #source = 'recent';
  #disposed = false;
  #manualView = null;
  #lastView;
  indexed = false;

  constructor(session, prefs) {
    this.session = session;
    this.catalog = new Catalog(session.field);
    this.selection = new Selection(session.field.multiple);
    this.prefs = prefs;
    this.host = new URL(session.field.origin).hostname;
    const { topOrigin, origin, site } = session.field;
    this.foreign = topOrigin ? topOrigin !== origin : this.host !== site;
    this.gallery = new Gallery(this.catalog, this.selection, {
      pick: item => this.run(() => this.pick(item)),
      options: item => this.run(() => showItemOptions(this, item)),
      preview: item => this.run(() => inspect(this, item, false)),
      edit: item => this.run(() => inspect(this, item, true)),
      source: () => this.#source,
      refresh: () => this.refresh(),
      settings: () => this.run(() => this.settings()),
      access: () => this.run(() => this.access()),
      import: () => this.import(),
      reset: () => this.reset(),
    }, { ...prefs, view: this.view });
    this.#lastView = this.view;
  }

  get source() { return this.#source; }

  get view() {
    const desired = this.#manualView || this.workspace?.view || this.prefs.view;
    return layoutFor(this.session.field.accept, byId('kind').value, desired);
  }

  applyLayout() {
    const view = this.view;
    if (this.#lastView !== view) this.gallery.reset();
    this.#lastView = view;
    this.gallery.configure({ ...this.prefs, view });
  }

  followLayout() {
    this.#manualView = null;
    this.applyLayout();
    this.draw();
  }

  clearIndex() {
    this.catalog.clearIndex();
    this.indexed = false;
    this.draw();
  }

  #renderContext() {
    const name = this.#source === 'pinned' && this.workspace?.collectionName;
    byId('collection-filter').hidden = !name;
    if (name) byId('collection-name').textContent = name;
    byId('index-state').hidden = !this.indexed;
    byId('context').hidden = !name && !this.indexed;
  }

  #fit() {
    if (byId('query').value || byId('kind').value !== 'all' || this.#busy) return;
    const pending = this.#source === 'recent' ? ['clipboard', 'capture', 'download', 'history'] : [this.#source];
    if (pending.some(source => this.catalog.loading(source))) return;
    this.session.fit(pickerHeight(this.#lastView, this.gallery.resultCount, this.gallery.clipCount));
  }

  // Coalesce search changes and independently resolving sources into one paint.
  draw() {
    if (this.#frame || this.#disposed) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      this.#renderContext();
      this.gallery.render();
      this.#fit();
    });
  }

  async run(action) {
    if (this.#busy || this.#disposed) return;
    this.#busy = true;
    const panel = byId('panel');
    panel.classList.add('busy');
    byId('stack').inert = true;
    const timer = setTimeout(() => {
      if (!document.querySelector('dialog[open]')) notify('Preparing…');
    }, 450);
    try {
      await action();
    } catch (error) {
      notify(error?.message || 'Something went wrong. Try Browse PC.', true);
    } finally {
      clearTimeout(timer);
      if (byId('status').textContent === 'Preparing…') notify('');
      panel.classList.remove('busy');
      byId('stack').inert = false;
      this.#busy = false;
    }
  }

  selectForReview(item) {
    if (!this.selection.has(item.id)) return this.pick(item, true);
  }

  async pick(item, review = false) {
    if (item.locked) return this.access();
    const { field } = this.session;
    if (!accepts(field.accept, item)) {
      if (needsPreparation(field, item)) return prepareSelection(this, [item]);
      return inspect(this, item, true);
    }
    if (!review && !field.multiple && !this.foreign && this.prefs.quickAttach && !this.selection.size) {
      return this.attach([item]);
    }
    const selected = this.selection.toggle(item);
    this.gallery.updateTray();
    if (selected && field.maxBytes && item.size > field.maxBytes) {
      notify(needsPreparation(field, item) ? 'Above the suggested size. Use Prepare to make a smaller copy.' :
        'Above the suggested file size. The site may reject this file.');
    }
  }

  async attach(items = this.selection.items) {
    if (!items.length) return;
    const { field } = this.session;
    const { maxBytes } = field;
    const { duplicates, ...payload } = await prepareAttachment(items, field);
    if (maxBytes && payload.files.some(file => file.size > maxBytes)) {
      const eligible = items.filter(item => needsPreparation(field, item));
      const choice = await menu('Check file size', 'This field suggests a maximum of ' +
        maxBytes.toLocaleString() + ' bytes per file. The site may reject larger files.', [
        eligible.length && ['prepare', 'convert', 'Prepare smaller images'],
        ['attach', 'enter', 'Attach anyway'],
        ['cancel', 'x', 'Cancel'],
      ]);
      if (choice === 'prepare') return prepareSelection(this, eligible);
      if (choice !== 'attach') return;
    }
    if (duplicates.length) {
      const proceed = await confirmAction('Identical files selected',
        'These match another selected file byte for byte. ' + duplicates.join(', '), 'Attach all anyway');
      if (!proceed) return;
    }
    if (this.foreign && !await confirmAction('Confirm destination',
      'The upload field belongs to ' + this.session.field.origin + ' and is embedded on ' +
      (this.session.field.topOrigin || this.session.field.site) + '.', 'Attach files')) return;
    const usage = this.workspace?.usageIds(items);
    if (usage?.length) payload.usage = usage;
    await this.session.request('attach', payload);
  }

  refresh() {
    this.clips?.read();
    if (this.prefs.showDownloads) this.catalog.refresh('download');
    if (this.catalog.output) this.catalog.refresh('capture');
    if (this.#source === 'history') this.clips?.refreshHistory();
    else if (this.#source !== 'recent') this.catalog.refresh(this.#source);
  }

  reset() {
    byId('query').value = '';
    byId('kind').value = 'all';
    this.applyLayout();
    this.gallery.reset();
    this.draw();
  }

  go(source) {
    this.#source = source;
    this.reset();
    if (source === 'history') this.clips?.refreshHistory();
    else if (source !== 'recent') this.catalog.refresh(source);
  }

  async capture() {
    const result = await this.session.request('capture');
    if (!result.ok) return;
    await this.catalog.refresh('capture');
    if (!this.catalog.get('capture').length) {
      throw new Error('The capture is unavailable. Try again or paste a screenshot.');
    }
    this.go('recent');
    notify('Capture ready. Select it or open its menu to edit.');
  }

  import() {
    byId('import-files').click();
  }

  async add(files, source) {
    if (!files.length || this.#busy || !this.clips) return;
    const paste = source === 'clipboard';
    const added = paste ? await this.clips.paste(files) : this.catalog.add(files, source);
    if (this.#disposed || !added.length) return;
    this.go('recent');
    const supported = added.filter(item => this.catalog.allowed(item));
    if (supported.length < files.length) {
      notify(supported.length + ' of ' + files.length + ' available for this field. Check file types.', true);
    } else if (!paste) {
      notify('Choose a file to ' + (this.session.field.multiple ? 'add it to the selection.' : 'continue.'));
    }
  }

  async access() {
    await openFileAccess();
    this.session.send('close');
  }

  async settings() {
    const result = await chrome.runtime.sendMessage({ type: 'fp:open-settings' });
    if (!result?.ok) throw new Error('Open Settings from the Sleight toolbar button.');
    this.session.send('close');
  }

  configure(next) {
    const previous = this.prefs;
    this.prefs = next;
    applyTheme(next);
    if (previous.view !== next.view) this.#manualView = null;
    this.applyLayout();
    if (!this.catalog.isAvailable(this.#source, next, chrome.extension.inIncognitoContext)) this.go('recent');
    this.clips?.configure(next);
    if (next.showDownloads !== previous.showDownloads) {
      if (next.showDownloads) this.catalog.refresh('download');
      else {
        this.catalog.set('download', []);
        for (const item of this.selection.items) if (item.source === 'download') this.selection.remove(item.id);
      }
    }
    this.draw();
  }

  bind() {
    const { field } = this.session;
    const target = byId('destination');
    target.textContent = this.foreign ? field.origin + ' on ' + field.site : this.host;
    target.title = [field.origin, field.label, field.accept, field.multiple ? 'Multiple files' : 'One file'].filter(Boolean).join(' · ');
    byId('import-files').multiple = field.multiple;
    const close = () => this.session.send('close');
    const attach = () => this.run(() => this.attach());
    byId('close').onclick = close;
    byId('browse').onclick = () => { if (!this.#busy) this.session.send('native'); };
    byId('more').onclick = () => this.run(() => showOptions(this));
    byId('attach').onclick = attach;
    byId('prepare').onclick = () => this.run(() => prepareSelection(this));
    byId('collection-filter').onclick = () => { this.workspace?.clearCollection(); this.reset(); };
    byId('index-state').onclick = () => this.clearIndex();
    byId('index-label').textContent = 'File text included';
    byId('review').onclick = () => this.run(() => reviewOrder(this.selection, () => this.gallery.updateTray()));
    byId('clear').onclick = () => {
      if (this.#busy) return;
      this.selection.clear();
      this.gallery.updateTray();
    };
    byId('kind').onchange = () => {
      this.applyLayout();
      this.gallery.reset();
      this.draw();
    };
    byId('query').oninput = () => {
      this.gallery.reset();
      this.draw();
    };
    for (const tab of byId('tabs').children) tab.onclick = () => this.go(tab.dataset.source);
    for (const view of ['grid', 'list']) {
      byId(view).onclick = () => {
        this.#manualView = view;
        this.applyLayout();
        this.draw();
      };
    }

    bindKeys({ close, attach, reset: () => this.reset() });
    bindImports((files, source) => this.add(files, source).catch(error => notify(error.message, true)));
    this.catalog.addEventListener('change', () => this.draw());
    this.session.addEventListener('revealed', () => {
      byId('query').focus({ preventScroll: true });
      this.workspace = initWorkspace(this);
      this.catalog.rankItems = (items, context) => this.workspace.rankItems(items, context);
      this.clips = new ClipboardSession(this.catalog, this.selection, this.prefs,
        () => !this.#busy && !this.#disposed && !document.querySelector('dialog[open]'), notify);
      this.refresh();
      this.draw();
    }, { once: true });

    const stop = watchPrefs(next => this.configure(next));
    const captureKey = chrome.extension.inIncognitoContext ? 'capturePrivate' : 'capture';
    const captureChanged = changes => {
      if (!changes[captureKey] || !this.catalog.output) return;
      const latest = changes[captureKey].newValue?.createdAt;
      for (const item of this.selection.items) {
        if (item.source === 'capture' && item.createdAt !== latest) this.selection.remove(item.id);
      }
      if (latest) this.catalog.refresh('capture');
      else this.catalog.set('capture', []);
    };
    chrome.storage.session.onChanged?.addListener(captureChanged);
    let timer;
    const refreshDownloads = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (this.prefs.showDownloads) this.catalog.refresh('download');
      }, 300);
    };
    const change = entry => {
      if (entry.filename || entry.exists || entry.state?.current === 'complete') refreshDownloads();
    };
    chrome.downloads.onChanged.addListener(change);
    chrome.downloads.onErased.addListener(refreshDownloads);
    window.addEventListener('pagehide', () => {
      this.#disposed = true;
      stop();
      chrome.storage.session.onChanged?.removeListener(captureChanged);
      cancelAnimationFrame(this.#frame);
      clearTimeout(timer);
      chrome.downloads.onChanged.removeListener(change);
      chrome.downloads.onErased.removeListener(refreshDownloads);
      this.clips?.destroy();
      this.workspace?.destroy();
      this.catalog.clearIndex();
      this.gallery.destroy();
    }, {once: true});
    byId('panel').hidden = false;
    this.session.resize();
    this.session.send('ready');
  }
}

let connecting = false;
async function connect(event) {
  if (connecting || window.parent === window || event.source !== window.parent ||
      event.data?.type !== 'sleight-hello' || event.data.sessionId !== location.hash.slice(1)) return;
  connecting = true;
  let session;
  try {
    session = await claim(event, location.hash.slice(1), window.parent);
    if (!session) return;
    window.removeEventListener('message', connect);
    clearTimeout(expiry);
    const prefs = await getPrefs();
    applyTheme(prefs);
    icons();
    new Chooser(session, prefs).bind();
  } catch {
    session?.send('native');
  } finally {
    connecting = false;
  }
}
const expiry = setTimeout(() => {
  window.removeEventListener('message', connect);
  byId('inactive').hidden = false;
}, 5000);
window.addEventListener('message', connect);
