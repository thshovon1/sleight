// Generated from shared/files.js by tools/match.mjs
(() => {
  function createMatcher() {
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
    
    function fileType(name, hint = '') {
      const known = types.get(extension(name || ''));
      if (known) return known;
      const mime = normalize(hint);
      return mime !== 'application/octet-stream' && /^[\w.+-]+\/[\w.+-]+$/.test(mime) ? mime : '';
    }
    
    function tokens(accept) {
      return (accept || '').split(',').map(normalize).filter(Boolean);
    }
    
    function accepts(acceptString, file) {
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
    return accepts;
  }
  let matcher;
  globalThis.__sleightAccepts = (rules, file) => (matcher ??= createMatcher())(rules, file);
})();
