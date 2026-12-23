// All chooser instances and the worker share this lock. Collection names are
// user-entered. Ranks contain opaque IDs only, never clipboard data or paths.
const KEY = 'sleightWorkspaceV1';
const MAX_SITES = 64;
const MAX_USAGE = 48;
const MAX_COLLECTIONS = 16;
const MAX_PINS = 32;
const UUID = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}';
const pinId = new RegExp('^pinned:' + UUID + '$');
const safeId = new RegExp('^(?:download:[0-9]{1,16}|(?:folder|pinned):' + UUID + ')$');
const siteName = /^(?:[a-z0-9._-]{1,253}|\[[a-f0-9:]+\])$/;
const validView = view => view === 'list' || view === 'grid';
const rows = (value, limit) => Array.isArray(value) ? value.slice(0, limit) : [];
const safe = id => typeof id === 'string' && safeId.test(id);
const privateWindow = () => chrome.extension.inIncognitoContext;

function normalize(data) {
  const sites = rows(data?.sites, MAX_SITES)
    .filter(site => typeof site?.host === 'string' && siteName.test(site.host))
    .map(({host, view, enabled, usage}) => ({
      host, view: validView(view) ? view : null, enabled: enabled === true,
      usage: enabled === true ? rows(usage, MAX_USAGE)
        .filter(entry => safe(entry?.id) && Number.isInteger(entry.count) && entry.count > 0)
        .map(({id, count}) => ({id, count})) : [],
    }));
  const collections = rows(data?.collections, MAX_COLLECTIONS)
    .filter(row => typeof row?.id === 'string' && typeof row.name === 'string')
    .map(({id, name, pins}) => ({
      id: id.slice(0, 36), name: name.slice(0, 40),
      pins: rows(pins, MAX_PINS).filter(id => typeof id === 'string' && pinId.test(id)),
    }));
  return {sites, collections};
}

async function read() {
  return normalize((await chrome.storage.local.get(KEY))[KEY]);
}

function update(change) {
  if (privateWindow()) throw new Error('Workspaces are unavailable in private windows.');
  return navigator.locks.request(KEY, async () => {
    const data = await read();
    const previous = JSON.stringify(data);
    change(data);
    if (previous !== JSON.stringify(data)) await chrome.storage.local.set({[KEY]: data});
    return data;
  });
}

// Folder item IDs include a relative filename. Retain the folder UUID alone.
function usageId(item) {
  if (item.incognito || !['folder', 'download', 'pinned'].includes(item.source)) return;
  const id = item.source === 'folder' ? item.id?.split('/', 1)[0] : item.id;
  if (safe(id) && id.startsWith(item.source + ':')) return id;
}

export function usageIds(items) {
  return [...new Set(items.map(usageId).filter(Boolean))].slice(0, MAX_USAGE);
}

// The worker calls this only after a successful attachment. Recheck consent
// under the write lock in case it was revoked after the chooser opened.
export async function recordUsage(host, ids) {
  if (privateWindow() || typeof host !== 'string' || !siteName.test(host)) return false;
  const unique = new Set(rows(ids, MAX_USAGE).filter(safe));
  if (!unique.size) return false;
  let recorded = false;
  await update(data => {
    const site = data.sites.find(row => row.host === host);
    if (!site?.enabled) return;
    const counts = new Map(site.usage.map(row => [row.id, row.count]));
    const fresh = [...unique].map(id => ({id, count: Math.min(65535, 1 + (counts.get(id) || 0))}));
    site.usage = fresh.concat(site.usage.filter(row => !unique.has(row.id))).slice(0, MAX_USAGE);
    recorded = true;
  });
  return recorded;
}

function erasePins(data, matches) {
  for (const collection of data.collections) collection.pins = collection.pins.filter(id => !matches(id));
  for (const site of data.sites) site.usage = site.usage.filter(row => !matches(row.id));
}

export async function forgetAllPins() {
  if (!privateWindow()) await update(data => erasePins(data, id => pinId.test(id)));
}

function ensureName(data, value, existing) {
  const name = value.trim().replace(/\s+/g, ' ');
  if (!name || name.length > 40) throw new Error('Enter a collection name of 1–40 characters.');
  if (data.collections.some(row => row.id !== existing && row.name.toLowerCase() === name.toLowerCase())) {
    throw new Error('That name is already in use.');
  }
  return name;
}

function findCollection(data, id) {
  const row = data.collections.find(group => group.id === id);
  if (!row) throw new Error('This collection was removed. Reopen Workspace.');
  return row;
}

class Workspace {
  #data = normalize();
  #active = null;
  #scores = new Map();
  #closed = false;
  #revision = 0;

