import {forgetAllPins} from './core/workspace.js';
import {applyTheme, getPrefs, openFileAccess, setPrefs, setSite, watchPrefs} from './shared/prefs.js';
import {icon, icons} from './shared/icons.js';
import {formatSize} from './shared/files.js';
import {clearPreviews, countPreviews} from './media/thumbs.js';
import {addFolder, clearSaved, listFolders, listSaved, reconnectFolder, removeFolder, setAutoClips} from './sources/vault.js';

const byId = id => document.getElementById(id);
const privateWindow = chrome.extension.inIncognitoContext;
const preferences = document.querySelectorAll('input[name]');
const feedback = byId('feedback');
let timeout;

function notify(message, error = false) {
  feedback.textContent = message;
  feedback.classList.toggle('error', error);
  clearTimeout(timeout);
  timeout = setTimeout(() => { feedback.textContent = ''; }, error ? 8500 : 3400);
}

function report(error) {
  notify(error?.message || 'This change could not be saved. Try again.', true);
}

function onClick(button, action) {
  button.addEventListener('click', async () => {
    if (button.ariaBusy === 'true') return;
    button.ariaBusy = 'true';
    try { await action(); }
    catch (error) { report(error); }
    finally { button.removeAttribute('aria-busy'); }
  });
}

function actionButton(label, item, action) {
  const button = document.createElement('button');
  button.className = 'btn';
  button.textContent = label;
  button.setAttribute('aria-label', label + ' ' + item);
  onClick(button, action);
  return button;
}

function newRow(name, symbol) {
  const row = document.createElement('li');
  const title = document.createElement('span');
  const text = document.createElement('bdi');
  text.textContent = name;
  title.append(icon(symbol, 16), text);
  row.append(title);
  return row;
}

const confirmDialog = byId('confirm');
byId('cancel').onclick = () => confirmDialog.close('cancel');
byId('accept').onclick = () => confirmDialog.close('accept');
// The press that opened this question can still be held. Never let it answer.
confirmDialog.addEventListener('keydown', event => {
  if (event.repeat && (event.key === 'Enter' || event.key === 'Escape')) event.preventDefault();
});

function confirmChange(title, body, action) {
  byId('confirm-title').textContent = title;
  byId('confirm-body').textContent = body;
  byId('accept').textContent = action;
  // Escape keeps the previous return value unless it is reset explicitly.
  confirmDialog.returnValue = '';
  return new Promise(resolve => {
    confirmDialog.addEventListener('close', () => resolve(confirmDialog.returnValue === 'accept'), {once: true});
    confirmDialog.showModal();
  });
}

function renderPreferences(prefs) {
  applyTheme(prefs);
  for (const field of preferences) {
    field.checked = field.type === 'radio' ? prefs[field.name] === field.value : prefs[field.name];
  }
  byId('access').hidden = !prefs.showDownloads;
  renderSites(prefs.offSites);
}

async function changePreference({target}) {
  const {name, checked, type, value} = target;
  if (name === 'rememberClips' && !checked) {
    target.checked = true;
    if (!await confirmChange('Turn off manual saving?', 'Sleight will delete the temporary files you saved manually. Automatic copies and your system clipboard stay unchanged.', 'Turn off and clear')) return;
  }
  if (name === 'autoClips') await setAutoClips(checked);
  else await setPrefs({[name]: type === 'radio' ? value : checked});
  if (name === 'rememberClips' || name === 'autoClips') await refreshStored('history');
  notify('Settings saved');
}

// Parse with the same URL implementation that supplies the hostname to the page script.
function hostname(value) {
  const raw = value.trim();
  if (!raw || /[\s\\*]/.test(raw)) return '';
  try {
    const url = new URL(raw.includes('://') ? raw : 'https://' + raw);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return '';
    if (/^\[[\da-f:]+\]$/i.test(url.hostname)) return url.hostname;
    const labels = url.hostname.replace(/\.$/, '').split('.');
    if (url.hostname.length > 254 || labels.some(label => !/^[\w-]{1,63}$/.test(label))) return '';
    return url.hostname;
  } catch { return ''; }
}

function renderSites(hosts) {
  byId('sites-empty').hidden = hosts.length > 0;
  byId('site-list').replaceChildren(...hosts.map(host => {
    const row = newRow(host, 'globe');
    row.append(actionButton('Turn on', host, async () => {
      await setSite(host, false);
      notify('Sleight is on for ' + host);
      byId('host').focus();
    }));
    return row;
  }));
}

byId('site-form').addEventListener('submit', async event => {
  event.preventDefault();
  const input = byId('host');
  const host = hostname(input.value);
  if (!host) {
    input.setCustomValidity('Enter a hostname such as example.com or an HTTP or HTTPS address.');
    input.reportValidity();
    return;
  }
  try {
    await setSite(host, true);
    input.value = '';
    notify('Sleight is off for ' + host);
  } catch (error) { report(error); }
});
byId('host').addEventListener('input', event => event.target.setCustomValidity(''));

