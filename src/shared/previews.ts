// Preview cache: small WebP previews of downloaded pictures, kept in the
// extension's own IndexedDB on this computer so the panel can show them at once
// the next time instead of decoding every photo again. A preview is keyed by
// the file's path, size and download time, so a changed file gets a new one.
// Nothing here leaves the computer. Incognito downloads are never kept, and a
// download erased from Chrome's list (or all of them, with Clear browsing data)
// takes its preview with it.

const DB_NAME = 'sleight-previews';
const STORE = 'previews';
/** Most previews kept; the least recently shown go first. About 10 KB each. */
export const MAX_PREVIEWS = 800;

export interface Preview {
  key: string;
  /** chrome.downloads id of the download it shows. */
  dl: number;
  blob: Blob;
  srcW: number;
  srcH: number;
  alpha: boolean;
  /** Last shown (ms since epoch). */
  used: number;
}

export function previewKey(file: { path: string; size: number; time: number }): string {
  return `v1\n${file.path}\n${file.size}\n${file.time}`;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  dbPromise ??= new Promise((resolve) => {
    let req: IDBOpenDBRequest;
    try { req = indexedDB.open(DB_NAME, 1); } catch { resolve(null); return; }
    req.onupgradeneeded = () => {
      const store = req.result.createObjectStore(STORE, { keyPath: 'key' });
      store.createIndex('used', 'used');
      store.createIndex('dl', 'dl');
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  return dbPromise;
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve) => { tx.oncomplete = () => resolve(); tx.onerror = () => resolve(); tx.onabort = () => resolve(); });
}

/** The kept preview, or undefined. Marks it as just shown (at most once a day, to keep writes rare). */
export async function getPreview(key: string): Promise<Preview | undefined> {
  const db = await openDb();
  if (!db) return undefined;
  try {
    const tx = db.transaction(STORE, 'readonly');
    const row = await new Promise<Preview | undefined>((resolve) => {
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result as Preview | undefined);
      req.onerror = () => resolve(undefined);
    });
    if (row && Date.now() - row.used > 86_400_000) {
      const w = db.transaction(STORE, 'readwrite');
      w.objectStore(STORE).put({ ...row, used: Date.now() });
    }
    return row;
  } catch {
    return undefined;
  }
}

let writes = 0;

export async function putPreview(p: Preview): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(p);
    await done(tx);
    if (++writes % 25 === 1) await prune(db);
  } catch { /* a full disk only costs speed */ }
}

/** Drop the least recently shown previews beyond the limit. */
async function prune(db: IDBDatabase): Promise<void> {
  const tx = db.transaction(STORE, 'readwrite');
  const store = tx.objectStore(STORE);
  const count = await new Promise<number>((resolve) => {
    const req = store.count();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(0);
  });
  let excess = count - MAX_PREVIEWS;
  if (excess > 0) {
    excess += Math.floor(MAX_PREVIEWS / 10); // some headroom, so this runs rarely
    const cursorReq = store.index('used').openCursor();
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor || excess <= 0) return;
      cursor.delete();
      excess--;
      cursor.continue();
    };
  }
  await done(tx);
}

export async function countPreviews(): Promise<number> {
  const db = await openDb();
  if (!db) return 0;
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).count();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(0);
    } catch { resolve(0); }
  });
}

export async function clearPreviews(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).clear();
    await done(tx);
  } catch { /* nothing to clear */ }
}

/** Forget the previews of a download that was erased from Chrome's download list. */
export async function forgetDownload(id: number): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE, 'readwrite');
    const req = tx.objectStore(STORE).index('dl').openKeyCursor(IDBKeyRange.only(id));
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      tx.objectStore(STORE).delete(cursor.primaryKey);
      cursor.continue();
    };
    await done(tx);
  } catch { /* nothing kept for it */ }
}
