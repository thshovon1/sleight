// Sleight content script.
//
// Runs in the isolated world of every web page and frame. It does nothing until
// a click heads for a file input; then it shows the Sleight panel in place of
// the system dialog. Folder pickers, disabled fields and sites the user
// switched off keep the site's usual behaviour.

import { eligibility, parseAccept, acceptsFile, type AcceptRule } from '../shared/accept.ts';
import { OFF_SITES_KEY, type FieldInfo, type FromChooser, type OpenSessionResult, type SessionOutcome, type ToChooser, type ToContent, type ToWorker } from '../shared/messages.ts';
import { normalizeHosts } from '../shared/sites.ts';
import { makeToast } from '../shared/toast.ts';

declare global {
  /** Set by the running instance; a copy injected after an update takes over once the old one is cut off. */
  interface Window { __sleightContent?: () => boolean }
}

const MIN_FRAME_WIDTH = 340;
const MIN_FRAME_HEIGHT = 240;
const PANEL_WIDTH = 600;
const BYPASS_TTL_MS = 2 * 60_000;

interface ActiveSession {
  id: string;
  input: HTMLInputElement;
  rule: AcceptRule;
  host: HTMLElement;
  frame: HTMLIFrameElement;
  port: MessagePort | null;
  prevFocus: Element | null;
  anchor: DOMRect;
  watcher: MutationObserver;
  cleanup: Array<() => void>;
  ended: boolean;
  ready: boolean;
  /** Browse computer… was clicked; later clicks are ignored. */
  nativeRequested: boolean;
  /** Which side of the anchor the chooser opened on, and the edge kept fixed once it is shown. */
  side: 'below' | 'above' | null;
  edge: number;
  height: number;
}

// This instance's own runtime: after an update, a cut-off copy sees no id here.
const runtime = typeof chrome !== 'undefined' ? chrome.runtime : undefined;

function extensionAlive(): boolean {
  try { return !!runtime?.id; } catch { return false; }
}

async function toWorker<T = unknown>(msg: ToWorker): Promise<T | undefined> {
  if (!extensionAlive()) return undefined;
  try { return (await chrome.runtime.sendMessage(msg)) as T; } catch { return undefined; }
}

