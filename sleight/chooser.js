import { claim } from './core/session.js';
import { ClipboardSession } from './core/clips.js';
import { Catalog } from './core/catalog.js';
import { Selection, prepareAttachment } from './core/selection.js';
import { initWorkspace } from './core/workspace.js';
import { layoutFor } from './core/layout.js';
import { watchSources } from './core/watch.js';
import { accepts } from './shared/files.js';
import { icons } from './shared/icons.js';
import { applyTheme, getPrefs, openFileAccess, watchPrefs } from './shared/prefs.js';
import { byId, notify } from './ui/elements.js';
import { Gallery } from './ui/gallery.js';
import { bindKeys, bindImports } from './ui/keyboard.js';
import { Pane } from './ui/pane.js';
import { Steady } from './ui/steady.js';

// Menus, dialogs, the preview and the editors load on first use.
const commands = () => import('./ui/commands.js');
const sheets = () => import('./ui/sheets.js');
const preparation = () => import('./ui/prepare-selection.js');

class Chooser {
  #busy = false;
  #frame = 0;
  #source = 'recent';
  #disposed = false;
  #manualView = null;
  #lastView;
  #steady;
  #stale = false;
  #opening;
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
      options: item => this.run(async () => (await commands()).showItemOptions(this, item)),
      preview: item => this.preview(item),
      focused: item => {
        // The pane may still be loading when the person moves on.
        if (this.#opening) this.#opening.item = item;
        else this.inspector?.follow(item);
      },
      edit: item => this.run(() => this.edit(item)),
      source: () => this.#source,
      refresh: () => this.refresh(),
      settings: () => this.run(() => this.settings()),
      access: () => this.run(() => this.access()),
      import: () => this.import(),
      reset: () => this.reset(),
    }, { ...prefs, view: this.view });
    this.#lastView = this.view;
    this.#steady = new Steady(byId('panel'), () => {
      if (this.#stale) this.draw();
    });
    this.pane = new Pane(byId('panel'), byId('inspector'), session, mode => {
      byId('peek').setAttribute('aria-pressed', String(Boolean(mode)));
      this.inspector?.arranged(mode);
    });
  }

  get source() { return this.#source; }

  // One click attaches only on the field's own site, with nothing selected.
  get instant() {
    return !this.session.field.multiple && !this.foreign && this.prefs.quickAttach;
  }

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

  #renderIdle() {
    const text = this.session.field.multiple ? 'Choose files to attach' :
      this.instant ? 'Click a file to attach it' : 'Choose a file to attach';
    if (byId('idle').textContent !== text) byId('idle').textContent = text;
  }

  // Coalesce search changes and independently resolving sources into one
  // paint. A pressed pointer keeps its target until the click has landed.
  draw() {
    if (this.#frame || this.#disposed) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      this.#stale = this.#steady.held;
      if (this.#stale) return;
      this.#renderContext();
      this.#renderIdle();
      this.gallery.render();
      this.inspector?.sync();
    });
  }

  selectionChanged() {
    this.gallery.updateTray();
    this.inspector?.sync();
  }

  #deselect(matches) {
    for (const item of this.selection.items) if (matches(item)) this.selection.remove(item.id);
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

  // Editors and the full preview use the tallest panel while they are open.
  async fullSize(show) {
    this.inspector?.pause();
    this.session.resize(true);
    try { return await show(); }
    finally { this.session.resize(false); }
  }

  selectForReview(item) {
    if (!this.selection.has(item.id)) return this.pick(item, true);
  }

  async pick(item, review = false) {
    if (item.locked) return this.access();
    const { field } = this.session;
    if (!accepts(field.accept, item)) {
      const { needsPreparation, prepareSelection } = await preparation();
      if (needsPreparation(field, item)) return prepareSelection(this, [item]);
      return this.edit(item);
    }
    if (!review && this.instant && !this.selection.size) return this.attach([item]);
    const selected = this.selection.toggle(item);
    this.selectionChanged();
    if (selected && field.maxBytes && item.size > field.maxBytes) {
      const { needsPreparation } = await preparation();
      notify(needsPreparation(field, item) ? 'Above the suggested size. Use Prepare to make a smaller copy.' :
        'Above the suggested file size. The site may reject this file.');
    }
  }

  async attach(items = this.selection.items) {
    if (!items.length) return;
    this.inspector?.pause();
    const { field } = this.session;
    const { maxBytes } = field;
    const { duplicates, ...payload } = await prepareAttachment(items, field);
    if (maxBytes && payload.files.some(file => file.size > maxBytes)) {
      const [{ menu }, { needsPreparation, prepareSelection }] = await Promise.all([sheets(), preparation()]);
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
      const proceed = await (await sheets()).confirmAction('Identical files selected',
        'These match another selected file byte for byte. ' + duplicates.join(', '), 'Attach all anyway');
      if (!proceed) return;
    }
    if (this.foreign && !await (await sheets()).confirmAction('Confirm destination',
      'The upload field belongs to ' + this.session.field.origin + ' and is embedded on ' +
      (this.session.field.topOrigin || this.session.field.site) + '.', 'Attach files')) return;
    const usage = this.workspace?.usageIds(items);
    if (usage?.length) payload.usage = usage;
    await this.session.request('attach', payload);
  }

  async edit(item) {
    return (await commands()).editItem(this, item);
  }

  // Previewing never takes the busy lock, so the results stay usable.
  // Space or the eye on the inspected file closes the pane again. Without a
  // file to go by it starts with the first one, which nobody asked to read.
  async preview(item = this.gallery.focusedItem) {
    if (this.#disposed || this.#opening) return;
    const remote = Boolean(item);
    item ??= this.gallery.visibleItems[0];
    if (this.inspector?.active) {
      if (!item || this.inspector.item?.id === item.id) return this.inspector.close();
      return this.inspector.open(item, { remote });
    }
    if (!item) return notify('There is no file to preview.');
    const opening = this.#opening = { item };
    try {
      const { Inspector } = await import('./ui/inspector.js');
      if (this.#disposed || this.#opening !== opening) return;
      this.inspector ??= new Inspector(byId('inspector'), this);
      this.inspector.open(item, { remote });
      this.inspector.follow(opening.item);
    } catch {
      notify('The preview could not open. Try again or use Browse PC.', true);
    } finally {
      if (this.#opening === opening) this.#opening = null;
    }
  }

  // Closes the preview, or stops one that is still loading.
  #dismissPreview() {
    const open = Boolean(this.#opening || this.inspector?.active);
    this.#opening = null;
    this.inspector?.close();
    return open;
  }

  // The single pane covers the results that this action is about.
  #showResults() {
    if (this.pane.mode === 'single') this.inspector.close();
  }

  // The preview's own button adds or removes. It never attaches by itself.
  toggleInspected(item) {
    return this.run(() => this.pick(this.catalog.choice(item), true));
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
    // Scrolling or changing the layout would also move a tile being pressed.
    this.#steady.run(() => {
      this.applyLayout();
      this.gallery.reset();
      this.draw();
    });
  }

  go(source) {
    this.#showResults();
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

  add(files, source) {
    if (!files.length || this.#busy || !this.clips || this.#disposed) return;
    const paste = source === 'clipboard';
    const added = paste ? this.clips.publish(files).items : this.catalog.add(files, source);
    if (!added.length) return;
    this.go('recent');
    const supported = added.filter(item => this.catalog.allowed(item));
    if (supported.length < files.length) {
      notify(supported.length + ' of ' + files.length + ' available for this field. Check file types.', true);
    } else if (!paste) {
      // The footer already says what to do next.
      notify(supported.length === 1 ? '1 file added' : supported.length + ' files added');
    }
  }

  async access() {
    await openFileAccess();
    this.session.send('close');
  }

  browse() {
    if (!this.#busy) this.session.send('native');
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
    if (previous.showClipboard && !next.showClipboard && this.inspector?.item?.source === 'clipboard') this.inspector.close();
    if (next.showDownloads !== previous.showDownloads) {
      if (next.showDownloads) this.catalog.refresh('download');
      else {
        this.catalog.set('download', []);
        this.#deselect(item => item.source === 'download');
      }
    }
    this.draw();
  }

  #bindControls(close, attach) {
    byId('close').onclick = close;
    byId('browse').onclick = () => this.browse();
    byId('more').onclick = () => this.run(async () => (await commands()).showOptions(this));
    byId('peek').onclick = () => {
      if (this.inspector?.active) this.inspector.close();
      else this.preview();
    };
    byId('attach').onclick = attach;
    byId('prepare').onclick = () => this.run(async () => (await preparation()).prepareSelection(this));
    byId('collection-filter').onclick = () => { this.workspace?.clearCollection(); this.reset(); };
    byId('index-state').onclick = () => this.clearIndex();
    byId('index-label').textContent = 'File text included';
    byId('review').onclick = () => this.run(async () =>
      (await sheets()).reviewOrder(this.selection, () => this.selectionChanged()));
    byId('clear').onclick = () => {
      if (this.#busy) return;
      this.selection.clear();
      this.selectionChanged();
      byId('query').focus({ preventScroll: true });
    };
    byId('kind').onchange = () => {
      this.#showResults();
      this.applyLayout();
      this.gallery.reset();
      this.draw();
    };
    byId('query').oninput = () => {
      this.#showResults();
      this.gallery.reset();
      this.draw();
    };
    for (const tab of byId('tabs').children) tab.onclick = () => this.go(tab.dataset.source);
    for (const view of ['grid', 'list']) {
      byId(view).onclick = () => {
        this.#showResults();
        this.#manualView = view;
        this.applyLayout();
        this.draw();
      };
    }
  }

  bind() {
    const { field } = this.session;
    const target = byId('destination');
    target.textContent = this.foreign ? field.origin + ' on ' + field.site : this.host;
    target.title = [field.origin, field.label, field.accept, field.multiple ? 'Multiple files' : 'One file'].filter(Boolean).join(' · ');
    byId('import-files').multiple = field.multiple;
    const close = () => this.session.send('close');
    const attach = () => this.run(() => this.attach());
    this.#bindControls(close, attach);

    bindKeys({ close, attach, reset: () => this.reset(), dismiss: () => this.#dismissPreview() });
    bindImports((files, source) => {
      try { this.add(files, source); }
      catch (error) { notify(error.message, true); }
    });
    this.catalog.addEventListener('change', () => this.draw());
    this.session.addEventListener('revealed', () => {
      byId('query').focus({ preventScroll: true });
      this.workspace = initWorkspace(this);
      this.catalog.rankItems = (items, context) => this.workspace.rankItems(items, context);
      this.clips = new ClipboardSession(this.catalog, this.selection, this.prefs,
        () => !this.#busy && !this.#disposed && !document.querySelector('dialog[open]'), notify,
        item => item.id === this.gallery.focusedItem?.id || item.id === this.inspector?.item?.id);
      this.refresh();
      this.draw();
    }, { once: true });

    const stop = watchPrefs(next => this.configure(next));
    const unwatch = watchSources({
      prefs: () => this.prefs, catalog: this.catalog,
      removeCaptures: latest => this.#deselect(item => item.source === 'capture' && item.createdAt !== latest),
    });
    window.addEventListener('pagehide', () => {
      this.#disposed = true;
      stop();
      unwatch();
      cancelAnimationFrame(this.#frame);
      this.clips?.destroy();
      this.workspace?.destroy();
      this.catalog.clearIndex();
      this.inspector?.destroy();
      this.pane.destroy();
      this.#steady.destroy();
      this.gallery.destroy();
    }, {once: true});
    this.#renderIdle();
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
