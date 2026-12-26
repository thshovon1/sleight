import {fileType} from '../shared/files.js';
import {exclusive, requireRegularWindow, store} from './vault-db.js';
import {folderFiles} from './vault-folders.js';
import {history, HISTORY_BYTES} from './vault-history.js';

export {addFolder, listFolders, reconnectFolder, removeFolder} from './vault-folders.js';
export {rememberImages, setAutoClips} from './vault-history.js';

const MIB = 1024 * 1024;
const PIN_BYTES = 32 * MIB;
const PIN_BUDGET = 128 * MIB;
const MAX_PINS = 32;
const IDENTITY_WAIT = 3000;

function toPin({blob, ...entry}) {
  return {
    ...entry,
    async load() {
      const current = await store('pins', 'get', entry.id);
      if (!current || current.revision !== entry.revision) {
        throw new Error('This pin was removed or updated. Refresh and choose it again.');
      }
      return new File([current.blob], entry.name, {type: entry.type, lastModified: entry.modified});
    },
  };
}

export async function listSaved(source) {
  if (chrome.extension.inIncognitoContext) return [];
  switch (source) {
    case 'folder': return folderFiles();
    case 'history': return history();
    case 'pinned': {
      const pins = await store('pins', 'getAll');
      return pins.sort((a, b) => b.time - a.time).map(toPin);
    }
    default: throw new TypeError('Unknown file source.');
  }
}

async function savePin({bytes, ...metadata}) {
  return exclusive('pins', async () => {
    const pins = await store('pins', 'getAll');
    const previous = pins.find(row => row.originalId === metadata.originalId);
    const total = pins.reduce((sum, row) => sum + row.size, 0) - (previous?.size || 0);
    if ((!previous && pins.length >= MAX_PINS) || total + metadata.size > PIN_BUDGET) {
      throw new Error('Remove a pin first. Sleight can keep up to 32 pins or 128 MB.');
    }
    const record = {
      ...metadata,
      id: previous?.id ?? 'pinned:' + crypto.randomUUID(),
      revision: crypto.randomUUID(),
      blob: new Blob([bytes], {type: metadata.type}),
    };
    await store('pins', 'put', record);
    return toPin(record);
  });
}

// Saving the same clipboard image again must find its earlier copy, so give a
// verification in progress a moment. The save itself never depends on it.
async function identified(item) {
  if (!item.pending) return;
  let timer;
  const expiry = new Promise(resolve => { timer = setTimeout(resolve, IDENTITY_WAIT); });
  await Promise.race([item.settled, expiry]);
  clearTimeout(timer);
}

export async function saveItem(item, source) {
  requireRegularWindow();
  if (item.incognito) throw new Error('Files from private windows cannot be saved.');
  if (!['pinned', 'history'].includes(source)) throw new TypeError('Choose pins or history.');
  const limit = source === 'pinned' ? PIN_BYTES : HISTORY_BYTES;
  const limitError = () => new Error('Choose a file of ' + (limit / MIB) + ' MB or less.');
  if (item.size > limit) throw limitError();
  if (source === 'history' && !(await chrome.storage.local.get('rememberClips')).rememberClips) {
    throw new Error('Enable temporary clipboard history in Settings first.');
  }

  const file = await item.load();
  if (file.size > limit) throw limitError();
  await identified(item);
  // Copy the actual bytes so a moved or overwritten original cannot change the snapshot.
  const snapshot = {
    source, originalId: item.originalId || item.identity || item.id, time: Date.now(),
    name: file.name, type: fileType(file.name, file.type), size: file.size,
    modified: file.lastModified, bytes: new Uint8Array(await file.arrayBuffer()),
  };
  if (source === 'history' && item.clipKey) snapshot.clipKey = item.clipKey;
  return source === 'pinned' ? savePin(snapshot) : (await history({add: snapshot}))[0];
}

export async function removeSaved(id) {
  if (id.startsWith('pinned:')) await exclusive('pins', () => store('pins', 'delete', id));
  else if (id.startsWith('history:')) await history({remove: id});
  else throw new TypeError('Choose a pin or history file.');
}

export async function clearSaved(source) {
  if (source === 'pinned') await exclusive('pins', () => store('pins', 'clear'));
  else if (source === 'history') await history({clear: true});
  else throw new TypeError('Choose pins or history.');
}
