import { icons } from './shared/icons.js';
import { applyTheme, getPrefs, openFileAccess, setSite } from './shared/prefs.js';
import { loadStyle } from './shared/styles.js';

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

function enableSite(state) {
  showSite(state.host, state.off);
  onPress('site-toggle', async () => {
    const turnOff = toggle.getAttribute('aria-checked') === 'true';
    await setSite(state.host, turnOff);
    showSite(state.host, turnOff);
  }, 'Couldn’t save the site preference. Please try again.');
}

function enableHistory(enabled) {
  const control = byId('history-toggle');
  const show = value => control.setAttribute('aria-checked', String(value));
  show(enabled);
  byId('history').hidden = false;
  onPress('history-toggle', async () => {
    const { setAutoClips } = await import('./sources/vault.js');
    const next = control.getAttribute('aria-checked') !== 'true';
    try {
      await setAutoClips(next);
      show(next);
    } catch (error) {
      // Disabling can succeed even if clearing the old session copies fails.
      show((await getPrefs()).autoClips);
      throw error;
    }
  }, 'Couldn’t update clipboard history. Check Sleight settings.');
}

function showSnapshot(capture) {
  if (!capture?.dataUrl?.startsWith('data:image/png;base64,')) return;
  byId('snapshot').hidden = false;
  byId('thumb').src = capture.dataUrl;
  byId('dimensions').textContent = capture.width + ' × ' + capture.height + ' · PNG';
  onPress('preview', async () => {
    const [{ readCapture }, { previewFile }] = await Promise.all([
      import('./sources/inputs.js'), import('./media/preview.js'),
      loadStyle(new URL('./media/preview.css', import.meta.url).href),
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
    (toggle.hidden ? byId('settings') : toggle).focus();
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
  if (!chrome.extension.inIncognitoContext) enableHistory(prefs.autoClips);
  if (!Number.isInteger(tab?.id)) throw new Error('No active tab');
  const state = await send({ type: 'fp:popup-state', tabId: tab.id });
  if (typeof state?.supported !== 'boolean') throw new Error('No popup state');
  if (state.supported && state.host) enableSite(state);
  else byId('site-state').textContent = state.reason || 'Sleight is unavailable on this page.';

  byId('access').hidden = !prefs.showDownloads || state.fileAccess !== false;
  showSnapshot(state.capture);
}

init().catch(() => {
  byId('site-state').textContent = 'Couldn’t check this page. Reopen Sleight to try again.';
});
