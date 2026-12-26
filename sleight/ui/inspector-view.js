import { control } from '../media/view-dom.js';
import { button, element } from './elements.js';

// The pane's fixed parts. Back belongs to the single pane, where it is the way
// out. The heading and the plain close button belong to the split layout.
export function buildView(root, { close, step, enlarge, act }) {
  const back = button('btn ghost inspector-back', 'Back to files', close, 'Back');
  const heading = element('strong', 'inspector-heading', 'Preview');
  const previous = control('chevronLeft', 'Previous file', () => step(-1), 'ArrowUp');
  const counter = element('span', 'inspector-count');
  const next = control('chevron', 'Next file', () => step(1), 'ArrowDown');
  const expand = control('expand', 'Open full preview', enlarge);
  const exit = control('x', 'Close preview (Esc)', close, 'Escape');
  const files = element('nav', 'preview-files', previous, counter, next);
  files.setAttribute('aria-label', 'Browse files');

  const stage = element('div', 'preview-stage');
  stage.tabIndex = 0;
  stage.setAttribute('role', 'group');
  stage.setAttribute('aria-label', 'File preview');
  const tools = element('div', 'preview-bar preview-tools');
  const title = element('bdi', 'inspector-name');
  const details = element('small', 'inspector-details');
  const action = element('button', 'btn inspector-action');
  action.type = 'button';
  action.addEventListener('click', act);
  const status = element('p', 'sr-only');
  status.setAttribute('aria-live', 'polite');

  root.replaceChildren(
    element('header', 'inspector-bar', back, heading, files, expand, exit),
    stage, tools, element('div', 'inspector-caption', title, details), action, status);
  return { back, heading, previous, counter, next, expand, exit, stage, tools, title, details, action, status };
}
