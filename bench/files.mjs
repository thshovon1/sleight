// Valid synthetic files, built from nothing but Node.
import { crc32, deflateSync } from 'node:zlib';

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const result = Buffer.alloc(body.length + 8);
  result.writeUInt32BE(data.length, 0);
  body.copy(result, 4);
  result.writeUInt32BE(crc32(body), body.length + 4);
  return result;
}

// A valid RGB image. Grain sets how poorly it compresses, so its byte count and
// its decode cost resemble a photo or a screenshot rather than a flat test card.
export function png(width, height, seed, grain = 24) {
  const rows = Buffer.alloc((width * 3 + 1) * height);
  let state = (seed * 2654435761) >>> 0;
  let at = 0;
  for (let y = 0; y < height; y++) {
    rows[at++] = 0;
    for (let x = 0; x < width; x++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const noise = grain && (state >>> 24) % grain;
      rows[at++] = (x * 200 / width + seed * 37 + noise) & 255;
      rows[at++] = (y * 200 / height + seed * 91 + noise) & 255;
      rows[at++] = ((x + y) * 90 / (width + height) + seed * 53 + noise) & 255;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 1 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Letter pages with a heading, body lines and a rule. Offsets are computed, so
// a strict reader opens the file without rebuilding its cross-reference table.
export function pdf(pages, title) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count ' + pages + ' /Kids [' +
      Array.from({ length: pages }, (_, i) => (4 + i * 2) + ' 0 R').join(' ') + '] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (let page = 0; page < pages; page++) {
    const lines = Array.from({ length: 34 }, (_, i) =>
      '(' + title + ' page ' + (page + 1) + ' line ' + (i + 1) + ' synthetic text for preview checks) Tj T*');
    const stream = '0.2 0.35 0.8 rg 54 700 504 3 re f 0 g BT /F1 22 Tf 54 716 Td (' + title + ' ' + (page + 1) +
      ') Tj ET BT /F1 11 Tf 16 TL 54 670 Td ' + lines.join(' ') + ' ET';
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> ' +
      '/Contents ' + (5 + page * 2) + ' 0 R >>', '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream');
  }
  let body = '%PDF-1.4\n';
  const offsets = objects.map((object, i) => {
    const offset = body.length;
    body += (i + 1) + ' 0 obj\n' + object + '\nendobj\n';
    return offset;
  });
  const table = offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('');
  return Buffer.from(body + 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n' + table +
    'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + body.length + '\n%%EOF\n', 'latin1');
}

// A real encrypted document whose stored passwords match nothing.
export function lockedPdf() {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [] /Count 0 >>',
    '<< /Filter /Standard /V 1 /R 2 /Length 40 /P -4 /O <' + '41'.repeat(32) + '> /U <' + '42'.repeat(32) + '> >>'];
  let body = '%PDF-1.4\n';
  let table = 'xref\n0 4\n0000000000 65535 f \n';
  objects.forEach((object, i) => {
    table += String(body.length).padStart(10, '0') + ' 00000 n \n';
    body += (i + 1) + ' 0 obj\n' + object + '\nendobj\n';
  });
  const id = '<' + '43'.repeat(16) + '>';
  return Buffer.from(body + table + 'trailer\n<< /Size 4 /Root 1 0 R /ID [' + id + id + '] /Encrypt 3 0 R >>\nstartxref\n' +
    body.length + '\n%%EOF\n', 'latin1');
}

export function text(lines, title) {
  return Buffer.from(Array.from({ length: lines }, (_, i) => title + ' line ' + (i + 1) + '\n').join(''));
}
