import { fitTarget } from './studio-model.js';
import { checkDimensions } from './prepare-model.js';
import { IMAGE_BYTES } from './formats.js';

function draw(surface, image, width, height, white = false) {
  surface.width = width;
  surface.height = height;
  const ctx = surface.getContext('2d');
  if (!ctx) throw new Error('Try a smaller image.');
  if (white) {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
  }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, width, height);
}

function fit({width, height}, edge) {
  const ratio = edge ? Math.min(1, edge / Math.max(width, height)) : 1;
  return { w: Math.max(1, Math.round(width * ratio)), h: Math.max(1, Math.round(height * ratio)) };
}

async function thumbnail(image) {
  const {w, h} = fit(image, 320);
  const surface = new OffscreenCanvas(1, 1);
  try {
    draw(surface, image, w, h);
    return await surface.convertToBlob({ type: 'image/png' });
  } finally { surface.width = 0; }
}

// The worker processes exactly one image at a time. Never send full-sized
// decoded images back to the UI. Compare against the actual exported bytes.
export async function transform({file, edge, limit, type, force}) {
  if (file.size > IMAGE_BYTES) throw new Error('The image exceeds 40 MB.');
  const source = await createImageBitmap(file, {imageOrientation:'from-image'});
  const {width, height} = source;
  let surface, before, result;
  try {
    checkDimensions(width, height);
    const {w, h} = fit(source, edge);
    if (!force && w === width && h === height && (!limit || file.size <= limit)) return {};
    before = await thumbnail(source);
    surface = new OffscreenCanvas(1, 1);
    let drawn = false;
    async function encode(w, h, quality) {
      if (!drawn || surface.width !== w || surface.height !== h) {
        draw(surface, source, w, h, type === 'image/jpeg');
        drawn = true;
      }
      const blob = await surface.convertToBlob({ type, quality });
      if (blob.type !== type || !blob.size) throw new Error('Try another output format.');
      return blob;
    }
    result = await fitTarget({w, h, type, quality: 0.92, limit}, encode);
  } finally {
    source.close();
    if (surface) surface.width = 0;
  }
  const decoded = await createImageBitmap(result.blob);
  try {
    return {...result, before, after: await thumbnail(decoded), width, height};
  } finally { decoded.close(); }
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = async ({data}) => {
    try { self.postMessage(await transform(data)); }
    catch (error) { self.postMessage({error: error.message || 'Unable to prepare this image.'}); }
  };
}
