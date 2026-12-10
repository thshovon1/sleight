// "Capture area" overlay, injected into the top frame only when the user asks
// from the toolbar or the keyboard shortcut. The overlay is removed and the
// page repainted before the service worker captures the visible tab, so the
// capture never contains Sleight's own UI.

import type { ToWorker } from '../shared/messages.ts';
import { makeToast } from '../shared/toast.ts';

declare global {
  interface Window { __sleightCaptureActive?: boolean }
}

const FONT = '13px/1.45 "Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,sans-serif';
const SHADE = 'rgba(8,10,16,.5)';
const ACCENT = '#2c5ae9';

function toast(text: string) {
  const host = makeToast(text);
  document.documentElement.append(host);
  setTimeout(() => host.remove(), 6000);
}

function nextFrame(): Promise<void> {
  return new Promise((r) => requestAnimationFrame(() => r()));
}

function run() {
  const host = document.createElement('sleight-capture');
  host.style.setProperty('all', 'initial', 'important');
  host.style.setProperty('position', 'fixed', 'important');
  host.style.setProperty('inset', '0', 'important');
  host.style.setProperty('z-index', '2147483647', 'important');
  host.style.setProperty('display', 'block', 'important');
  host.style.setProperty('cursor', 'crosshair', 'important');
  host.tabIndex = -1;
  const shadow = host.attachShadow({ mode: 'closed' });

  const shade = document.createElement('div');
  shade.style.cssText = `position:fixed;inset:0;background:${SHADE};`;
  const sel = document.createElement('div');
  sel.style.cssText = `position:fixed;display:none;box-sizing:border-box;border:1.5px solid #fff;border-radius:2px;box-shadow:0 0 0 1px ${ACCENT},0 0 0 100vmax ${SHADE};`;
  const size = document.createElement('div');
  size.style.cssText = `position:fixed;display:none;padding:3px 8px;border-radius:7px;background:rgba(24,26,31,.92);color:#fff;font:600 12px/1.4 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;font-variant-numeric:tabular-nums;box-shadow:0 0 0 1px rgba(255,255,255,.1),0 6px 16px -4px rgba(0,0,0,.4);`;
  const hint = document.createElement('div');
  const kbd = (k: string) => {
    const b = document.createElement('span');
    b.textContent = k;
    b.style.cssText = 'display:inline-block;margin:0 3px;padding:0 6px;border-radius:5px;background:rgba(255,255,255,.14);box-shadow:inset 0 0 0 1px rgba(255,255,255,.12);font-weight:600;font-size:11.5px;line-height:19px;';
    return b;
  };
  hint.append('Drag to select an area · ', kbd('Enter'), ' captures the whole view · ', kbd('Esc'), ' cancels');
  hint.style.cssText = `position:fixed;top:16px;left:50%;transform:translateX(-50%);padding:9px 14px;border-radius:12px;background:rgba(24,26,31,.94);color:#f4f5f7;font:${FONT};box-shadow:0 0 0 1px rgba(255,255,255,.08),0 12px 32px -8px rgba(0,0,0,.45);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);white-space:nowrap;max-width:calc(100vw - 24px);overflow:hidden;text-overflow:ellipsis;`;
  hint.setAttribute('role', 'status');
  shadow.append(shade, sel, size, hint);

  let start: { x: number; y: number } | null = null;
  let rect = { x: 0, y: 0, w: 0, h: 0 };
  let done = false;

  function draw() {
    if (rect.w < 1 || rect.h < 1) { sel.style.display = 'none'; size.style.display = 'none'; shade.style.display = 'block'; return; }
    shade.style.display = 'none';
    sel.style.display = 'block';
    sel.style.left = `${rect.x}px`; sel.style.top = `${rect.y}px`;
    sel.style.width = `${rect.w}px`; sel.style.height = `${rect.h}px`;
    const dpr = window.devicePixelRatio || 1;
    size.textContent = `${Math.round(rect.w * dpr)} × ${Math.round(rect.h * dpr)}`;
    size.style.display = 'block';
    size.style.left = `${rect.x}px`;
    size.style.top = `${rect.y > 34 ? rect.y - 30 : rect.y + rect.h + 6}px`;
  }

  function cleanup() {
    window.__sleightCaptureActive = false;
    host.remove();
  }

  function cancel() {
    if (done) return;
    done = true;
    cleanup();
    void chrome.runtime.sendMessage({ type: 'fp:capture-cancelled' } satisfies ToWorker).catch(() => undefined);
  }

  async function finish(r: { x: number; y: number; w: number; h: number }) {
    if (done) return;
    done = true;
    cleanup();
    // Let the page paint without the overlay before the tab is captured.
    await nextFrame(); await nextFrame();
    await new Promise((res) => setTimeout(res, 60));
    const msg: ToWorker = { type: 'fp:capture-rect', rect: r, viewport: { width: window.innerWidth, height: window.innerHeight } };
    let res: { ok: boolean; width?: number; height?: number; error?: string } | undefined;
    try { res = await chrome.runtime.sendMessage(msg); } catch { res = undefined; }
    if (res?.ok) toast(`Captured ${res.width} × ${res.height}. It will appear in Sleight for your next upload.`);
    else toast(res?.error ?? 'Sleight couldn’t capture this page.');
  }

  host.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    host.setPointerCapture(e.pointerId);
    start = { x: e.clientX, y: e.clientY };
    rect = { x: e.clientX, y: e.clientY, w: 0, h: 0 };
    draw();
  });
  host.addEventListener('pointermove', (e) => {
    if (!start) return;
    const x = Math.max(0, Math.min(e.clientX, window.innerWidth));
    const y = Math.max(0, Math.min(e.clientY, window.innerHeight));
    rect = { x: Math.min(start.x, x), y: Math.min(start.y, y), w: Math.abs(x - start.x), h: Math.abs(y - start.y) };
    draw();
  });
  host.addEventListener('pointerup', () => {
    if (!start) return;
    start = null;
    if (rect.w >= 4 && rect.h >= 4) void finish(rect);
    else { rect = { x: 0, y: 0, w: 0, h: 0 }; draw(); }
  });
  host.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); void finish({ x: 0, y: 0, w: window.innerWidth, h: window.innerHeight }); }
  });
  host.addEventListener('wheel', (e) => e.preventDefault(), { passive: false });
  host.addEventListener('contextmenu', (e) => { e.preventDefault(); cancel(); });
  host.addEventListener('blur', () => { if (!start && !done && document.hasFocus()) host.focus({ preventScroll: true }); });

  document.documentElement.append(host);
  host.focus({ preventScroll: true });
}

if (!window.__sleightCaptureActive) {
  window.__sleightCaptureActive = true;
  run();
}
