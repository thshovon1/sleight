import {fileType} from '../shared/files.js';
import {exclusive, requireRegularWindow, store} from './vault-db.js';

const MAX_FOLDERS = 4;
const MAX_FILES = 150;
const BATCH = 6;
const READ = {mode: 'read'};

function checkSettings() {
  requireRegularWindow();
  if (window !== window.top || !window.showDirectoryPicker) {
    throw new Error('Open Sleight Settings in a browser tab to connect folders.');
  }
}

async function hasAccess(handle) {
  try {
    return await handle.queryPermission(READ) === 'granted';
  } catch {
    return false;
  }
}

async function describe({id, handle}) {
  return {id, name: handle.name, granted: await hasAccess(handle)};
}

export async function listFolders() {
  if (chrome.extension.inIncognitoContext) return [];
  return Promise.all((await store('folders', 'getAll')).map(describe));
}

export async function addFolder() {
  checkSettings();
  let handle;
  try {
    handle = await window.showDirectoryPicker({id: 'sleight', mode: 'read'});
  } catch (error) {
    if (error.name === 'AbortError') return null;
    throw new Error('Could not open this folder. Choose a folder you can read.');
  }

  return exclusive('folders', async () => {
    const folders = await store('folders', 'getAll');
    for (const folder of folders) {
      if (await handle.isSameEntry(folder.handle)) return describe(folder);
    }
    if (folders.length >= MAX_FOLDERS) throw new Error('Remove a folder before adding another. Limit of four.');
    const folder = {id: crypto.randomUUID(), handle};
    await store('folders', 'put', folder);
    return describe(folder);
  });
}

export async function reconnectFolder(id) {
  checkSettings();
  const folder = await store('folders', 'get', id);
  if (!folder) throw new Error('That folder is no longer connected.');
  const permission = await folder.handle.requestPermission(READ).catch(() => 'denied');
  if (permission !== 'granted') throw new Error('Folder access was declined.');
  return describe(folder);
}

export async function removeFolder(id) {
  return exclusive('folders', () => store('folders', 'delete', id));
}

async function fileItem(folder, handle) {
  const {name, type: hint, size, lastModified: time} = await handle.getFile();
  const type = fileType(name, hint);
  return {
    id: `folder:${folder.id}/${name}:${time}:${size}`,
    name, type, size, time, source: 'folder', folderName: folder.handle.name,
    async load() {
      if (size > 1024 ** 3) throw new Error('Use Browse PC for files larger than 1 GB.');
      if (!await hasAccess(handle) || !await store('folders', 'get', folder.id)) {
        throw new Error('Reconnect this folder in Sleight Settings.');
      }
      const file = await handle.getFile().catch(() => null);
      if (!file || file.lastModified !== time || file.size !== size) {
        throw new Error('This file changed or moved. Refresh and choose it again.');
      }
      return file.type === type ? file : new File([file], name, {type, lastModified: time});
    },
  };
}

async function readFolder(folder) {
  if (!await hasAccess(folder.handle)) return [];
  const handles = [];
  let scanned = 0;
  try {
    for await (const handle of folder.handle.values()) {
      if (++scanned > MAX_FILES * 3) break;
      if (handle.kind !== 'file' || /^(\.|~\$)|\.(crdownload|tmp|part)$/i.test(handle.name)) continue;
      handles.push(handle);
      if (handles.length >= MAX_FILES) break;
    }
  } catch {
    // A disconnected volume should not hide the other folders.
    return [];
  }
  const items = [];
  for (let index = 0; index < handles.length; index += BATCH) {
    const batch = handles.slice(index, index + BATCH);
    const rows = await Promise.all(batch.map(handle => fileItem(folder, handle).catch(() => null)));
    items.push(...rows.filter(Boolean));
  }
  return items;
}

export async function folderFiles() {
  const rows = [];
  for (const folder of await store('folders', 'getAll')) rows.push(...await readFolder(folder));
  return rows.sort((a, b) => b.time - a.time);
}
