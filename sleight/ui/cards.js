import { accepts, category, canEdit, formatSize } from '../shared/files.js';
import { icon } from '../shared/icons.js';
import { button, element, tool } from './elements.js';

const pasteHint = /^Win/.test(navigator.platform) ? 'Win+V for history' :
  (/Mac/.test(navigator.platform) ? '⌘V' : 'Ctrl+V') + ' to add more';
// Writing identical text still dirties layout, so write only real changes.
export function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

const DAY = 24 * 60 * 60 * 1000;
// Formatters are slow to create, and a gallery of images shows no dates.
let clock;
let dates;

function modified(time) {
  const date = new Date(time);
  const now = new Date();
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(time).setHours(0, 0, 0, 0)) / DAY);
  clock ??= new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  if (days === 0) return 'Today, ' + clock.format(date);
  if (days === 1) return 'Yesterday';
  dates ??= new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
  return dates.format(date) + (date.getFullYear() === now.getFullYear() ? '' : ', ' + date.getFullYear());
}

const LONG_NAME = 20;
const TAIL = 8;
const names = new WeakMap();
let graphemes;

// Similar reports differ at the end of their names, so a long name keeps its
// last characters and shortens in the middle. Break after a separator where
// one is near. Joined scripts would change shape at any other place.
export function splitName(name) {
  const dot = name.lastIndexOf('.');
  const suffix = dot > 0 && name.length - dot <= 8 ? dot : name.length;
  if (name.length <= LONG_NAME || suffix <= TAIL) return [name, ''];
  const near = name.slice(suffix - TAIL - 1, suffix - 2).search(/[\s\-_.,()[\]–—]/);
  let index = suffix - TAIL;
  if (near >= 0) index += near - 1;
  else if (/[\u0600-\u08ff\u1800-\u18af]/.test(name.slice(index - 1, index + 1))) index = suffix;
  graphemes ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  index = graphemes.segment(name).containing(index)?.index ?? name.length;
  return [name.slice(0, index), name.slice(index)];
}

function filename(item) {
  let parts = names.get(item);
  if (!parts) names.set(item, parts = splitName(item.name));
  const [stem, tail] = parts;
  const name = element('bdi', 'filename', element('span', 'stem', stem));
  if (tail) name.append(element('span', 'tail', tail));
  return name;
}

// A note says what is special or what to do, so it survives truncation.
function metadata(item, field, hint, rows) {
  const note = item.locked ? 'Allow file access' : !accepts(field.accept, item) ? 'Convert' :
    item.source === 'edit' ? 'Edited' : hint;
  const facts = [formatSize(item.size)];
  if (rows && item.time) facts.unshift(modified(item.time));
  const suffix = rows && item.name.match(/\.([a-z0-9]{1,5})$/i)?.[1];
  if (suffix) facts.push(suffix.toUpperCase());
  if (item.folderName) facts.push(item.folderName);
  const detail = element('span', 'detail');
  if (note) detail.append(element('em', '', note), ' · ');
  detail.append(facts.join(' · '));
  return detail;
}

// Builds every kind of tile. A tile's handlers read tile.item when they run,
// so a refreshed file is used without building the tile again.
export class Cards {
  constructor(catalog, actions, observe) {
    this.catalog = catalog;
    this.actions = actions;
    this.observe = observe;
  }

  art(tile, size) {
    const { item } = tile;
    const kind = category(item);
    const symbol = icon(item.locked ? 'lock' : kind, size);
    symbol.classList.add(kind);
    const visual = element('span', 'visual kind-' + kind, symbol);
    tile.visual = visual;
    if (['image', 'video', 'pdf'].includes(kind)) this.observe(visual, item);
    if (kind !== 'image' && size > 24 && !item.locked) {
      const suffix = item.name.match(/\.([a-z0-9]{1,6})$/i)?.[1];
      if (suffix) visual.append(element('span', 'ext', suffix.toUpperCase()));
    }
    return visual;
  }

  #picker(tile, style, ...children) {
    const { item } = tile;
    const label = item.name + ' · ' + formatSize(item.size) + (item.locked ? ' · Allow file access' : '');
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

  #options(tile, name) {
    return tool('more', 'Options for ' + name, () => this.actions.options(tile.item));
  }

  // One result, as a gallery card or a row. CSS decides which.
  result(tile) {
    const { item, hint } = tile;
    const rows = tile.mode === 'list';
    const pick = this.#picker(tile, 'pick', this.art(tile, rows ? 22 : 33), this.#badge(tile),
      element('span', 'info', filename(item), metadata(item, this.catalog.field, hint, rows)));
    const actions = element('div', 'actions');
    if (!item.locked) actions.append(tool('eye', 'Preview ' + item.name, () => this.actions.preview(tile.item)));
    actions.append(this.#options(tile, item.name));
    const entry = element('div', 'entry', pick, actions);
    entry.dataset.kind = category(item);
    return entry;
  }

  // The only clipboard file, with room for its details.
  single(tile) {
    const { item } = tile;
    const title = { capture: 'Captured area', history: 'Saved image', clipboard: 'Clipboard' }[item.source];
    const heading = element('span', 'quick-title', title);
    if (item.source === 'clipboard' && category(item) === 'image') {
      heading.append(element('small', 'paste-hint', pasteHint));
    }
    const size = item.width ? item.width + ' × ' + item.height : item.name;
    const choose = this.#picker(tile, 'quick-choose', this.art(tile, 21),
      element('span', 'quick-text', heading, element('span', 'quick-sub', size + ' · ' + formatSize(item.size))),
      this.#badge(tile, 'quick-box'));
    const tools = element('div', 'quick-actions');
    if (canEdit(item)) {
      const edit = accepts(this.catalog.field.accept, item) ? 'Edit' : 'Convert';
      tools.append(button('btn ghost', edit + ' ' + item.name, () => this.actions.edit(tile.item),
        icon('edit', 16), element('span', '', edit)));
    }
    tools.append(tool('eye', 'Preview ' + item.name, () => this.actions.preview(tile.item)),
      tool('more', title + ' options', () => this.actions.options(tile.item)));
    return element('div', 'quick-row', choose, tools);
  }

  // One of several clipboard files in the horizontal strip.
  clip(tile) {
    const { item } = tile;
    const choose = this.#picker(tile, 'quick-choose', this.art(tile, 21), this.#badge(tile));
    const source = { capture: 'Capture', history: 'Saved image', clipboard: 'Clipboard image' }[item.source];
    const convert = accepts(this.catalog.field.accept, item) ? '' : ' · Convert';
    const label = source + ' · ' + choose.title + convert;
    choose.setAttribute('aria-label', label);
    choose.title = label;
    if (item.source !== 'clipboard') choose.append(element('span', 'clip-source', icon(item.source, 12)));
    const preview = tool('eye', 'Preview ' + item.name, () => this.actions.preview(tile.item));
    return element('div', 'clip', choose, element('div', 'actions', preview, this.#options(tile, label)));
  }
}
