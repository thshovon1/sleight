import { icons } from './shared/icons.js';
import { applyTheme, getPrefs, openFileAccess, setSite } from './shared/prefs.js';

const byId = id => document.getElementById(id);
const send = message => chrome.runtime.sendMessage(message);
const toggle = byId('site-toggle');
const status = byId('status');

function onPress(id, action, errorText) {
  const button = byId(id);
  button.addEventListener('click', async () => {
    if (button.getAttribute('aria-busy') === 'true') return;
    button.setAttribute('aria-busy', 'true');
    status.textContent = '';
    try {
      await action();
    } catch {
      status.textContent = errorText;
    } finally {
      button.removeAttribute('aria-busy');
    }
  });
}

function showSite(host, off) {
  byId('host').hidden = toggle.hidden = false;
  byId('host').textContent = byId('host').title = host;
  toggle.setAttribute('aria-checked', String(!off));
  byId('site-state').textContent = off ? 'Using the system file picker' : 'Sleight is on for this site';
  byId('hint').hidden = off;
}

function enableSite(tabId, state) {
  showSite(state.host, state.off);
  onPress('site-toggle', async () => {
    const turnOff = toggle.getAttribute('aria-checked') === 'true';
    await setSite(state.host, turnOff);
    showSite(state.host, turnOff);
  }, 'Couldn’t save the site preference. Please try again.');

  byId('capture').disabled = false;
  onPress('capture', async () => {
    const result = await send({ type: 'fp:capture-start', tabId });
    if (result?.ok) window.close();
    else status.textContent = result?.error || 'Capture is unavailable on this page.';
  }, 'Couldn’t start the capture. Reload this page and try again.');
}

function showSnapshot(capture) {
  if (!capture?.dataUrl?.startsWith('data:image/png;base64,')) return;
  byId('snapshot').hidden = false;
  byId('thumb').src = capture.dataUrl;
  byId('dimensions').textContent = capture.width + ' × ' + capture.height + ' · PNG';
  onPress('preview', async () => {
    const [{ readCapture }, { previewFile }] = await Promise.all([
      import('./sources/inputs.js'), import('./media/preview.js'),
    ]);
    const current = await readCapture();
    if (!current || current.createdAt !== capture.createdAt) {
      status.textContent = 'This capture changed. Reopen Sleight to refresh it.';
      return;
    }
    await previewFile(await current.load());
  }, 'Couldn’t preview this capture. Reopen Sleight and try again.');

  onPress('discard', async () => {
    const result = await send({ type: 'fp:discard-capture', createdAt: capture.createdAt });
    if (!result?.ok) throw new Error('discard');
    byId('snapshot').hidden = true;
    byId('thumb').removeAttribute('src');
    byId(byId('capture').disabled ? 'settings' : 'capture').focus();
  }, 'Couldn’t discard the capture. Reopen Sleight and try again.');
}

async function init() {
  icons();
  byId('version').textContent = 'v' + chrome.runtime.getManifest().version;
  onPress('settings', () => chrome.runtime.openOptionsPage(), 'Couldn’t open Sleight settings.');
  onPress('access-open', openFileAccess, 'Open your browser’s extension details for Sleight.');

  const [prefs, [tab]] = await Promise.all([
    getPrefs(), chrome.tabs.query({ active: true, currentWindow: true }),
  ]);
  applyTheme(prefs);
  if (!Number.isInteger(tab?.id)) throw new Error('No active tab');
  const state = await send({ type: 'fp:popup-state', tabId: tab.id });
  if (typeof state?.supported !== 'boolean') throw new Error('No popup state');
  if (state.supported && state.host) enableSite(tab.id, state);
  else byId('site-state').textContent = state.reason || 'Sleight is unavailable on this page.';

  byId('access').hidden = !prefs.showDownloads || state.fileAccess !== false;
  showSnapshot(state.capture);
}

init().catch(() => {
  byId('site-state').textContent = 'Couldn’t check this page. Reopen Sleight to try again.';
});