  constructor(app) {
    this.host = app.host;
    this.app = app;
    this.available = !privateWindow();
    if (!this.available) return;
    chrome.storage.local.onChanged.addListener(this.#onChange);
    this.ready = read().then(data => {
      if (!this.#revision) this.#apply(data);
    }).catch(() => { this.available = false; });
  }

  #onChange = changes => {
    if (changes[KEY]) this.#apply(normalize(changes[KEY].newValue));
  };

  #apply(data) {
    if (this.#closed) return;
    this.#revision++;
    const previous = this.site;
    const active = this.collections.find(row => row.id === this.#active);
    this.#data = data;
    this.available = true;
    const next = this.site;
    const current = this.collections.find(row => row.id === this.#active);
    if (!current) this.#active = null;
    // Skip paints for unrelated sites, inactive collections and empty loads.
    if (JSON.stringify(previous) === JSON.stringify(next) &&
        JSON.stringify(active) === JSON.stringify(current)) return;
    const usage = next?.usage || [];
    this.#scores = new Map(usage.map(({id, count}, index) =>
      [id, id.startsWith('folder:') ? MAX_USAGE - index : count]));
    if ((previous?.view || null) !== this.view) this.app.applyLayout?.();
    this.app.draw();
  }

  async #save(change) {
    const revision = this.#revision;
    const data = await update(change);
    // Storage notifications normally arrive once per write. If the listener
    // has already applied this revision, avoid redrawing the same view twice.
    if (revision === this.#revision) this.#apply(data);
  }

  get site() { return this.#data.sites.find(site => site.host === this.host); }
  get view() { return this.site?.view || null; }
  get enabled() { return this.site?.enabled === true; }
  get collections() { return this.#data.collections; }
  get collectionName() { return this.collections.find(row => row.id === this.#active)?.name || null; }

  #editSite(change) {
    return this.#save(data => {
      if (!siteName.test(this.host)) throw new Error('This website has no valid hostname.');
      const site = data.sites.find(row => row.host === this.host) ||
        {host: this.host, enabled:false, view:null, usage:[]};
      change(site);
      data.sites = data.sites.filter(row => row.host !== site.host);
      if (site.view || site.enabled) data.sites.unshift(site);
      data.sites.length = Math.min(data.sites.length, MAX_SITES);
    });
  }

  setView(view) {
    return this.#editSite(site => { site.view = validView(view) ? view : null; });
  }

  setEnabled(enabled) {
    return this.#editSite(site => {
      site.enabled = enabled === true;
      if (!site.enabled) site.usage = [];
    });
  }

  clearUsage() { return this.#editSite(site => { site.usage = []; }); }
  usageIds(items) { return this.enabled ? usageIds(items) : []; }
  record(items) { return recordUsage(this.host, this.usageIds(items)); }

  async create(name, pin) {
    const id = crypto.randomUUID();
    await this.#save(data => {
      if (data.collections.length >= MAX_COLLECTIONS) throw new Error('You can have up to 16 collections.');
      if (pin && !pinId.test(pin)) throw new Error('Choose a pinned copy first.');
      data.collections.push({id, name:ensureName(data, name), pins:pin ? [pin] : []});
    });
    return id;
  }

  rename(id, name) {
    return this.#save(data => { findCollection(data, id).name = ensureName(data, name, id); });
  }

  remove(id) {
    return this.#save(data => { data.collections = data.collections.filter(row => row.id !== id); });
  }

  assign(id, pin, included) {
    return this.#save(data => {
      if (!pinId.test(pin)) throw new Error('Only pinned copies can be added.');
      const row = findCollection(data, id);
      row.pins = row.pins.filter(key => key !== pin);
      if (included) {
        if (row.pins.length >= MAX_PINS) throw new Error('This collection is full.');
        row.pins.push(pin);
      }
    });
  }

  forgetPin(pin) { return this.#save(data => erasePins(data, id => id === pin)); }

  openCollection(id) {
    if (id) findCollection(this.#data, id);
    this.#active = id;
    this.app.go('pinned');
  }

  clearCollection() {
    this.#active = null;
    this.app.draw();
  }

  rankItems(items, {source, query}) {
    if (source === 'pinned' && this.#active) {
      const pins = new Set(findCollection(this.#data, this.#active).pins);
      items = items.filter(item => pins.has(item.id));
    }
    if (query || !this.#scores.size || !['recent', 'folder', 'pinned'].includes(source)) return items;
    // Preserve newly pasted and edited files ahead of browser downloads.
    const ranked = items.map(item => ({
      item, score: source === 'recent' && item.source !== 'download'
        ? 65536 : this.#scores.get(usageId(item)) || 0,
    }));
    return ranked.sort((a, b) => b.score - a.score).map(row => row.item);
  }

  destroy() {
    this.#closed = true;
    if (!privateWindow()) chrome.storage.local.onChanged.removeListener(this.#onChange);
  }
}

export function initWorkspace(app) {
  return new Workspace(app);
}
