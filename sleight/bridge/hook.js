// MAIN world shim. The isolated script handles policy, rendering and files.
// Connected click events already travel through the document without a shim.
(() => {
  'use strict';

  const input = HTMLInputElement.prototype;
  const marker = Symbol.for('sleight.hook.v1');
  if (input[marker]) return; // The 1.4 shim on an open tab is also compatible.
  const click = input.click;
  const picker = input.showPicker;

  function eligible(field) {
    return field instanceof HTMLInputElement && field.type === 'file' &&
      !field.disabled && navigator.userActivation?.isActive;
  }

  function visibleToBridge(field) {
    let root = field.getRootNode();
    while (root instanceof ShadowRoot) {
      if (root.mode === 'closed') return false;
      root = root.host.getRootNode();
    }
    return root === document;
  }

  // Many applications create an input on the fly and never mount it. Attach
  // that input only for the duration of this pick, preserving its old position.
  function withTemporaryParent(field, select) {
    const holder = document.createElement('sleight-holder');
    holder.style.setProperty('display', 'none', 'important');
    holder.setAttribute('aria-hidden', 'true');
    const { parentNode, nextSibling } = field;
    let claimed = false;
    const claim = () => { claimed = true; };
    function release() {
      field.removeEventListener('sleight-release', release);
      if (field.parentNode === holder) {
        field.remove();
        if (parentNode) {
          parentNode.insertBefore(field, nextSibling?.parentNode === parentNode ? nextSibling : null);
        }
      }
      holder.remove();
    }

    document.documentElement.append(holder);
    holder.append(field);
    field.addEventListener('sleight-taken', claim);
    field.addEventListener('sleight-release', release);
    try {
      return select();
    } finally {
      field.removeEventListener('sleight-taken', claim);
      if (!claimed) release();
    }
  }

  function requestPicker(field) {
    const event = new Event('sleight-pick', { bubbles: true, composed: true, cancelable: true });
    if (field.dispatchEvent(event)) return picker.call(field);
  }

  // Limit both overrides to input elements and preserve ordinary native calls.
  const handlers = {
    click() {
      if (!eligible(this) || this.isConnected || !document.documentElement) return click.call(this);
      return withTemporaryParent(this, () => click.call(this));
    },
    showPicker() {
      if (!eligible(this) || !document.documentElement) return picker.call(this);
      if (!this.isConnected) return withTemporaryParent(this, () => requestPicker(this));
      return visibleToBridge(this) ? requestPicker(this) : picker.call(this);
    },
  };

  for (const name of Object.keys(handlers)) {
    const descriptor = Object.getOwnPropertyDescriptor(input, name);
    if (descriptor && (!descriptor.configurable || typeof descriptor.value !== 'function')) continue;
    if (typeof input[name] === 'function') {
      Object.defineProperty(input, name, {
        configurable: true, writable: true, ...descriptor, value: handlers[name],
      });
    }
  }
  Object.defineProperty(input, marker, { value: true });
})();
