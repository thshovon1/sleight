import { canEdit, fileType, formatSize } from '../shared/files.js';
import { loadStyle } from '../shared/styles.js';
import { bindCanvas, withCrop } from './studio-canvas.js';
import { clamp, constrain, initialScene, resize, rotate } from './studio-model.js';
import { createUI } from './studio-ui.js';

function saveCopy(file) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

function bindEdits(ui, original, canvas, read, update) {
  const history = [];
  const initialFormat = ui.format.value;
  const initialLimit = ui.target.value;

  function commit(scene, remember = true) {
    if (remember) {
      if (history.length === 30) history.shift();
      history.push(read());
    }
    ui.undo.disabled = !history.length;
    ui.reset.disabled = false;
    for (const [key, field] of Object.entries(ui.fields)) {
      field.value = scene.crop[key];
      field.max = { x: scene.width - 1, y: scene.height - 1, w: scene.width, h: scene.height }[key];
    }
    ui.width.max = scene.crop.w;
    ui.height.max = scene.crop.h;
    ui.width.value = scene.output.w;
    ui.height.value = scene.output.h;
    const { x, y, w, h } = scene.crop;
    ui.summary.textContent = 'Crop bounds · ' + w + ' × ' + h + ' at ' + x + ', ' + y;
    update(scene);
    canvas.refresh();
  }

  for (const [key, input] of Object.entries(ui.fields)) {
    input.onchange = () => {
      const scene = read();
      const crop = constrain({ ...scene.crop, [key]: Number(input.value) }, scene);
      commit(withCrop(scene, crop));
    };
  }
  function changeSize(key, value) {
    const scene = read();
    commit({ ...scene, output: resize(scene, key, value, ui.lock.checked) });
  }
  ui.width.onchange = () => changeSize('w', Number(ui.width.value));
  ui.height.onchange = () => changeSize('h', Number(ui.height.value));
  ui.lock.onchange = () => {
    if (ui.lock.checked) changeSize('w', read().output.w);
  };
  ui.turn.onclick = () => commit(rotate(read()));
  ui.undo.onclick = () => {
    if (history.length) commit(history.pop(), false);
  };
  ui.undo.title = 'Undo last image edit (Ctrl+Z)';
  ui.dialog.onkeydown = event => {
    if (event.target.matches('input,select') || !(event.ctrlKey || event.metaKey)) return;
    if (event.key.toLowerCase() === 'z') {
      event.preventDefault();
      ui.undo.click();
    }
  };
  ui.reset.onclick = () => {
    ui.lock.checked = true;
    ui.format.value = initialFormat;
    ui.target.value = initialLimit;
    ui.quality.value = 92;
    ui.tools.crop.click();
    commit(original);
  };
  commit(original, false);
  return commit;
}

function explain(ui, file, choice) {
  const notes = [];
  if (!choice.allowed) notes.push('This field does not accept ' + choice.label + '.');
  if (choice.type === 'image/jpeg') notes.push('JPEG fills transparency with white.');
  if (['image/webp', 'image/avif', 'image/png'].includes(fileType(file.name, file.type))) {
    notes.push('Only the first frame of an animation is kept.');
  }
  if (ui.target.value) notes.push('The limit may reduce quality or dimensions.');
  ui.note.textContent = notes.join(' ');
  ui.note.hidden = !notes.length;
}

// Each editing session owns its worker, preview bitmap and revision counter.
// Only the latest successful export can be saved or passed back to the chooser.
export async function editImage(file, { accept = '', targetKB = 0 } = {}) {
  if (!canEdit(file)) throw new Error('Choose a supported still image to edit.');
  await loadStyle(new URL('./studio.css', import.meta.url).href);
  const ui = createUI(file, accept, targetKB);
  const worker = new Worker(new URL('./studio-worker.js', import.meta.url), { type: 'module' });
  const { dialog, status, use, save, quality, target } = ui;
  let bitmap, scene, canvas, latest, answer, timer;
  let revision = 0;

  function message(text, alert = false) {
    status.textContent = text;
    status.classList.toggle('st-error', alert);
  }
  function invalidate() {
    clearTimeout(timer);
    revision++;
    use.disabled = save.disabled = true;
    latest = null;
    status.title = '';
  }
  function render(next) {
    scene = next;
    invalidate();
    const choice = ui.choices[ui.format.selectedIndex];
    quality.disabled = choice.type === 'image/png';
    explain(ui, file, choice);
    if (!quality.disabled && (!quality.value || !quality.validity.valid)) {
      return message('Enter a quality from 1 to 100.', true);
    }
    if (!target.validity.valid) return message('Enter a whole number of KB above zero.', true);
    message('Preparing copy…');
    timer = setTimeout(() => worker.postMessage({
      id: revision, scene, type: choice.type,
      quality: quality.disabled ? 1 : clamp(Number(quality.value) / 100, 0.01, 1),
      limit: Number(target.value) * 1000
    }), 180);
  }

  function open({ preview, width, height }) {
    bitmap = preview;
    scene = initialScene(width, height);
    ui.source.textContent = width + ' × ' + height + ' · ' + formatSize(file.size);
    ui.body.hidden = false;
    let commit;
    canvas = bindCanvas(ui, bitmap, () => scene, next => {
      if (next.marks.length > 128) {
        invalidate();
        message('Mark skipped. Undo one of the 128 annotations before adding another.', true);
        return;
      }
      commit(next);
    });
    commit = bindEdits(ui, scene, canvas, () => scene, render);
    for (const control of [ui.format, quality, target]) control.oninput = () => render(scene);
    ui.canvas.focus({ preventScroll: true });
  }

  function exported({ blob, w, h, quality: actual }) {
    const choice = ui.choices[ui.format.selectedIndex];
    latest = new File([blob], choice.name, { type: blob.type });
    save.disabled = false;
    use.disabled = !choice.allowed;
    const dimensions = w + ' × ' + h;
    const adjusted = actual < Number(quality.value) / 100 ? ' · ' + Math.round(actual * 100) + '%' : '';
    message(dimensions + ' · ' + formatSize(blob.size) + adjusted);
    status.title = choice.name + ' · ' + blob.size.toLocaleString() + ' bytes';
  }

  worker.onmessage = ({ data }) => {
    if (!dialog.open) return data.preview?.close();
    if (data.id !== undefined && data.id !== revision) return;
    if (data.error) return message(data.error, true);
    if (data.preview) open(data);
    else exported(data);
  };
  worker.onerror = () => {
    invalidate();
    message('Editor unavailable. Close and try again.', true);
  };
  ui.close.onclick = () => dialog.close();
  save.onclick = () => { if (latest) saveCopy(latest); };
  use.onclick = () => {
    if (!latest || use.disabled) return;
    answer = latest;
    dialog.close();
  };
  document.body.append(dialog);
  try {
    const closed = new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }));
    dialog.showModal();
    worker.postMessage({ file });
    await closed;
    return answer ?? null;
  } finally {
    invalidate();
    worker.terminate();
    canvas?.dispose();
    bitmap?.close();
    dialog.remove();
  }
}
