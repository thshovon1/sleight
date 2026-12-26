import { accepts } from '../shared/files.js';
import { loadStyle } from '../shared/styles.js';
import { plainKey } from '../media/view-dom.js';
import { createViewer } from '../media/viewer.js';
import { byId, notify } from './elements.js';
import { buildView } from './inspector-view.js';

// Holding an arrow key passes files without opening them.
const SETTLE = 90;
const ANNOUNCE = 350;
const directions = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };
const styles = ['../media/preview.css', './inspector.css'].map(path => new URL(path, import.meta.url).href);

// The same revision under a new object keeps its open page and zoom.
const revision = ['name', 'type', 'size', 'time', 'locked', 'networkShare', 'revision', 'modified', 'createdAt', 'clipKey'];
const unchanged = (a, b) => a === b || revision.every(key => a[key] === b[key]);

// The results stay in charge of selection and focus. This pane only follows
// them, and asks the chooser to add or remove the file it shows.
export class Inspector {
  #viewer;
  #item = null;
  #index = 0;
  #listed = false;
  #active = false;
  #gone = false;
  #mode = null;
  #opening = false;
  #restore = null;
  #enlarged = false;
  #problem = '';
  #announcement;

  constructor(root, app) {
    this.root = root;
    this.app = app;
    this.view = buildView(root, {
      close: () => this.close(),
      step: delta => this.step(delta),
      enlarge: () => this.#enlarge(),
      act: () => app.toggleInspected(this.#item),
    });
    const { stage, tools, title, details } = this.view;
    this.#viewer = createViewer({
      // Page and zoom keys work from the files too, where the focus stays.
      stage, tools, keys: byId('panel'), title, details,
      thumbnail: item => app.gallery.thumbnail(item),
      busy: on => app.gallery.prioritize(on),
      explain: (reason, text) => this.#explain(reason, text),
    });
    root.addEventListener('keydown', this.#keydown);
  }

