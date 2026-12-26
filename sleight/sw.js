import { recordUsage } from './core/workspace.js';
import { removeDownloadPreviews } from './media/thumb-cache.js';

const privateMode = Boolean(chrome.extension.inIncognitoContext);
const sessionKey = privateMode ? 'chooserSessionsPrivate' : 'chooserSessions';
const captureKey = privateMode ? 'capturePrivate' : 'capture';
const sessionPattern = /^[0-9a-f]{32}$/;
const claimTTL = 60_000;
const sessionTTL = 60 * claimTTL;
const failed = { ok: false };
const success = { ok: true };
const captures = new Map();

// Serialize short read-modify-write transactions. Never hold the queue while
// waiting for an interactive crop or decoding an image.
let lastWrite = Promise.resolve();
function exclusive(task) {
  const result = lastWrite.then(task);
  lastWrite = result.catch(() => {});
  return result;
}

function sessions(update, settings = () => ({})) {
  return exclusive(async () => {
    const [stored, options] = await Promise.all([chrome.storage.session.get(sessionKey), settings()]);
    const records = stored[sessionKey] || {};
    const before = JSON.stringify(records);
    for (const [id, entry] of Object.entries(records)) {
      if (Date.now() - entry.created > (entry.chooser ? sessionTTL : claimTTL)) delete records[id];
    }
    const result = update(records, options);
    if (before !== JSON.stringify(records)) await chrome.storage.session.set({ [sessionKey]: records });
    return result;
  });
}

function web(url) {
  const parsed = URL.canParse(url) && new URL(url);
  return parsed && ['https:', 'http:'].includes(parsed.protocol) ? parsed : null;
}

function pageReason(url) {
  const page = web(url);
  if (!page) return 'Open a website to use Sleight.';
  if (page.hostname === 'chromewebstore.google.com' ||
      (page.hostname === 'chrome.google.com' && page.pathname.startsWith('/webstore')) ||
      (page.hostname === 'microsoftedge.microsoft.com' && page.pathname.startsWith('/addons'))) {
    return 'Extensions cannot run on this store.';
  }
  return null;
}

function sameContext(tab) {
  return Number.isInteger(tab?.id) && tab.id >= 0 && Boolean(tab.incognito) === privateMode;
}

