import { accepts, category, canEdit, formatSize } from '../shared/files.js';
import { icon } from '../shared/icons.js';
import { createThumbnails } from '../media/thumbs.js';
import { byId, element, button, tool } from './elements.js';

const pageSize = 40;
const pasteKey = /Mac/.test(navigator.platform) ? '⌘V' : 'Ctrl+V';
const pasteHint = /^Win/.test(navigator.platform) ? 'Win+V for history' : pasteKey + ' to add more';
const dates = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const emptyLabels = {
  recent: ['No matching files yet', 'Add files from this computer or paste a file here.'],
  pinned: ['Pin a file for next time', 'In Recent, open a file’s menu and choose Pin a copy.'],
  history: ['No saved clipboard files', 'Temporary copies appear here for up to 30 minutes.'],
  folder: ['No files available', 'Connect or reauthorize a folder in Settings.'],
};

function art(item, thumbs, size = 32) {
  const kind = category(item);
  const symbol = icon(item.locked ? 'lock' : kind, size);
  symbol.classList.add(kind);
  const visual = element('span', 'visual', symbol);
  if (kind === 'image') thumbs.observe(visual, item);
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

export class Gallery {
  #buttons = new Map();
  #thumbs;
  #limit = pageSize;

  constructor(catalog, selection, actions, prefs) {
    this.catalog = catalog;
    this.selection = selection;
    this.actions = actions;
    this.#thumbs = createThumbnails({cache: prefs.cachePreviews});
    byId('load-more').onclick = () => {
      const start = this.#limit;
      this.#limit += pageSize;
      this.render();
      byId('files').querySelectorAll('.pick')[start]?.focus();
    };
    this.configure(prefs);
  }

  configure(prefs) {
    if (this.prefs && this.prefs.cachePreviews !== prefs.cachePreviews) {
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

  reset() {
    byId('scroll').scrollTop = 0;
    this.#limit = pageSize;
  }

  destroy() { this.#thumbs.destroy(); }

  #picker(item, style, ...children) {
    const label = item.name + ' · ' + formatSize(item.size);
    const choice = this.catalog.choice(item);
    const pick = button(style, label, () => this.actions.pick(choice), ...children);
    pick.dataset.item = choice.id;
    pick.addEventListener('keydown', event => {
      if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
      if (event.key !== ' ' && event.key.toLowerCase() !== 'p') return;
      event.preventDefault();
      if (!event.repeat) this.actions.preview(item);
    });
    pick.addEventListener('contextmenu', event => {
      event.preventDefault();
      this.actions.options(item);
    });
    this.#buttons.set(choice.id, pick);
    return pick;
  }

  #card(item, hint) {
    const rows = this.prefs.view === 'list';
    const name = element('bdi', 'filename', item.name);
    const detail = metadata(item, this.catalog.field, hint, rows);
    const pick = this.#picker(item, 'pick', art(item, this.#thumbs, rows ? 22 : 33),
      element('span', 'check', icon('check', 14)), element('span', 'info', name, detail));
    const actions = element('div', 'actions');
    if (!item.locked) actions.append(tool('eye', 'Preview ' + item.name, () => this.actions.preview(item)));
    actions.append(tool('more', 'Options for ' + item.name, () => this.actions.options(item)));
    return element('div', 'entry', pick, actions);
  }

  #quick(item) {
    const title = { capture: 'Captured area', history: 'Saved image', clipboard: 'Clipboard' }[item.source];
    const heading = element('span', 'quick-title', title);
    if (item.source === 'clipboard' && category(item) === 'image') {
      heading.append(element('small', 'paste-hint', pasteHint));
    }
    const size = item.width ? item.width + ' × ' + item.height : item.name;
    const sub = size + ' · ' + formatSize(item.size);
    const choose = this.#picker(item, 'quick-choose', art(item, this.#thumbs, 21),
      element('span', '', heading, element('span', 'quick-sub', sub)),
      element('span', 'quick-box', icon('check', 13)));
    const tools = element('div', 'quick-actions');
    if (canEdit(item)) {
      const edit = accepts(this.catalog.field.accept, item) ? 'Edit' : 'Convert';
      tools.append(button('btn ghost', edit + ' ' + item.name, () => this.actions.edit(item),
        icon('edit', 16), element('span', '', edit)));
    }
    tools.append(tool('more', title + ' options', () => this.actions.options(item)));
    return element('div', 'quick-row', choose, tools);
  }

  #thumbnail(item, index) {
    const choose = this.#picker(item, 'quick-choose', art(item, this.#thumbs, 21),
      element('span', 'check', icon('check', 13)));
    const source = {capture: 'Capture', history: 'Saved image', clipboard: 'Clipboard image'}[item.source];
    const convert = accepts(this.catalog.field.accept, item) ? '' : ' · Convert';
    const label = source + ' ' + (index + 1) + ' · ' + choose.title + convert;
    choose.setAttribute('aria-label', label);
    choose.title = label;
    if (item.source !== 'clipboard') {
      choose.append(element('span', 'clip-source', icon(item.source, 12)));
    }
    const more = tool('more', 'Options for ' + label, () => this.actions.options(item));
    return element('div', 'clip', choose, element('div', 'actions', more));
  }

  #renderQuick(items) {
    const root = byId('quick');
    root.hidden = !items.length;
    if (!items.length) return root.replaceChildren();
    if (items.length === 1) return root.replaceChildren(this.#quick(items[0]));
    const label = element('div', 'clip-label',
      element('strong', '', 'Clipboard', element('span', '', String(items.length))),
      element('small', '', pasteKey + ' to add'));
    const strip = element('div', 'clip-strip', ...items.map((item, i) => this.#thumbnail(item, i)));
    const previous = root.querySelector('.clip-strip');
    const offset = previous?.querySelector('.quick-choose')?.dataset.item === items[0].id ? previous.scrollLeft : 0;
    root.replaceChildren(element('div', 'clip-row', label, strip));
    strip.scrollLeft = offset;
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

  render() {
    const source = this.actions.source();
    const query = byId('query').value.trim();
    const kind = byId('kind').value;
    const view = this.catalog.view(source, query, kind);
    const focus = document.activeElement?.dataset?.item;
    const files = byId('files');
    this.#thumbs.reset();
    this.#buttons.clear();
    for (const tab of byId('tabs').children) {
      tab.setAttribute('aria-pressed', String(tab.dataset.source === source));
    }
    byId('kind').parentElement.classList.toggle('active', kind !== 'all');
    this.#renderQuick(view.quick);
    const notice = byId('notice');
    const pasteFallback = source === 'recent' && this.catalog.error('clipboard');
    notice.hidden = !view.locked && !pasteFallback;
    const messages = [];
    if (pasteFallback) messages.push('Press ' + pasteKey + ' to paste files.');
    if (view.locked) messages.push('Allow file URL access to open downloads.');
    notice.replaceChildren(messages.join(' '));
    if (view.locked) notice.append(button('btn', 'Open extension settings', this.actions.access, 'Enable access'));

    const cards = view.items.slice(0, this.#limit).map(item => this.#card(item, view.hints.get(item.id)));
    if (!cards.length && view.quick.length && !view.error && !view.loading) {
      cards.push(element('div', 'empty', 'Drop files here or paste another file.',
        button('btn', 'Add files', this.actions.import, icon('plus', 16), 'Add files')));
    } else if (!cards.length) cards.push(this.#empty(source, query || kind !== 'all', view));
    files.replaceChildren(...cards);
    byId('load-more').hidden = view.items.length <= this.#limit;
    this.updateTray();
    if (focus) this.#buttons.get(focus)?.focus({ preventScroll: true });
  }

  // Selection changes should not rebuild the grid or restart any visible file reads.
  updateTray() {
    for (const [id, pick] of this.#buttons) {
      const state = String(this.selection.has(id));
      if (pick.getAttribute('aria-pressed') !== state) pick.setAttribute('aria-pressed', state);
    }
    const { size, bytes } = this.selection;
    byId('tray').hidden = !size;
    byId('stack').replaceChildren(...this.selection.items.slice(0, 3).map(item => art(item, this.#thumbs, 16)));
    byId('count').textContent = size + ' selected';
    byId('total').textContent = formatSize(bytes);
    byId('review').setAttribute('aria-label', 'Review ' + size + ' selected, ' + formatSize(bytes));
    byId('attach').querySelector('span').textContent = size === 1 ? 'Attach file' : 'Attach ' + size + ' files';
  }
}
