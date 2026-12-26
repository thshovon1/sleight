// Keep complete rows mounted, with one row of overscan above and below.
// Padding represents omitted row strides, including the gap at each seam.
export function rowWindow(count, { columns, stride, height }, offset) {
  const rows = Math.ceil(count / columns);
  const first = Math.max(0, Math.min(rows - 1, Math.floor(offset / stride) - 1));
  const last = Math.min(rows, Math.max(first + 1, Math.ceil((offset + height) / stride) + 1));
  return {
    start: first * columns, end: Math.min(count, last * columns),
    top: first * stride, bottom: (rows - last) * stride,
  };
}

const windows = new WeakMap();
export const windowFor = grid => windows.get(grid);
const page = 40;
// Space kept above a revealed row. The first one brings its heading along.
const HEADING = 40;
const MARGIN = 8;

export class ResultWindow {
  #layout = null;
  #frame = 0;
  #observer;
  #limit = page;
  #top = 0;
  #room = 0;
  lead = 0;
  start = 0;
  end = 0;
  count = 0;

  // `keep` returns the index a resize must not move out of sight, or -1.
  // `above` lists the elements that push the grid down when they change.
  constructor(viewport, grid, more, { paint, keep, resized, above }) {
    Object.assign(this, { viewport, grid, more, paint, keep, resized });
    windows.set(grid, this);
    viewport.addEventListener('scroll', this.#scrolled, { passive: true });
    if (typeof ResizeObserver !== 'undefined') {
      this.#observer = new ResizeObserver(this.#resize);
      for (const element of [viewport, grid, ...above]) this.#observer.observe(element);
    }
    // Measurement-free environments can still reach every result.
    more.onclick = () => this.at(this.end)?.focus();
  }

  // Undefined until a real row has been measured.
  get columns() { return this.#layout?.columns; }

  #scrolled = () => {
    this.#top = this.viewport.scrollTop;
    if (this.#frame || !this.#layout) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      this.#settle();
    });
  };

  reset() {
    this.viewport.scrollTop = 0;
    this.#top = 0;
    this.#limit = page;
    this.#room = 0;
    this.lead = 0;
  }

  // Rows and columns change size only with the view or the viewport. The
  // observer reports both, so typing in the search box measures nothing.
  invalidate() { this.#layout = null; }

  // `lead` leaves that many cells empty before the first result, so files
  // inserted above a tile in use cannot push it into another column.
  update(count, { lead = 0, exact = false } = {}) {
    this.count = count;
    this.lead = lead;
    const live = exact || !this.#observer;
    if (live || (count > page && !this.#layout)) this.#measure();
    if (live) this.#top = this.viewport.scrollTop;
    this.#apply(this.#range(this.#top), true);
    this.more.hidden = Boolean(this.#layout) || count <= this.#limit;
  }

  #measure() {
    const { viewport, grid, count } = this;
    // A covered or collapsed viewport has no height. Keep the last geometry
    // instead of mounting everything until it is uncovered.
    const height = viewport.clientHeight;
    if (!height || !count) return;
    // Measure a real row. CSS owns sizing, including responsive breakpoints.
    if (!grid.querySelector('.entry')) this.#apply({ start: 0, end: Math.min(count, 8) }, true);
    const style = getComputedStyle(grid);
    const tiled = style.display === 'grid';
    const columns = tiled ? style.gridTemplateColumns.split(' ').length : 1;
    const stride = grid.querySelector('.entry').getBoundingClientRect().height +
      (tiled ? parseFloat(style.rowGap) || 0 : 0);
    if (!(stride > 0)) return;
    const origin = grid.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop;
    this.#layout = { columns, stride, height, origin, width: viewport.clientWidth };
  }

  #rowTop(index, { columns, stride, origin } = this.#layout) {
    return origin + Math.floor((index + this.lead) / columns) * stride;
  }

  #range(top) {
    const { count, lead } = this;
    if (!this.#layout) return { start: 0, end: Math.min(count, this.#limit) };
    if (count <= page) return { start: 0, end: count };
    const cells = rowWindow(count + lead, this.#layout, top - this.#layout.origin);
    return { ...cells, start: Math.max(0, cells.start - lead), end: cells.end - lead };
  }

  #apply({ start, end, top = 0, bottom = 0 }, force) {
    const { style } = this.grid;
    const before = top ? top + 'px' : '';
    const after = bottom + this.#room ? bottom + this.#room + 'px' : '';
    if (style && style.paddingTop !== before) style.paddingTop = before;
    if (style && style.paddingBottom !== after) style.paddingBottom = after;
    if (!force && this.start === start && this.end === end) return;
    this.start = start;
    this.end = end;
    this.paint(start, end);
  }

  #settle() {
    if (this.#room) {
      const { scrollHeight, clientHeight } = this.viewport;
      this.#room = Math.max(0, this.#room - Math.max(0, scrollHeight - clientHeight - this.#top));
    }
    this.#apply(this.#range(this.#top), false);
  }

  // Reserve the height before moving, or a shorter page would clamp the move.
  #scrollTo(top) {
    this.#apply(this.#range(top), false);
    this.viewport.scrollTop = top;
    this.#top = this.viewport.scrollTop;
    if (this.#top !== top) this.#apply(this.#range(this.#top), false);
  }

  // The observer runs after layout and before paint, so a new column count
  // never shows with the old scroll position.
  #resize = () => {
    if (!this.viewport.clientHeight) return;
    const before = this.#layout;
    this.#measure();
    const after = this.#layout;
    if (!after) return;
    if (before && ['columns', 'stride', 'height'].some(key => before[key] !== after[key])) this.#reflow(before, after);
    else {
      this.#top = this.viewport.scrollTop;
      this.#settle();
    }
    if (before?.width !== after.width) this.resized?.();
  };

