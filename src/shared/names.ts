// File-name helpers shared by the chooser, popup and service worker.
import { IMAGE_EXTENSIONS } from './accept.ts';

const IMAGE_EXT = new Set<string>(IMAGE_EXTENSIONS);

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot).toLowerCase() : '';
}

export function isImageName(name: string): boolean {
  return IMAGE_EXT.has(extensionOf(name));
}

/** Browser and OS temporary names for downloads that have not finished. */
export function isPartialDownload(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    /\.(crdownload|part|partial|download|opdownload|tmp)$/.test(lower) ||
    lower.startsWith('unconfirmed ') ||
    lower.startsWith('.') ||
    lower.startsWith('~$')
  );
}

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png', '.apng': 'image/apng', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.jfif': 'image/jpeg', '.pjpeg': 'image/jpeg', '.pjp': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.heic': 'image/heic', '.heif': 'image/heif', '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.pdf': 'application/pdf', '.txt': 'text/plain', '.md': 'text/markdown', '.csv': 'text/csv',
  '.json': 'application/json', '.xml': 'application/xml', '.html': 'text/html', '.htm': 'text/html',
  '.rtf': 'application/rtf', '.zip': 'application/zip', '.7z': 'application/x-7z-compressed',
  '.rar': 'application/vnd.rar', '.gz': 'application/gzip', '.tar': 'application/x-tar',
  '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.odt': 'application/vnd.oasis.opendocument.text', '.ods': 'application/vnd.oasis.opendocument.spreadsheet',
  '.odp': 'application/vnd.oasis.opendocument.presentation', '.epub': 'application/epub+zip',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.flac': 'audio/flac', '.aac': 'audio/aac',
};

export function mimeFromName(name: string): string {
  return MIME_BY_EXT[extensionOf(name)] ?? '';
}

/** Formats whose pixels Chrome can decode for previews and crops. */
export function isDecodable(name: string, type: string): boolean {
  const ext = extensionOf(name);
  if (['.heic', '.heif', '.tif', '.tiff'].includes(ext)) return false;
  if (type === 'image/heic' || type === 'image/heif' || type === 'image/tiff') return false;
  return true;
}

/** Formats that can carry transparency. */
export function mayHaveAlpha(name: string, type: string): boolean {
  const ext = extensionOf(name);
  return ['.png', '.apng', '.gif', '.webp', '.avif', '.svg', '.ico', '.bmp'].includes(ext) ||
    ['image/png', 'image/gif', 'image/webp', 'image/avif', 'image/svg+xml'].includes(type);
}

const pad = (n: number) => String(n).padStart(2, '0');

export function stamp(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export function clipboardFileName(date: Date, ext = '.png'): string {
  return `Screenshot ${stamp(date)}${ext}`;
}

export function captureFileName(date: Date): string {
  return `Capture ${stamp(date)}.png`;
}

export function baseName(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

/** "holiday.jpg" → "holiday (crop).png" */
export function cropFileName(original: string, ext = '.png'): string {
  const base = baseName(original).replace(/ \(crop\)$/, '');
  return `${base} (crop)${ext}`;
}

/** The same name with another extension: "Screenshot 1.png" → "Screenshot 1.jpg". */
export function withExtension(name: string, ext: string): string {
  return `${baseName(name)}${ext}`;
}
