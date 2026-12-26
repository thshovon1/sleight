import { canEdit, formatSize } from '../shared/files.js';
import { icon } from '../shared/icons.js';
import { loadStyle } from '../shared/styles.js';
import { runBatch } from '../media/prepare-batch.js';
import { formats, imageOptions, initialOptions, planBatch, presetKey } from '../media/prepare-model.js';
import { button, element, tool } from './elements.js';
import { pressOnce, sheetStyle } from './sheets.js';

const label = (text, control) => element('label', 'prep-label', text, control);
const note = text => element('p', 'prep-note', text);

function numberBox(max, value) {
  const input = element('input');
  input.type = 'number';
  input.inputMode = 'numeric';
  input.min = 1;
  input.max = max;
  input.placeholder = 'No limit';
  input.value = value || '';
  return input;
}

function check(text, checked) {
  const input = element('input');
  input.type = 'checkbox';
  input.checked = checked;
  return element('label', 'prep-check', input, text);
}

function controls(items, field, preset, key) {
  const photos = formats(field.accept).length ? items.filter(canEdit) : [];
  const settings = initialOptions(items, field, preset);
  const name = element('input');
  name.maxLength = 160;
  name.placeholder = 'Keep original names';
  name.autocomplete = 'off';
  const body = element('form', 'prep-fields', label('New name', name),
    note(items.length > 1 ? 'A new name adds a sequence such as Trip-01, Trip-02. Extensions are added for you.' :
      'Leave out the extension. The original stays on your device.'));
  const type = element('select');
  type.add(new Option('Original', ''));
  for (const option of formats(field.accept)) type.add(new Option(option.label, option.type));
  type.value = settings.type;
  const edge = numberBox(16384, settings.edge);
  const size = numberBox(999999, settings.kb);
  const strip = check('Remove embedded metadata, including GPS', settings.strip);
  const remember = check('Remember image settings for ' + field.origin, Boolean(preset));
  if (photos.length) {
    const count = photos.length === 1 ? '1 photo' : photos.length + ' photos';
    const options = element('div', 'prep-options',
      label('Format', type), label('Max edge (px)', edge), label('Max KB each', size));
    body.append(element('h3', '', 'Image settings · ' + count), options, strip,
      note('Re-encoding removes metadata and keeps one frame. JPEG flattens transparency to white. A size limit may reduce quality or dimensions.'));
    if (field.maxBytes > 0) body.append(note('Field limit · ' + field.maxBytes.toLocaleString() + ' bytes per file.'));
    if (key) body.append(remember);
  }

  function read() {
    const options = photos.length ? { type:type.value, edge:edge.value, kb:size.value, strip:strip.firstChild.checked } : {};
    return { ...options, name:name.value };
  }
  return {body, read, remember:remember.firstChild};
}

function panel(title, name, size, image, width, height, urls) {
  const details = width ? width + ' × ' + height + ' · ' + formatSize(size) : formatSize(size);
  const heading = element('strong', '', title);
  const caption = element('bdi', '', name);
  caption.title = name;
  const bytes = element('small', '', details);
  bytes.title = size.toLocaleString() + ' bytes';
  const box = element('div', 'prep-side', heading);
  if (image) {
    const preview = element('img');
    preview.draggable = false;
    preview.alt = title + ' preview';
    preview.src = URL.createObjectURL(image);
    urls.push(preview.src);
    box.append(preview);
  }
  box.append(caption, bytes);
  return box;
}

// Keep at most the current pair of object URLs alive across the review.
function comparison() {
  const root = element('section', 'prep-review');
  const pair = element('div', 'prep-pair');
  const position = element('span');
  position.setAttribute('aria-live', 'polite');
  const prev = tool('arrowLeft', 'Previous copy', () => show(index - 1));
  const next = tool('arrowRight', 'Next copy', () => show(index + 1));
  const nav = element('div', 'prep-nav', prev, position, next);
  const summary = note('');
  root.append(nav, pair, summary);
  const urls = [];
  let rows = [], index = 0;
  function clear() {
    pair.replaceChildren();
    for (const url of urls.splice(0)) URL.revokeObjectURL(url);
  }
  function show(i) {
    clear();
    index = i;
    prev.disabled = index === 0;
    next.disabled = index === rows.length - 1;
    position.textContent = 'Copy ' + (index + 1) + ' of ' + rows.length;
    const {item, file, size, before, after, width, height, w, h} = rows[index];
    pair.append(panel('Original', item.name, size, before, width, height, urls),
      panel('Prepared', file.name, file.size, after, w, h, urls));
  }
  function review(changes, count) {
    rows = changes;
    nav.hidden = rows.length === 1;
    const size = rows.reduce((n, row) => n + row.file.size, 0);
    summary.textContent = formatSize(size) + ' in prepared copies · ' + (count - rows.length) + ' unchanged';
    show(0);
  }
  return { root, review, reset() { clear(); rows = []; } };
}

