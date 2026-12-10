// Settings page: file access, kept previews, the sites where Sleight is off.
import { el, hydrateIcons, icon } from '../shared/dom.ts';
import { OFF_SITES_KEY } from '../shared/messages.ts';
import { clearPreviews, countPreviews } from '../shared/previews.ts';
import { extensionSettingsUrl, getOffSites, setSiteOff } from '../shared/settings.ts';

declare const __FP_VERSION__: string;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

function setStatus(text: string) {
  $('status').textContent = text;
}

async function renderAccess() {
  let allowed = false;
  try { allowed = await chrome.extension.isAllowedFileSchemeAccess(); } catch { allowed = false; }
  const pill = $('access-pill');
  pill.textContent = allowed ? 'On' : 'Off';
  pill.className = `pill ${allowed ? 'ok' : 'warn'}`;
  $('access-text').textContent = allowed
    ? 'Sleight can show and attach your recent downloads.'
    : 'Chrome is stopping Sleight from opening downloaded files, so recent downloads are hidden.';
  $('access-actions').hidden = allowed;
  $('access-hint').hidden = allowed;
}

async function renderPreviews() {
  const n = await countPreviews();
  $('previews-count').textContent = n === 0 ? 'No previews kept right now.' : n === 1 ? '1 preview kept.' : `${n} previews kept.`;
  $<HTMLButtonElement>('previews-clear').disabled = n === 0;
}

async function renderSites() {
  const sites = await getOffSites();
  $('sites-empty').hidden = sites.length > 0;
  $('sites').replaceChildren(...sites.map((host) => {
    const on = el('button', { class: 'btn', type: 'button', text: 'Turn on' });
    on.addEventListener('click', async () => {
      await setSiteOff(host, false);
      setStatus(`Sleight is on for ${host} again.`);
    });
    return el('li', {}, el('span', { class: 'site-ic' }, icon('globe')), el('span', { class: 'host', text: host }), on);
  }));
}

hydrateIcons();
$('access-open').addEventListener('click', () => void chrome.tabs.create({ url: extensionSettingsUrl() }));
$('shortcuts').addEventListener('click', () => void chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
$('previews-clear').addEventListener('click', async () => {
  await clearPreviews();
  await renderPreviews();
  setStatus('Previews cleared. Sleight makes new ones the next time it shows your downloads.');
});
chrome.storage.local.onChanged.addListener((changes) => { if (changes[OFF_SITES_KEY]) void renderSites(); });
// Coming back from Chrome's extension page after switching file access on.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { void renderAccess(); void renderPreviews(); }
});
$('version').textContent = `Sleight ${__FP_VERSION__}. Nothing you pick is sent anywhere; previews of your downloads stay on this computer.`;

void Promise.all([renderAccess(), renderSites(), renderPreviews()]).then(() => { document.documentElement.dataset['ready'] = 'true'; });
