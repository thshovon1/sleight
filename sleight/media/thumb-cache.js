// Keep the old store and indices so Settings can clear 1.4 previews on upgrade.
// New keys deliberately omit the user's full filesystem path.
const DB = 'sleight-previews';
const STORE = 'previews';
const MAX_ENTRIES = 384;
let opening;

function open() {
  if (opening) return opening;
  opening = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, { keyPath: 'key' });
      store.createIndex('used', 'used');
      store.createIndex('dl', 'dl');
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        opening = null;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  }).catch(error => {
    opening = null;
    throw error;
  });
  return opening;
}

async function transaction(mode, start) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const result = start(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(result?.result);
    tx.onabort = () => reject(tx.error);
  });
}

export function countPreviews() {
  return transaction('readonly', store => store.count());
}

export function clearPreviews() {
  return transaction('readwrite', store => store.clear());
}

function discard(store, index, query, remaining) {
  const cursor = store.index(index).openKeyCursor(query);
  cursor.onsuccess = () => {
    const entry = cursor.result;
    if (!entry) return;
    store.delete(entry.primaryKey);
    if (--remaining > 0) entry.continue();
  };
}

export function removeDownloadPreviews(id) {
  return transaction('readwrite', store => {
    discard(store, 'dl', IDBKeyRange.only(id), Infinity);
  });
}

export function readPreview(key) {
  return transaction('readonly', store => store.get(key));
}

export function savePreview(record) {
  return transaction('readwrite', store => {
    store.put(record);
    const count = store.count();
    count.onsuccess = () => {
      if (count.result > MAX_ENTRIES) {
        discard(store, 'used', null, count.result - MAX_ENTRIES);
      }
    };
  });
}
