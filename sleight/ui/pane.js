import { paneMode } from '../core/layout.js';

// The page bridge owns the frame's width. Ask for it here, then switch the
// layout inside this frame's own resize event. That event runs before the
// resized frame paints, so neither direction shows a half-finished layout.
export class Pane {
  #wanted = false;
  #mode = null;
  #timer;

  constructor(panel, view, session, changed) {
    this.panel = panel;
    this.view = view;
    this.session = session;
    this.changed = changed;
    window.addEventListener('resize', this.#apply);
  }

  get mode() { return this.#mode; }

  toggle(open) {
    if (this.#wanted === open) return;
    this.#wanted = open;
    const pending = this.session.pane(open);
    clearTimeout(this.#timer);
    // A page that ignores the request still gets a usable single pane.
    if (pending) this.#timer = setTimeout(this.#apply, 500);
    else this.#apply();
  }

  #apply = () => {
    clearTimeout(this.#timer);
    const mode = this.#wanted ? paneMode(window.innerWidth) : null;
    if (mode === this.#mode) return;
    this.#mode = mode;
    if (mode) this.panel.dataset.pane = mode;
    else delete this.panel.dataset.pane;
    this.view.hidden = !mode;
    this.changed(mode);
  };

  destroy() {
    clearTimeout(this.#timer);
    window.removeEventListener('resize', this.#apply);
  }
}
