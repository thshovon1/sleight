// The session storage entry that lists saved clipboard images.
export const HISTORY_INDEX = 'sleightClipIndex';

export const defaults = Object.freeze({
  theme: 'system', view: 'auto', quickAttach: true, rememberClips: false, autoClips: false, cachePreviews: true,
  reduceMotion: false, showClipboard: true, showDownloads: true, offSites: Object.freeze([]),
});

function normalized(values) {
  const prefs = { ...defaults };
  for (const key of Object.keys(prefs)) {
    if (typeof values[key] === 'boolean' && typeof prefs[key] === 'boolean') prefs[key] = values[key];
  }
  if (['light', 'dark', 'system'].includes(values.theme)) prefs.theme = values.theme;
  if (['auto', 'grid', 'list'].includes(values.view)) prefs.view = values.view;
  if (Array.isArray(values.offSites)) {
    const sites = values.offSites.filter(host => typeof host === 'string' && /^([\w.-]+|\[[\da-f:]+\])$/i.test(host));
    prefs.offSites = [...new Set(sites.map(host => host.toLowerCase()))].sort();
  }
  return prefs;
}

export async function getPrefs() {
  return normalized(await chrome.storage.local.get(Object.keys(defaults)));
}

export async function setPrefs(changes) {
  const prefs = normalized(changes);
  const keys = Object.keys(changes).filter(k => Object.hasOwn(defaults, k));
  await chrome.storage.local.set(Object.fromEntries(keys.map(k => [k, prefs[k]])));
}

export function watchPrefs(callback) {
  const onChange = changes => {
    if (Object.keys(changes).some(key => Object.hasOwn(defaults, key))) getPrefs().then(callback);
  };
  chrome.storage.local.onChanged.addListener(onChange);
  return () => chrome.storage.local.onChanged.removeListener(onChange);
}

export function applyTheme(prefs) {
  document.documentElement.dataset.theme = prefs.theme;
  document.documentElement.classList.toggle('reduce-motion', prefs.reduceMotion);
}

export async function getSites() {
  return (await getPrefs()).offSites;
}

export function setSite(host, off) {
  const update = async () => {
    const sites = new Set(await getSites());
    if (off) sites.add(host.toLowerCase());
    else sites.delete(host.toLowerCase());
    await setPrefs({ offSites: [...sites] });
  };
  return navigator.locks ? navigator.locks.request('sleight-sites', update) : update();
}

export async function openFileAccess() {
  const protocol = /Edg\//.test(navigator.userAgent) ? 'edge' : 'chrome';
  await chrome.tabs.create({ url: protocol + '://extensions/?id=' + chrome.runtime.id });
}
