// Only explicit pin snapshots and read-only directory handles are persisted.
let connection;

export function requireRegularWindow() {
  if (chrome.extension.inIncognitoContext) {
    throw new Error('Saved files and folders are unavailable in private windows.');
  }
}

function open() {
  return connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('sleight-vault', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('pins', {keyPath: 'id'});
      request.result.createObjectStore('folders', {keyPath: 'id'});
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Close other Sleight panels and retry.'));
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = db.onclose = () => {
        db.close();
        connection = null;
      };
      resolve(db);
    };
  }).catch(error => {
    connection = null;
    throw error;
  });
}

// Resolve writes on commit, since an individual request can succeed before a quota abort.
export async function store(table, operation, argument) {
  requireRegularWindow();
  const db = await open();
  const mode = ['get', 'getAll'].includes(operation) ? 'readonly' : 'readwrite';
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(table, mode);
    const items = transaction.objectStore(table);
    const request = items[operation](argument);
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(new Error(
      transaction.error?.name === 'QuotaExceededError'
        ? 'Local storage is full. Remove some pins and try again.'
        : 'Could not access saved files. Please retry.'
    ));
  });
}

// Keep quota and duplicate checks consistent between simultaneous chooser windows.
export function exclusive(source, action) {
  requireRegularWindow();
  return navigator.locks.request('sleight-vault-' + source, action);
}
