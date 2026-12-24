// All sizing happens before decoding. Never post a full-resolution buffer to the UI.
self.onmessage = async ({ data: { id, file, width, height } }) => {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, {
      imageOrientation: 'from-image',
      resizeWidth: width,
      resizeHeight: height,
      resizeQuality: 'high',
    });
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.84 });
    self.postMessage({ id, blob });
  } catch {
    self.postMessage({ id, blob: null });
  } finally {
    bitmap?.close();
  }
};
