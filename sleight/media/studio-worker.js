import { fitTarget } from './studio-model.js';
import { paint } from './studio-render.js';

let image, pending, busy = false;

function context(canvas) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Insufficient memory. Try a smaller image.');
  ctx.imageSmoothingQuality = 'high';
  return ctx;
}

async function open(file) {
  if (file.size > 40 * 1024 * 1024) throw new Error('Choose an image below 40 MB to edit.');
  image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const { width, height } = image;
  if (width * height > 24_000_000 || Math.max(width, height) > 16384) {
    image.close();
    throw new Error('Image too large. The editor supports up to 24 MP and 16,384 px per side.');
  }
  const scale = Math.min(1, 1280 / Math.max(width, height));
  const canvas = new OffscreenCanvas(
    Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))
  );
  context(canvas).drawImage(image, 0, 0, canvas.width, canvas.height);
  const preview = canvas.transferToImageBitmap();
  self.postMessage({ preview, width, height }, [preview]);
}

async function render({ scene, quality, limit, type }) {
  const { x, y, w, h } = scene.crop;
  // Cover sensitive pixels at source resolution before any interpolation.
  const master = new OffscreenCanvas(w, h);
  const ctx = context(master);
  if (type === 'image/jpeg') {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
  }
  ctx.translate(-x, -y);
  paint(ctx, image, scene);

  let surface = master;
  async function encode(width, height, q) {
    if (pending) throw new Error('Superseded');
    if (surface.width !== width || surface.height !== height) {
      if (surface !== master) surface.width = 0;
      surface = new OffscreenCanvas(width, height);
      context(surface).drawImage(master, 0, 0, width, height);
    }
    const blob = await surface.convertToBlob({ type, quality: q });
    if (!blob.size || blob.type !== type) throw new Error('Try another output format.');
    return blob;
  }
  try {
    return await fitTarget({ ...scene.output, type, quality, limit }, encode);
  } finally {
    surface.width = master.width = 0;
  }
}

// Serialize large allocations. Any number of new requests can replace
// the queued one while a canvas encode is finishing.
async function drain() {
  if (busy) return;
  busy = true;
  while (pending) {
    const request = pending;
    pending = null;
    const { id } = request;
    try {
      const result = await render(request);
      if (!pending) self.postMessage({ id, ...result });
    } catch (error) {
      if (!pending) self.postMessage({ id, error: error.message });
    }
  }
  busy = false;
}

self.onmessage = ({ data }) => {
  if (data.file) {
    open(data.file).catch(error => self.postMessage({
      error: error instanceof DOMException ? 'Unable to decode this image.' : error.message
    }));
    return;
  }
  pending = data;
  drain();
};
