import {icon} from '../shared/icons.js';
import { loadStyle } from '../shared/styles.js';
import {button, element, tool} from './elements.js';
import {confirmAction, pressOnce} from './sheets.js';

function siteControls(workspace, run) {
  const layout = element('select');
  layout.setAttribute('aria-label', 'File layout for this site');
  for (const [value, label] of [['', 'Default'], ['grid', 'Grid'], ['list', 'List']]) {
    const option = element('option', '', label);
    option.value = value;
    layout.append(option);
  }
  layout.value = workspace.view || '';
  layout.onchange = () => run(() => workspace.setView(layout.value));

  const remember = element('input');
  remember.type = 'checkbox';
  remember.setAttribute('role', 'switch');
  remember.setAttribute('aria-label', 'Frequently used files first');
  remember.checked = workspace.enabled;
  remember.onchange = () => run(() => workspace.setEnabled(remember.checked));
  const clear = button('btn', 'Clear ranking history for this site',
    () => run(() => workspace.clearUsage(), 'Ranking history cleared.'), 'Clear history');
  clear.disabled = !workspace.site?.usage.length;
  return element('section', 'ws-site',
    element('bdi', 'ws-host', workspace.host),
    element('label', 'ws-row', 'File layout', layout),
    element('label', 'ws-row', 'Frequently used files first', remember),
    element('p', 'ws-note', 'Keep local counts for pins and downloads, and show recently used folders first. Turning this off clears the history for this site.'),
    ...(workspace.enabled ? [clear] : []));
}

async function showWorkspace(app, item) {
  await loadStyle(new URL('./workspace.css', import.meta.url).href);
  const workspace = app.workspace;
  if (!workspace) throw new Error('Open the picker again to manage collections.');
  await workspace.ready;
  if (!workspace.available) throw new Error('Workspace is unavailable here. Try a regular browser window.');

  const title = item ? 'Add to collections' : 'Workspace';
  const dialog = element('dialog', 'workspace');
  pressOnce(dialog);
  dialog.setAttribute('aria-label', title);
  const content = element('div', 'ws-body');
  const status = element('p', 'ws-status');
  status.setAttribute('role', 'status');
  const header = element('header', 'ws-header', element('h2', '', title),
    tool('x', 'Close workspace', () => dialog.close()));
  dialog.append(header, content, status);

  // Changes commit individually. Keep the dialog open on failure so the
  // user can retry a name or see the last successfully saved preference.
  let busy = false;
  async function run(action, message = '', editor) {
    if (busy) return;
    busy = true;
    const focus = document.activeElement?.getAttribute('aria-label');
    content.inert = true;
    let failure;
    try { await action(); }
    catch (error) { failure = error?.message || 'Could not save this change.'; }
    finally { content.inert = false; busy = false; }
    if (!dialog.open) return;
    if (failure && editor) editor.focus();
    else render();
    status.classList.toggle('error', Boolean(failure));
    status.textContent = failure || message;
    if (focus && !(failure && editor)) [...content.querySelectorAll('[aria-label]')]
      .find(el => el.getAttribute('aria-label') === focus)?.focus({preventScroll:true});
  }

  function nameEditor(row) {
    const input = element('input', 'ws-name');
    input.maxLength = 40;
    input.placeholder = 'New collection';
    input.required = true;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', row ? 'Collection name' : 'New collection');
    input.value = row?.name || '';
    const save = element('button', 'btn primary', row ? 'Save' : 'Create');
    save.type = 'submit';
    const form = element('form', 'ws-editor', input, save);
    if (row) form.append(tool('x', 'Cancel rename', render));
    form.onsubmit = event => {
      event.preventDefault();
      run(() => row ? workspace.rename(row.id, input.value) : workspace.create(input.value, item?.id),
        row ? 'Collection renamed.' : item ? 'Collection created and pin added.' : 'Collection created.', input);
    };
    return form;
  }

  function collectionRow(row) {
    const name = element('bdi', 'ws-name-label', row.name);
    name.title = row.name;
    if (item) {
      const toggle = element('input');
      toggle.type = 'checkbox';
      toggle.setAttribute('aria-label', row.name);
      toggle.checked = row.pins.includes(item.id);
      toggle.onchange = () => run(() => workspace.assign(row.id, item.id, toggle.checked));
      return element('label', 'ws-row ws-member', name, toggle);
    }
    const open = button('ws-open', 'Open ' + row.name, () => run(() => {
      workspace.openCollection(row.id);
      dialog.close();
    }), icon('folder', 16), name, element('small', '', String(row.pins.length)));
    const line = element('div', 'ws-collection', open,
      tool('edit', 'Rename ' + row.name, () => {
        const form = nameEditor(row);
        line.replaceWith(form);
        form.querySelector('input').select();
      }),
      tool('trash', 'Delete ' + row.name, async () => {
        if (await confirmAction('Delete collection?', 'Remove “' + row.name + '” and keep its pinned files.', 'Delete collection')) {
          await run(() => workspace.remove(row.id), 'Collection removed. Pins kept.');
        }
      }));
    return line;
  }

  function render() {
    const list = element('section', 'ws-list');
    if (item) {
      list.append(element('bdi', 'ws-file', item.name),
        element('p', 'ws-note', 'Choose where this pinned copy appears. Changes save automatically.'));
    } else {
      const all = button('btn ghost', 'Show all pinned files', () => {
        workspace.openCollection(null);
        dialog.close();
      }, 'All pins', icon('chevron', 14));
      list.append(element('div', 'ws-row', element('h3', '', 'Collections'), all));
      if (!workspace.collections.length) {
        list.append(element('p', 'ws-note', 'Group pinned files here. Open a pinned file’s menu to add it to a collection.'));
      }
    }
    list.append(...workspace.collections.map(collectionRow), nameEditor());
    if (item) content.replaceChildren(list);
    else content.replaceChildren(siteControls(workspace, run), list);
  }

  render();
  document.body.append(dialog);
  const done = new Promise(resolve => dialog.addEventListener('close', resolve, {once:true}));
  try {
    dialog.showModal();
    await done;
  } finally {
    dialog.remove();
  }
}

export function openWorkspace(app) { return showWorkspace(app); }
export function pickCollection(app, item) { return showWorkspace(app, item); }
