import { icon } from '../shared/icons.js';
import { accepts, fileType, formatSize } from '../shared/files.js';

const formats = [
  { type: 'image/png', label: 'PNG', ext: '.png' },
  { type: 'image/jpeg', label: 'JPEG', ext: '.jpg' },
  { type: 'image/webp', label: 'WebP', ext: '.webp' }
];

function element(tag, css, ...children) {
  const node = document.createElement(tag);
  node.className = css;
  node.append(...children);
  return node;
}

function button(label, glyph, css = 'btn ghost') {
  const node = element('button', css);
  node.type = 'button';
  if (glyph) node.append(icon(glyph, 16));
  if (css !== 'icon-btn') node.append(label);
  node.title = label;
  node.setAttribute('aria-label', label);
  return node;
}

function numberInput(label, min, max, value = '') {
  const node = element('input', '');
  node.type = 'number';
  node.inputMode = 'numeric';
  node.min = min;
  node.max = max;
  node.value = value;
  node.setAttribute('aria-label', label);
  return node;
}

export function outputFormats(file, accept) {
  const base = file.name.replace(/\.[^./]+$/, '').replace(/ \(edited\)$/, '') || 'Image';
  const suffix = accept?.split(',').map(rule => rule.trim().toLowerCase())
    .find(rule => rule === '.jpeg' || rule === '.jpg');
  return formats.map(({ type, ext, label }) => {
    const stem = base + ' (edited)';
    const name = stem + (ext === '.jpg' && suffix ? suffix : ext);
    return { name, type, label, allowed: accepts(accept, { name, type }) };
  });
}

export function createUI(file, accept, targetKB) {
  const dialog = element('dialog', 'studio');
  dialog.setAttribute('aria-label', 'Image editor');
  const close = button('Close editor', 'x', 'icon-btn');
  const undo = button('Undo', 'undo', 'icon-btn');
  const reset = button('Reset');
  const name = element('span', 'st-name', file.name);
  name.title = file.name;
  dialog.append(element('div', 'st-head', element('strong', '', 'Edit image'),
    name, undo, reset, close));

  const tools = {
    crop: button('Crop', 'crop'), draw: button('Pen', 'edit'), cover: button('Redact', 'shield')
  };
  const turn = button('Rotate clockwise', 'rotate', 'icon-btn');
  const source = element('span', 'st-source');
  const toolbar = element('div', 'st-toolbar', ...Object.values(tools), turn, source);
  const canvas = element('canvas', '');
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', 'Image preview. Arrow keys move crop. Alt and arrows resize.');
  const stage = element('div', 'st-stage', canvas);
  const hint = element('p', 'st-hint');
  const coordinates = element('details', 'st-coords');
  const summary = element('summary', '', 'Crop bounds');
  const inputs = element('div', 'st-fields');
  const fields = {};
  for (const [key, description] of Object.entries({ x: 'left', y: 'top', w: 'width', h: 'height' })) {
    const label = 'Crop ' + description;
    fields[key] = numberInput(label, key === 'x' || key === 'y' ? 0 : 1, 16384);
    inputs.append(element('label', '', key.toUpperCase(), fields[key]));
  }
  coordinates.append(summary, inputs);

  const choices = outputFormats(file, accept);
  const format = element('select', '');
  for (const { type, label, allowed } of choices) {
    format.add(new Option(label + (allowed ? '' : ' · Save only'), type));
  }
  const original = fileType(file.name, file.type);
  const preferred = choices.find(c => c.allowed && c.type === original) ?? choices.find(c => c.allowed);
  format.value = preferred?.type ?? 'image/png';
  const width = numberInput('Output width in pixels', 1, 16384);
  const height = numberInput('Output height in pixels', 1, 16384);
  const lock = element('input', '');
  lock.type = 'checkbox';
  lock.checked = true;
  const size = element('div', 'st-size', width, ' × ', height);
  const quality = numberInput('Quality in percent', 1, 100, 92);
  const target = numberInput('Maximum size in decimal KB', 1, 999999, targetKB || '');
  target.placeholder = 'None';
  target.title = 'May lower quality or dimensions to stay within this limit. 1 KB = 1,000 bytes.';
  const controls = element('div', 'st-controls',
    element('div', 'st-dimensions', element('label', 'st-lock', lock, 'Lock ratio'), size),
    element('label', '', 'Format', format),
    element('label', '', 'Quality %', quality),
    element('label', '', 'Max KB', target));
  const note = element('p', 'st-note');
  const body = element('div', 'st-body', toolbar, stage, hint, coordinates, controls, note);
  body.hidden = true;

  const status = element('div', 'st-status', 'Opening ' + formatSize(file.size) + '…');
  status.setAttribute('role', 'status');
  const save = button('Save copy', 'download', 'btn');
  const use = button('Use image', null, 'btn primary');
  save.disabled = use.disabled = reset.disabled = undo.disabled = true;
  dialog.append(body, element('div', 'st-footer', status, save, use));
  return {
    dialog, close, undo, reset, body, tools, turn, source, canvas, stage, hint, fields,
    summary, controls, width, height, lock, choices, format, quality, target, note, status, save, use
  };
}