  #reflow(before, after) {
    const place = index => this.#rowTop(index, before) - this.#top;
    const shown = index => index >= 0 && place(index) > -before.stride && place(index) < before.height;
    let index = this.keep();
    if (!shown(index)) {
      const row = Math.floor((this.#top - before.origin) / before.stride);
      index = row < 0 ? -1 : Math.max(0, row * before.columns - this.lead);
    }
    const offset = index < 0 ? 0 : Math.min(place(index), Math.max(0, after.height - after.stride));
    if (before.columns !== after.columns) this.lead = 0;
    const top = index < 0 ? 0 : this.#rowTop(index, after);
    // At the very top everything stays where it is, unless the tile left the view.
    const stays = !this.#top && top + after.stride <= after.height;
    if (index < 0 || stays) this.#apply(this.#range(this.#top), true);
    else {
      this.#apply(this.#range(top - offset), true);
      this.#scrollTo(Math.max(0, top - offset));
    }
  }

  // Where a result sits inside the viewport, mounted or not.
  offset(index) {
    return this.#layout ? this.#rowTop(index) - this.viewport.scrollTop : 0;
  }

  // Move the content by the height that arrived above a tile in use. A short
  // page cannot scroll that far, so it gets temporary room below.
  shift(distance) {
    if (Math.abs(distance) < 1) return;
    const { viewport, grid } = this;
    const { scrollTop, scrollHeight, clientHeight } = viewport;
    const top = Math.max(0, scrollTop + distance);
    // scrollHeight is never below the viewport's own height, which hides how
    // much of a short page is empty.
    const end = scrollHeight > clientHeight ? scrollHeight :
      grid.getBoundingClientRect().bottom - viewport.getBoundingClientRect().top + scrollTop;
    this.#room += Math.max(0, Math.ceil(top + clientHeight - end));
    this.#scrollTo(top);
  }

  // Keyboard navigation is indexed against the full result set, even for End.
  at(index) {
    if (!(index >= 0 && index < this.count)) return;
    if (this.#layout) this.#show(index);
    else if (index >= this.end) {
      this.#limit = Math.ceil((index + 1) / page) * page;
      this.more.hidden = this.count <= this.#limit;
      this.#apply(this.#range(0), false);
    }
    return this.grid.querySelectorAll('.pick')[index - this.start];
  }

  #show(index) {
    const { columns, stride, height } = this.#layout;
    const top = this.#rowTop(index);
    const current = this.viewport.scrollTop;
    const margin = index + this.lead < columns ? HEADING : MARGIN;
    if (top - margin < current || stride + margin > height) this.#scrollTo(Math.max(0, top - margin));
    else if (top + stride + MARGIN > current + height) this.#scrollTo(top + stride + MARGIN - height);
    else if (index < this.start || index >= this.end) this.#scrollTo(current);
  }

  destroy() {
    windows.delete(this.grid);
    this.viewport.removeEventListener('scroll', this.#scrolled);
    this.#observer?.disconnect();
    cancelAnimationFrame(this.#frame);
    this.more.onclick = null;
  }
}
