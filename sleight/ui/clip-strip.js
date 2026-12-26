import { setText } from './cards.js';
import { byId, element } from './elements.js';
import { pasteKey } from './empty.js';

const box = node => node.getBoundingClientRect();

// The clipboard section. One file gets a row with its details, several share
// a horizontal strip that starts with the newest.
export class ClipStrip {
  #count;
  #strip = null;

  constructor(tiles, aim, chosen, scrolled) {
    this.tiles = tiles;
    this.aim = aim;
    this.chosen = chosen;
    this.scrolled = scrolled;
  }

  get offset() { return this.#strip?.scrollLeft ?? 0; }

  // The clip under the pointer, focused or chosen keeps its place while newer
  // ones arrive beside it.
  #held() {
    const { hovered, focused } = this.aim;
    const mine = tile => tile && this.tiles.records.get(tile.item.id) === tile;
    const tile = [hovered, focused].find(mine) ?? [...this.tiles.records.values()].find(tile => this.chosen(tile.item));
    return tile && { id: tile.item.id, left: box(tile.node).left, pointed: tile === hovered };
  }

  #slide({ id, left, pointed }) {
    const strip = this.#strip;
    const target = strip.scrollLeft + box(this.tiles.records.get(id).node).left - left;
    const missing = target - (strip.scrollWidth - strip.clientWidth);
    // A few clips fit without scrolling. Only a pointer needs extra room to
    // stay on its file, any other clip remains in view.
    if (pointed && missing > 0) {
      strip.style.paddingRight = parseFloat(getComputedStyle(strip).paddingRight) + Math.ceil(missing) + 'px';
    }
    strip.scrollLeft = target;
  }

  #build(root) {
    this.#count = element('span');
    this.#strip = element('div', 'clip-strip');
    this.#strip.addEventListener('scroll', this.scrolled, { passive: true });
    root.replaceChildren(element('div', 'clip-row',
      element('div', 'clip-label', element('h2', '', 'Clipboard', this.#count), element('small', '', pasteKey + ' to add')),
      this.#strip));
  }

  render(items, keepPlace) {
    const root = byId('quick');
    const held = keepPlace && this.#held();
    root.hidden = !items.length;
    if (items.length < 2) {
      this.#strip = null;
      return this.tiles.sync(root, items, 'single');
    }
    if (!this.#strip) this.#build(root);
    setText(this.#count, String(items.length));
    const newer = this.tiles.records.keys().next().value !== items[0].id;
    this.tiles.sync(this.#strip, items, 'strip');
    if (held && this.tiles.records.has(held.id)) this.#slide(held);
    else if (newer) this.start();
  }

  start() {
    if (!this.#strip) return;
    this.#strip.style.paddingRight = '';
    this.#strip.scrollLeft = 0;
  }

  // A narrower panel must not push the inspected clip out of the strip.
  show(id) {
    const tile = this.#strip && this.tiles.records.get(id);
    if (!tile) return;
    const clip = box(tile.node);
    const view = box(this.#strip);
    if (clip.left < view.left) this.#strip.scrollLeft += clip.left - view.left;
    else if (clip.right > view.right) this.#strip.scrollLeft += clip.right - view.right;
  }
}
