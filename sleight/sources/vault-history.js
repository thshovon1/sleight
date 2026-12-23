import {fileType} from '../shared/files.js';
import {setPrefs} from '../shared/prefs.js';
import {exclusive, requireRegularWindow} from './vault-db.js';

// Keep clip bytes out of IndexedDB. Session storage is cleared by Chrome on restart.
// The small budget leaves space for the active screen capture and chooser sessions.
export const HISTORY_BYTES = 2 * 1024 * 1024;
export const HISTORY_INDEX = 'sleightClipIndex';
const LIFETIME = 30 * 60 * 1000;
const LIMIT = 8;
const RASTER = /^image\/(png|apng|jpeg|bmp|webp|gif|avif|x-icon)$/;

function encode(bytes) {
  if (bytes.toBase64) return bytes.toBase64();
  let binary = '';
  for (let i = 0; i < bytes.length; i += 32768) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
  }
  return btoa(binary);
}

function decode(data) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(data);
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

// Older saved rows have no automatic flag. They retain the original manual consent.
function enabled(row, prefs) {
  return (row.automatic ? prefs.autoClips : prefs.rememberClips) === true;
}

function toItem(entry) {
  return {
    ...entry,
    async load() {
      requireRegularWindow();
      const prefs = await chrome.storage.local.get(['rememberClips', 'autoClips']);
      if (!enabled(entry, prefs) || entry.expires <= Date.now()) {
        throw new Error('This clipboard file has expired or was removed.');
      }
      // Validate membership so stale selections cannot reopen evicted files.
      const data = await chrome.storage.session.get([HISTORY_INDEX, entry.id]);
      if (!data[HISTORY_INDEX]?.entries.some(row => row.id === entry.id) ||
          typeof data[entry.id] !== 'string' || entry.expires <= Date.now()) {
        throw new Error('This clipboard file has expired or was removed.');
      }
      return new File([decode(data[entry.id])], entry.name, {
        type: entry.type, lastModified: entry.modified,
      });
    },
  };
}

// All updates run under a single history lock. Listing reads metadata only.
async function readIndex() {
  const [prefs, stored] = await Promise.all([
    chrome.storage.local.get(['rememberClips', 'autoClips']),
    chrome.storage.session.get(HISTORY_INDEX),
  ]);
  const {sessionId, entries} = stored[HISTORY_INDEX] ?? {sessionId: crypto.randomUUID(), entries: []};
  const now = Date.now();
  const keep = entries.filter(row => enabled(row, prefs) && row.expires > now);
  return {sessionId, entries, keep, prefs};
}

const total = rows => rows.reduce((sum, row) => sum + row.size, 0);

async function commit({sessionId, entries, keep}, additions = []) {
  const session = chrome.storage.session;
  const updates = {};
  const now = Date.now();
  const fresh = additions.map(({bytes, ...metadata}) => {
    const id = 'history:' + sessionId + ':' + crypto.randomUUID();
    updates[id] = encode(bytes);
    return {...metadata, id, time: now, expires: now + LIFETIME};
  });
  const rows = [...fresh, ...keep.filter(row => row.expires > now)];
  let used = total(rows);
  while (rows.length > LIMIT || used > HISTORY_BYTES) {
    const index = fresh[0]?.automatic ? rows.findLastIndex(row => row.automatic) : rows.length - 1;
    used -= rows.splice(index, 1)[0].size;
  }

  const dropped = entries.filter(row => !rows.includes(row)).map(row => row.id);
  if (rows.length && (dropped.length || fresh.length)) {
    updates[HISTORY_INDEX] = {sessionId, entries: rows};
    // Release evicted bytes in the same write to avoid a transient quota spike.
    for (const id of dropped) updates[id] = null;
    try {
      await session.set(updates);
    } catch {
      throw new Error('Session storage is full. Clear clipboard history or discard your capture.');
    }
  }
  if (!rows.length && entries.length) dropped.push(HISTORY_INDEX);
  if (dropped.length) await session.remove(dropped);
  return rows;
}

export function history({add, remove, clear} = {}) {
  return exclusive('history', async () => {
    const state = await readIndex();
    if (add && state.prefs.rememberClips !== true) throw new Error('Enable temporary clipboard history in Settings first.');
    state.keep = state.keep.filter(row => {
      if (clear || row.id === remove) return false;
      if (!add) return true;
      if (row.clipKey && add.clipKey) return row.clipKey !== add.clipKey;
      return row.originalId !== add.originalId;
    });
    const rows = await commit(state, add ? [add] : []);
    return rows.map(toItem);
  });
}

export async function setAutoClips(enabled) {
  return exclusive('history', async () => {
    await setPrefs({autoClips: enabled});
    if (!enabled) await commit(await readIndex());
  });
}

// The picker has already computed full digests. Check those against metadata
// before loading any bytes, preserving the original TTL on repeated opens.
export async function rememberImages(items) {
  if (chrome.extension.inIncognitoContext || !items.length) return {skipped: 0};
  return exclusive('history', async () => {
    const state = await readIndex();
    if (state.prefs.autoClips !== true) return {skipped: 0};
    const manual = state.keep.filter(row => !row.automatic);
    const seen = new Set(state.keep.map(row => row.clipKey).filter(Boolean));
    let available = HISTORY_BYTES - total(manual);
    let slots = LIMIT - manual.length;
    let skipped = 0;
    const additions = [];
    for (const item of items) {
      if (item.source !== 'clipboard' || item.incognito || !RASTER.test(item.type)) continue;
      if (seen.has(item.clipKey)) continue;
      if (!slots || !Number.isSafeInteger(item.size) || item.size <= 0 || item.size > available ||
          typeof item.clipKey !== 'string' || !item.clipKey) {
        skipped++;
        continue;
      }
      seen.add(item.clipKey);
      // Bound the work even if every clipboard grant fails during this batch.
      slots--;
      available -= item.size;
      try {
        const file = await item.load();
        if (file.size !== item.size || fileType(file.name, file.type) !== item.type ||
            fileType('', file.type) !== item.type) {
          skipped++;
          continue;
        }
        additions.push({
          source: 'history', automatic: true, clipKey: item.clipKey, originalId: item.id,
          name: file.name, type: item.type, size: file.size, modified: file.lastModified,
          bytes: new Uint8Array(await file.arrayBuffer()),
        });
      } catch {
        skipped++;
      }
    }
    if (additions.length && (await chrome.storage.local.get('autoClips')).autoClips !== true) return {skipped: 0};
    try {
      await commit(state, additions);
    } catch {
      // An automatic save failure must never prevent using the live clipboard.
      skipped += additions.length;
    }
    return {skipped};
  });
}
