import { accepts, fileType } from '../shared/files.js';

// The tray owns its order independently of current search results or active tab.
export class Selection {
  #multiple;
  #selected = new Map();

  constructor(multiple) {
    this.#multiple = multiple;
  }

  get items() { return Array.from(this.#selected.values()); }
  get size() { return this.#selected.size; }
  get bytes() {
    let sum = 0;
    for (const item of this.#selected.values()) sum += item.size;
    return sum;
  }

  has(id) { return this.#selected.has(id); }
  remove(id) { return this.#selected.delete(id); }
  clear() { this.#selected.clear(); }

  toggle(item) {
    if (this.remove(item.id)) return false;
    if (!this.#multiple) this.clear();
    this.#selected.set(item.id, item);
    return true;
  }

  // Two chosen entries stay two, even when their contents turn out equal.
  replace(id, item) {
    if (!this.has(id) || id !== item.id && this.has(item.id)) return;
    const rows = [...this.#selected];
    const index = rows.findIndex(([key]) => key === id);
    rows[index] = [item.id, item];
    this.#selected = new Map(rows);
  }

  // Apply a whole batch in tray order, including any item prepared from its
  // own menu. A single-file field still replaces its previous selection.
  applyCopies(replacements) {
    const next = new Map();
    for (const [id, item] of this.#selected) {
      const copy = replacements.get(id) || item;
      next.set(copy.id, copy);
    }
    for (const [id, copy] of replacements) {
      if (this.has(id)) continue;
      if (!this.#multiple) next.clear();
      next.set(copy.id, copy);
    }
    this.#selected = next;
  }

  move(id, delta) {
    if (!this.has(id) || !Number.isInteger(delta)) return;
    const rows = [...this.#selected];
    const from = rows.findIndex(([key]) => key === id);
    const to = Math.max(0, Math.min(rows.length - 1, from + delta));
    if (from === to) return;
    const [entry] = rows.splice(from, 1);
    rows.splice(to, 0, entry);
    this.#selected = new Map(rows);
  }
}

function validate(file, item, accept) {
  if (!(file instanceof File) || file.name !== item.name) {
    throw new Error('This file changed. Refresh and select it again.');
  }
  const type = fileType(file.name, file.type);
  const provided = fileType('', file.type);
  if (provided && provided !== type) {
    throw new Error(`“${file.name}” has a conflicting file type. Check the original or use Browse PC.`);
  }
  if (!accepts(accept, file)) {
    throw new Error(`“${file.name}” does not match this field. Edit it or choose another file.`);
  }
  // Preserve the bytes and timestamp when normalizing a generic or aliased MIME.
  if (!type || type === file.type) return file;
  return new File([file], file.name, { type, lastModified: file.lastModified });
}

const HASH_LIMIT = 32 * 1024 ** 2;

export async function digestKey(file, signal) {
  const bytes = await file.arrayBuffer();
  signal?.throwIfAborted();
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return file.size + ':' + new Uint8Array(digest).join('.');
}

async function findDuplicates(files) {
  const duplicates = [];
  if (files.length < 2 || !globalThis.crypto?.subtle) return duplicates;
  const counts = new Map();
  for (const file of files) counts.set(file.size, (counts.get(file.size) || 0) + 1);

  // Hash one file at a time, and only when another selected file could match.
  const seen = new Set();
  for (const file of files) {
    if (file.size > HASH_LIMIT || counts.get(file.size) < 2) continue;
    const key = await digestKey(file);
    if (seen.has(key)) duplicates.push(file.name);
    else seen.add(key);
  }
  return duplicates;
}

export async function prepareAttachment(items, field) {
  const pending = [...items];
  if (!pending.length) throw new Error('Select a file first.');
  if (!field.multiple && pending.length > 1) throw new Error('This field accepts only one file.');

  const files = [];
  let usedCapture;
  for (const item of pending) {
    files.push(validate(await item.load(), item, field.accept));
    const time = item.source === 'capture' ? item.createdAt : item.captureTime;
    if (Number.isFinite(time)) usedCapture = Math.max(usedCapture ?? time, time);
  }
  const duplicates = await findDuplicates(files);
  return usedCapture === undefined ? { files, duplicates } : { files, usedCapture, duplicates };
}

// A browser's numbered suffix suggests related versions, never byte equality.
export function versionGroups(items) {
  const groups = new Map();
  for (const item of items) {
    const name = item.name.normalize().toLowerCase().replace(/\s*\(\d{1,3}\)(?=\.[^.]+$|$)/, '');
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(item);
  }
  return [...groups.values()].filter(group => group.length > 1);
}

export function versionHints(items) {
  const hints = new Map();
  for (const group of versionGroups(items)) {
    const newest = group.reduce((max, row) => Math.max(max, row.time || 0), 0);
    const tied = group.filter(row => row.time === newest).length > 1;
    for (const { id, time } of group) {
      let label = 'Similar name';
      if (time && time < newest) label = 'Older';
      if (time && time === newest && !tied) label = 'Newest';
      hints.set(id, label);
    }
  }
  return hints;
}