export async function prepareFiles(items, {field}) {
  if (!items.length) return null;
  await Promise.all([sheetStyle(), loadStyle(new URL('./prepare.css', import.meta.url).href)]);
  const key = items.some(canEdit) && formats(field.accept).length ? presetKey(field) : null;
  const preset = key ? await chrome.storage.local.get(key).then(result => result[key]).catch(() => null) : null;
  const form = controls(items, field, preset, key);
  const review = comparison();
  const dialog = element('dialog', 'prepare');
  pressOnce(dialog);
  dialog.setAttribute('aria-label', 'Prepare files');
  const close = () => dialog.close();
  const heading = element('h2', '', 'Prepare files');
  const header = element('header', '', heading, tool('x', 'Close', close));
  const status = element('p', 'prep-status');
  status.setAttribute('role', 'status');
  const progress = element('progress');
  progress.max = items.length;
  progress.setAttribute('aria-label', 'Preparing files');
  const action = button('btn primary', 'Preview changes', start, 'Preview changes');
  const back = button('btn ghost', 'Go back', () => stage('edit'), 'Back');
  const cancel = button('btn ghost', 'Cancel', close, 'Cancel');
  const apply = button('btn primary', 'Use copies', finish, icon('check', 16), 'Use copies');
  const footer = element('footer', '', back, cancel, action, apply);
  const content = element('div', 'prep-content', form.body, review.root, progress, status);
  dialog.append(header, content, footer);
  const controller = new AbortController();
  let rows, answer, settings;
  let saved = Boolean(preset);
  const forget = button('btn ghost', 'Forget saved settings', async () => {
    forget.disabled = true;
    try {
      await chrome.storage.local.remove(key);
      form.remember.checked = saved = false;
      forget.remove();
      status.textContent = 'Saved image settings cleared.';
    } catch {
      status.textContent = 'Could not remove saved settings.';
      forget.disabled = false;
    }
  }, 'Forget saved settings');
  if (saved) form.body.append(forget);

  function stage(mode, error = '') {
    const editing = mode === 'edit', processing = mode === 'work';
    heading.textContent = mode === 'review' ? 'Review copies' : 'Prepare files';
    form.body.hidden = action.hidden = !editing;
    progress.hidden = !processing;
    review.root.hidden = back.hidden = apply.hidden = mode !== 'review';
    status.textContent = error;
    status.classList.toggle('error', Boolean(error));
    content.scrollTop = 0;
    if (editing) {
      review.reset();
      rows = null;
    }
    if (dialog.open) (editing ? action : processing ? cancel : back).focus();
  }

  async function start() {
    if (action.hidden || !form.body.reportValidity()) return;
    try {
      settings = form.read();
      const plan = planBatch(items, field.accept, settings);
      stage('work');
      rows = await runBatch(plan, controller.signal, (index, item) => {
        progress.value = index;
        status.textContent = 'Preparing ' + (index + 1) + ' of ' + items.length + ' · ' + item.name;
      });
      if (!dialog.open) return;
      const changed = rows.filter(row => row.file);
      if (!changed.length) return stage('edit', 'No changes needed. Adjust settings or cancel to keep the originals.');
      review.review(changed, rows.length);
      stage('review');
      const oversized = field.maxBytes > 0 && rows.some(row => (row.file || row.item).size > field.maxBytes);
      apply.disabled = false;
      if (oversized) {
        status.textContent = 'Some files exceed the suggested size. The site may reject them.';
        status.classList.add('error');
      }
    } catch (error) {
      if (dialog.open) stage('edit', error.message || 'Unable to prepare these files.');
    }
  }

  async function finish() {
    if (!rows || apply.disabled || apply.hidden) return;
    apply.disabled = back.disabled = true;
    try {
      if (key && form.remember.checked) await chrome.storage.local.set({ [key]: imageOptions(settings) });
      else if (key && saved) await chrome.storage.local.remove(key);
      if (!dialog.open) return;
      answer = rows.map(row => row.file);
      close();
    } catch {
      status.textContent = 'Could not update saved settings. Go back to check your preferences.';
      status.classList.add('error');
      apply.disabled = back.disabled = false;
    }
  }

  form.body.onsubmit = event => { event.preventDefault(); start(); };
  stage('edit');
  document.body.append(dialog);
  try {
    const closed = new Promise(resolve => dialog.addEventListener('close', resolve, {once:true}));
    dialog.showModal();
    await closed;
    return answer ?? null;
  } finally {
    controller.abort();
    review.reset();
    dialog.remove();
  }
}
