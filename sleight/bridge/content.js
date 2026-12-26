// Isolated world. Never place a file, a path or a session token in a page event.
(() => {
  'use strict';

  const runtime = chrome.runtime;
  const alive = () => Boolean(runtime?.id);
  if (globalThis.__sleightContent?.()) return;
  globalThis.__sleightContent = alive;

  const chooserOrigin = 'chrome-extension://' + runtime?.id;
  const pageHost = location.hostname.toLowerCase();
  const site = topSite();
  const accepts = globalThis.__sleightAccepts;
  const bypass = new WeakMap();
  // Mirrors core/layout.js, which a classic script cannot import.
  const panel = { compact: 698, pane: 944, split: 800, height: 596, tall: 695, margin: 16 };
  let enabled = false;
  let current = null;
  let pointer = null;
  let shiftHeld = false;
  let shiftClick = false;

  function topSite() {
    try {
      const ancestors = location.ancestorOrigins;
      if (ancestors?.length) return new URL(ancestors[ancestors.length - 1]).hostname.toLowerCase();
    } catch { /* An opaque ancestor has no usable site. */ }
    return pageHost;
  }

  async function send(type, payload = {}) {
    try { return await runtime.sendMessage({ type, ...payload }); }
    catch { return undefined; } // The extension might have been reloaded.
  }

  function updateSites(sites) {
    const off = new Set(Array.isArray(sites) ? sites : []);
    enabled = !off.has(pageHost) && !off.has(site);
    if (!enabled && current) close(current, 'cancel');
  }

  chrome.storage.local.onChanged.addListener(changes => {
    if (changes.offSites) updateSites(changes.offSites.newValue);
  });
  chrome.storage.local.get('offSites').then(data => updateSites(data.offSites), () => {});

  function hint(text) {
    const toast = document.createElement('div');
    toast.style.setProperty('all', 'initial', 'important');
    const box = document.createElement('div');
    box.setAttribute('role', 'status');
    box.style.cssText = 'position:fixed;z-index:2147483647;bottom:24px;left:50%;transform:translateX(-50%);' +
      'width:max-content;max-width:min(420px,85vw);padding:12px 16px;border-radius:12px;pointer-events:none;' +
      'background:#20222a;color:white;box-shadow:0 6px 24px #0003;font:14px/1.4 system-ui';
    box.textContent = text;
    toast.attachShadow({ mode: 'closed' }).append(box);
    mountPoint().append(toast);
    setTimeout(() => toast.remove(), 6000);
  }

  function mountPoint() {
    return document.fullscreenElement || [...document.querySelectorAll('dialog:modal')].at(-1) ||
      document.documentElement;
  }

  function canUse(input) {
    return input.isConnected && input.ownerDocument === document && input.type === 'file' &&
      !input.matches(':disabled,[webkitdirectory],[directory],[capture]');
  }

  function valid(pick) {
    return alive() && canUse(pick.input) && pick.input.accept === pick.field.accept &&
      pick.input.multiple === pick.field.multiple;
  }

  function anchorBox(node) {
    if (!node || node === document.body || !node.isConnected) return null;
    const rect = node.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2 || rect.right < 0 || rect.left > innerWidth ||
      rect.bottom < 0 || rect.top > innerHeight) return null;
    return rect;
  }

  // A classic scrollbar covers the edge of fixed content, so leave it out.
  function viewport() {
    const root = document.scrollingElement;
    return {
      width: Math.min(innerWidth, root?.clientWidth || innerWidth),
      height: Math.min(innerHeight, root?.clientHeight || innerHeight),
    };
  }

  const within = (value, size, limit) => Math.max(8, Math.min(value, limit - 8 - size));

  function panelWidth(view, pane) {
    const available = view.width - panel.margin;
    return Math.min(pane && available >= panel.split ? panel.pane : panel.compact, available);
  }

  const compactHeight = view => Math.min(panel.height, Math.max(270, view.height - panel.margin));

  // Find the compact panel's place. It stays fixed from the reveal until the
  // viewport changes, and every other state derives from it, so closing a
  // preview returns the panel to the same pixels.
  function anchor(pick) {
    const view = viewport();
    const width = panelWidth(view, false);
    const height = Math.min(compactHeight(view), view.height - panel.margin);
    const box = anchorBox(pick.focus) || anchorBox(pick.input) || pick.pointer;
    let y = (view.height - height) / 2;
    if (box) {
      const below = box.bottom + 8;
      const above = box.top - height - 8;
      if (below + height <= view.height - 8) y = below;
      else if (above >= 8) y = above;
    }
    pick.base = {
      view, x: within(Math.round(box?.left ?? (view.width - width) / 2), width, view.width),
      y: within(Math.round(y), height, view.height),
    };
  }

  // Move the wider or taller panel only as far as the viewport requires.
  // No transition: the frame must resize once, before its next paint.
  function place(pick) {
    const { view, x, y } = pick.base;
    const width = panelWidth(view, pick.pane);
    const height = Math.max(1, Math.min(pick.height, view.height - panel.margin));
    Object.assign(pick.frame.style, {
      width: width + 'px', height: height + 'px',
      left: within(x, width, view.width) + 'px', top: within(y, height, view.height) + 'px',
    });
  }

  function emit(pick, message) {
    try { pick.port?.postMessage(message); } catch { /* Navigated away. */ }
  }

  function releaseInput(input) {
    const holder = input.parentNode;
    if (holder?.localName !== 'sleight-holder') return;
    input.dispatchEvent(new Event('sleight-release'));
    // The 1.4 hook remains on already open pages after an extension update.
    if (input.parentNode === holder) input.remove();
    if (!holder.firstChild) holder.remove();
  }

  function close(pick, outcome) {
    if (current !== pick) return;
    current = null;
    pick.abort.abort();
    pick.observer?.disconnect();
    clearTimeout(pick.timeout);
    pick.port?.close();
    const restore = document.activeElement === pick.host || document.activeElement === document.body;
    pick.host?.remove();
    if (outcome === 'cancel') pick.input.dispatchEvent(new Event('cancel', { bubbles: true }));
    releaseInput(pick.input);
    if (restore && pick.focus?.isConnected) pick.focus.focus?.({ preventScroll: true });
    send('fp:end-session', { sessionId: pick.id, usage: outcome === 'attached' ? pick.usage : undefined });
  }

  function lost(pick) {
    close(pick, 'lost');
    hint('The upload field changed. Click the upload button again.');
  }

  // Use the isolated prototype so that the MAIN-world showPicker wrapper
  // cannot intercept this request. A click inside an iframe gives the parent
  // activation asynchronously in some browser versions.
  function native(pick, start = performance.now()) {
    if (current !== pick) return;
    if (!canUse(pick.input)) return lost(pick);
    if (!navigator.userActivation.isActive && performance.now() - start < 300) {
      setTimeout(() => native(pick, start), 20);
      return;
    }
    try {
      if (!navigator.userActivation.isActive) throw new Error('No activation');
      HTMLInputElement.prototype.showPicker.call(pick.input);
      close(pick, 'native');
    } catch {
      bypass.set(pick.input, Date.now() + 120000);
      close(pick, 'cancel');
      hint('Click the upload button again while holding Shift to browse your computer.');
    }
  }

  function attach(pick, data) {
    const fail = error => emit(pick, { type: 'attach-result', ok: false, error });
    if (!valid(pick)) {
      fail('target-lost');
      return lost(pick);
    }
    const files = data.files;
    if (!Array.isArray(files) || !files.length || (!pick.input.multiple && files.length > 1)) {
      return fail('count');
    }
    if (!files.every(file => file instanceof File && accepts(pick.input.accept, file))) return fail('type');
    try {
      const transfer = new DataTransfer();
      for (const file of files) transfer.items.add(file);
      pick.input.files = transfer.files;
    } catch { return fail('transfer'); }

    pick.committed = true;
    if (Array.isArray(data.usage)) pick.usage = data.usage.slice(0, 48);
    pick.input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    pick.input.dispatchEvent(new Event('change', { bubbles: true }));
    emit(pick, { type: 'attach-result', ok: true });
    if (Number.isFinite(data.usedCapture)) send('fp:discard-capture', { createdAt: data.usedCapture });
    close(pick, 'attached');
  }

  async function capture(pick) {
    pick.capturing = true;
    pick.layer.style.visibility = 'hidden';
    let timer, cancel;
    const expiry = new Promise(resolve => {
      timer = setTimeout(() => resolve({ ok: false, error: 'Capture timed out.' }), 120000);
      cancel = () => resolve({ ok: false });
      pick.abort.signal.addEventListener('abort', cancel, { once: true });
    });
    const start = async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (current === pick && pick.capturing) return send('fp:capture-start', { sessionId: pick.id });
    };
    const result = await Promise.race([start(), expiry]);
    clearTimeout(timer);
    pick.abort.signal.removeEventListener('abort', cancel);
    if (current !== pick) return;
    pick.capturing = false;
    pick.layer.style.visibility = '';
    pick.frame.focus();
    emit(pick, { type: 'capture-result', ok: !!result?.ok, cancelled: !!result?.cancelled,
      error: result?.error, width: result?.width, height: result?.height });
  }

  function receive(pick, data) {
    if (current !== pick || !data || pick.committed || pick.capturing || pick.browsing) return;
    switch (data.type) {
      case 'ready':
        clearTimeout(pick.timeout);
        pick.ready = true;
        // The page can still settle while the panel is hidden. Fix it here.
        anchor(pick);
        place(pick);
        pick.layer.style.visibility = '';
        pick.frame.focus();
        emit(pick, { type: 'revealed' });
        break;
      case 'size':
        if (Number.isFinite(data.height)) {
          pick.height = Math.max(260, Math.min(panel.tall, Math.round(data.height)));
          pick.pane = data.pane === true;
          place(pick);
        }
        break;
      case 'close': close(pick, 'cancel'); break;
      case 'native': pick.browsing = true; native(pick); break;
      case 'attach': if (pick.ready) attach(pick, data); break;
      case 'capture': if (pick.ready) capture(pick); break;
    }
  }

  function mount(pick) {
    const host = document.createElement('div');
    host.style.cssText = 'all:initial!important;display:block!important;position:fixed!important;' +
      'inset:0!important;z-index:2147483647!important;pointer-events:none!important;';
    const shadow = host.attachShadow({ mode: 'closed' });
    const layer = document.createElement('div');
    layer.style.cssText = 'position:fixed;inset:0;pointer-events:auto;visibility:hidden';
    const frame = document.createElement('iframe');
    frame.title = 'Sleight file chooser';
    frame.allow = 'clipboard-read ' + chooserOrigin;
    frame.style.cssText = 'position:fixed;border:0;border-radius:16px;color-scheme:light dark;' +
      'box-shadow:0 0 0 1px #80808940,0 14px 48px -8px #090b204d,0 4px 12px #0708181a;';
    frame.src = runtime.getURL('chooser.html') + '#' + pick.id;
    Object.assign(pick, { host, frame, layer, loaded: false, mounts: (pick.mounts || 0) + 1 });
    anchor(pick);
    pick.height = compactHeight(pick.base.view);
    place(pick);
    frame.addEventListener('load', () => {
      if (pick.frame !== frame) return;
      pick.loaded = true;
      greet(pick);
    }, { once: true });
    layer.addEventListener('click', event => {
      event.stopPropagation();
      event.preventDefault();
      close(pick, 'cancel');
    });
    layer.append(frame);
    shadow.append(layer);
    mountPoint().append(host);
  }

  // Clear the references first, so the observer ignores this removal.
  function unmount(pick) {
    const { host } = pick;
    pick.host = pick.frame = pick.layer = null;
    host?.remove();
  }

  // The frame loads while the worker checks the field. It learns about its
  // session only when both are done, whichever finishes last. Moving a frame
  // reloads it, so follow a dialog that opened or closed before this point.
  function greet(pick) {
    if (current !== pick || !pick.authorized || pick.browsing || pick.port) return;
    if (pick.host?.parentNode !== mountPoint()) {
      unmount(pick);
      return mount(pick);
    }
    if (!pick.loaded) return;
    anchor(pick);
    place(pick);
    const channel = new MessageChannel();
    const { width, height } = pick.base.view;
    pick.port = channel.port1;
    pick.port.onmessage = event => receive(pick, event.data);
    pick.frame.contentWindow.postMessage({
      type: 'sleight-hello', sessionId: pick.id, viewportHeight: height, viewportWidth: width,
    }, chooserOrigin, [channel.port2]);
  }

  function watch(pick) {
    const { signal } = pick.abort;
    const path = location.pathname;
    const onNavigation = () => {
      if (path !== location.pathname) close(pick, 'navigated');
    };
    if (window.navigation) navigation.addEventListener('currententrychange', onNavigation, { signal });
    else window.addEventListener('popstate', onNavigation, { signal });
    window.addEventListener('pagehide', () => close(pick, 'navigated'), { signal });
    window.addEventListener('resize', () => {
      if (!pick.frame) return;
      anchor(pick);
      place(pick);
      emit(pick, { type: 'viewport', ...pick.base.view });
    }, { signal });
    pick.observer = new MutationObserver(() => {
      if (current !== pick) return;
      const detached = pick.host && !pick.host.isConnected;
      // A page often removes the menu that was clicked, with the unseen panel in
      // it. Move the panel then, but give up on a page that keeps removing it.
      if (!valid(pick) || (detached && (pick.port || pick.mounts > 2))) lost(pick);
      else if (detached) {
        unmount(pick);
        greet(pick);
      }
    });
    let root = pick.input.getRootNode();
    while (root instanceof ShadowRoot) {
      pick.observer.observe(root, { childList: true, subtree: true });
      root = root.host.getRootNode();
    }
    pick.observer.observe(document.documentElement, { childList: true, subtree: true });
    pick.observer.observe(pick.input, {
      attributes: true, attributeFilter: ['accept', 'type', 'disabled', 'multiple', 'webkitdirectory', 'directory', 'capture'],
    });
  }

  // Only read an explicit per-file hint from this control or its own label.
  // Bare data-max-file-size values have no consistent unit across sites.
  function sizeHint(input, label) {
    const bounded = bytes => Number.isSafeInteger(bytes) && bytes > 0 && bytes <= 2 ** 30 ? bytes : undefined;
    for (const key of ['data-max-file-size-bytes', 'data-max-bytes']) {
      const value = input.getAttribute(key);
      if (value !== null) return value.length <= 32 && /^\d{1,10}$/.test(value.trim()) ? bounded(Number(value)) : undefined;
    }
    let value = input.getAttribute('data-max-file-size');
    if (value === null) {
      if (label.length > 256 || /\b(total|combined|aggregate|overall|batch)\b/i.test(label)) return;
      const sizes = [...label.matchAll(/\b\d+(?:\.\d+)?\s*[km]i?b\b/gi)];
      if (sizes.length !== 1) return;
      const prefix = label.slice(0, sizes[0].index).trimEnd();
      if (!/\bmax(?:imum)?\.?(?:\s+(?:file\s+)?size)?(?:\s*(?:[:=]|is\b|of\b))?$/i.test(prefix)) return;
      value = sizes[0][0];
    }
    if (value.length > 32) return;
    const match = /^\s*(\d{1,7}(?:\.\d{1,6})?)\s*([km]i?b)\s*$/i.exec(value);
    if (!match) return;
    const scale = { kb: 1000, mb: 1e6, kib: 1024, mib: 2 ** 20 };
    return bounded(Math.round(Number(match[1]) * scale[match[2].toLowerCase()]));
  }

  async function open(input) {
    let focus = document.activeElement;
    while (focus?.shadowRoot?.activeElement) focus = focus.shadowRoot.activeElement;
    const label = input.labels?.[0]?.textContent || input.getAttribute('aria-label') || input.title ||
      focus?.getAttribute('aria-label') || '';
    const origin = location.origin === 'null' ? globalThis.origin : location.origin;
    const field = { site, origin, label: label.trim().slice(0, 64),
      accept: input.accept, multiple: input.multiple };
    const maxBytes = sizeHint(input, label);
    if (maxBytes) field.maxBytes = maxBytes;
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
    const pick = { id, field, input, focus, abort: new AbortController(),
      pointer: pointer && performance.now() - pointer.at < 1500 ? pointer : null };
    current = pick;
    pick.timeout = setTimeout(() => {
      if (!pick.ready && current === pick) {
        pick.browsing = true;
        native(pick);
      }
    }, 3000);
    try {
      watch(pick);
      const opening = send('fp:open-session', { sessionId: id, field });
      // Let the page's own click task finish first. It may close a dialog.
      // Browsers hold timers back until the click has painted, but not replies.
      await Promise.race([opening, new Promise(resolve => setTimeout(resolve))]);
      if (current !== pick) return;
      mount(pick);
      const response = await opening;
      if (current !== pick || pick.browsing) return;
      if (!valid(pick)) return lost(pick);
      if (response?.ok) {
        pick.authorized = true;
        return greet(pick);
      }
    } catch { /* Broken context or unavailable target. Use the native picker. */ }
    if (current !== pick) return;
    unmount(pick);
    native(pick);
  }

  function intercept(input, event) {
    if (!enabled || !alive() || typeof accepts !== 'function' || !event.cancelable ||
      event.defaultPrevented || !canUse(input) || !navigator.userActivation?.isActive ||
      innerWidth < 340 || innerHeight < 300 || shiftHeld || shiftClick || event.shiftKey) return;
    const until = bypass.get(input);
    bypass.delete(input);
    if (until > Date.now()) return;
    event.preventDefault();
    if (input.parentNode?.localName === 'sleight-holder') input.dispatchEvent(new Event('sleight-taken'));
    if (current?.input === input) {
      current.frame?.focus();
      return;
    }
    if (current) close(current, 'cancel');
    open(input);
  }

  window.addEventListener('keydown', event => { if (event.isTrusted) shiftHeld = event.shiftKey; }, true);
  window.addEventListener('keyup', event => { if (event.isTrusted) shiftHeld = event.shiftKey; }, true);
  window.addEventListener('blur', () => { shiftHeld = false; });
  window.addEventListener('sleight-pick', event => {
    const input = event.composedPath()[0];
    if (input instanceof HTMLInputElement) intercept(input, event);
  }, true);

  const observed = new WeakSet();
  window.addEventListener('click', event => {
    if (event.isTrusted) {
      shiftClick = event.shiftKey;
      if (shiftClick) setTimeout(() => { shiftClick = false; }, 0);
      if (event.clientX || event.clientY) {
        pointer = { at: performance.now(), left: event.clientX, top: event.clientY, bottom: event.clientY };
      }
    }
    const input = event.composedPath()[0];
    if (!(input instanceof HTMLInputElement) || input.type !== 'file' || observed.has(input)) return;
    observed.add(input);
    // Wait for target capture so application handlers can cancel delegated clicks.
    input.addEventListener('click', click => intercept(input, click), true);
  }, true);
})();
