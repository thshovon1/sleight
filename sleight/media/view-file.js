import { category, fileType } from '../shared/files.js';
import { element, objectURL } from './view-dom.js';
import { showPdf } from './view-pdf.js';
import { addZoom } from './view-zoom.js';

const MB = 1024 * 1024;
const TEXT_LIMIT = 128 * 1024;
const MAX_PIXELS = 48_000_000;
const limits = { image: 40, text: 32, pdf: 32, video: 1024, audio: 1024 };

const denied = 'Access was denied. Choose the file again with Browse PC.';
const unreadable = 'This file could not be read. It may have moved, changed or expired.';
const decoding = {
  image: 'This image is damaged or uses a format this browser cannot show.',
  pdf: 'This PDF is damaged and cannot be shown.',
};

// Known before any byte is read. A read from a network location contacts
// another computer, so it needs a request for that exact file.
export function refusal(item, { remote = true } = {}) {
  if (item.locked) return ['locked', 'File access is off. Use Browse PC or enable file URL access.'];
  const limit = limits[category(item)];
  if (!limit) return ['type', 'Preview is unavailable for this file type.'];
  if (item.size > limit * MB) return ['large', 'This preview is limited to ' + limit + ' MB.'];
  if (item.networkShare && !remote) return ['remote', 'This file is on another computer. It is read only when you ask.'];
  return null;
}

// Say what went wrong without repeating an error that may quote a local path.
export function failure(item, error) {
  if (error?.name === 'PasswordException') return ['password', 'This PDF is password protected.'];
  return ['damaged', decoding[category(item)] || 'This file could not be previewed.'];
}

async function showImage(file, source, view) {
  const { stage, signal, fact, message } = view;
  const image = element('img');
  image.alt = file.name;
  image.draggable = false;
  signal.addEventListener('abort', () => image.removeAttribute('src'), { once: true });
  // Inspect intrinsic geometry before requesting a decoded full-size bitmap.
  await new Promise((resolve, reject) => {
    image.addEventListener('load', resolve, { once: true, signal });
    image.addEventListener('error', reject, { once: true, signal });
    signal.addEventListener('abort', reject, { once: true });
    image.src = objectURL(source, signal);
  });
  if (signal.aborted) return;
  const { naturalWidth: width, naturalHeight: height } = image;
  if (!width || !height || width * height > MAX_PIXELS || Math.max(width, height) > 16_384) {
    image.removeAttribute('src');
    return message('This image has too many pixels to preview.', 'large');
  }
  await image.decode();
  if (signal.aborted) return;
  fact(width + ' × ' + height);
  const visual = source.type === 'image/svg+xml' ? flatten(image, signal) : image;
  stage.replaceChildren(visual);
  addZoom(view, visual);
}

// Keep SVG in the inert image decoder. Do not expose its source as a navigable document.
function flatten(image, signal) {
  const { naturalWidth: width, naturalHeight: height } = image;
  const canvas = element('canvas');
  const scale = Math.min(1, 2200 / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.setAttribute('aria-label', image.alt);
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  signal.addEventListener('abort', () => { canvas.width = canvas.height = 0; }, { once: true });
  return canvas;
}

function showPlayer(kind, source, { stage, signal, message, thumb }) {
  const media = element(kind);
  signal.addEventListener('abort', () => {
    media.removeAttribute('src');
    media.load();
  }, { once: true });
  media.controls = true;
  media.preload = 'metadata';
  media.playsInline = true;
  media.disableRemotePlayback = true;
  if (thumb && kind === 'video') media.poster = objectURL(thumb, signal);
  media.addEventListener('error', () => message('This browser cannot play this file.', 'damaged'), { signal });
  media.src = objectURL(source, signal);
  stage.replaceChildren(media);
}

async function showText(file, { stage, tools, signal }) {
  const text = await file.slice(0, TEXT_LIMIT).text();
  if (signal.aborted) return;
  const pre = element('pre', '', text || 'Empty file');
  pre.dir = 'auto';
  stage.replaceChildren(pre);
  if (file.size > TEXT_LIMIT) tools.append('Showing the first 128 KB');
}

// The caller has already checked refusal(). Everything here belongs to
// view.signal, and nothing may touch the stage once that has aborted.
export async function display(item, view) {
  const { signal, message } = view;
  const kind = category(item);
  let file;
  try {
    file = item.load ? await item.load({ maxBytes: limits[kind] * MB, signal }) : item;
  } catch (error) {
    return message(error?.name === 'NotAllowedError' ? denied : unreadable, 'unreadable');
  }
  if (signal.aborted) return;
  if (!file || category(file) !== kind) return message('This file changed. Choose it again.', 'unreadable');
  const refused = refusal(file);
  if (refused) return message(refused[1], refused[0]);
  if (kind === 'pdf') return showPdf(file, view);
  if (kind === 'text') return showText(file, view);
  const source = file.slice(0, file.size, fileType(file.name, file.type));
  if (kind === 'image') return showImage(file, source, view);
  return showPlayer(kind, source, view);
}
