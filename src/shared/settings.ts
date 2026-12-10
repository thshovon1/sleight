// The per-site off switch, kept in chrome.storage.local (extension pages only).
import { OFF_SITES_KEY } from './messages.ts';
import { normalizeHosts, withHost } from './sites.ts';

export async function getOffSites(): Promise<string[]> {
  const got = await chrome.storage.local.get(OFF_SITES_KEY);
  return normalizeHosts(got[OFF_SITES_KEY]);
}

export async function setSiteOff(host: string, off: boolean): Promise<void> {
  await chrome.storage.local.set({ [OFF_SITES_KEY]: withHost(await getOffSites(), host, off) });
}

export function extensionSettingsUrl(): string {
  return `chrome://extensions/?id=${chrome.runtime.id}`;
}
