// URL helpers for the per-site off switch.

/** The site key Sleight's off switch uses: the page's hostname, for web pages only. */
export function siteHost(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.hostname || null;
  } catch {
    return null;
  }
}

/** A clean list of hostnames from storage (anything else is dropped). */
export function normalizeHosts(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out = new Set<string>();
  for (const v of value) if (typeof v === 'string' && /^[a-z0-9.-]+$|^\[[0-9a-f:.]+\]$/i.test(v)) out.add(v.toLowerCase());
  return [...out].sort();
}

export function withHost(list: readonly string[], host: string, off: boolean): string[] {
  const set = new Set(list);
  if (off) set.add(host.toLowerCase()); else set.delete(host.toLowerCase());
  return [...set].sort();
}

const BROWSER_SCHEMES = new Set(['chrome:', 'chrome-extension:', 'chrome-untrusted:', 'chrome-search:', 'devtools:', 'edge:', 'opera:', 'view-source:']);

/** Why Sleight cannot run on a page, or null if it can. */
export function unsupportedReason(url: string | undefined): string | null {
  if (!url) return 'Sleight can’t run on this page.';
  let u: URL;
  try { u = new URL(url); } catch { return 'Sleight can’t run on this page.'; }
  if (u.protocol === 'file:') return 'Sleight works on websites, not on files opened from your computer.';
  if (BROWSER_SCHEMES.has(u.protocol)) return 'Sleight can’t run on browser pages.';
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return 'Sleight can’t run on this page.';
  if (u.hostname === 'chromewebstore.google.com' || (u.hostname === 'chrome.google.com' && u.pathname.startsWith('/webstore'))) {
    return 'Chrome doesn’t allow extensions on the Web Store.';
  }
  return null;
}
