// Toolbar popup: the per-site switch, area capture and the pending capture.
// Every action finishes right away (storage or a worker message), so nothing
// depends on the popup staying open after focus moves.

import type { PopupState, ToWorker } from '../shared/messages.ts';
import { hydrateIcons } from '../shared/dom.ts';
import { extensionSettingsUrl, setSiteOff } from '../shared/settings.ts';

declare const __FP_VERSION__: string;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

async function toWorker<T = unknown>(msg: ToWorker): Promise<T | undefined> {
  try { return (await chrome.runtime.sendMessage(msg)) as T; } catch { return undefined; }
}

/** Errors show in the popup; confirmations (the switch already shows them) are only read out. */
function setStatus(text: string, error = false) {
  const s = $('status');
  s.textContent = text;
  s.classList.toggle('error', error);
  s.classList.toggle('visually-hidden', !error);
}

async function main() {
  hydrateIcons();
  $('ver').textContent = `v${__FP_VERSION__}`;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const tabId = tab?.id;
  if (tabId === undefined) return;
  let state = (await toWorker<PopupState>({ type: 'fp:popup-state', tabId })) ?? { supported: false, off: false, fileAccess: true };

  function render() {
    $('host').textContent = state.host ?? '';
    const sw = $<HTMLButtonElement>('site-switch');
    $('site-row').hidden = !state.supported;
    $('site-reason').hidden = state.supported;
    $('site-reason').textContent = state.reason ?? 'Sleight can’t run on this page.';
    sw.setAttribute('aria-checked', String(!state.off));
    $('site-name').textContent = state.host ?? '';
    $('site-sub').textContent = state.off
      ? 'Off here. Uploads open your computer’s file dialog.'
      : 'Uploads on this site open Sleight.';
    $<HTMLButtonElement>('capture-btn').disabled = !state.supported;
    $('access').hidden = state.fileAccess;
    const cap = state.capture;
    $('cap').hidden = !cap;
    if (cap) {
      $<HTMLImageElement>('cap-img').src = cap.dataUrl;
      $('cap-dims').textContent = `${cap.width} × ${cap.height} · ready for your next upload`;
    }
  }

  $('site-switch').addEventListener('click', async () => {
    if (!state.host) return;
    const off = !state.off;
    await setSiteOff(state.host, off);
    state = { ...state, off };
    render();
    setStatus(off ? `Sleight is off for ${state.host}.` : `Sleight is on for ${state.host}.`);
  });
  $('capture-btn').addEventListener('click', async () => {
    const r = await toWorker<{ ok: boolean; error?: string }>({ type: 'fp:capture-start', tabId });
    if (r?.ok) window.close(); else setStatus(r?.error ?? 'Sleight can’t capture this page.', true);
  });
  $('cap-discard').addEventListener('click', async () => {
    await toWorker({ type: 'fp:discard-capture' });
    state = { ...state, capture: undefined };
    render();
  });
  $('access-open').addEventListener('click', () => {
    void chrome.tabs.create({ url: extensionSettingsUrl() });
    window.close();
  });
  $('settings').addEventListener('click', () => { void chrome.runtime.openOptionsPage(); window.close(); });

  render();
  document.documentElement.dataset['ready'] = 'true';
}

void main();
