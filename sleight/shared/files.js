// Extensions take precedence over generic or inaccurate download response headers.
// This is picker metadata only. A decoder must still validate any input it opens.
const types = new Map();
for (const [mime, suffixes] of Object.entries({
  'image/jpeg': 'jpg jpeg jfif pjpeg pjp',
  'image/png': 'png',
  'image/apng': 'apng',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/avif': 'avif',
  'image/svg+xml': 'svg svgz',
  'image/x-icon': 'ico',
  'image/tiff': 'tiff tif',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'application/pdf': 'pdf',
  'application/msword': 'doc dot',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.ms-powerpoint': 'ppt pps',
  'application/vnd.oasis.opendocument.text': 'odt',
  'application/vnd.oasis.opendocument.spreadsheet': 'ods',
  'application/vnd.oasis.opendocument.presentation': 'odp',
  'application/rtf': 'rtf',
  'application/epub+zip': 'epub',
  'text/plain': 'txt log',
  'text/csv': 'csv',
  'text/tab-separated-values': 'tsv',
  'text/markdown': 'md markdown',
  'text/html': 'html htm',
  'text/css': 'css',
  'text/javascript': 'js mjs cjs',
  'application/xml': 'xml',
  'application/json': 'json',
  'application/zip': 'zip',
  'application/gzip': 'gz tgz',
  'application/vnd.rar': 'rar',
  'application/x-7z-compressed': '7z',
  'application/x-tar': 'tar',
  'application/x-bzip2': 'bz2',
  'application/x-xz': 'xz',
  'video/mp4': 'mp4 m4v',
  'video/webm': 'webm',
  'video/quicktime': 'mov qt',
  'video/x-msvideo': 'avi',
  'video/x-ms-wmv': 'wmv',
  'video/x-matroska': 'mkv',
  'video/mpeg': 'mpg mpeg',
  'video/3gpp': '3gp',
  'video/ogg': 'ogv',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/ogg': 'ogg oga opus',
  'audio/flac': 'flac',
  'audio/wav': 'wav',
  'audio/webm': 'weba',
})) {
  for (const suffix of suffixes.split(' ')) types.set(suffix, mime);
}

const aliases = new Map(Object.entries({
  'image/jpg': 'image/jpeg',
  'image/pjpeg': 'image/jpeg',
  'image/x-png': 'image/png',
  'image/svg': 'image/svg+xml',
  'image/ico': 'image/x-icon',
  'image/vnd.microsoft.icon': 'image/x-icon',
  'image/x-ms-bmp': 'image/bmp',
  'image/x-bmp': 'image/bmp',
  'application/x-pdf': 'application/pdf',
  'application/x-zip-compressed': 'application/zip',
  'application/x-rar-compressed': 'application/vnd.rar',
  'application/x-gzip': 'application/gzip',
  'audio/mp3': 'audio/mpeg',
  'audio/x-wav': 'audio/wav',
  'audio/x-m4a': 'audio/mp4',
  'video/x-m4v': 'video/mp4',
}));

function normalize(value) {
  const token = (value || '').split(';', 1)[0].trim().toLowerCase();
  return aliases.get(token) || token;
}

function extension(name) {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export function fileType(name, hint = '') {
  const known = types.get(extension(name || ''));
  if (known) return known;
  const mime = normalize(hint);
  return mime !== 'application/octet-stream' && /^[\w.+-]+\/[\w.+-]+$/.test(mime) ? mime : '';
}

export function category(file) {
  const mime = fileType(file.name, file.type);
  const family = mime.split('/', 1)[0];
  if (family === 'image' || family === 'video' || family === 'audio' || family === 'text') return family;
  if (mime === 'application/pdf') return 'pdf';
  if (/^application\/(?:json|xml|javascript|yaml)$/.test(mime)) return 'text';
  if (/^application\/(?:zip|gzip|vnd\.rar|x-(?:7z-compressed|tar|bzip2|xz))$/.test(mime)) return 'archive';
  if (/^application\/(?:msword|rtf|epub\+zip|vnd\.(?:ms-|openxmlformats-|oasis\.))/.test(mime)) return 'document';
  return 'other';
}

export function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let index = 0;
  while (bytes >= 1024 && index < units.length - 1) {
    bytes /= 1024;
    index++;
  }
  const value = index && bytes < 100 ? Number(bytes.toFixed(1)) : Math.round(bytes);
  return `${value} ${units[index]}`;
}

function tokens(accept) {
  return (accept || '').split(',').map(normalize).filter(Boolean);
}

export function accepts(acceptString, file) {
  const rules = tokens(acceptString);
  if (!rules.length) return true;
  const name = (file.name || '').toLowerCase();
  const mime = fileType(name, file.type);
  return rules.some(rule => {
    if (rule === '*' || rule === '*/*') return true;
    // A literal extension restriction is distinct from a MIME alias.
    if (rule.startsWith('.')) return name.endsWith(rule);
    if (rule.endsWith('/*')) return mime.startsWith(rule.slice(0, -1));
    return rule === mime;
  });
}

// Preserve a site's explicit .jpeg spelling even when it also allows image/jpeg.
export function imageOutput(acceptString) {
  const rules = tokens(acceptString);
  const jpeg = rules.find(rule => rule === '.jpg' || rule === '.jpeg') || '.jpg';
  for (const ext of ['.png', jpeg, '.webp']) {
    const name = 'image' + ext;
    if (accepts(acceptString, { name })) return { type: fileType(name), ext };
  }
  return null;
}

const raster = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/bmp', 'image/avif']);

export function canEdit(file) {
  const hint = normalize(file.type);
  const type = fileType(file.name, hint);
  return raster.has(type) && (!hint || hint === 'application/octet-stream' || hint === type);
}

// Fold Latin accents while preserving combining marks in scripts such as Bangla.
function fold(value) {
  return value.toLowerCase().normalize('NFKD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1');
}

function localDay(date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}

function dateWords(time, today) {
  if (!(time > 0)) return '';
  const day = localDay(new Date(time));
  if (!Number.isFinite(day)) return '';
  const iso = new Date(day).toISOString().slice(0, 10);
  const relative = day === today ? 'today' : today - day === 86400000 ? 'yesterday' : '';
  return iso + ' ' + relative;
}

// Prefer whole and partial matches, then allow short gaps in filename initials.
function rank(term, name, metadata) {
  if (name === term) return 100;
  if (name.startsWith(term)) return 60;
  if (name.includes(term)) return 40;
  if (metadata.includes(term)) return 25;
  if (term.length < 3 || term.length > name.length) return 0;
  let cursor = 0;
  let gaps = 0;
  for (const letter of term) {
    const at = name.indexOf(letter, cursor);
    if (at < 0) return 0;
    if (cursor) gaps += at - cursor;
    cursor = at + letter.length;
  }
  return Math.max(1, 20 - gaps);
}

export function filterItems(items, { query = '', kind = 'all' } = {}) {
  const terms = fold(query).trim().split(/\s+/).filter(Boolean);
  const today = localDay(new Date());
  const results = [];
  for (const item of items) {
    const group = category(item);
    if (kind !== 'all' && group !== kind) continue;
    let score = 0;
    if (terms.length) {
      const name = fold(item.name);
      const metadata = [group, fileType(name, item.type), dateWords(item.time, today)].join(' ');
      for (const term of terms) {
        const points = rank(term, name, metadata);
        if (!points) { score = 0; break; }
        score += points;
      }
      if (!score) continue;
    }
    results.push({ item, score });
  }
  results.sort((a, b) => b.score - a.score || (b.item.time || 0) - (a.item.time || 0));
  return results.map(result => result.item);
}
