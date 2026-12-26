import { category, formatSize } from '../shared/files.js';
import { createThumbnails } from '../media/thumbs.js';
import { Aim } from './aim.js';
import { Cards, setText } from './cards.js';
import { ClipStrip } from './clip-strip.js';
import { byId, button } from './elements.js';
import { emptyState, pasteKey } from './empty.js';
import { ResultWindow } from './window.js';
import { Tiles, allowReorder } from './window-tiles.js';

// A few pixels of scrolling still count as looking at the newest files.
const TOP = 4;
const indexOf = (items, id) => items.findIndex(item => item.id === id);
const edge = (node, side) => node.getBoundingClientRect()[side];

function attachmentLabel(items) {
  const kind = items.length && category(items[0]);
  const nouns = { image: ['photo','photos'], video: ['video','videos'], pdf: ['PDF','PDFs'] };
  const [one, many] = (nouns[kind] && items.every(item => category(item) === kind) && nouns[kind]) ||
    ['file', 'files'];
  return items.length === 1 ? 'Attach ' + one : 'Attach ' + items.length + ' ' + many;
}

export class Gallery {
  #thumbs;
  #prioritized = false;
  #window;
  #aim;
  #cards;
  #quick;
  #clips;
  #stack;
  #view = { quick: [], items: [] };
  #noticeKey;
  #emptyKey;
  #order = new Map();
  #unseen = new Set();
  #current = null;
  #leaving = null;
  #indented;
  // The person asked for new results, so the next render starts at the top.
  #fromTop = true;

