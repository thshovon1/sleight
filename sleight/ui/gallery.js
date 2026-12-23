import { accepts, category, canEdit, formatSize } from '../shared/files.js';
import { icon } from '../shared/icons.js';
import { createThumbnails } from '../media/thumbs.js';
import { byId, element, button, tool } from './elements.js';
import { ResultWindow } from './window.js';
import { Tiles, allowReorder } from './window-tiles.js';

const pasteKey = /Mac/.test(navigator.platform) ? '⌘V' : 'Ctrl+V';
const pasteHint = /^Win/.test(navigator.platform) ? 'Win+V for history' : pasteKey + ' to add more';
const dates = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const emptyLabels = {
  recent: ['No matching files yet', 'Add files from this computer or paste a file here.'],
  pinned: ['Pin a file for next time', 'In Recent, open a file’s menu and choose Pin a copy.'],
  history: ['No saved clipboard files', 'Temporary copies appear here for up to 30 minutes.'],
  folder: ['No files available', 'Connect or reauthorize a folder in Settings.'],
};

function art(tile, thumbs, size) {
  const { item } = tile;
  const kind = category(item);
  const symbol = icon(item.locked ? 'lock' : kind, size);
  symbol.classList.add(kind);
  const visual = element('span', 'visual kind-' + kind, symbol);
  tile.visual = visual;
  if (['image', 'video', 'pdf'].includes(kind)) thumbs.observe(visual, item);
  if (kind !== 'image' && size > 24 && !item.locked) {
    const suffix = item.name.match(/\.([a-z0-9]{1,6})$/i)?.[1];
    if (suffix) visual.append(element('span', 'ext', suffix.toUpperCase()));
  }
  return visual;
}

function metadata(item, field, hint, rows) {
  const detail = element('span', 'detail', formatSize(item.size));
  if (!accepts(field.accept, item)) detail.append(element('em', '', ' · Convert'));
  else if (item.source === 'edit') detail.append(element('em', '', ' · Edited'));
  else if (hint) detail.append(element('em', '', ' · ' + hint));
  if (rows && item.time) detail.append(' · ' + dates.format(item.time));
  if (item.folderName) detail.append(' · ' + item.folderName);
  return detail;
}

function attachmentLabel(items) {
  const kind = items.length && category(items[0]);
  const nouns = { image: ['photo','photos'], video: ['video','videos'], pdf: ['PDF','PDFs'] };
  const [one, many] = (nouns[kind] && items.every(item => category(item) === kind) && nouns[kind]) ||
    ['file', 'files'];
  return items.length === 1 ? 'Attach ' + one : 'Attach ' + items.length + ' ' + many;
}

export class Gallery {
  #thumbs;
  #window;
  #cards;
  #quick;
  #stack;
  #view;
  #strip;
  #noticeKey;
  #order = new Map();

