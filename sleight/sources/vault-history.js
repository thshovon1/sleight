import {exclusive, requireRegularWindow} from './vault-db.js';

// Keep clip bytes out of IndexedDB. Session storage is cleared by Chrome on restart.
// The small budget leaves space for the active screen capture and chooser sessions.
export const HISTORY_BYTES = 2 * 1024 * 1024;
const LIFETIME = 30 * 60 * 1000;
const INDEX = 'sleightClipIndex';
const LIMIT = 8;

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

function toItem(entry) {
  return {
    ...entry,
    async load() {
      requireRegularWindow();
      const {rememberClips} = await chrome.storage.local.get('rememberClips');
      if (!rememberClips || entry.expires <= Date.now()) {
        throw new Error('This clipboard file has expired or was removed.');
      }
      // Removal updates the index before purging bytes. Validate membership too,
      // so a stale selection cannot reopen an evicted file after an interrupted purge.
      const data = await chrome.storage.session.get([INDEX, entry.id]);
      if (!data[INDEX]?.entries.some(row => row.id === entry.id) ||
          typeof data[entry.id] !== 'string' || entry.expires <= Date.now()) {
        throw new Error('This clipboard file has expired or was removed.');
      }
      return new File([decode(data[entry.id])], entry.name, {
        type: entry.type, lastModified: entry.modified,
      });
    },
  };
}

// Serialize the index updates. Listing reads only metadata, never the encoded files.
export function history({add, remove, clear} = {}) {
  return exclusive('history', async () => {
    const session = chrome.storage.session;
    const [{rememberClips}, stored] = await Promise.all([
      chrome.storage.local.get('rememberClips'), session.get(INDEX),
    ]);
    const {sessionId, entries} = stored[INDEX] ?? {sessionId: crypto.randomUUID(), entries: []};
    const now = Date.now();
    const keep = !clear && rememberClips ? entries.filter(row =>
      row.expires > now && row.id !== remove && row.originalId !== add?.originalId
    ) : [];

    const updates = {};
    if (add && rememberClips) {
      const {bytes, ...metadata} = add;
      const id = 'history:' + sessionId + ':' + crypto.randomUUID();
      keep.unshift({...metadata, id, time: now, expires: now + LIFETIME});
      updates[id] = encode(bytes);
      let used = keep.reduce((sum, entry) => sum + entry.size, 0);
      while (keep.length > LIMIT || used > HISTORY_BYTES) used -= keep.pop().size;
    }
    const dropped = entries.filter(row => !keep.includes(row)).map(row => row.id);
    if (keep.length && (dropped.length || add)) {
      updates[INDEX] = {sessionId, entries: keep};
      // Free evicted payloads in the same write. A replacement near the session
      // quota should never require space for both the old and new file.
      for (const id of dropped) updates[id] = null;
      try {
        await session.set(updates);
      } catch {
        throw new Error('Session storage is full. Clear clipboard history or discard your capture.');
      }
    }
    if (!keep.length && entries.length) dropped.push(INDEX);
    if (dropped.length) await session.remove(dropped);
    if (add && !rememberClips) throw new Error('Enable temporary clipboard history in Settings first.');
    return keep.map(toItem);
  });
}
