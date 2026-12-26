// Knows which tile the person is working with: under a moving pointer, or
// focused. Late files are placed around that tile instead of moving it.
export class Aim {
  #target = null;
  #moved = false;
  #quiet = false;
  #life = new AbortController();
  // The last focused file, and a tile whose focus went away with its node.
  last = null;
  parked = null;

  constructor(viewport, tileAt, focused) {
    this.viewport = viewport;
    this.tileAt = tileAt;
    const on = (type, action) => viewport.addEventListener(type, action, { passive: true, signal: this.#life.signal });
    // The picker can open under a resting pointer. Browsers then report the
    // tile it covers, but only a person sends a move.
    on('pointerover', event => { this.#target = event.pointerType === 'touch' ? null : event.target; });
    on('pointermove', () => { this.#moved = true; });
    on('pointerleave', () => {
      this.#target = null;
      this.#moved = false;
    });
    on('focusin', event => {
      const tile = tileAt(event.target);
      if (!tile) return;
      this.last = tile.item.id;
      // Pressing a button beside a file focuses it first. It acts by itself.
      if (!this.#quiet && event.target === tile.pick) focused(tile.item);
    });
  }

  get hovered() { return this.#moved ? this.tileAt(this.#target) : undefined; }
  get focused() { return this.tileAt(document.activeElement); }

  #within(node) {
    while (node && node !== this.viewport) node = node.parentElement;
    return Boolean(node);
  }

  // Focus placed by the gallery is not a choice, so the preview ignores it.
  focus(node) {
    this.#quiet = true;
    try { node?.focus({ preventScroll: true }); }
    finally { this.#quiet = false; }
  }

  // Rebuilding or recycling a tile drops its focus. The same control gets it
  // back once the tile exists again, unless the person has moved on by then.
  // Returns true when focus was lost and nothing can take it back.
  preserve(update, find) {
    const { activeElement } = document;
    const inside = this.#within(activeElement);
    const tile = inside && this.tileAt(activeElement);
    if (tile) this.parked = { id: tile.item.id, control: [...tile.node.querySelectorAll('button')].indexOf(activeElement) };
    else if (activeElement && activeElement !== document.body) this.parked = null;
    update();
    const lost = !document.activeElement || document.activeElement === document.body;
    if (!lost) this.parked = null;
    const target = this.parked && find(this.parked.id);
    if (target) {
      this.focus(target.node.querySelectorAll('button')[this.parked.control] ?? target.pick);
      this.parked = null;
    }
    return inside && lost && !this.parked && !target;
  }

  destroy() { this.#life.abort(); }
}