async function refreshFolders() {
  const folders = await listFolders();
  byId('folder-add').disabled = folders.length >= 4;
  byId('folder-list').replaceChildren(...folders.map(({name, id, granted}) => {
    const row = newRow(name, 'folder');
    if (!granted) {
      row.append(actionButton('Reconnect', name, async () => {
        await reconnectFolder(id);
        await refreshFolders();
        notify('Folder reconnected');
      }));
    }
    row.append(actionButton('Disconnect', name, async () => {
      await removeFolder(id);
      await refreshFolders();
      notify('Folder disconnected. Files were left in place.');
      byId('folder-add').focus();
    }));
    return row;
  }));
}

const confirmations = {
  history: ['Clear clipboard history?', 'Delete temporary copies in Sleight. This leaves your system clipboard unchanged.', 'Clear history'],
  pinned: ['Remove all pins?', 'This permanently deletes every pinned copy in Sleight, even if you no longer have the original. Files outside Sleight stay unchanged.', 'Remove all'],
  previews: ['Clear cached previews?', 'Delete saved thumbnails. When caching is on, Sleight rebuilds them as you browse.', 'Clear previews'],
};

async function refreshStored(source) {
  const countLabel = byId(source + '-count');
  const button = document.querySelector('[data-clear="' + source + '"]');
  try {
    if (source === 'previews') {
      const count = await countPreviews();
      countLabel.textContent = String(count);
      button.disabled = !count;
    } else {
      const items = await listSaved(source);
      const size = items.reduce((sum, item) => sum + item.size, 0);
      countLabel.textContent = items.length ? items.length + ' · ' + formatSize(size) : '0';
      button.disabled = !items.length;
    }
  } catch {
    countLabel.textContent = 'Unavailable';
    button.disabled = true;
  }
}

async function refreshAccess() {
  const allowed = await chrome.extension.isAllowedFileSchemeAccess().catch(() => null);
  const status = byId('access-status');
  status.textContent = allowed === null ? 'Unknown' : allowed ? 'On' : 'Off';
  status.classList.toggle('on', !!allowed);
  byId('access-tip').textContent = allowed
    ? 'Sleight can preview and attach recent downloads.'
    : 'Enable “Allow access to file URLs” for Sleight to preview and attach downloads. Browse PC works without it.';
}

async function refreshShortcut() {
  const command = (await chrome.commands.getAll()).find(entry => entry.name === 'capture-area');
  if (!command?.shortcut) {
    byId('capture-key').textContent = 'Assign a shortcut in your browser.';
    return;
  }
  const key = document.createElement('kbd');
  key.textContent = command.shortcut;
  byId('capture-key').replaceChildren(key);
}

function refresh() {
  refreshAccess().catch(report);
  refreshShortcut().catch(report);
  if (!privateWindow) {
    refreshFolders().catch(report);
    for (const source of Object.keys(confirmations)) refreshStored(source);
  }
}

function bindNavigation() {
  const links = [...document.querySelectorAll('nav a')].filter(link => !link.hidden);
  let current = links[0];
  function setActiveSection() {
    const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
    const top = link => byId(link.hash.slice(1)).getBoundingClientRect().top;
    const active = atEnd ? links.at(-1) : links.findLast(link => top(link) <= 78) ?? links[0];
    if (active === current) return;
    current.removeAttribute('aria-current');
    active.setAttribute('aria-current', 'location');
    current = active;
  }
  setActiveSection();
  window.addEventListener('scroll', setActiveSection, {passive: true});
}

async function init() {
  icons();
  byId('version').textContent = 'Sleight ' + chrome.runtime.getManifest().version;
  if (/Mac/.test(navigator.platform)) {
    for (const id of ['mod-key', 'attach-key']) byId(id).textContent = '⌘';
  }
  if (privateWindow) {
    byId('private-note').hidden = false;
    document.querySelectorAll('.regular-only, nav a[href="#storage"]').forEach(node => { node.hidden = true; });
  }
  if (!window.showDirectoryPicker) {
    byId('folder-add').hidden = true;
    byId('folder-tip').textContent = 'This browser cannot connect folders. Use Browse PC to pick a file.';
  }
  renderPreferences(await getPrefs());
  watchPrefs(renderPreferences);
  for (const field of preferences) {
    field.addEventListener('change', event => changePreference(event).catch(error => {
      report(error);
      getPrefs().then(renderPreferences).catch(report);
    }));
  }
  onClick(byId('access-open'), openFileAccess);
  onClick(byId('shortcut-open'), () => chrome.tabs.create({
    url: /Edg\//.test(navigator.userAgent) ? 'edge://extensions/shortcuts' : 'chrome://extensions/shortcuts',
  }));
  onClick(byId('folder-add'), async () => {
    const folder = await addFolder();
    if (!folder) return;
    await refreshFolders();
    notify(folder.granted ? 'Folder connected' : 'Choose Reconnect to grant access.');
  });
  for (const button of document.querySelectorAll('[data-clear]')) {
    const source = button.dataset.clear;
    onClick(button, async () => {
      if (!await confirmChange(...confirmations[source])) return;
      if (source === 'previews') await clearPreviews();
      else await clearSaved(source);
      if (source === 'pinned') await forgetAllPins();
      await refreshStored(source);
      // The button is disabled now and would drop keyboard focus.
      if (button.disabled) byId('storage-title').focus({preventScroll: true});
      notify(source === 'pinned' ? 'Pins removed' : source === 'history' ? 'Clipboard history cleared' : 'Previews cleared');
    });
  }
  refresh();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  bindNavigation();
  document.documentElement.dataset.ready = 'true';
}
init().catch(report);
