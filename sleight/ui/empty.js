import { icon } from '../shared/icons.js';
import { button, element } from './elements.js';

export const pasteKey = /Mac/.test(navigator.platform) ? '⌘V' : 'Ctrl+V';

const labels = {
  recent: ['No matching files yet', 'Add files from this computer or paste a file here.'],
  pinned: ['Pin a file for next time', 'In Recent, open a file’s menu and choose Pin a copy.'],
  history: ['No saved clipboard files', 'Temporary copies appear here for up to 30 minutes.'],
  folder: ['No files available', 'Connect or reauthorize a folder in Settings.'],
};

const action = (label, run, ...children) => button('btn', label, run, ...children, label);

// Every empty list says why it is empty and offers the next step.
export function emptyState({ source, filtered, accept, view, actions }) {
  if (view.loading) return element('div', 'empty', 'Loading files…');
  if (view.error) {
    return element('div', 'empty', icon('alert'), view.error, action('Try again', actions.refresh));
  }
  if (filtered) {
    return element('div', 'empty', icon('search'), 'No files match the search and filter.',
      action('Clear filters', actions.reset));
  }
  const add = () => action('Add files', actions.import, icon('plus', 16));
  if (view.quick.length) return element('div', 'empty', 'Drop files here or paste another file.', add());
  const [title, reason] = labels[source];
  const blank = element('div', 'empty', icon(source === 'pinned' ? 'pin' : 'folder', 22), element('b', '', title),
    view.excluded ? 'This field accepts ' + accept.slice(0, 100) + '.' : reason);
  if (source === 'folder') blank.append(action('Manage folders', actions.settings));
  if (source === 'recent') blank.append(add());
  return blank;
}
