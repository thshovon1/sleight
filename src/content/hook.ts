// Sleight's page hook.
//
// Runs in the page's own world, before the page's scripts, in every frame. Some
// sites never put their file input in the page: they make one in memory and call
// click() on it, or call showPicker(). Neither passes the place where Sleight's
// content script listens, so the system dialog would open as if Sleight weren't
// there. This hook offers those calls to the content script first:
//
//  - click() on a file input outside the page: the input waits, hidden, in a
//    <sleight-holder> while the click runs. The click then travels through the
//    page like any other, with the site's own click handlers. If Sleight takes it
//    (the content script says so with a "sleight-taken" event), the input stays
//    in the holder until Sleight's panel closes; if not, it leaves at once and the
//    system dialog opens as before.
//  - showPicker() on a file input: a "sleight-pick" event goes to the input first;
//    if the content script cancels it, Sleight's panel opens instead of the dialog.
//
// Everything else, and everything when Sleight is off for the site or removed,
// goes straight to Chrome's own methods. The hook keeps no state and reads no
// page data.

(() => {
  const MARK = Symbol.for('sleight.hook.v1');
  const proto = HTMLInputElement.prototype as HTMLInputElement & { [MARK]?: true };
  if (proto[MARK]) return; // already in this page (an update injected it again)
  Object.defineProperty(proto, MARK, { value: true });

  const nativeClick = HTMLElement.prototype.click;
  const nativeShowPicker = proto.showPicker;
  const HOLDER = 'sleight-holder';

  function holder(): HTMLElement | null {
    const root = document.documentElement;
    if (!root) return null;
    let h = root.querySelector(`:scope > ${HOLDER}`) as HTMLElement | null;
    if (!h) {
      h = document.createElement(HOLDER);
      h.style.setProperty('display', 'none', 'important');
      h.setAttribute('aria-hidden', 'true');
      root.append(h);
    }
    return h;
  }

  function release(input: HTMLInputElement, h: HTMLElement) {
    if (input.parentNode === h) input.remove();
    if (!h.firstChild) h.remove();
  }

  /** In the document and not inside a closed shadow root: a click on it reaches the content script. */
  function reachable(input: HTMLInputElement): boolean {
    let root = input.getRootNode();
    while (root instanceof ShadowRoot) {
      if (root.mode === 'closed') return false;
      root = root.host.getRootNode();
    }
    return root === document;
  }

  const eligible = (input: HTMLInputElement) => input.type === 'file' && navigator.userActivation?.isActive === true;

  const methods = {
    click(this: HTMLElement): void {
      if (!(this instanceof HTMLInputElement) || this.isConnected || !eligible(this)) return nativeClick.call(this);
      const h = holder();
      if (!h) return nativeClick.call(this);
      const input = this;
      let taken = false;
      const onTaken = () => { taken = true; };
      input.addEventListener('sleight-taken', onTaken);
      h.append(input);
      try {
        nativeClick.call(input);
      } finally {
        input.removeEventListener('sleight-taken', onTaken);
        if (!taken) release(input, h);
      }
    },
    showPicker(this: HTMLInputElement): void {
      if (!(this instanceof HTMLInputElement) || !eligible(this)) return nativeShowPicker.call(this);
      const input = this;
      const detached = !input.isConnected;
      if (!detached && !reachable(input)) return nativeShowPicker.call(input);
      const h = detached ? holder() : null;
      if (detached && !h) return nativeShowPicker.call(input);
      if (h) h.append(input);
      const offer = new CustomEvent('sleight-pick', { bubbles: true, composed: true, cancelable: true });
      input.dispatchEvent(offer);
      if (offer.defaultPrevented) return; // Sleight's panel is opening
      if (h) release(input, h);
      return nativeShowPicker.call(input);
    },
  };

  const swap = (target: object, name: 'click' | 'showPicker', fn: (...a: never[]) => unknown) => {
    const d = Object.getOwnPropertyDescriptor(target, name);
    if (d && typeof d.value === 'function') Object.defineProperty(target, name, { ...d, value: fn });
  };
  swap(HTMLElement.prototype, 'click', methods.click);
  if (typeof nativeShowPicker === 'function') swap(proto, 'showPicker', methods.showPicker);
})();