function main() {
  const hooked = new WeakSet<HTMLInputElement>();
  const bypass = new WeakMap<HTMLInputElement, number>();
  const pageHost = location.hostname.toLowerCase();
  // The site in the address bar. An upload widget from another site, in a frame,
  // follows the off switch of the page it is shown on.
  const topHost = (() => {
    try {
      const a = location.ancestorOrigins;
      return (a?.length ? new URL(a[a.length - 1]!).hostname.toLowerCase() : '') || pageHost;
    } catch {
      return pageHost; // hidden by the page's referrer policy
    }
  })();
  let siteOff = false;
  let active: ActiveSession | null = null;

  // ---- finding the file input a click is for ---------------------------------
  //
  // One capture listener at the top of the page sees each click first, on its way
  // down, and only looks at where it is going. A click bound for a file input (in
  // the page or an open shadow root, from the user or from a site's own button)
  // gets Sleight's handler on that input, which runs when the click arrives
  // there: after the page's own handlers on the way, so a page that cancels the
  // click keeps it cancelled. Nothing watches the page in between clicks.

  // Where the user last clicked, for placing the panel when the field itself is out of sight.
  let lastPoint: { x: number; y: number; at: number } | null = null;

  window.addEventListener('click', (event) => {
    if (event.isTrusted && (event.clientX || event.clientY)) lastPoint = { x: event.clientX, y: event.clientY, at: performance.now() };
    const target = event.composedPath()[0];
    if (target instanceof HTMLInputElement && target.type === 'file' && !hooked.has(target)) {
      hooked.add(target);
      target.addEventListener('click', onInputClick, true);
    }
  }, { capture: true });

  // A site's showPicker() call, or click() on a field it keeps out of the page,
  // offered by Sleight's page hook (hook.ts) before the system dialog opens.
  window.addEventListener('sleight-pick', (event) => {
    const target = event.composedPath()[0];
    if (target instanceof HTMLInputElement && target.type === 'file') take(target, event);
  }, { capture: true });

  // ---- the click on a file input ------------------------------------------

  function onInputClick(event: MouseEvent) {
    if (event.defaultPrevented) return;
    take(event.currentTarget as HTMLInputElement, event);
  }

  /** Open Sleight's panel for this field in place of the system dialog, if it should. */
  function take(input: HTMLInputElement, event: Event) {
    if (!extensionAlive()) return; // extension was updated or removed: stay out of the way
    const now = Date.now();

    const until = bypass.get(input);
    if (until !== undefined) {
      bypass.delete(input);
      if (until > now) return; // one-use bypass armed by a native fallback
    }

    if (siteOff) return;
    const elig = eligibility({
      type: input.type,
      accept: input.accept,
      disabled: input.disabled,
      directory: input.hasAttribute('webkitdirectory') || input.hasAttribute('directory'),
    });
    if (elig.mode === 'never') return;

    if (window.innerWidth < MIN_FRAME_WIDTH || window.innerHeight < MIN_FRAME_HEIGHT) return; // no room for the chooser here
    if (!navigator.userActivation.isActive) return; // not from a user gesture: the site's picker would not open either

    if (active) {
      if (active.input === input) { claim(input, event); active.frame.focus(); return; }
      endSession('cancelled');
    }

    claim(input, event);
    void openChooser(input, elig.rule);
  }

  /** Stop the system dialog. A field the site keeps out of the page stays in the hook's holder while the panel is open. */
  function claim(input: HTMLInputElement, event: Event) {
    event.preventDefault();
    if (held(input)) input.dispatchEvent(new Event('sleight-taken'));
  }

  function held(input: HTMLInputElement): boolean {
    return input.parentElement?.localName === 'sleight-holder';
  }

  /** Put a held field back out of the page, as the site left it. */
  function releaseHeld(input: HTMLInputElement) {
    if (!held(input)) return;
    const h = input.parentElement!;
    input.remove();
    if (!h.firstChild) h.remove();
  }

  function pointRect(): DOMRect | null {
    if (!lastPoint || performance.now() - lastPoint.at > 10_000) return null;
    return new DOMRect(lastPoint.x - 12, lastPoint.y - 12, 24, 24);
  }

  // ---- chooser frame --------------------------------------------------------

  function deepActiveElement(): Element | null {
    let el: Element | null = document.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    return el;
  }

  function visibleRect(el: Element | null): DOMRect | null {
    if (!el || !(el as HTMLElement).isConnected) return null;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return null;
    if (r.bottom < 0 || r.right < 0 || r.top > window.innerHeight || r.left > window.innerWidth) return null;
    return r;
  }

  function fieldLabel(input: HTMLInputElement, focused: Element | null): string {
    const fromLabels = input.labels && input.labels[0]?.textContent?.trim();
    const aria = input.getAttribute('aria-label') || input.title;
    const fromFocused = focused && focused !== input && focused !== document.body
      ? (focused.getAttribute('aria-label') || (focused as HTMLElement).innerText || '').trim()
      : '';
    const text = (fromLabels || aria || fromFocused || '').replace(/\s+/g, ' ');
    return text.length > 48 ? `${text.slice(0, 47)}…` : text;
  }

  function modalContainer(): Element {
    if (document.fullscreenElement) return document.fullscreenElement;
    const modals = [...document.querySelectorAll('dialog[open]')].filter((d) => {
      try { return d.matches(':modal'); } catch { return false; }
    });
    return modals[modals.length - 1] ?? document.documentElement;
  }

  /**
   * Below the field if it fits, else above it, else wherever there is most room.
   * Once the chooser is visible its anchored edge stays put, so content never
   * jumps under the pointer while it grows or shrinks.
   */
  function placeFrame(session: ActiveSession, height: number, fresh = false, fit = false) {
    const { frame, anchor } = session;
    const vw = window.innerWidth, vh = window.innerHeight, margin = 8, gap = 6;
    const w = Math.min(PANEL_WIDTH, vw - margin * 2);
    const h = Math.min(height, vh - margin * 2);
    session.height = height;
    const roomBelow = vh - margin - (anchor.bottom + gap);
    const roomAbove = anchor.top - gap - margin;
    let top: number, fh: number;
    if (session.ready && session.side && !fresh) {
      // Shown: keep the anchored edge where it is; the chooser scrolls inside if it outgrows the room.
      // When the view changes (crop opens or closes) it may slide towards the field instead, to stay whole;
      // the anchored edge is kept, so it returns to its place when the view shrinks again.
      if (session.side === 'below') {
        top = Math.min(session.edge, vh - margin - (fit ? h : 120));
        fh = Math.min(h, vh - margin - top);
      } else {
        const bottom = Math.max(session.edge, margin + (fit ? h : 120));
        fh = Math.min(h, bottom - margin);
        top = bottom - fh;
      }
    } else {
      const side = h <= roomBelow ? 'below' : h <= roomAbove ? 'above' : roomBelow >= roomAbove ? 'below' : 'above';
      session.side = side;
      top = side === 'below' ? anchor.bottom + gap : anchor.top - gap - h;
      top = Math.max(margin, Math.min(vh - margin - h, top));
      fh = h;
      session.edge = side === 'below' ? top : top + fh;
    }
    let left = Math.min(anchor.left, vw - margin - w);
    left = Math.max(margin, left);
    frame.style.width = `${w}px`;
    frame.style.height = `${fh}px`;
    frame.style.left = `${left}px`;
    frame.style.top = `${top}px`;
  }

  function reveal(session: ActiveSession) {
    session.frame.style.opacity = '1';
    session.frame.style.pointerEvents = 'auto';
  }

  /** Between the click and the panel's frame: a second click must not open a second panel. */
  let opening: HTMLInputElement | null = null;

  async function openChooser(input: HTMLInputElement, rule: AcceptRule) {
    if (opening) return;
    opening = input;
    try { await openChooserNow(input, rule); } finally { opening = null; }
  }

  async function openChooserNow(input: HTMLInputElement, rule: AcceptRule) {
    const prevFocus = deepActiveElement();
    const anchor = visibleRect(prevFocus) ?? visibleRect(input) ?? pointRect() ??
      new DOMRect(window.innerWidth / 2 - PANEL_WIDTH / 2, Math.max(8, window.innerHeight * 0.15) - 6, PANEL_WIDTH, 0);
    const field: FieldInfo = {
      accept: input.accept,
      multiple: input.multiple,
      kind: rule.kind,
      label: fieldLabel(input, prevFocus),
      origin: location.origin,
      site: topHost,
    };
    // Registered before the panel loads. (Loading the panel meanwhile measured slower: the two
    // compete for the extension's process.)
    const sessionId = newSessionId();
    const res = await toWorker<OpenSessionResult>({ type: 'fp:open-session', sessionId, field });
    if (!res?.ok) {
      // No session could start: the system dialog, while the user's click still counts.
      nativeFallback(input, null);
      return;
    }

    const host = document.createElement('sleight-chooser');
    host.style.setProperty('all', 'initial', 'important');
    host.style.setProperty('position', 'fixed', 'important');
    host.style.setProperty('inset', '0', 'important');
    host.style.setProperty('z-index', '2147483647', 'important');
    host.style.setProperty('display', 'block', 'important');
    const shadow = host.attachShadow({ mode: 'closed' });
    const backdrop = document.createElement('div');
    backdrop.style.cssText = 'position:fixed;inset:0;background:transparent;';
    const frame = document.createElement('iframe');
    const extOrigin = `chrome-extension://${chrome.runtime.id}`;
    frame.setAttribute('allow', `clipboard-read ${extOrigin}; clipboard-write ${extOrigin}`);
    frame.title = 'Sleight file chooser';
    const dark = matchMedia('(prefers-color-scheme: dark)').matches;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    frame.style.cssText = [
      'position:fixed', 'border:0', 'margin:0', 'padding:0', 'border-radius:14px', 'overflow:hidden',
      dark
        ? 'box-shadow:0 0 0 1px rgba(255,255,255,.09),0 12px 28px -6px rgba(0,0,0,.55),0 32px 64px -16px rgba(0,0,0,.6)'
        : 'box-shadow:0 0 0 1px rgba(17,24,39,.08),0 12px 28px -6px rgba(17,24,39,.18),0 32px 64px -16px rgba(17,24,39,.26)',
      `background:${dark ? '#1b1c20' : '#ffffff'}`,
      'color-scheme:light dark', 'max-width:none', 'max-height:none', 'visibility:visible',
      // Invisible but focusable until the chooser has laid out its first content.
      'opacity:0', 'pointer-events:none', still ? 'transition:none' : 'transition:opacity 140ms cubic-bezier(.2,.8,.2,1)',
    ].join(';');
    frame.src = `${chrome.runtime.getURL('chooser.html')}#${sessionId}`;
    shadow.append(backdrop, frame);

    const session: ActiveSession = {
      id: sessionId, input, rule, host, frame, port: null, prevFocus, anchor,
      watcher: new MutationObserver(() => {
        if (!input.isConnected || input.type !== 'file' || input.disabled) targetLost();
      }),
      cleanup: [], ended: false, ready: false, nativeRequested: false, side: null, edge: 0, height: 420,
    };
    active = session;
    placeFrame(session, 420);

    backdrop.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); endSession('cancelled'); });
    // If the chooser cannot come up (for example the page blocks it), give the
    // user the site's own picker while their click still counts.
    const readyTimer = window.setTimeout(() => { if (!session.ready && !session.ended) nativeFallback(input, session); }, 3000);
    session.cleanup.push(() => window.clearTimeout(readyTimer));
    const root = input.getRootNode();
    session.watcher.observe(root === document ? document.documentElement : (root as ShadowRoot), { childList: true, subtree: true });
    session.watcher.observe(input, { attributes: true, attributeFilter: ['type', 'disabled'] });
    const onResize = () => {
      // The viewport changed: place the chooser afresh next to where the field is now.
      session.anchor = visibleRect(session.prevFocus) ?? visibleRect(input) ?? session.anchor;
      placeFrame(session, session.height, true);
      post(session, { type: 'viewport', height: window.innerHeight });
    };
    window.addEventListener('resize', onResize);
    session.cleanup.push(() => window.removeEventListener('resize', onResize));
    const onHide = () => endSession('navigated');
    window.addEventListener('pagehide', onHide);
    session.cleanup.push(() => window.removeEventListener('pagehide', onHide));
    // Same-document navigations (pushState, back/forward) that change the page
    // the user is on also end the session; query or hash tweaks do not.
    const startPath = location.pathname;
    const onNav = () => { if (location.pathname !== startPath) endSession('navigated'); };
    const nav = (window as unknown as { navigation?: EventTarget }).navigation;
    if (nav) {
      nav.addEventListener('currententrychange', onNav);
      session.cleanup.push(() => nav.removeEventListener('currententrychange', onNav));
    } else {
      window.addEventListener('popstate', onNav);
      session.cleanup.push(() => window.removeEventListener('popstate', onNav));
    }

    frame.addEventListener('load', () => {
      if (session.ended) return;
      const channel = new MessageChannel();
      session.port = channel.port1;
      channel.port1.onmessage = (e: MessageEvent<FromChooser>) => onChooserMessage(session, e.data);
      frame.contentWindow?.postMessage({ type: 'sleight-hello', sessionId: session.id, viewportHeight: window.innerHeight }, extOrigin, [channel.port2]);
      frame.focus();
    }, { once: true });

    modalContainer().append(host);
  }

  function newSessionId(): string {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  function post(session: ActiveSession, msg: ToChooser) {
    try { session.port?.postMessage(msg); } catch { /* frame already gone */ }
  }

  function onChooserMessage(session: ActiveSession, msg: FromChooser) {
    if (session.ended || active !== session) return;
    switch (msg.type) {
      case 'ready':
        session.ready = true;
        reveal(session);
        session.frame.focus();
        post(session, { type: 'revealed' });
        break;
      case 'size':
        placeFrame(session, Math.max(160, Math.min(720, Math.round(msg.height))), false, msg.fit === true);
        break;
      case 'close':
        endSession('cancelled');
        break;
      case 'native':
        if (session.nativeRequested) break; // a second click while the first is being handled
        session.nativeRequested = true;
        nativeFromChooser(session);
        break;
      case 'attach':
        attach(session, msg.files, msg.usedCapture);
        break;
    }
  }

  function attach(session: ActiveSession, files: File[], usedCapture?: number) {
    const input = session.input;
    if (!input.isConnected || input.type !== 'file' || input.disabled) {
      post(session, { type: 'attach-result', ok: false, error: 'target-lost' });
      targetLost();
      return;
    }
    const list = Array.isArray(files) ? files.filter((f) => f instanceof File) : [];
    if (list.length === 0 || (!input.multiple && list.length > 1)) {
      post(session, { type: 'attach-result', ok: false, error: 'count' });
      return;
    }
    const rule = parseAccept(input.accept);
    if (!list.every((f) => acceptsFile(rule, f))) {
      post(session, { type: 'attach-result', ok: false, error: 'type' });
      return;
    }
    const dt = new DataTransfer();
    for (const f of list) dt.items.add(f);
    input.files = dt.files;
    input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    post(session, { type: 'attach-result', ok: true });
    if (typeof usedCapture === 'number') void toWorker({ type: 'fp:discard-capture', createdAt: usedCapture });
    endSession('attached');
  }

  /**
   * Browse computer… was clicked in the chooser. That click activates this page too, but
   * Chrome tells this page through another channel than the chooser's message, which can
   * arrive first under load: give it a moment before falling back to the one-use bypass.
   */
  function nativeFromChooser(session: ActiveSession) {
    const start = performance.now();
    const attempt = () => {
      if (session.ended) return;
      if (!navigator.userActivation.isActive && session.input.isConnected && performance.now() - start < 300) {
        window.setTimeout(attempt, 10);
        return;
      }
      nativeFallback(session.input, session);
    };
    attempt();
  }

  /**
   * Open the field's own picker exactly once if the user's gesture allows it;
   * otherwise arm a one-use bypass and ask the user to click the site's button.
   */
  function nativeFallback(input: HTMLInputElement, session: ActiveSession | null) {
    let opened = false;
    if (input.isConnected && navigator.userActivation.isActive) {
      try {
        input.showPicker();
        opened = true;
      } catch { opened = false; }
    }
    if (session) endSession(opened ? 'native' : 'native-bypass');
    if (!opened) {
      if (input.isConnected) {
        bypass.set(input, Date.now() + BYPASS_TTL_MS);
        showToast('Click the site’s upload button once more to choose a file from your computer.');
      } else {
        showToast('That upload field is gone. Click the site’s upload button again.');
      }
    }
  }

  function targetLost() {
    const session = active;
    if (!session || session.ended) return;
    post(session, { type: 'target-lost' });
    endSession('target-lost');
    showToast('The upload field changed, so Sleight closed. Click the upload button again.');
  }

  function endSession(outcome: SessionOutcome) {
    const session = active;
    if (!session || session.ended) return;
    session.ended = true;
    active = null;
    session.watcher.disconnect();
    for (const fn of session.cleanup) fn();
    const { input } = session;
    // As when the system dialog is dismissed: sites that wait for an answer get one.
    if (outcome === 'cancelled' || outcome === 'native-bypass') input.dispatchEvent(new Event('cancel', { bubbles: true }));
    releaseHeld(input);
    try { session.port?.close(); } catch { /* ignore */ }
    // Give focus back before the frame goes, so the rest of the key press that closed the
    // chooser (its keyup) reaches the page instead of a frame that no longer exists.
    const focused = document.activeElement;
    if (focused === session.host || focused === document.body || focused === null) {
      const target = session.prevFocus;
      if (target && (target as HTMLElement).isConnected && typeof (target as HTMLElement).focus === 'function') {
        (target as HTMLElement).focus({ preventScroll: true });
      } else {
        session.frame.blur();
      }
    }
    // Hide at once, remove a moment later: a key event still on its way to the chooser (the
    // keyup of the key that closed it) is then handled by a live frame rather than lost.
    const host = session.host;
    for (const el of [host, session.frame]) {
      el.style.setProperty('visibility', 'hidden', 'important');
      el.style.setProperty('pointer-events', 'none', 'important');
    }
    session.frame.tabIndex = -1;
    window.setTimeout(() => host.remove(), 250);
    void toWorker({ type: 'fp:end-session', sessionId: session.id, outcome });
  }

  // ---- toasts -----------------------------------------------------------------

  let toastHost: HTMLElement | null = null;
  let toastTimer = 0;
  function showToast(text: string) {
    if (window !== window.top && window.innerHeight < 120) return;
    toastHost?.remove();
    const host = makeToast(text);
    modalContainer().append(host);
    toastHost = host;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => { host.remove(); if (toastHost === host) toastHost = null; }, 6500);
  }

  // ---- messages from the service worker ------------------------------------

  chrome.runtime.onMessage.addListener((msg: ToContent, _sender, sendResponse) => {
    if (msg?.type !== 'fp:toast') return false;
    if (window === window.top) showToast(msg.text);
    sendResponse({ ok: true });
    return false;
  });

  // ---- the per-site off switch ----------------------------------------------

  // An open panel finishes on its own: switching off from the panel hands over to the system dialog first.
  const applyOff = (value: unknown) => {
    const off = normalizeHosts(value);
    siteOff = off.includes(pageHost) || off.includes(topHost);
  };
  chrome.storage.local.onChanged.addListener((changes) => {
    if (changes[OFF_SITES_KEY] && extensionAlive()) applyOff(changes[OFF_SITES_KEY].newValue);
  });
  chrome.storage.local.get(OFF_SITES_KEY).then((got) => applyOff(got[OFF_SITES_KEY]), () => undefined);
}

const previous = window.__sleightContent;
if (!previous || !previous()) {
  window.__sleightContent = extensionAlive;
  main();
}
