// Sleight service worker.
//
// Holds no state in memory that matters: chooser sessions and the pending
// screen capture live in chrome.storage.session, the per-site off switch in
// chrome.storage.local, so a worker restart loses nothing.

import { viewportToBitmap } from '../shared/crop.ts';
import { captureFileName } from '../shared/names.ts';
import { forgetDownload } from '../shared/previews.ts';
import { normalizeHosts, siteHost, unsupportedReason } from '../shared/sites.ts';
import {
  CAPTURE_KEY, OFF_SITES_KEY, SESSION_ID, SESSIONS_KEY,
  type OpenSessionResult, type PendingCapture, type PopupState, type SessionRecord, type ToWorker,
} from '../shared/messages.ts';

const SESSION_MAX_AGE_MS = 60 * 60_000;
const CLAIM_WINDOW_MS = 60_000;

// ---- small utilities ---------------------------------------------------------

let queue: Promise<unknown> = Promise.resolve();
/** Serialise read-modify-write work on storage and script registration. */
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

async function injectContent(tabId: number): Promise<boolean> {
  // The page hook first, in the page's own world (it does nothing on its own).
  await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['hook.js'], world: 'MAIN' }).catch(() => undefined);
  try {
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['content.js'] });
    return true;
  } catch {
    try {
      await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ['content.js'] });
      return true;
    } catch {
      return false;
    }
  }
}

// ---- tabs that were open before Sleight was installed or updated ------------

async function injectIntoOpenTabs() {
  const tabs = await chrome.tabs.query({ url: ['https://*/*', 'http://*/*'] });
  await Promise.all(tabs.map((tab) => (tab.id === undefined || tab.discarded ? Promise.resolve(false) : injectContent(tab.id))));
}

// ---- chooser sessions ------------------------------------------------------------

async function readSessions(): Promise<Record<string, SessionRecord>> {
  const got = await chrome.storage.session.get(SESSIONS_KEY);
  return (got[SESSIONS_KEY] as Record<string, SessionRecord> | undefined) ?? {};
}

function updateSessions<T>(fn: (s: Record<string, SessionRecord>) => T): Promise<T> {
  return serial(async () => {
    const sessions = await readSessions();
    const before = JSON.stringify(sessions);
    const now = Date.now();
    for (const [id, rec] of Object.entries(sessions)) {
      if (now - rec.createdAt > SESSION_MAX_AGE_MS) delete sessions[id];
    }
    const result = fn(sessions);
    if (JSON.stringify(sessions) !== before) await chrome.storage.session.set({ [SESSIONS_KEY]: sessions });
    return result;
  });
}

// A closed tab takes its sessions with it. (Navigations need no listener: the page ends its own
// session as it goes. Listening to tabs.onUpdated would wake this worker for every page load,
// title and icon change in every tab.)
chrome.tabs.onRemoved.addListener((tabId) => {
  void updateSessions((s) => {
    for (const [id, rec] of Object.entries(s)) if (rec.tabId === tabId) delete s[id];
  });
});

// ---- area capture -------------------------------------------------------------------

async function blobToDataUrl(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return `data:${blob.type};base64,${btoa(bin)}`;
}

async function startCapture(tabId: number): Promise<{ ok: boolean; error?: string }> {
  try {
    await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ['capture.js'] });
    return { ok: true };
  } catch {
    return { ok: false, error: 'Sleight can’t capture this page.' };
  }
}

