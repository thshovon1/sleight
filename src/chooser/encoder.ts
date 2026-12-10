// Image worker for the panel: decodes, shrinks and encodes pictures off the
// panel's main thread, so scrolling and typing never wait for a big photo.
// (On a page's main thread Chrome also waits for an idle moment before it
// encodes a canvas, up to a second in an embedded frame; here it is at once.)

export interface EncodeRequest {
  op: 'encode';
  id: number;
  bitmap: ImageBitmap;
  type: string;
  x: number; y: number; w: number; h: number;
}

/** A small preview of a picture: at least `short` px on its shorter side (if the picture is that big), at most `long` on the longer. */
export interface ThumbRequest {
  op: 'thumb';
  id: number;
  blob: Blob;
  short: number;
  long: number;
  /** Check for transparent pixels (only worth it for formats that can have them). */
  alpha: boolean;
  /** Also return the preview encoded, for the preview cache. */
  keep: boolean;
}

export type WorkerRequest = EncodeRequest | ThumbRequest;

export type EncodeReply = { id: number; blob: Blob } | { id: number; error: string };
export interface ThumbResult {
  id: number;
  bitmap: ImageBitmap;
  /** The picture's own size, after EXIF rotation. */
  srcW: number;
  srcH: number;
  alpha: boolean;
  /** The preview as WebP, when asked to keep it. */
  blob?: Blob;
}
export type ThumbReply = ThumbResult | { id: number; error: string };

const post = (msg: EncodeReply | ThumbReply, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(msg, transfer);

async function encode(r: EncodeRequest) {
  const { id, bitmap, type, x, y, w, h } = r;
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2d context');
  if (type === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); } // JPEG has no transparency
  ctx.drawImage(bitmap, x, y, w, h, 0, 0, w, h);
  bitmap.close();
  const blob = await canvas.convertToBlob({ type, ...(type === 'image/png' ? {} : { quality: 0.92 }) });
  post({ id, blob });
}

async function thumb(r: ThumbRequest) {
  const full = await createImageBitmap(r.blob, { imageOrientation: 'from-image' });
  const srcW = full.width, srcH = full.height;
  let scale = Math.min(1, r.short / Math.min(srcW, srcH));
  if (Math.max(srcW, srcH) * scale > r.long) scale = r.long / Math.max(srcW, srcH);
  const w = Math.max(1, Math.round(srcW * scale));
  const h = Math.max(1, Math.round(srcH * scale));
  // Drawn out to new pixels, shrunk on the way. Not with createImageBitmap's
  // resize: for a picture with an EXIF rotation that comes out scrambled
  // (Chrome 123) or shows unrotated once passed on (Chrome 158).
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: r.alpha });
  if (!ctx) throw new Error('no 2d context');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(full, 0, 0, w, h);
  full.close();
  let alpha = false;
  if (r.alpha) {
    const data = ctx.getImageData(0, 0, w, h).data;
    for (let i = 3; i < data.length; i += 4) if (data[i]! < 250) { alpha = true; break; }
  }
  const blob = r.keep ? await canvas.convertToBlob({ type: 'image/webp', quality: 0.82 }) : undefined;
  const small = canvas.transferToImageBitmap();
  post({ id: r.id, bitmap: small, srcW, srcH, alpha, ...(blob ? { blob } : {}) }, [small]);
}

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const r = e.data;
  try {
    if (r.op === 'thumb') await thumb(r); else await encode(r);
  } catch (err) {
    post({ id: r.id, error: String(err) });
  }
};
