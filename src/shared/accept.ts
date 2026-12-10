// Accept-attribute parsing and field classification.
//
// Sleight opens for every file field except folder pickers and disabled
// fields. The accept attribute decides what the panel offers: the clipboard
// only when the field takes images, and only the downloads the field takes.

export type FieldKind = 'image' | 'generic' | 'mixed' | 'none';

export interface AcceptRule {
  readonly raw: string;
  readonly tokens: readonly string[];
  readonly kind: FieldKind;
}

export const IMAGE_EXTENSIONS = [
  '.png', '.apng', '.jpg', '.jpeg', '.jfif', '.pjpeg', '.pjp', '.gif', '.webp', '.avif',
  '.bmp', '.svg', '.ico', '.heic', '.heif', '.tif', '.tiff',
] as const;

const VIDEO_EXTENSIONS = new Set([
  '.mp4', '.m4v', '.mov', '.webm', '.mkv', '.avi', '.wmv', '.mpeg', '.mpg', '.3gp', '.ogv', '.qt',
]);

const IMAGE_EXT_SET = new Set<string>(IMAGE_EXTENSIONS);

type TokenClass = 'image' | 'video' | 'any' | 'other';

function classifyToken(token: string): TokenClass {
  if (token === '*/*' || token === '*') return 'any';
  if (token.startsWith('image/')) return 'image';
  if (token.startsWith('video/')) return 'video';
  if (token.startsWith('.')) {
    if (IMAGE_EXT_SET.has(token)) return 'image';
    if (VIDEO_EXTENSIONS.has(token)) return 'video';
  }
  return 'other';
}

export function parseAccept(raw: string | null | undefined): AcceptRule {
  const value = raw ?? '';
  const tokens = value
    .split(',')
    .map((t) => t.trim().toLowerCase().split(';')[0]!.trim())
    .filter((t) => t.length > 0);
  if (tokens.length === 0) return { raw: value, tokens, kind: 'generic' };
  const classes = tokens.map(classifyToken);
  if (classes.includes('any')) return { raw: value, tokens, kind: 'generic' };
  const hasImage = classes.includes('image');
  const hasOther = classes.includes('other');
  let kind: FieldKind;
  if (!hasImage) kind = 'none';
  else if (hasOther) kind = 'mixed';
  else kind = 'image';
  return { raw: value, tokens, kind };
}

const MIME_ALIASES: Record<string, readonly string[]> = {
  'image/jpeg': ['image/jpg', 'image/pjpeg'],
  'image/png': ['image/apng'],
  'image/svg+xml': ['image/svg'],
  'image/x-icon': ['image/vnd.microsoft.icon', 'image/ico'],
  'image/bmp': ['image/x-ms-bmp', 'image/x-bmp'],
};

function mimeMatches(token: string, type: string): boolean {
  if (token === type) return true;
  if (token.endsWith('/*')) return type.startsWith(token.slice(0, -1));
  const aliases = MIME_ALIASES[type];
  return aliases !== undefined && aliases.includes(token);
}

/** Whether a file with this name and MIME type satisfies the field's accept rule. */
export function acceptsFile(rule: AcceptRule, file: { name: string; type: string }): boolean {
  if (rule.kind === 'generic') return true;
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return rule.tokens.some((token) =>
    token.startsWith('.') ? name.endsWith(token) : type !== '' && mimeMatches(token, type),
  );
}

const LABELS: Record<string, string> = {
  'image/png': 'PNG', 'image/jpeg': 'JPEG', 'image/jpg': 'JPEG', 'image/gif': 'GIF',
  'image/webp': 'WebP', 'image/avif': 'AVIF', 'image/bmp': 'BMP', 'image/svg+xml': 'SVG',
  'image/heic': 'HEIC', 'image/heif': 'HEIF', 'image/tiff': 'TIFF', 'image/x-icon': 'ICO',
  'image/*': 'any image', 'video/*': 'any video', 'audio/*': 'any audio', 'text/*': 'text',
  'application/pdf': 'PDF', 'application/msword': 'DOC', 'text/plain': 'TXT', 'text/csv': 'CSV',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'DOCX',
  'application/vnd.ms-excel': 'XLS', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'XLSX',
  'application/vnd.ms-powerpoint': 'PPT', 'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'PPTX',
  'application/zip': 'ZIP', 'application/json': 'JSON', 'video/mp4': 'MP4', 'video/webm': 'WebM', 'video/quicktime': 'MOV',
  'audio/mpeg': 'MP3', 'audio/wav': 'WAV',
};

/** Short human description of what a field accepts, e.g. "PNG, JPEG, GIF". */
export function describeAccept(rule: AcceptRule): string {
  if (rule.kind === 'generic') return 'any file';
  const out: string[] = [];
  for (const token of rule.tokens) {
    let label = LABELS[token];
    if (!label) label = token.startsWith('.') ? token.slice(1).toUpperCase() : token;
    if (label === 'JPG' || label === 'JPEG' || label === 'JFIF') label = 'JPEG';
    if (label === 'WEBP') label = 'WebP';
    if (!out.includes(label)) out.push(label);
  }
  return out.join(', ');
}

/** Short format label for a file, e.g. "PNG". */
export function formatLabel(file: { name: string; type: string }): string {
  const fromType = LABELS[file.type.toLowerCase()];
  if (fromType) return fromType;
  const dot = file.name.lastIndexOf('.');
  return dot >= 0 ? file.name.slice(dot + 1).toUpperCase() : 'unknown format';
}

export interface FieldFacts {
  readonly type: string;
  readonly accept: string;
  readonly disabled: boolean;
  readonly directory: boolean;
}

export type Eligibility =
  | { readonly mode: 'open'; readonly rule: AcceptRule }
  | { readonly mode: 'never'; readonly reason: 'not-file' | 'disabled' | 'directory' };

/**
 * open  — show the Sleight panel instead of the system dialog.
 * never — leave the field alone: not a file field, disabled, or a folder picker
 *         (Sleight offers files, never whole folders).
 */
export function eligibility(field: FieldFacts): Eligibility {
  if (field.type.toLowerCase() !== 'file') return { mode: 'never', reason: 'not-file' };
  if (field.disabled) return { mode: 'never', reason: 'disabled' };
  if (field.directory) return { mode: 'never', reason: 'directory' };
  return { mode: 'open', rule: parseAccept(field.accept) };
}

const IMAGE_OUTPUTS = [
  { type: 'image/png', ext: '.png' },
  { type: 'image/jpeg', ext: '.jpg' },
  { type: 'image/webp', ext: '.webp' },
] as const;

export type ImageOutput = (typeof IMAGE_OUTPUTS)[number];

/**
 * The format Sleight should encode a picture it makes (clipboard pixels, a
 * crop, a captured area) in for this field: PNG when allowed, else JPEG, else
 * WebP. Null when the field takes none of them.
 */
export function imageOutputFor(rule: AcceptRule): ImageOutput | null {
  for (const out of IMAGE_OUTPUTS) {
    if (acceptsFile(rule, { name: `image${out.ext}`, type: out.type })) return out;
  }
  return null;
}

/** Whether the field takes pictures at all, so the clipboard is worth showing. */
export function acceptsImages(rule: AcceptRule): boolean {
  return rule.kind !== 'none';
}
