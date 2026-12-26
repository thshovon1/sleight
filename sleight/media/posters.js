import { loadPdf } from './pdf-source.js';

// Only the encoded WebP survives the job. No PDF text, document, canvas or
// playable video is retained by the gallery, and posters never go to disk.

async function snapshot(surface, signal) {
  signal.throwIfAborted();
  const blob = await surface.convertToBlob({ type: 'image/webp', quality: 0.85 });
  signal.throwIfAborted();
  return blob;
}

export async function videoPoster(file, signal) {
  signal.throwIfAborted();
  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = video.playsInline = video.disableRemotePlayback = true;
  const url = URL.createObjectURL(file);
  let surface;
  try {
    await new Promise((resolve, reject) => {
      const cancelled = () => reject(signal.reason);
      signal.addEventListener('abort', cancelled, { once: true });
      const finish = error => {
        signal.removeEventListener('abort', cancelled);
        if (error) reject(error);
        else resolve();
      };
      video.onerror = () => finish(new Error('Video frame unavailable'));
      video.onloadedmetadata = () => {
        if (video.videoWidth * video.videoHeight > 16_000_000) finish(new Error('Video is too large'));
      };
      video.onloadeddata = () => finish();
      video.src = url;
    });
    signal.throwIfAborted();
    const { videoWidth: w, videoHeight: h } = video;
    if (!w || !h || w * h > 16_000_000 || Math.max(w, h) > 8192) return;
    const scale = Math.min(1, 360 / Math.max(w, h), 220 / Math.min(w, h));
    const size = n => Math.max(1, Math.round(n * scale));
    surface = new OffscreenCanvas(size(w), size(h));
    surface.getContext('2d').drawImage(video, 0, 0, surface.width, surface.height);
    return await snapshot(surface, signal);
  } finally {
    video.onerror = video.onloadedmetadata = video.onloadeddata = null;
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
    if (surface) surface.width = surface.height = 0;
  }
}

// The thumbnail queue grants a single PDF or video slot. Reuse a single
// dedicated PDF worker across consecutive documents, releasing it on idle.
export function createPdfPosters() {
  let worker, idle;
  function stop() {
    clearTimeout(idle);
    worker?.destroy();
    worker = null;
  }

  async function render(file, signal) {
    signal.throwIfAborted();
    const {pdf, loading} = await loadPdf(file, signal, engine => {
      clearTimeout(idle);
      return worker ??= new engine.PDFWorker({ verbosity: 0 });
    });
    if (signal.aborted) {
      stop();
      return loading.destroy().catch(() => {});
    }

    let page, task, canvas;
    async function draw() {
      const doc = await loading.promise;
      signal.throwIfAborted();
      page = await doc.getPage(1);
      signal.throwIfAborted();
      const { width, height } = page.getViewport({ scale: 1 });
      if (!(width > 0 && height > 0 && Number.isFinite(width + height))) return;
      const scale = Math.min(300 / width, 360 / height);
      if (!Number.isFinite(scale)) return;
      const viewport = page.getViewport({ scale });
      canvas = new OffscreenCanvas(Math.max(1, Math.ceil(viewport.width)), Math.max(1, Math.ceil(viewport.height)));
      task = page.render({ canvas, viewport, annotationMode: pdf.AnnotationMode.DISABLE });
      await task.promise;
      return snapshot(canvas, signal);
    }

    // An interrupted worker may never reply to getPage. Release the queue
    // immediately and tear down this worker before serving the next file.
    let rejectAbort;
    const cancelled = new Promise((_, reject) => { rejectAbort = () => reject(signal.reason); });
    signal.addEventListener('abort', rejectAbort, { once: true });
    try {
      return await Promise.race([draw(), cancelled]);
    } finally {
      signal.removeEventListener('abort', rejectAbort);
      if (signal.aborted) task?.cancel();
      page?.cleanup();
      if (canvas) canvas.width = canvas.height = 0;
      const cleanup = loading.destroy().catch(() => {});
      if (signal.aborted) stop();
      else {
        await cleanup;
        // The gallery may have closed during cleanup. Arm nothing after that.
        if (worker) idle = setTimeout(stop, 15_000);
      }
    }
  }
  return { render, stop };
}
