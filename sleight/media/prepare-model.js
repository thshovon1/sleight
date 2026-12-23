import { accepts, canEdit, fileType } from '../shared/files.js';
import { outputFormats, IMAGE_BYTES } from './formats.js';

export const formats = accept => outputFormats({ name: 'Photo' }, accept).filter(row => row.allowed);

export function checkDimensions(width, height) {
  if (!(width > 0 && height > 0)) throw new Error('Cannot read image dimensions.');
  if (width * height > 24_000_000 || Math.max(width, height) > 16_384) {
    throw new Error('Choose a photo up to 24 MP and 16,384 px per side.');
  }
}

function number(value, max, label) {
  if (value === '' || value == null) return 0;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > max) throw new Error('Check the ' + label + ' limit.');
  return n;
}

// A preset is scoped to the actual receiving origin. Never include filenames,
// clipboard data or any details about the selection.
export function presetKey(field) {
  if (!field.origin || chrome.extension.inIncognitoContext) return null;
  const url = new URL(field.origin);
  return /^https?:$/.test(url.protocol) ? 'sleight:prepare:' + url.origin : null;
}

export function imageOptions(values) {
  const type = values.type || '';
  if (type && !formats('').some(row => row.type === type)) throw new Error('Choose a supported format.');
  return {
    type, edge: number(values.edge, 16384, 'long edge'),
    kb: number(values.kb, 999999, 'file size'), strip: values.strip === true,
  };
}

function extension(name) {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot) : '';
}

function newName(base, item, output, index, count) {
  const original = extension(item.name);
  const suffix = output ? extension(output.name) : original;
  if (!base) {
    if (!output) return item.name;
    return item.name.slice(0, item.name.length - original.length) + suffix;
  }
  if (suffix && base.toLowerCase().endsWith(suffix.toLowerCase())) base = base.slice(0, -suffix.length);
  if (!base || /[. ]$|[\x00-\x1f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/.test(base) ||
      /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(base)) {
    throw new Error('Choose a valid file name without a folder path or trailing period.');
  }
  const serial = count > 1 ? '-' + String(index + 1).padStart(Math.max(2, String(count).length), '0') : '';
  const name = base + serial + suffix;
  return name;
}

// Reserve unchanged names before assigning the converted names. Two source
// formats can share a stem, and some upload destinations ignore case.
function resolveCollisions(plan) {
  const key = name => name.normalize().toLowerCase();
  const reserved = new Set(plan.filter(row => row.name === row.item.name).map(row => key(row.name)));
  const sequence = new Map();
  for (const row of plan) {
    if (row.name === row.item.name) continue;
    const suffix = extension(row.name);
    const stem = row.name.slice(0, row.name.length - suffix.length);
    const base = key(row.name);
    let number = sequence.get(base) || 1;
    while (reserved.has(key(row.name))) row.name = stem + ' (' + number++ + ')' + suffix;
    if (new TextEncoder().encode(row.name).length > 255) throw new Error('Choose a shorter file name.');
    sequence.set(base, number);
    reserved.add(key(row.name));
  }
  return plan;
}

// Validate the entire plan before reading any source. Documents can be renamed
// alongside photos, but image controls only apply to compatible raster files.
export function planBatch(items, accept, settings) {
  const options = imageOptions(settings);
  const base = settings.name?.trim() || '';
  const choices = formats(accept);
  const plan = items.map((item, index) => {
    const original = fileType(item.name, item.type);
    const editable = canEdit(item);
    const output = editable && options.type && choices.find(row => row.type === options.type);
    if (editable && options.type && !output) throw new Error('Choose a format accepted by this field.');
    const name = newName(base, item, output, index, items.length);
    const type = output ? output.type : original;
    if (!accepts(accept, {name, type})) throw new Error('Choose a compatible format for “' + item.name + '”.');
    const encode = editable && (options.strip || type !== original || options.edge > 0 ||
      (options.kb > 0 && (!item.size || item.size > options.kb * 1000)));
    if (encode && !choices.some(row => row.type === type)) {
      throw new Error('Choose PNG, JPEG or WebP to process “' + item.name + '”.');
    }
    if (encode && item.size > IMAGE_BYTES) throw new Error('“' + item.name + '” exceeds the 40 MB image limit.');
    if (name !== item.name && fileType(name, type) !== type) {
      throw new Error('The new name would change the file type. Leave out the extension.');
    }
    return { item, name, type, encode, edge: options.edge, limit: options.kb * 1000,
      force: options.strip || type !== original };
  });
  return resolveCollisions(plan);
}

export function initialOptions(items, field, preset) {
  const choices = formats(field.accept);
  let options;
  try { options = imageOptions(preset || {}); }
  catch { options = imageOptions({}); }
  if (!choices.some(choice => choice.type === options.type)) {
    const incompatible = items.some(item => canEdit(item) && !accepts(field.accept, item));
    options.type = incompatible ? choices[0]?.type || '' : '';
  }
  if (Number.isFinite(field.maxBytes) && field.maxBytes >= 1000 && choices.length) {
    const needsConversion = items.some(item => canEdit(item) && item.size > field.maxBytes &&
      !choices.some(choice => choice.type === fileType(item.name, item.type)));
    if (needsConversion && !options.type) options.type = choices[0].type;
    const suggested = Math.max(1, Math.min(999999, Math.floor(field.maxBytes / 1000)));
    options.kb = Math.min(options.kb || suggested, suggested);
  }
  return options;
}