async function finishCapture(
  windowId: number,
  rect: { x: number; y: number; w: number; h: number },
  viewport: { width: number; height: number },
): Promise<{ ok: boolean; width?: number; height?: number; error?: string }> {
  try {
    const shot = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
    const bitmap = await createImageBitmap(await (await fetch(shot)).blob());
    const r = viewportToBitmap(rect, viewport, bitmap);
    const canvas = new OffscreenCanvas(r.w, r.h);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2d context');
    ctx.drawImage(bitmap, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
    bitmap.close();
    const png = await canvas.convertToBlob({ type: 'image/png' });
    const capture: PendingCapture = {
      dataUrl: await blobToDataUrl(png), name: captureFileName(new Date()), width: r.w, height: r.h, createdAt: Date.now(),
    };
    try {
      await chrome.storage.session.set({ [CAPTURE_KEY]: capture });
    } catch {
      return { ok: false, error: 'That area is too large to keep. Select a smaller area.' };
    }
    return { ok: true, width: r.w, height: r.h };
  } catch {
    return { ok: false, error: 'Chrome didn’t allow a capture of this page.' };
  }
}

// ---- popup --------------------------------------------------------------------------------

async function offSites(): Promise<string[]> {
  const got = await chrome.storage.local.get(OFF_SITES_KEY);
  return normalizeHosts(got[OFF_SITES_KEY]);
}

async function fileAccess(): Promise<boolean> {
  try { return await chrome.extension.isAllowedFileSchemeAccess(); } catch { return false; }
}

async function popupState(tabId: number): Promise<PopupState> {
  const tab = await chrome.tabs.get(tabId);
  const reason = unsupportedReason(tab.url);
  const got = await chrome.storage.session.get(CAPTURE_KEY);
  const cap = got[CAPTURE_KEY] as PendingCapture | undefined;
  const capture = cap ? { dataUrl: cap.dataUrl, width: cap.width, height: cap.height, name: cap.name } : undefined;
  const access = await fileAccess();
  const host = siteHost(tab.url);
  if (reason || !host) return { supported: false, reason: reason ?? undefined, off: false, fileAccess: access, capture };
  return { supported: true, host, off: (await offSites()).includes(host), fileAccess: access, capture };
}

// ---- message routing ---------------------------------------------------------------------

/** Messages that name a tab come only from the toolbar popup, never from a page's content script. */
const fromPopup = (sender: chrome.runtime.MessageSender) => !sender.tab && sender.url === chrome.runtime.getURL('popup.html');

async function handle(msg: ToWorker, sender: chrome.runtime.MessageSender): Promise<unknown> {
  switch (msg.type) {
    case 'fp:open-session': {
      const tabId = sender.tab?.id;
      if (tabId === undefined || sender.frameId === undefined || !SESSION_ID.test(msg.sessionId)) return { ok: false } satisfies OpenSessionResult;
      const rec: SessionRecord = {
        id: msg.sessionId, tabId, frameId: sender.frameId, field: msg.field, createdAt: Date.now(), claimed: false,
        ...(sender.documentId ? { documentId: sender.documentId } : {}),
      };
      const ok = await updateSessions((s) => {
        if (s[rec.id]) return false;
        for (const [id, other] of Object.entries(s)) if (other.tabId === tabId) delete s[id];
        s[rec.id] = rec;
        return true;
      });
      return { ok } satisfies OpenSessionResult;
    }

    case 'fp:claim-session': {
      const tabId = sender.tab?.id;
      return updateSessions((s) => {
        const rec = s[msg.sessionId];
        if (!rec || rec.claimed || rec.tabId !== tabId || Date.now() - rec.createdAt > CLAIM_WINDOW_MS) return { ok: false };
        rec.claimed = true;
        return { ok: true, field: rec.field };
      });
    }

    case 'fp:end-session': {
      const tabId = sender.tab?.id;
      await updateSessions((s) => {
        const rec = s[msg.sessionId];
        if (rec && rec.tabId === tabId) delete s[msg.sessionId];
      });
      return { ok: true };
    }

    case 'fp:capture-rect': {
      const tab = sender.tab;
      if (!tab || tab.id === undefined || sender.frameId !== 0) return { ok: false };
      // Chrome captures whatever tab is showing: only the one the selection was made in.
      if (!(await chrome.tabs.get(tab.id).catch(() => undefined))?.active) return { ok: false, error: 'Switch back to the page to capture it.' };
      return finishCapture(tab.windowId, msg.rect, msg.viewport);
    }

    case 'fp:capture-cancelled':
      return { ok: true };

    case 'fp:popup-state':
      if (!fromPopup(sender)) return { supported: false, off: false, fileAccess: false } satisfies PopupState;
      return popupState(msg.tabId);

    case 'fp:capture-start':
      if (!fromPopup(sender)) return { ok: false };
      return startCapture(msg.tabId);

    case 'fp:open-settings':
      await chrome.runtime.openOptionsPage();
      return { ok: true };

    case 'fp:discard-capture': {
      if (msg.createdAt !== undefined) {
        const current = (await chrome.storage.session.get(CAPTURE_KEY))[CAPTURE_KEY] as PendingCapture | undefined;
        if (current && current.createdAt !== msg.createdAt) return { ok: true }; // a newer capture: keep it
      }
      await chrome.storage.session.remove(CAPTURE_KEY);
      return { ok: true };
    }
  }
}

chrome.runtime.onMessage.addListener((msg: ToWorker, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string' || !msg.type.startsWith('fp:')) return false;
  if (sender.id !== chrome.runtime.id) return false;
  handle(msg, sender).then(sendResponse, (err: unknown) => sendResponse({ ok: false, error: String(err) }));
  return true;
});

// A download erased from Chrome's list (Clear browsing data included) leaves no preview behind.
chrome.downloads.onErased.addListener((id) => { void forgetDownload(id); });

chrome.commands.onCommand.addListener((command, tab) => {
  if (tab?.id === undefined) return;
  if (command === 'capture-area') void startCapture(tab.id);
});

// Content scripts declared in the manifest only reach pages loaded after install:
// give tabs that are already open the same script, so the first upload click works.
chrome.runtime.onInstalled.addListener(() => { void injectIntoOpenTabs(); });
