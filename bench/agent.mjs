// Runs inside the page and the picker at document start. It only observes the
// rendered interface, so both versions are judged by what a person could use.
export function agent() {
  const now = () => performance.timeOrigin + performance.now();

  if (window.parent === window) {
    window.addEventListener('click', event => {
      if (event.target.id === 'target') window.clicked = performance.timeOrigin + event.timeStamp;
    }, true);
    window.addEventListener('message', ({ data }) => { if (data?.attachedAt) window.sent = data.attachedAt; });
    window.addEventListener('change', () => { window.changed = now(); }, true);
    return;
  }
  if (location.protocol !== 'chrome-extension:') return;

  // Resumes in the first task after a frame has been laid out and painted.
  const paint = () => new Promise(resolve => requestAnimationFrame(() => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => { port1.close(); resolve(); };
    port2.postMessage(0);
  }));

  // Every time below is the end of the first frame that satisfied the test.
  async function until(test, message, limit = 8000) {
    const end = performance.now() + limit;
    for (;;) {
      await paint();
      const result = test();
      if (result) return { at: now(), result };
      if (performance.now() > end) throw new Error('Timed out: ' + message);
    }
  }

  // An element counts only when a pointer at its centre would really reach it.
  function reachable(element) {
    if (!element || element.disabled || element.closest('[inert]')) return false;
    const { left, top, width, height } = element.getBoundingClientRect();
    if (width < 8 || height < 8) return false;
    return element.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  }

  const names = () => [...document.querySelectorAll('#files .pick .filename')].map(node => node.textContent);

  // Start watching at once. A late remote call must not inflate the result.
  function watch(test, message) {
    const result = until(test, message, 20000);
    result.catch(() => {});
    return result;
  }
  const ready = watch(() => {
    const query = document.querySelector('#query');
    return !!query && document.activeElement === query && document.hasFocus() && reachable(query);
  }, 'focused search');
  const first = watch(() => {
    const pick = document.querySelector('#files .pick');
    return reachable(pick) && pick.querySelector('.filename').textContent;
  }, 'first file');
  const clip = watch(() => reachable(document.querySelector('#quick .quick-choose')), 'clipboard file');

  let clicked;
  document.addEventListener('click', event => {
    clicked = event.timeStamp;
    if (event.target.closest('#attach')) {
      window.parent.postMessage({ attachedAt: performance.timeOrigin + event.timeStamp }, '*');
    }
  }, true);

  let latest;
  // Arm before sending real input. Times start at the browser's own event.
  function arm(type, test) {
    latest = new Promise((resolve, reject) => {
      document.addEventListener(type, event => {
        const start = performance.timeOrigin + event.timeStamp;
        until(() => test(event), type + ' result').then(({ at }) => resolve(at - start), reject);
      }, { capture: true, once: true });
    });
  }

  window.bench = {
    ready: () => ready,
    first: () => first,
    clip: () => clip,
    skew: () => now() - Date.now(),
    result: () => latest,
    sinceClick: () => performance.now() - clicked,

    async paste(input) {
      const transfer = new DataTransfer();
      for (const file of input.files) transfer.items.add(file);
      const event = new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true });
      const tiles = () => [...document.querySelectorAll('#quick .quick-choose, #files .pick')]
        .filter(tile => tile.title.includes('sample-'));
      const start = now();
      document.dispatchEvent(event);
      const handler = now() - start;
      const [one, all] = await Promise.all([
        until(() => tiles().find(reachable), 'first pasted file'),
        until(() => tiles().length === input.files.length, 'every pasted file'),
      ]);
      await new Promise(resolve => setTimeout(resolve, 250));
      return { handler, first: one.at - start, all: all.at - start, kept: Number(one.result.isConnected) };
    },

    armSelect() {
      arm('click', ({ target }) => {
        const pick = target.closest('.pick');
        return pick.getAttribute('aria-pressed') === 'true' && pick.querySelector('.check').textContent;
      });
    },
    armFocus() {
      const before = document.activeElement;
      arm('keydown', () => document.activeElement !== before && document.activeElement.matches('.pick'));
    },
    // The original at its own size. A thumbnail in its place does not count.
    armPreview(width, height) {
      arm('keydown', () => [...document.querySelectorAll('dialog[open] img, #inspector:not([hidden]) img')]
        .some(image => image.complete && image.naturalWidth === width && image.naturalHeight === height &&
          image.getBoundingClientRect().height > 40 && getComputedStyle(image).visibility === 'visible'));
    },
    armFilter(letter) {
      document.querySelector('#query').select();
      arm('input', () => {
        const shown = names();
        return shown.length > 0 && shown[0].startsWith(letter) && shown.every(name => name.includes(letter));
      });
    },

    record() {
      const frames = [], tasks = [];
      const keep = entries => { for (const { duration } of entries) tasks.push(Math.round(duration)); };
      const observer = new PerformanceObserver(list => keep(list.getEntries()));
      observer.observe({ type: 'longtask' });
      const scroller = document.querySelector('#scroll');
      const from = scroller.scrollTop;
      let running = true, last;
      requestAnimationFrame(function tick(at) {
        if (last !== undefined) frames.push(Math.round((at - last) * 10) / 10);
        last = at;
        if (running) requestAnimationFrame(tick);
      });
      return () => {
        running = false;
        keep(observer.takeRecords());
        observer.disconnect();
        return { frames, tasks, distance: Math.round(scroller.scrollTop - from) };
      };
    },
  };
}