  constructor(catalog, selection, actions, prefs) {
    this.catalog = catalog;
    this.selection = selection;
    this.actions = actions;
    this.#thumbs = createThumbnails({cache: prefs.cachePreviews});
    const release = tile => this.#thumbs.unobserve?.(tile.visual);
    this.#cards = new Tiles(tile => this.#card(tile), release);
    this.#quick = new Tiles(tile => tile.mode === 'strip' ? this.#thumbnail(tile) : this.#single(tile), release);
    this.#stack = new Tiles(tile => {
      const visual = art(tile, this.#thumbs, 16);
      visual.dataset.item = tile.item.id;
      return visual;
    }, release);
    this.#window = new ResultWindow(byId('scroll'), byId('files'), byId('load-more'),
      (start, end) => this.#paint(start, end));
    allowReorder(byId('stack'), selection, () => this.updateTray());
    this.configure(prefs);
  }

  get resultCount() { return this.#view?.items.length ?? 0; }
  get clipCount() { return this.#view?.quick.length ?? 0; }

  get visibleItems() {
    return this.#view ? [...this.#view.quick, ...this.#view.items] : [];
  }

  configure(prefs) {
    if (this.prefs && this.prefs.cachePreviews !== prefs.cachePreviews) {
      this.#cards.clear();
      this.#quick.clear();
      this.#stack.clear();
      this.#thumbs.destroy();
      this.#thumbs = createThumbnails({ cache: prefs.cachePreviews });
    }
    this.prefs = prefs;
    for (const view of ['grid', 'list']) byId(view).setAttribute('aria-pressed', String(view === prefs.view));
    byId('files').classList.toggle('rows', prefs.view === 'list');
    for (const tab of byId('tabs').children) {
      tab.hidden = !this.catalog.isAvailable(tab.dataset.source, prefs, chrome.extension.inIncognitoContext);
    }
  }

  reset() { this.#window.reset(); }

  destroy() {
    this.#window.destroy();
    this.#thumbs.destroy();
  }

  #picker(tile, style, ...children) {
    const { item } = tile;
    const label = item.name + ' · ' + formatSize(item.size);
    const pick = button(style, label, () => this.actions.pick(this.catalog.choice(tile.item)), ...children);
    pick.addEventListener('keydown', event => {
      if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
      if (event.key !== ' ' && event.key.toLowerCase() !== 'p') return;
      event.preventDefault();
      if (!event.repeat) this.actions.preview(tile.item);
    });
    pick.addEventListener('contextmenu', event => {
      event.preventDefault();
      this.actions.options(tile.item);
    });
    tile.pick = pick;
    return pick;
  }

  #badge(tile, style = 'check') {
    const badge = element('span', style);
    badge.setAttribute('aria-hidden', 'true');
    if (!this.catalog.field.multiple) badge.append(icon('check', 14));
    tile.badge = badge;
    return badge;
  }

  #mark({pick, item, badge}) {
    const id = this.catalog.choice(item).id;
    if (pick.dataset.item !== id) pick.dataset.item = id;
    const order = this.#order.get(id);
    const state = String(!!order);
    if (pick.getAttribute('aria-pressed') !== state) pick.setAttribute('aria-pressed', state);
    if (this.catalog.field.multiple) {
      const number = order ? String(order) : '';
      if (badge.textContent !== number) badge.textContent = number;
    }
  }

  #card(tile) {
    const { item, hint } = tile;
    const rows = tile.mode === 'list';
    const name = element('bdi', 'filename', item.name);
    const detail = metadata(item, this.catalog.field, hint, rows);
    const pick = this.#picker(tile, 'pick', art(tile, this.#thumbs, rows ? 22 : 33),
      this.#badge(tile), element('span', 'info', name, detail));
    const actions = element('div', 'actions');
    if (!item.locked) actions.append(tool('eye', 'Preview ' + item.name, () => this.actions.preview(tile.item)));
    actions.append(tool('more', 'Options for ' + item.name, () => this.actions.options(tile.item)));
    const entry = element('div', 'entry', pick, actions);
    entry.dataset.kind = category(item);
    return entry;
  }

  #single(tile) {
    const { item } = tile;
    const title = { capture: 'Captured area', history: 'Saved image', clipboard: 'Clipboard' }[item.source];
    const heading = element('span', 'quick-title', title);
    if (item.source === 'clipboard' && category(item) === 'image') {
      heading.append(element('small', 'paste-hint', pasteHint));
    }
    const size = item.width ? item.width + ' × ' + item.height : item.name;
    const sub = size + ' · ' + formatSize(item.size);
    const choose = this.#picker(tile, 'quick-choose', art(tile, this.#thumbs, 21),
      element('span', '', heading, element('span', 'quick-sub', sub)), this.#badge(tile, 'quick-box'));
    const tools = element('div', 'quick-actions');
    if (canEdit(item)) {
      const edit = accepts(this.catalog.field.accept, item) ? 'Edit' : 'Convert';
      tools.append(button('btn ghost', edit + ' ' + item.name, () => this.actions.edit(tile.item),
        icon('edit', 16), element('span', '', edit)));
    }
    tools.append(tool('more', title + ' options', () => this.actions.options(tile.item)));
    return element('div', 'quick-row', choose, tools);
  }

  #thumbnail(tile) {
    const { item } = tile;
    const choose = this.#picker(tile, 'quick-choose', art(tile, this.#thumbs, 21), this.#badge(tile));
    const source = {capture: 'Capture', history: 'Saved image', clipboard: 'Clipboard image'}[item.source];
    const convert = accepts(this.catalog.field.accept, item) ? '' : ' · Convert';
    const label = source + ' · ' + choose.title + convert;
    choose.setAttribute('aria-label', label);
    choose.title = label;
    if (item.source !== 'clipboard') choose.append(element('span', 'clip-source', icon(item.source, 12)));
    const more = tool('more', 'Options for ' + label, () => this.actions.options(tile.item));
    return element('div', 'clip', choose, element('div', 'actions', more));
  }

  #renderQuick(items) {
    const root = byId('quick');
    root.hidden = !items.length;
    if (items.length < 2) {
      this.#strip = null;
      return this.#quick.sync(root, items, 'single');
    }
    if (!this.#strip) {
      const count = element('span');
      const label = element('div', 'clip-label', element('strong', '', 'Clipboard', count),
        element('small', '', pasteKey + ' to add'));
      const strip = element('div', 'clip-strip');
      root.replaceChildren(element('div', 'clip-row', label, strip));
      this.#strip = { count, strip };
    }
    const { count, strip } = this.#strip;
    if (count.textContent !== String(items.length)) count.textContent = String(items.length);
    if (this.#quick.records.keys().next().value !== items[0].id) strip.scrollLeft = 0;
    this.#quick.sync(strip, items, 'strip');
  }

  #empty(source, filtered, view) {
    const [title, reason] = emptyLabels[source];
    const blank = element('div', 'empty');
    if (view.loading) return element('div', 'empty', 'Loading files…');
    if (view.error) return element('div', 'empty', icon('alert'), view.error,
      button('btn', 'Try again', this.actions.refresh, 'Try again'));
    if (filtered) return element('div', 'empty', icon('search'), 'No files match the search and filter.',
      button('btn', 'Clear filters', this.actions.reset, 'Clear filters'));
    const more = view.excluded ? 'This field accepts ' + this.catalog.field.accept.slice(0, 100) + '.' : reason;
    blank.append(icon(source === 'pinned' ? 'pin' : 'folder', 22), element('b', '', title), more);
    if (source === 'folder') blank.append(button('btn', 'Manage folders', this.actions.settings, 'Manage folders'));
    if (source === 'recent') blank.append(button('btn', 'Add files', this.actions.import, icon('plus', 16), 'Add files'));
    return blank;
  }

  #paint(start, end) {
    const {items, hints} = this.#view;
    const grid = byId('files');
    const focused = document.activeElement;
    const id = focused?.dataset?.item;
    this.#cards.sync(grid, items.slice(start, end), this.prefs.view, hints);
    for (const tile of this.#cards.records.values()) this.#mark(tile);
    if (id && focused !== document.activeElement) {
      this.#cards.records.get(id)?.pick.focus({preventScroll: true});
    }
  }

  #notice(locked, pasteFallback) {
    const key = Number(locked) + 2 * Number(!!pasteFallback);
    if (key === this.#noticeKey) return;
    this.#noticeKey = key;
    const notice = byId('notice');
    notice.hidden = !locked && !pasteFallback;
    const messages = [];
    if (pasteFallback) messages.push('Press ' + pasteKey + ' to paste files.');
    if (locked) messages.push('Allow file URL access to open downloads.');
    notice.replaceChildren(messages.join(' '));
    if (locked) notice.append(button('btn', 'Open extension settings', this.actions.access, 'Enable access'));
  }

  render() {
    const source = this.actions.source();
    const query = byId('query').value.trim();
    const kind = byId('kind').value;
    const focus = document.activeElement?.dataset?.item;
    const view = this.catalog.view(source, query, kind);
    this.#view = view;
    for (const tab of byId('tabs').children) {
      const active = String(tab.dataset.source === source);
      if (active !== tab.getAttribute('aria-pressed')) tab.setAttribute('aria-pressed', active);
    }
    byId('kind').parentElement.classList.toggle('active', kind !== 'all');
    this.#renderQuick(view.quick);
    this.#notice(view.locked, source === 'recent' && this.catalog.error('clipboard'));
    this.#window.update(view.items.length);
    if (!view.items.length) {
      const empty = view.quick.length && !view.error && !view.loading
        ? element('div', 'empty', 'Drop files here or paste another file.',
          button('btn', 'Add files', this.actions.import, icon('plus', 16), 'Add files'))
        : this.#empty(source, query || kind !== 'all', view);
      byId('files').replaceChildren(empty);
    }
    this.updateTray();
    if (focus && document.activeElement?.dataset?.item !== focus) {
      const tile = this.#quick.records.get(focus) || this.#cards.records.get(focus);
      tile?.pick.focus({preventScroll: true});
    }
  }

  updateTray() {
    const { items, size, bytes } = this.selection;
    this.#order = new Map(items.map((item, i) => [item.id, i + 1]));
    for (const tile of this.#cards.records.values()) this.#mark(tile);
    for (const tile of this.#quick.records.values()) this.#mark(tile);
    byId('tray').hidden = !size;
    this.#stack.sync(byId('stack'), items.slice(0, 3), 'stack');
    if (!size) return;
    for (const {visual} of this.#stack.records.values()) visual.draggable = size > 1;
    byId('count').textContent = size + ' selected';
    byId('total').textContent = formatSize(bytes);
    byId('review').setAttribute('aria-label', 'Review ' + size + ' selected, ' + formatSize(bytes));
    byId('attach').querySelector('span').textContent = attachmentLabel(items);
  }
}
