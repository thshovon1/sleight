import { fileType } from '../shared/files.js';
import { checkDimensions } from './prepare-model.js';
import { IMAGE_BYTES } from './formats.js';

// A detached image reports intrinsic dimensions without requesting a bitmap.
// Release its source before the worker starts so only one image is in flight.
async function checkImage(file, signal) {
  if (file.size > IMAGE_BYTES) throw new Error('The image exceeds 40 MB.');
  if (typeof Image === 'undefined') return; // Non-DOM callers retain the worker check.
  const image = new Image();
  const url = URL.createObjectURL(file);
  let stop, timeout;
  try {
    await new Promise((resolve, reject) => {
      stop = () => reject(signal.reason);
      signal.addEventListener('abort', stop, {once:true});
      timeout = setTimeout(() => reject(new Error('Reading the image timed out.')), 15_000);
      image.onload = resolve;
      image.onerror = () => reject(new Error('Cannot read this image. Try a different file.'));
      image.src = url;
    });
    signal.throwIfAborted();
    checkDimensions(image.naturalWidth, image.naturalHeight);
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', stop);
    image.onload = image.onerror = null;
    image.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

async function request(worker, data, signal) {
  let stop, timeout;
  try {
    return await new Promise((resolve, reject) => {
      stop = () => reject(signal.reason);
      signal.addEventListener('abort', stop, {once:true});
      timeout = setTimeout(() => reject(new Error('Image processing timed out. Try a smaller photo.')), 60000);
      worker.onmessage = ({data}) => data.error ? reject(new Error(data.error)) : resolve(data);
      worker.onerror = worker.onmessageerror = () => reject(new Error('The image processor is unavailable.'));
      worker.postMessage(data);
    });
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', stop);
    worker.onmessage = worker.onerror = worker.onmessageerror = null;
  }
}

export async function runBatch(plan, signal, progress) {
  const results = [];
  let worker;
  try {
    for (const [index, row] of plan.entries()) {
      signal.throwIfAborted();
      const {item, name, type, encode, force, edge, limit} = row;
      progress(index, item);
      if (!encode && name === item.name) {
        results.push({item, file:null});
        continue;
      }
      const input = await item.load({signal, ...(encode && {maxBytes:IMAGE_BYTES})});
      signal.throwIfAborted();
      const original = fileType(item.name, item.type);
      const declared = fileType('', input.type);
      if (input.name !== item.name || (declared && declared !== original)) {
        throw new Error('“' + item.name + '” changed. Choose the file again.');
      }
      let output = {};
      if (encode) {
        await checkImage(input, signal);
        signal.throwIfAborted();
        worker ??= new Worker(new URL('./prepare-worker.js', import.meta.url), {type:'module'});
        output = await request(worker, {file:input, force, type, edge, limit}, signal);
        signal.throwIfAborted();
      }
      const {blob, ...details} = output;
      const file = blob ? new File([blob], name, {type}) : name === input.name ? null :
        new File([input], name, {type, lastModified:input.lastModified});
      results.push({item, file, size:input.size, ...details});
    }
    return results;
  } finally { worker?.terminate(); }
}
