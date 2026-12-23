import { canEdit, category, formatSize } from '../shared/files.js';
import { setSite } from '../shared/prefs.js';
import { saveItem, removeSaved } from '../sources/vault.js';
import { menu, confirmAction } from './sheets.js';
import { applyPrepared, prepareSelection } from './prepare-selection.js';
import { notify } from './elements.js';

export async function showOptions(app) {
  const { field } = app.session;
  const action = await menu('Sleight', [
    field.label || 'Choose files', field.multiple ? 'Multiple files' : 'One file',
    field.accept || 'All types',
  ].join(' · '), [
    ['import', 'plus', 'Add files from PC'],
    app.catalog.output && ['capture', 'capture', 'Capture area'],
    ['index', 'search', 'Search inside files'],
    ['similar', 'copy', 'Review similar files'],
    !chrome.extension.inIncognitoContext && ['workspace', 'folder', 'Workspace & collections'],
    ['refresh', 'refresh', 'Refresh files and clipboard'],
    ['keys', 'keyboard', 'Keyboard shortcuts'],
    ['settings', 'settings', 'Sleight settings'],
    ['disable', 'globe', 'Turn off on ' + field.site],
  ]);
  switch (action) {
    case 'import': app.import(); break;
    case 'index': return (await import('./index-contents.js')).indexContents(app);
    case 'similar': return (await import('./similar.js')).reviewSimilar(app);
    case 'workspace': {
      const previous = app.workspace.view;
      await (await import('./workspace.js')).openWorkspace(app);
      if (previous !== app.workspace.view) app.followLayout();
      break;
    }
    case 'capture': return app.capture();
    case 'refresh': app.refresh(); break;
    case 'settings': await app.settings(); break;
    case 'disable': await setSite(field.site, true); break;
    case 'keys':
      await menu('Keyboard shortcuts', 'Hold Shift when clicking an upload button to open the system file picker.', [
        ['search', 'search', '/   Search by name, type, date or size'],
        ['paste', 'clipboard', 'Ctrl + V   Add another clipboard image'],
        ['preview', 'eye', 'Space   Preview · ← / → to navigate'],
        ['enter', 'check', 'Enter   Choose focused file'],
        ['attach', 'enter', 'Ctrl + Enter   Attach selection'],
        ['close', 'x', 'Esc   Clear filters or close'],
      ]);
  }
}

function describe(item) {
  return [formatSize(item.size), item.type, item.time && new Date(item.time).toLocaleDateString(), item.folderName]
    .filter(Boolean).join(' · ');
}

export async function showItemOptions(app, item) {
  if (item.locked) return app.access();
  const pinned = item.source === 'pinned';
  const history = item.source === 'history';
  const clip = item.source === 'clipboard';
  const captured = item.source === 'capture';
  const privateMode = chrome.extension.inIncognitoContext;
  const action = await menu(item.name, describe(item), [
    ['preview', 'eye', 'Preview'],
    canEdit(item) && ['edit', 'edit', 'Edit, resize or convert'],
    ['prepare', 'convert', 'Prepare a copy'],
    pinned && ['collection', 'folder', 'Manage collections'],
    !privateMode && !pinned && ['pin', 'pin', 'Pin a copy on this device'],
    !privateMode && app.prefs.rememberClips && clip && ['history', 'history', 'Keep for 30 minutes'],
    (clip || captured || item.source === 'edit') && ['save', 'download', 'Save a copy'],
    pinned && ['remove', 'pinOff', 'Remove pinned copy', true],
    history && ['remove', 'trash', 'Remove from history', true],
    captured && ['discard', 'trash', 'Discard capture', true],
  ]);
  switch (action) {
    case 'preview': return inspect(app, item, false);
    case 'edit': return inspect(app, item, true);
    case 'prepare': return prepareSelection(app, [item]);
    case 'collection': return (await import('./workspace.js')).pickCollection(app, item);
    case 'pin':
    case 'history': {
      const source = action === 'pin' ? 'pinned' : 'history';
      await saveItem(item, source);
      notify(source === 'pinned' ? 'Pinned a local copy.' : 'Saved to temporary history.');
      break;
    }
    case 'remove':
      if (pinned && !await confirmAction('Remove pinned copy?', 'This deletes the copy kept by Sleight. The original remains in its folder.', 'Remove copy')) return;
      await removeSaved(item.id);
      if (pinned) await app.workspace?.forgetPin(item.id).catch(() => {});
      app.selection.remove(item.id);
      if (history) await app.clips.refreshHistory();
      else await app.catalog.refresh(item.source);
      break;
    case 'discard': {
      const result = await chrome.runtime.sendMessage({type: 'fp:discard-capture', createdAt: item.createdAt});
      if (!result?.ok) throw new Error('Could not discard the capture.');
      app.selection.remove(item.id);
      await app.catalog.refresh('capture');
      break;
    }
    case 'save': {
      const file = await item.load();
      const link = document.createElement('a');
      link.download = file.name;
      link.href = URL.createObjectURL(file);
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      break;
    }
  }
}

export async function inspect(app, item, edit) {
  if (item.locked) return app.access();
  const kind = category(item);
  if (!edit && !['image', 'pdf', 'audio', 'video', 'text'].includes(kind)) {
    return menu(item.name, describe(item) + '. Preview is unavailable for this file type.', []);
  }
  const limit = { image: 40, pdf: 32, text: 32 }[kind] || 1024;
  const maxBytes = limit * 1024 ** 2;
  if (item.size > maxBytes) throw new Error('Choose a file up to ' + limit + ' MB to ' + (edit ? 'edit.' : 'preview.'));
  app.session.resize(true);
  try {
    if (!edit) {
      const { quickLook } = await import('../media/preview.js');
      const candidates = app.gallery.visibleItems.filter(row => !row.locked && !row.networkShare &&
        ['image', 'pdf', 'audio', 'video', 'text'].includes(category(row)));
      return await quickLook(candidates.includes(item) ? candidates : [item], item);
    }
    const [file, module] = await Promise.all([item.load({maxBytes}), import('../media/studio.js')]);
    const edited = await module.editImage(file, { accept: app.session.field.accept });
    if (!edited) return;
    applyPrepared(app, [item], [edited]);
    app.go('recent');
    notify('Edited copy selected. The original is unchanged.');
  } finally {
    app.session.resize(false);
  }
}
