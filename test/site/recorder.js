// Records what the page actually receives from file inputs, for the tests.
window.__seq = [];
window.__files = {};
window.__pending = [];
async function describeFile(file) {
  const buf = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  const sha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { name: file.name, type: file.type, size: file.size, sha256 };
}
window.__watch = function watch(input) {
  if (input.__watched) return;
  input.__watched = true;
  input.addEventListener('click', () => window.__seq.push(`${input.id}:click`));
  input.addEventListener('input', () => window.__seq.push(`${input.id}:input`));
  input.addEventListener('change', () => {
    window.__seq.push(`${input.id}:change`);
    const files = [...input.files];
    const p = Promise.all(files.map(describeFile)).then((d) => { window.__files[input.id] = d; render(input, d); });
    window.__pending.push(p);
  });
  input.addEventListener('cancel', () => window.__seq.push(`${input.id}:cancel`));
};
function render(input, d) {
  const out = document.getElementById(`${input.id}-out`);
  if (out) out.textContent = d.map((f) => `${f.name} (${f.type || 'no type'}, ${f.size} bytes)`).join('\n') || 'No file';
}
window.__settled = async () => { await Promise.all(window.__pending); return { seq: window.__seq, files: window.__files }; };
// Pixel probe for the current file of an input: returns [r,g,b,a] at each point, plus dimensions.
window.__pixels = async (id, points, index = 0) => {
  const input = document.getElementById(id);
  const file = input.files[index];
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = c.getContext('2d');
  ctx.drawImage(bmp, 0, 0);
  const px = points.map(([x, y]) => [...ctx.getImageData(x < 0 ? bmp.width + x : x, y < 0 ? bmp.height + y : y, 1, 1).data]);
  return { width: bmp.width, height: bmp.height, px };
};
document.querySelectorAll('input[type=file]').forEach(window.__watch);
