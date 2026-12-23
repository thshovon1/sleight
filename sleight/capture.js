// This script is injected on demand into the top frame. The returned promise
// lets the caller restore a suspended chooser on every completion path.
(async () => {
  'use strict';
  if (globalThis.__sleightCapturing) return { ok: false, error: 'A capture is already open.' };
  globalThis.__sleightCapturing = true;

  const parent = document.fullscreenElement || [...document.querySelectorAll('dialog:modal')].at(-1)
    || document.documentElement;
  const previous = document.activeElement;
  const font = '500 13px/1.45 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';
  const scrim = 'rgba(11,14,24,.52)';
  const label = `font:${font};color:#fff;background:#191b24;
    border:1px solid #ffffff30;box-shadow:0 8px 28px #060b222e;border-radius:10px;
    position:fixed;left:50%;transform:translateX(-50%);top:18px;padding:9px 14px;
    max-width:calc(100vw - 40px);text-align:center;pointer-events:none;`;
  const host = document.createElement('sleight-capture');
  const shadow = host.attachShadow({ mode: 'closed' });
  const controls = new AbortController();

  function layer(styles, text = '') {
    const element = document.createElement('div');
    element.style.cssText = styles;
    element.textContent = text;
    shadow.append(element);
    return element;
  }

  function showStatus(message) {
    const notice = document.createElement('sleight-notice');
    notice.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647';
    const box = document.createElement('div');
    box.setAttribute('role', 'status');
    box.style.cssText = label + 'top:auto;bottom:22px;';
    box.textContent = message;
    notice.attachShadow({ mode: 'closed' }).append(box);
    parent.append(notice);
    setTimeout(() => notice.remove(), 5200);
  }

  function select() {
    host.tabIndex = -1;
    host.setAttribute('role', 'dialog');
    host.setAttribute('aria-label', 'Capture area. Drag to select, Enter for the visible page, Escape to cancel.');
    host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;display:block!important;' +
      'z-index:2147483647!important;outline:none!important;cursor:crosshair!important;' +
      'touch-action:none!important;user-select:none!important;';
    const shade = layer(`position:fixed;inset:0;background:${scrim};pointer-events:none;`);
    const frame = layer(`display:none;position:fixed;pointer-events:none;box-sizing:border-box;
      border:1px solid white;box-shadow:0 0 0 2px #5b76ff,0 0 0 100vmax ${scrim};`);
    const tip = layer(label, 'Drag to select   ·   Enter for visible page   ·   Esc to cancel');
    const viewport = { width: innerWidth, height: innerHeight };
    const point = event => ({
      x: Math.max(0, Math.min(event.clientX, viewport.width)),
      y: Math.max(0, Math.min(event.clientY, viewport.height)),
    });
    let start;
    let rect;

    function draw(event) {
      const end = point(event);
      const x = Math.min(start.x, end.x);
      const y = Math.min(start.y, end.y);
      const w = Math.abs(start.x - end.x);
      const h = Math.abs(start.y - end.y);
      rect = { x, y, w, h };
      shade.style.display = 'none';
      Object.assign(frame.style, {
        display: 'block', left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px',
      });
      tip.textContent = Math.round(w * devicePixelRatio) + ' × ' + Math.round(h * devicePixelRatio);
      tip.style.top = Math.max(4, y > 50 ? y - 48 : Math.min(innerHeight - 46, y + h + 8)) + 'px';
      tip.style.left = Math.max(70, Math.min(innerWidth - 70, x + w / 2)) + 'px';
    }

    return new Promise(resolve => {
      const finish = selection => resolve(selection ? { rect: selection, viewport } : null);
      const cancel = () => finish(null);
      const timer = setTimeout(cancel, 90_000);
      controls.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
      const listen = (target, name, fn) => target.addEventListener(name, fn, {
        capture: true, passive: false, signal: controls.signal,
      });
      const block = event => {
        event.stopImmediatePropagation();
        event.preventDefault();
      };

      listen(host, 'pointerdown', event => {
        if (!event.isTrusted || event.button !== 0 || !event.isPrimary) return;
        block(event);
        host.setPointerCapture(event.pointerId);
        start = point(event);
      });
      listen(host, 'pointermove', event => {
        if (start && event.isTrusted && event.isPrimary) draw(event);
      });
      listen(host, 'pointerup', event => {
        if (!start || !event.isTrusted || !event.isPrimary) return;
        block(event);
        draw(event);
        finish(rect.w >= 4 && rect.h >= 4 ? rect : null);
      });
      listen(host, 'contextmenu', event => { block(event); cancel(); });
      listen(host, 'pointercancel', cancel);
      listen(host, 'wheel', block);
      listen(window, 'keydown', event => {
        if (!event.isTrusted) return;
        block(event);
        if (event.key === 'Escape') cancel();
        if (event.key === 'Enter') finish({ x: 0, y: 0, w: viewport.width, h: viewport.height });
      });
      listen(window, 'resize', cancel);
      listen(window, 'pagehide', cancel);
      listen(document, 'visibilitychange', () => { if (document.hidden) cancel(); });
      parent.append(host);
      host.focus({ preventScroll: true });
    });
  }

  try {
    const selection = await select();
    controls.abort();
    host.remove();
    if (!selection || document.hidden) return { ok: false, cancelled: true };
    // Wait for the compositor to remove the overlay before sampling pixels.
    await Promise.race([
      new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
      new Promise(resolve => setTimeout(resolve, 300)),
    ]);
    if (document.hidden || selection.viewport.width !== innerWidth || selection.viewport.height !== innerHeight) {
      return { ok: false, cancelled: true };
    }
    const result = await chrome.runtime.sendMessage({ type: 'fp:capture-rect', ...selection });
    if (result?.notify) {
      showStatus(result?.ok ? `Captured ${result.width} × ${result.height}. Ready for your next upload.` :
        result?.error || 'Unable to capture this page.');
    }
    return result || { ok: false };
  } catch {
    return { ok: false, error: 'Could not capture this page.' };
  } finally {
    controls.abort();
    host.remove();
    globalThis.__sleightCapturing = false;
    if (previous?.isConnected) previous.focus?.({ preventScroll: true });
  }
})();
