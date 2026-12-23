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

export class ResultWindow {
  #measurements;
  #frame;
  #observer;
  #limit = page;
  start = 0;
  end = 0;
  count = 0;

  constructor(viewport, grid, more, paint) {
    this.viewport = viewport;
    this.grid = grid;
    this.more = more;
    this.paint = paint;
    windows.set(grid, this);
    viewport.addEventListener('scroll', this.#schedule, { passive: true });
    if (typeof ResizeObserver !== 'undefined') {
      this.#observer = new ResizeObserver(() => this.#layout(false));
      this.#observer.observe(viewport);
      this.#observer.observe(grid);
    }
    // Measurement-free environments can still reach every result.
    more.onclick = () => this.at(this.end)?.focus();
  }

  #schedule = () => {
    if (this.#frame || !this.#measurements) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = null;
      if (this.#measurements) this.#position(false);
    });
  };

  reset() {
    this.viewport.scrollTop = 0;
    this.#limit = page;
  }

  update(count) {
    this.count = count;
    this.#layout(true);
  }

  #layout(force) {
    const { viewport, grid, count } = this;
    const previous = this.#measurements;
    this.#measurements = null;
    if (count > page && viewport.clientHeight) {
      // Measure a real row. CSS owns sizing, including responsive breakpoints.
      if (!grid.querySelector('.entry')) this.#apply({start: 0, end: 8}, true);
      const height = viewport.clientHeight;
      const style = getComputedStyle(grid);
      const columns = style.display === 'grid' ? style.gridTemplateColumns.split(' ').length : 1;
      const stride = grid.querySelector('.entry').getBoundingClientRect().height +
        (style.display === 'grid' ? parseFloat(style.rowGap) || 0 : 0);
      if (stride > 0) {
        const origin = grid.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop;
        this.#measurements = { columns, stride, height, origin };
        if (previous && (previous.columns !== columns || previous.stride !== stride) && viewport.scrollTop > previous.origin) {
          const anchor = Math.floor((viewport.scrollTop - previous.origin) / previous.stride) * previous.columns;
          viewport.scrollTop = origin + Math.floor(anchor / columns) * stride;
        }
        this.more.hidden = true;
        return this.#position(force);
      }
    }
    this.more.hidden = count <= this.#limit;
    this.#apply({start: 0, end: Math.min(count, this.#limit)}, force);
  }

  #position(force) {
    const layout = this.#measurements;
    this.#apply(rowWindow(this.count, layout, this.viewport.scrollTop - layout.origin), force);
  }

  #apply({start, end, top = 0, bottom = 0}, force) {
    const style = this.grid.style;
    if (style) {
      const before = top ? top + 'px' : '';
      const after = bottom ? bottom + 'px' : '';
      if (style.paddingTop !== before) style.paddingTop = before;
      if (style.paddingBottom !== after) style.paddingBottom = after;
    }
    if (!force && this.start === start && this.end === end) return;
    this.start = start;
    this.end = end;
    this.paint(start, end);
  }

  // Keyboard navigation is indexed against the full result set, even for End.
  at(index) {
    if (index < 0 || index >= this.count) return;
    if (index < this.start || index >= this.end) {
      const layout = this.#measurements;
      if (layout) {
        const row = Math.floor(index / layout.columns);
        this.viewport.scrollTop = layout.origin + row * layout.stride;
        this.#position(false);
      } else {
        this.#limit = Math.ceil((index + 1) / page) * page;
        this.#layout(false);
      }
    }
    return this.grid.querySelectorAll('.pick')[index - this.start];
  }

  destroy() {
    windows.delete(this.grid);
    this.viewport.removeEventListener('scroll', this.#schedule);
    this.#observer?.disconnect();
    if (this.#frame) cancelAnimationFrame(this.#frame);
    this.more.onclick = null;
  }
}