  constructor(catalog, selection, actions, prefs) {
    this.catalog = catalog;
    this.selection = selection;
    this.actions = actions;
    this.#thumbs = createThumbnails({cache: prefs.cachePreviews});
    const release = tile => this.#thumbs.unobserve(tile.visual);
    const cards = new Cards(catalog, actions, (visual, item) => this.#thumbs.observe(visual, item));
    this.#cards = new Tiles(tile => cards.result(tile), release);
    this.#quick = new Tiles(tile => tile.mode === 'strip' ? cards.clip(tile) : cards.single(tile), release);
    this.#stack = new Tiles(tile => {
      const visual = cards.art(tile, 16);
      visual.dataset.item = tile.item.id;
      return visual;
    }, release);
    const scroll = byId('scroll');
    this.#aim = new Aim(scroll, node => this.#owner(node), item => actions.focused(item));
    this.#clips = new ClipStrip(this.#quick, this.#aim, item => this.#chosen(item), this.#offerFresh);
    this.#window = new ResultWindow(scroll, byId('files'), byId('load-more'), {
      paint: (start, end) => this.#aim.preserve(() => this.#paint(start, end), this.#tile),
      keep: () => indexOf(this.#view.items, this.#current ?? this.#aim.last),
      resized: () => this.#clips.show(this.#current ?? this.#aim.last),
      above: [byId('quick'), byId('notice'), byId('files-title')],
    });
    scroll.addEventListener('scroll', this.#offerFresh, { passive: true });
    byId('fresh').onclick = () => this.#showNewest();
    allowReorder(byId('stack'), selection, () => this.updateTray());
    this.configure(prefs);
  }

  get resultCount() { return this.#view.items.length; }
  get visibleItems() { return [...this.#view.quick, ...this.#view.items]; }

  // Pressing a button outside the results takes focus away from the tile the
  // person was on. While it is still listed, that tile remains their place.
  get focusedItem() {
    const id = this.#aim.focused?.item.id ?? this.#aim.last;
    return this.visibleItems.find(item => item.id === id);
  }

  #tile = id => this.#quick.records.get(id) ?? this.#cards.records.get(id);
  #chosen(item) { return this.#order.get(this.catalog.choice(item).id); }

  #owner(node) {
    for (; node; node = node.parentElement) {
      const tile = this.#quick.owner(node) ?? this.#cards.owner(node);
      if (tile) return tile;
    }
  }

  configure(prefs) {
    if (this.prefs && this.prefs.cachePreviews !== prefs.cachePreviews) {
      this.#cards.clear();
      this.#quick.clear();
      this.#stack.clear();
      this.#thumbs.destroy();
      this.#thumbs = createThumbnails({ cache: prefs.cachePreviews });
      this.#thumbs.prioritize(this.#prioritized);
    }
    if (this.prefs?.view !== prefs.view) this.#window.invalidate();
    this.prefs = prefs;
    for (const view of ['grid', 'list']) byId(view).setAttribute('aria-pressed', String(view === prefs.view));
    byId('files').classList.toggle('rows', prefs.view === 'list');
    for (const tab of byId('tabs').children) {
      tab.hidden = !this.catalog.isAvailable(tab.dataset.source, prefs, chrome.extension.inIncognitoContext);
    }
  }

  reset() {
    this.#window.reset();
    this.#unseen.clear();
    this.#fromTop = true;
  }

  destroy() {
    this.#aim.destroy();
    this.#window.destroy();
    this.#thumbs.destroy();
    byId('scroll').removeEventListener('scroll', this.#offerFresh);
    byId('fresh').onclick = null;
  }

  thumbnail(item) { return this.#thumbs.peek(item); }

  prioritize(on) {
    this.#prioritized = on;
    this.#thumbs.prioritize(on);
  }

  // Call before removing a file on request. Focus then goes to its neighbor.
  // A file that disappears by itself never moves focus onto another one.
  leaving(item) { this.#leaving = item.id; }

  setCurrent(item) {
    this.#current = item?.id ?? null;
    this.#markAll();
  }

  reveal(id, { focus = false } = {}) {
    const clip = this.#quick.records.get(id);
    const index = clip ? -1 : indexOf(this.#view.items, id);
    if (!clip && index < 0) return false;
    if (clip) clip.node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    else this.#window.at(index);
    if (focus) this.#aim.focus(this.#tile(id).pick);
    return true;
  }

  #mark(tile) {
    const { pick, item, badge, node } = tile;
    const { id } = this.catalog.choice(item);
    if (pick.dataset.item !== id) pick.dataset.item = id;
    const order = this.#order.get(id);
    const state = String(!!order);
    if (pick.getAttribute('aria-pressed') !== state) pick.setAttribute('aria-pressed', state);
    if (this.catalog.field.multiple) setText(badge, order ? String(order) : '');
    const current = item.id === this.#current;
    if (Boolean(tile.current) === current) return;
    tile.current = current;
    node.classList.toggle('current', current);
    if (current) pick.setAttribute('aria-current', 'true');
    else pick.removeAttribute('aria-current');
  }

  #markAll() {
    for (const tile of this.#cards.records.values()) this.#mark(tile);
    for (const tile of this.#quick.records.values()) this.#mark(tile);
  }

  // Name the section only where two sections meet, or a search narrowed it.
  #title(source, filtered, { quick, items }) {
    let text = '';
    if (filtered && items.length) text = items.length === 1 ? '1 result' : items.length + ' results';
    else if (source === 'recent' && quick.length && items.length) {
      text = items.every(item => item.source === 'download') ? 'Downloads' : 'Files';
    }
    const title = byId('files-title');
    title.hidden = !text;
    if (text) setText(title, text);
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

  #renderEmpty(source, filtered, view) {
    const key = [source, filtered, view.loading, view.error, view.excluded > 0, view.quick.length > 0].join();
    if (key === this.#emptyKey) return;
    this.#window.update(0);
    this.#emptyKey = key;
    const { actions, catalog: { field: { accept } } } = this;
    byId('files').replaceChildren(emptyState({ source, filtered, accept, view, actions }));
  }

  #paint(start, end) {
    const { items, hints } = this.#view;
    this.#cards.sync(byId('files'), items.slice(start, end), this.prefs.view, hints);
    for (const tile of this.#cards.records.values()) this.#mark(tile);
    const { lead } = this.#window;
    const first = lead && !start ? this.#cards.records.get(items[0]?.id)?.node : undefined;
    if (this.#indented && this.#indented !== first) this.#indented.style.gridColumnStart = '';
    if (first) first.style.gridColumnStart = String(lead + 1);
    this.#indented = first;
  }

  // The tile to hold still while files arrive above it. Nobody is aiming at
  // anything in an untouched list, so there new files simply come first.
  #anchor() {
    const scroll = byId('scroll');
    if (this.#fromTop || !scroll.clientHeight) return null;
    const { items } = this.#view;
    const top = edge(scroll, 'top');
    const inView = ({ node }) => edge(node, 'bottom') > top && edge(node, 'top') < top + scroll.clientHeight;
    const scrolled = scroll.scrollTop > 0;
    const { hovered, focused } = this.#aim;
    let tile = hovered;
    if (!tile && focused && inView(focused) && (scrolled || this.#cards.records.has(focused.item.id))) tile = focused;
    if (!tile && scrolled) tile = [...this.#cards.records.values()].find(inView);
    if (!tile) return null;
    const index = indexOf(items, tile.item.id);
    return { id: tile.item.id, index, cell: index + this.#window.lead, top: edge(tile.node, 'top') };
  }

  #renderResults(anchor) {
    const { items } = this.#view;
    this.#emptyKey = null;
    if (!anchor) return this.#window.update(items.length);
    let { lead } = this.#window;
    if (anchor.index >= 0) {
      const found = indexOf(items, anchor.id);
      // When the file itself is gone, hold the one that took its cell.
      anchor.index = found < 0 ? Math.min(anchor.index, items.length - 1) : found;
      const columns = this.#window.columns || 1;
      lead = ((anchor.cell - anchor.index) % columns + columns) % columns;
    }
    this.#window.update(items.length, { lead, exact: true });
  }

  #restore(anchor) {
    const node = this.#tile(anchor.id)?.node;
    if (node) this.#window.shift(edge(node, 'top') - anchor.top);
    else if (anchor.index >= 0) {
      this.#window.shift(edge(byId('scroll'), 'top') + this.#window.offset(anchor.index) - anchor.top);
    }
  }

  render() {
    const source = this.actions.source();
    const query = byId('query').value.trim();
    const kind = byId('kind').value;
    const filtered = Boolean(query) || kind !== 'all';
    const previous = this.#view;
    const anchor = this.#anchor();
    const view = this.#view = this.catalog.view(source, query, kind);
    const stranded = this.#aim.preserve(() => {
      this.#clips.render(view.quick, !this.#fromTop && byId('scroll').clientHeight > 0);
      this.#notice(view.locked, source === 'recent' && this.catalog.error('clipboard'));
      this.#title(source, filtered, view);
      if (view.items.length) this.#renderResults(anchor);
      else this.#renderEmpty(source, filtered, view);
      if (anchor) this.#restore(anchor);
    }, this.#tile);
    for (const tab of byId('tabs').children) {
      const active = String(tab.dataset.source === source);
      if (active !== tab.getAttribute('aria-pressed')) tab.setAttribute('aria-pressed', active);
    }
    byId('kind').parentElement.classList.toggle('active', kind !== 'all');
    this.updateTray();
    this.#settleFocus(previous, stranded);
    this.#trackFresh(previous.quick);
    this.#fromTop = false;
  }

  #settleFocus(previous, stranded) {
    const { parked } = this.#aim;
    const { visibleItems } = this;
    const listed = id => indexOf(visibleItems, id) >= 0;
    const leaving = this.#leaving;
    if (!listed(leaving)) this.#leaving = null;
    const gone = parked && !listed(parked.id);
    if (gone) this.#aim.parked = null;
    if (!gone && !stranded) return;
    const next = gone && parked.id === leaving && this.#neighbor(previous, parked.id);
    this.#aim.focus(next || byId('query'));
  }

  #neighbor(previous, id) {
    const { quick, items } = this.#view;
    const clip = quick[Math.min(indexOf(previous.quick, id), quick.length - 1)];
    if (clip) return this.#tile(clip.id).pick;
    return this.#window.at(Math.max(0, Math.min(indexOf(previous.items, id), items.length - 1)));
  }

  // A clip that arrived out of sight is announced instead of shown.
  #trackFresh(previous) {
    const { quick } = this.#view;
    for (const id of this.#unseen) if (indexOf(quick, id) < 0) this.#unseen.delete(id);
    for (const { id, source } of quick) {
      if (!this.#fromTop && source !== 'history' && indexOf(previous, id) < 0) this.#unseen.add(id);
    }
    this.#offerFresh();
  }

  #offerFresh = () => {
    const button = byId('fresh');
    if (!this.#unseen.size && button.hidden) return;
    if (byId('scroll').scrollTop <= TOP && this.#clips.offset <= TOP) this.#unseen.clear();
    const { size } = this.#unseen;
    button.hidden = !size;
    if (size) setText(button.querySelector('span'), size === 1 ? 'New clipboard item' : size + ' new clipboard items');
  };

  #showNewest() {
    this.reset();
    this.render();
    this.#clips.start();
    this.#aim.focus(this.#tile(this.#view.quick[0]?.id)?.pick ?? byId('query'));
  }

  updateTray() {
    const { items, size, bytes } = this.selection;
    this.#order = new Map(items.map((item, i) => [item.id, i + 1]));
    this.#markAll();
    byId('tray').hidden = !size;
    byId('idle').hidden = Boolean(size);
    this.#stack.sync(byId('stack'), items.slice(0, 3), 'stack');
    if (!size) return;
    for (const {visual} of this.#stack.records.values()) visual.draggable = size > 1;
    setText(byId('count'), size + ' selected');
    setText(byId('total'), formatSize(bytes));
    byId('review').setAttribute('aria-label', 'Review ' + size + ' selected, ' + formatSize(bytes));
    setText(byId('attach').querySelector('span'), attachmentLabel(items));
  }
}
