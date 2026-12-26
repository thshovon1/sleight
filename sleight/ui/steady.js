const pressable = 'button, a[href]';

// Between press and release, a repaint could slide another file under the
// pointer. Painting waits while `held` is true and flushes once afterwards.
export class Steady {
  #life = new AbortController();
  #press = null;
  #timer;
  #waiting = [];

  constructor(root, flush) {
    this.flush = flush;
    const { signal } = this.#life;
    root.addEventListener('pointerdown', this.#point, { capture: true, signal });
    // Bubbling lets a tile claim Space for its preview first.
    root.addEventListener('keydown', this.#type, { signal });
  }

  get held() { return Boolean(this.#press); }

  // Runs now, or as soon as the current press has ended.
  run(action) {
    if (this.held) this.#waiting.push(action);
    else action();
  }

  // Scrollbars, native selects and the other buttons may never report a
  // release, so only a primary press on a control counts.
  #point = event => {
    if (event.button !== 0 || event.isPrimary === false || !event.target.closest(pressable)) return;
    const listen = this.#hold();
    listen('pointerup', this.#release);
    listen('pointercancel', this.#release);
    listen('click', this.#release);
    // A release outside the browser shows only as a move without a button.
    listen('pointermove', event => { if (!event.buttons) this.#release(); });
  };

  // Enter clicks within its own keydown. Space clicks once it is released.
  #type = event => {
    if (event.key !== ' ' || event.repeat || event.defaultPrevented || !event.target.closest(pressable)) return;
    this.#hold()('keyup', this.#release);
  };

  #hold() {
    this.#press?.abort();
    clearTimeout(this.#timer);
    const { signal } = this.#press = new AbortController();
    const listen = (type, action) => window.addEventListener(type, action, { capture: true, signal });
    // Pressing a tile also blurs the search field, and that blur passes by here.
    listen('blur', event => { if (event.target === window) this.#release(); });
    // A modal takes over the pointer and may swallow the release.
    listen('focusin', event => { if (event.target.closest?.('dialog')) this.#release(); });
    return listen;
  }

  // A mouse click follows its pointerup in the same task, so one task later
  // every handler has seen the pressed tile. A tap reports its click later.
  #release = event => {
    clearTimeout(this.#timer);
    const tapped = event?.type === 'pointerup' && event.pointerType === 'touch';
    this.#timer = setTimeout(() => {
      this.#press.abort();
      this.#press = null;
      for (const action of this.#waiting.splice(0)) action();
      this.flush();
    }, tapped ? 300 : 0);
  };

  destroy() {
    clearTimeout(this.#timer);
    this.#press?.abort();
    this.#press = null;
    this.#waiting = [];
    this.#life.abort();
  }
}