function extensionPage(sender, file) {
  const url = sender.url?.split(/[?#]/, 1)[0];
  return url === chrome.runtime.getURL(file) || url === 'chrome-extension://' + chrome.runtime.id + '/' + file;
}

function contentOrigin(sender) {
  return web(sender.origin || sender.url)?.origin;
}

function owns(entry, sender) {
  return entry && sender.tab?.id === entry.tabId && sender.frameId === entry.frameId &&
    sender.documentId === entry.documentId && entry.field.origin === contentOrigin(sender);
}

function isChooser(sender) {
  return sender.frameId > 0 && !!sender.documentId && extensionPage(sender, 'chooser.html');
}

async function openSession({ sessionId, field }, sender) {
  const origin = contentOrigin(sender);
  const top = web(sender.tab.url);
  const site = top?.hostname;
  if (!origin || !site || !sender.documentId || !Number.isInteger(sender.frameId) ||
      field?.origin !== origin || pageReason(sender.tab.url) || typeof field.accept !== 'string' ||
      field.accept.length > 8192 || typeof field.multiple !== 'boolean') return failed;

  const { maxBytes } = field;
  const hasLimit = Number.isSafeInteger(maxBytes) && maxBytes > 0 && maxBytes <= 2 ** 30;
  const { tab, frameId, documentId } = sender;
  // Read the site switch alongside the session records. Every upload click waits here.
  return sessions((records, { offSites = [] }) => {
    if (offSites.includes(site) || offSites.includes(new URL(origin).hostname)) return failed;
    if (records[sessionId]) return failed;
    for (const [id, entry] of Object.entries(records)) {
      if (entry.tabId === tab.id) delete records[id];
    }
    records[sessionId] = {
      tabId: tab.id, frameId, documentId, created: Date.now(),
      field: { site, origin, topOrigin: top.origin, label: String(field.label || '').slice(0, 100),
        accept: field.accept, multiple: field.multiple, ...(hasLimit ? { maxBytes } : {}) },
    };
    return success;
  }, () => chrome.storage.local.get('offSites'));
}

function claimedChooser(sender) {
  return isChooser(sender) && sessions(records => Object.values(records).some(entry =>
    entry.tabId === sender.tab.id && entry.chooser === sender.documentId));
}

function claimSession({ sessionId, parentOrigin }, sender) {
  if (!isChooser(sender)) return failed;
  return sessions(records => {
    const entry = records[sessionId];
    if (!entry || entry.chooser || entry.tabId !== sender.tab.id ||
        entry.field.origin !== parentOrigin || entry.frameId === sender.frameId) return failed;
    entry.chooser = sender.documentId;
    return { ok: true, field: entry.field };
  });
}

async function popupState(tabId) {
  const [tab, fileAccess, stored, { offSites = [] }] = await Promise.all([
    chrome.tabs.get(tabId),
    chrome.extension.isAllowedFileSchemeAccess().catch(() => false),
    chrome.storage.session.get(captureKey),
    chrome.storage.local.get('offSites'),
  ]);
  if (!sameContext(tab)) return { supported: false, reason: 'Switch back to the original tab.' };
  const reason = pageReason(tab.url);
  const host = web(tab.url)?.hostname;
  const capture = stored[captureKey];
  return {
    supported: !reason, reason, host, fileAccess, off: offSites.includes(host),
    capture: capture && (capture.incognito === undefined || capture.incognito === privateMode) ? capture : undefined,
  };
}

async function requireActive(tabId, windowId, url) {
  const tab = await chrome.tabs.get(tabId);
  if (!sameContext(tab) || !tab.active || (windowId !== undefined && tab.windowId !== windowId) ||
      (url && tab.url !== url) || pageReason(tab.url)) {
    throw new Error('The active page changed.');
  }
  return tab;
}

// capture.js resolves its final expression only after the selected pixels have
// been stored. Only a shortcut needs its own completion notice.
async function startCapture(tabId, fromShortcut = false) {
  if (captures.has(tabId)) return { ok: false, error: 'A capture is already open.' };
  captures.set(tabId, { fromShortcut });
  try {
    await requireActive(tabId);
    const pending = chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ['capture.js'] })
      .then(([frame]) => frame?.result || failed)
      .catch(() => ({ ok: false, error: 'Sleight could not capture this page.' }))
      .finally(() => captures.delete(tabId));
    return fromShortcut ? success : pending;
  } catch {
    captures.delete(tabId);
    return { ok: false, error: 'Return to the original page and try again.' };
  }
}

function cropPixels(rect, viewport, bitmap) {
  const sx = bitmap.width / viewport.width;
  const sy = bitmap.height / viewport.height;
  const x = Math.max(0, Math.min(bitmap.width - 1, Math.round(rect.x * sx)));
  const y = Math.max(0, Math.min(bitmap.height - 1, Math.round(rect.y * sy)));
  const right = Math.min(bitmap.width, Math.round((rect.x + rect.w) * sx));
  const bottom = Math.min(bitmap.height, Math.round((rect.y + rect.h) * sy));
  return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) };
}

async function encodeArea(source, rect, viewport) {
  const bitmap = await createImageBitmap(await (await fetch(source)).blob());
  const { x, y, width, height } = cropPixels(rect, viewport, bitmap);
  let canvas;
  try {
    if (width * height > 32_000_000) return null;
    canvas = new OffscreenCanvas(width, height);
    canvas.getContext('2d').drawImage(bitmap, x, y, width, height, 0, 0, width, height);
  } finally {
    bitmap.close();
  }
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  if (blob.size > 7 * 1024 * 1024) return null;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 32768) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + 32768)));
  }
  return { width, height, dataUrl: 'data:image/png;base64,' + btoa(chunks.join('')) };
}

async function captureArea({ rect, viewport }, { tab, frameId, url }) {
  if (frameId !== 0 || !captures.has(tab.id) || !web(url) ||
      ![rect?.x, rect?.y, rect?.w, rect?.h, viewport?.width, viewport?.height].every(Number.isFinite) ||
      viewport.width < 1 || viewport.height < 1 || rect.x < 0 || rect.y < 0 || rect.w < 1 || rect.h < 1 ||
      rect.x + rect.w > viewport.width + 1 || rect.y + rect.h > viewport.height + 1) return failed;
  let image;
  try {
    await requireActive(tab.id, tab.windowId, url);
    const source = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    await requireActive(tab.id, tab.windowId, url);
    image = await encodeArea(source, rect, viewport);
  } catch {
    return { ok: false, error: 'Capture failed. Keep the original tab active and try again.' };
  }
  const tooLarge = { ok: false, error: 'Select a smaller area to fit the session storage limit.' };
  if (!image) return tooLarge;
  const createdAt = Date.now();
  const name = 'Capture ' + new Date(createdAt).toISOString().slice(0, 19).replace(/[T:]/g, '-') + '.png';
  const value = { ...image, name, createdAt, incognito: privateMode };
  try {
    await exclusive(() => chrome.storage.session.set({ [captureKey]: value }));
    return { ok: true, width: image.width, height: image.height };
  } catch {
    return tooLarge;
  }
}