  get active() { return this.#active; }
  get item() { return this.#item; }

  // A file the person named may be read right away, even over a network.
  open(item, { remote = true } = {}) {
    this.#restore = null;
    this.#opening = !this.#active && !this.#mode;
    this.#active = true;
    this.#show(item, { remote });
    this.#announce();
    this.app.gallery.reveal(item.id);
    Promise.all(styles.map(url => loadStyle(url))).then(() => {
      if (this.#active) this.app.pane.toggle(true);
    });
  }

  follow(item) {
    if (!this.#active || this.#enlarged || item.id === this.#item.id) return;
    this.#show(item, { delay: SETTLE });
  }

  // Bring the controls up to date. This never moves on to another file: only
  // the person choosing may do that. A search can hide the inspected file, and
  // pressing Add must still mean the file on screen.
  sync() {
    if (!this.#active || this.#enlarged) return;
    const live = this.#current(this.#item);
    if (!live) this.#lose();
    else if (this.#gone || !unchanged(live, this.#item)) this.#show(live, { delay: SETTLE });
    else if (live !== this.#item) {
      if (live.id !== this.#item.id) this.app.gallery.setCurrent(live);
      this.#item = live;
    }
    this.#locate();
  }

  // The same file in its latest form. Newer clips push older ones out of the
  // strip, and every read of the clipboard replaces its documents. The copy on
  // screen still holds its own bytes, so it stays usable either way.
  #current(item) {
    const { catalog, selection } = this.app;
    const live = catalog.current(item) || catalog.current(catalog.choice(item)) ||
      selection.items.find(row => row.id === item.id);
    if (live || item.source !== 'clipboard') return live;
    // A document that was changed and copied again replaces the one on screen.
    const named = item.type.startsWith('image/') ? [] :
      catalog.get('clipboard').filter(({ name }) => name === item.name);
    const same = ({ size, time }) => size === item.size && time === item.time;
    return !named.length || named.some(same) ? item : undefined;
  }

  // Without a place in the results, continue from where the file used to be.
  #neighbour(delta) {
    const items = this.app.gallery.visibleItems;
    if (this.#listed) return items[this.#index + delta];
    const start = Math.min(this.#index, items.length);
    return delta < 0 ? items[start - 1] : items[start] || items.at(-1);
  }

  step(delta) {
    if (!this.#active || this.#enlarged) return;
    this.#locate();
    const item = this.#neighbour(delta);
    if (!item) return;
    this.#show(item, { delay: SETTLE });
    this.#announce();
    this.app.gallery.reveal(item.id);
  }

  close() {
    if (!this.#active) return;
    const focus = document.activeElement;
    this.#restore = !focus || focus === document.body || this.root.contains(focus) ? this.#item : null;
    this.#reset();
    this.app.pane.toggle(false);
  }

  // Runs when the frame has its new size, before that layout is painted.
  arranged(mode) {
    const previous = this.#mode;
    this.#mode = mode;
    this.root.dataset.mode = mode || '';
    const { back, heading, exit, stage } = this.view;
    // Hiding a focused button drops its focus, so look before doing that.
    const inside = this.root.contains(document.activeElement);
    back.hidden = mode !== 'single';
    heading.hidden = exit.hidden = mode === 'single';
    if (mode === 'single') this.#enter();
    this.#cover(mode === 'single');
    if (mode === 'split' && previous === 'single' && inside) {
      this.#focusResult(this.#item, stage);
    }
    if (!mode && this.#restore) {
      this.#focusResult(this.#restore, byId('query'));
      this.#restore = null;
    }
    if (mode) this.#opening = false;
  }

  // A full-size view covers the pane next. While our own Quick Look is open,
  // only that one keeps a decoded copy of the file.
  pause() {
    if (this.#enlarged) this.#viewer.stop();
    else this.#viewer.pause();
  }

  destroy() {
    this.#reset();
    this.#restore = null;
    this.#cover(false);
    this.root.removeEventListener('keydown', this.#keydown);
    this.root.replaceChildren();
  }

  #reset() {
    clearTimeout(this.#announcement);
    this.#active = this.#gone = this.#opening = false;
    this.#item = null;
    this.#viewer.stop();
    this.app.gallery.setCurrent(null);
  }

  // One pane hides the results. They keep their layout, so the list returns at
  // the same offset, but the keyboard must not reach what cannot be seen.
  #cover(on) {
    for (const node of this.root.parentElement.children) {
      if (node !== this.root) node.inert = on;
    }
  }

  // Focus left in the covered results moves in. A search in progress keeps it.
  #enter() {
    const focus = document.activeElement;
    if (this.root.contains(focus)) return;
    const covered = !focus || focus === document.body || this.root.parentElement.contains(focus);
    if (this.#opening || covered) this.view.back.focus({ preventScroll: true });
  }

  #focusResult(item, fallback) {
    if (!this.app.gallery.reveal(item.id, { focus: true })) fallback.focus({ preventScroll: true });
  }

  #show(item, options) {
    this.#item = item;
    this.#gone = false;
    this.#problem = '';
    clearTimeout(this.#announcement);
    this.#viewer.show(item, { remote: false, ...options });
    this.app.gallery.setCurrent(item);
    this.#locate();
  }

  #lose() {
    if (this.#gone) return;
    this.#gone = true;
    this.#viewer.end('This file is no longer available.', 'gone');
  }

  #locate() {
    const { visibleItems: items } = this.app.gallery;
    const index = items.findIndex(item => item.id === this.#item.id);
    this.#listed = index >= 0;
    if (this.#listed) this.#index = index;
    const { counter, previous, next } = this.view;
    counter.hidden = !this.#listed;
    counter.textContent = this.#listed ? (index + 1) + ' / ' + items.length : '';
    // aria-disabled preserves keyboard focus when arriving at either end.
    previous.setAttribute('aria-disabled', String(!this.#neighbour(-1)));
    next.setAttribute('aria-disabled', String(!this.#neighbour(1)));
    this.#offer();
  }

  // The label names what pressing will do. Selection itself is read each time.
  #offer() {
    const { catalog, selection, session: { field } } = this.app;
    const { action, expand, stage } = this.view;
    const item = this.#item;
    const selected = selection.has(catalog.choice(item).id);
    const add = field.multiple ? 'Add to selection' : 'Select';
    const remove = field.multiple ? 'Remove from selection' : 'Clear selection';
    const label = item.locked ? 'Enable access' : selected ? remove : accepts(field.accept, item) ? add : 'Convert';
    if (action.textContent !== label) action.textContent = label;
    action.classList.toggle('chosen', selected);
    // Disabling a focused button would drop the keyboard onto the page body.
    if (this.#gone && [action, expand].includes(document.activeElement)) stage.focus({ preventScroll: true });
    action.disabled = expand.disabled = this.#gone;
  }

  #explain(reason, text) {
    this.#problem = text;
    this.#announce();
    if (reason === 'unreadable') return ['Browse PC', () => this.app.browse()];
    if (reason === 'remote') return ['Load preview', () => this.#show(this.#item, { remote: true })];
  }

  // One short message after things settle, not one for every file passed.
  #announce() {
    clearTimeout(this.#announcement);
    this.#announcement = setTimeout(() => {
      this.view.status.textContent = [this.#item.name,
        this.#listed && (this.#index + 1) + ' of ' + this.app.gallery.visibleItems.length,
        this.#problem].filter(Boolean).join(', ');
    }, ANNOUNCE);
  }

  // Arrows move between files, except where the focused stage has something to
  // scroll in that direction: a long text, or a page or image zoomed past it.
  #scrolls(target, key) {
    const { stage } = this.view;
    if (target !== stage) return false;
    return key === 'ArrowLeft' || key === 'ArrowRight' ? stage.scrollWidth > stage.clientWidth :
      stage.scrollHeight > stage.clientHeight;
  }

  #keydown = event => {
    if (!plainKey(event)) return;
    const { key, target, repeat } = event;
    // The press that opened the pane may still be held. Its repeats must not
    // work a button in here, or a file once the focus is back in the results.
    if (repeat && (key === ' ' || key === 'Enter')) event.preventDefault();
    else if (key === ' ' && !target.closest?.('button')) {
      event.preventDefault();
      this.close();
    } else if (directions[key] && !this.#scrolls(target, key)) {
      event.preventDefault();
      this.step(directions[key]);
    }
  };

  async #enlarge() {
    if (!this.#active || this.#enlarged) return;
    const item = this.#item;
    this.#enlarged = true;
    let last;
    try {
      const { openQuickLook } = await import('./commands.js');
      if (this.#active) last = await openQuickLook(this.app, item);
    } catch {
      notify('The full preview could not open. Try again.', true);
    } finally {
      this.#enlarged = false;
    }
    if (!this.#active) return;
    // Continue with the file that was on screen, as long as it still exists.
    const shown = [last, item].map(file => file && this.#current(file)).find(Boolean);
    if (shown) {
      this.#show(shown, { remote: true });
      this.app.gallery.reveal(shown.id);
    }
    this.sync();
  }
}
