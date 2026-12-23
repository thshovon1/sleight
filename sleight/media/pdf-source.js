// Thumbnail, full preview and text search all use the same local PDF engine.
// Defer both the library and the document buffer until there is a reader.
export async function loadPdf(file, signal, getWorker) {
  signal.throwIfAborted();
  const [pdf, data] = await Promise.all([import('../vendor/pdf.mjs'), file.arrayBuffer()]);
  signal.throwIfAborted();
  pdf.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.mjs', import.meta.url).href;
  const loading = pdf.getDocument({
    data, verbosity: 0, isEvalSupported: false, enableXfa: false, useWorkerFetch: false, useWasm: false,
    maxImageSize: getWorker ? 8_000_000 : 16_000_000,
    canvasMaxAreaInBytes: (getWorker ? 16 : 32) * 1024 ** 2,
    ...(getWorker && {worker: getWorker(pdf), disableFontFace: true}),
  });
  return {pdf, loading};
}