async function discardCapture(createdAt) {
  return exclusive(async () => {
    const stored = await chrome.storage.session.get(captureKey);
    if (createdAt === undefined || stored[captureKey]?.createdAt === createdAt) {
      await chrome.storage.session.remove(captureKey);
    }
    return success;
  });
}

async function handle(message, sender) {
  const { type, sessionId, tabId, createdAt } = message;
  const popup = !sender.tab && extensionPage(sender, 'popup.html');
  if (popup) {
    if (type === 'fp:popup-state') return popupState(tabId);
    if (type === 'fp:discard-capture') return discardCapture(createdAt);
  }
  if (!sameContext(sender.tab)) return failed;
  if (type === 'fp:capture-rect') {
    const notify = captures.get(sender.tab.id)?.fromShortcut;
    return { ...await captureArea(message, sender), notify };
  }
  if (type === 'fp:open-settings' && await claimedChooser(sender)) {
    await chrome.runtime.openOptionsPage();
    return success;
  }
  if (type === 'fp:discard-capture' && Number.isFinite(createdAt) &&
      (contentOrigin(sender) || await claimedChooser(sender))) return discardCapture(createdAt);
  if (!sessionPattern.test(sessionId)) return failed;
  switch (type) {
    case 'fp:open-session': return openSession(message, sender);
    case 'fp:claim-session': return claimSession(message, sender);
    case 'fp:end-session': {
      const host = await sessions(records => {
        const entry = records[sessionId];
        if (!owns(entry, sender)) return;
        delete records[sessionId];
        return entry.chooser && web(entry.field.origin)?.hostname;
      });
      if (host && !privateMode && Array.isArray(message.usage) && message.usage.length) {
        await recordUsage(host, message.usage.slice(0, 48));
      }
      return success;
    }
    case 'fp:capture-start': {
      const allowed = await sessions(records => {
        const entry = records[sessionId];
        return owns(entry, sender) && entry.chooser;
      });
      return allowed ? startCapture(sender.tab.id) : failed;
    }
    default: return failed;
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !message || typeof message.type !== 'string' ||
      !message.type.startsWith('fp:')) return false;
  handle(message, sender).then(respond, () => respond(failed));
  return true;
});

chrome.tabs.onRemoved.addListener(tabId => {
  captures.delete(tabId);
  sessions(records => {
    for (const [id, entry] of Object.entries(records)) {
      if (entry.tabId === tabId) delete records[id];
    }
  }).catch(() => {});
});

// Split-mode storage.session can outlive a particular private window.
if (privateMode) {
  chrome.windows.onRemoved.addListener(async () => {
    const tabs = await chrome.tabs.query({});
    if (!tabs.some(sameContext)) {
      await exclusive(() => chrome.storage.session.remove([sessionKey, captureKey]));
    }
  });
}

chrome.downloads.onErased.addListener(id => {
  if (!privateMode) removeDownloadPreviews(id).catch(() => {});
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'capture-area' && sameContext(tab)) startCapture(tab.id, true);
});

// Already-open tabs do not automatically receive an updated content script.
async function refreshTab(tab) {
  if (!sameContext(tab) || tab.discarded || pageReason(tab.url)) return;
  const target = { tabId: tab.id, allFrames: true };
  const files = ['bridge/match.js', 'bridge/content.js'];
  await chrome.scripting.executeScript({ target, world: 'MAIN', files: ['bridge/hook.js'] }).catch(() => {});
  try {
    await chrome.scripting.executeScript({ target, files });
  } catch {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files }).catch(() => {});
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const tabs = await chrome.tabs.query({ url: ['https://*/*', 'http://*/*'] });
  await Promise.allSettled(tabs.map(refreshTab));
});
