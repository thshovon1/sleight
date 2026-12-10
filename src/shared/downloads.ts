// Recent downloads, as Chrome's own download list knows them.
//
// Sleight never scans folders: it asks chrome.downloads for finished
// downloads, newest first, and reads a file's bytes only when the user picks
// it (or to draw a preview), through its file:// URL.

import { acceptsFile, type AcceptRule } from './accept.ts';
import { extensionOf, isPartialDownload, mimeFromName } from './names.ts';

export interface DownloadEntry {
  /** chrome.downloads id. */
  readonly id: number;
  /** Absolute path on disk, as Chrome reports it. */
  readonly path: string;
  readonly name: string;
  /** Best MIME type: from the extension when known, else what the server sent. */
  readonly type: string;
  readonly size: number;
  /** When the download finished (ms since epoch). */
  readonly time: number;
  /** Downloaded in an incognito window: nothing about it is kept. */
  readonly incognito: boolean;
}

export class MissingFileError extends Error {
  readonly fileName: string;
  constructor(fileName: string) {
    super(`${fileName} was moved or deleted`);
    this.name = 'MissingFileError';
    this.fileName = fileName;
  }
}

export class TooLargeError extends Error {
  readonly fileName: string;
  constructor(fileName: string) {
    super(`${fileName} is too large to attach from Sleight`);
    this.name = 'TooLargeError';
    this.fileName = fileName;
  }
}

/** Files above this are left to the system dialog, which can hand them over without reading them into memory. */
export const MAX_ATTACH_BYTES = 1024 * 1024 * 1024;

/** How many finished downloads Sleight looks through, newest first. */
export const SEARCH_LIMIT = 400;

/** The last part of a Windows or POSIX path. */
export function baseNameOfPath(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] ?? path;
}

const encodeSegment = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/**
 * file:// URL for an absolute path from chrome.downloads.
 *   C:\Users\Ana\Downloads\a b#1.png → file:///C:/Users/Ana/Downloads/a%20b%231.png
 *   \\server\share\x.png              → file://server/share/x.png
 *   /home/ana/Downloads/x.png         → file:///home/ana/Downloads/x.png
 */
export function fileUrlFromPath(path: string): string | null {
  if (/^[A-Za-z]:[\\/]/.test(path)) {
    const [drive, ...rest] = path.split(/[\\/]+/);
    return `file:///${drive!.toUpperCase()}/${rest.map(encodeSegment).join('/')}`;
  }
  if (/^\\\\[^\\]+\\/.test(path)) {
    const [host, ...rest] = path.slice(2).split(/\\+/);
    return `file://${encodeSegment(host!)}/${rest.map(encodeSegment).join('/')}`;
  }
  if (path.startsWith('/')) {
    return `file://${path.split('/').map(encodeSegment).join('/')}`;
  }
  return null;
}

/** Chrome's download item → a Sleight entry, or null if it is not a usable file. */
export function toEntry(item: chrome.downloads.DownloadItem): DownloadEntry | null {
  if (item.state !== 'complete' || item.exists === false || !item.filename) return null;
  const name = baseNameOfPath(item.filename);
  if (!name || isPartialDownload(name)) return null;
  const sent = (item.mime ?? '').toLowerCase();
  const type = mimeFromName(name) || (sent && sent !== 'application/octet-stream' ? sent : '');
  const time = Date.parse(item.endTime ?? item.startTime) || 0;
  const size = item.fileSize > 0 ? item.fileSize : Math.max(0, item.totalBytes, item.bytesReceived);
  return { id: item.id, path: item.filename, name, type, size, time, incognito: item.incognito === true };
}

/** Newest first, one entry per file on disk, only what the field takes. */
export function pickEntries(items: readonly chrome.downloads.DownloadItem[], rule: AcceptRule): DownloadEntry[] {
  const seen = new Set<string>();
  const out: DownloadEntry[] = [];
  const entries = items.map(toEntry).filter((e): e is DownloadEntry => e !== null).sort((a, b) => b.time - a.time || b.id - a.id);
  for (const e of entries) {
    const key = e.path.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (acceptsFile(rule, e)) out.push(e);
  }
  return out;
}

/** Chrome's finished downloads, newest first (any type: pickEntries filters them for a field). */
export function recentDownloads(): Promise<chrome.downloads.DownloadItem[]> {
  return chrome.downloads.search({ state: 'complete', orderBy: ['-endTime'], limit: SEARCH_LIMIT });
}

export async function searchDownloads(rule: AcceptRule): Promise<DownloadEntry[]> {
  return pickEntries(await recentDownloads(), rule);
}

/** Read the file as it is on disk now. */
export async function readEntry(entry: DownloadEntry, signal?: AbortSignal): Promise<File> {
  if (entry.size > MAX_ATTACH_BYTES) throw new TooLargeError(entry.name);
  const url = fileUrlFromPath(entry.path);
  if (!url) throw new MissingFileError(entry.name);
  let blob: Blob;
  try {
    const res = await fetch(url, signal ? { signal } : {});
    if (!res.ok) throw new MissingFileError(entry.name);
    blob = await res.blob();
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new MissingFileError(entry.name);
  }
  if (blob.size > MAX_ATTACH_BYTES) throw new TooLargeError(entry.name);
  return new File([blob], entry.name, { type: entry.type || blob.type, lastModified: entry.time || Date.now() });
}

/** Whether the file is still on disk, without reading it. */
export async function entryExists(entry: DownloadEntry): Promise<boolean> {
  const url = fileUrlFromPath(entry.path);
  if (!url) return false;
  try {
    const res = await fetch(url);
    void res.body?.cancel().catch(() => undefined);
    return res.ok;
  } catch {
    return false;
  }
}

export type FileCategory = 'image' | 'video' | 'audio' | 'pdf' | 'archive' | 'doc' | 'sheet' | 'slides' | 'text' | 'other';

const CATEGORY_BY_EXT: Record<string, FileCategory> = {
  '.pdf': 'pdf',
  '.zip': 'archive', '.7z': 'archive', '.rar': 'archive', '.gz': 'archive', '.tar': 'archive', '.tgz': 'archive',
  '.doc': 'doc', '.docx': 'doc', '.odt': 'doc', '.rtf': 'doc', '.pages': 'doc', '.epub': 'doc',
  '.xls': 'sheet', '.xlsx': 'sheet', '.ods': 'sheet', '.csv': 'sheet', '.numbers': 'sheet',
  '.ppt': 'slides', '.pptx': 'slides', '.odp': 'slides', '.key': 'slides',
  '.txt': 'text', '.md': 'text', '.json': 'text', '.xml': 'text', '.html': 'text', '.htm': 'text', '.log': 'text',
};

export function categoryOf(entry: { name: string; type: string }): FileCategory {
  const byExt = CATEGORY_BY_EXT[extensionOf(entry.name)];
  if (byExt) return byExt;
  const t = entry.type;
  if (t.startsWith('image/')) return 'image';
  if (t.startsWith('video/')) return 'video';
  if (t.startsWith('audio/')) return 'audio';
  if (t.startsWith('text/')) return 'text';
  return 'other';
}

/** Short label for a file tile: "PDF", "MP4", "FILE". */
export function extLabel(name: string): string {
  const ext = extensionOf(name).slice(1).toUpperCase();
  return ext && ext.length <= 5 ? ext : 'FILE';
}
