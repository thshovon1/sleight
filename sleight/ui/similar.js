import { versionGroups } from '../core/selection.js';
import { comparisonPlan } from '../core/similar.js';
import { formatSize } from '../shared/files.js';
import { loadStyle } from '../shared/styles.js';
import { button, element, tool } from './elements.js';
import { pressOnce, sheetStyle } from './sheets.js';

const dates = new Intl.DateTimeFormat(undefined, {dateStyle: 'medium', timeStyle: 'short'});

function row(item, newest, selected, choose) {
  const info = [newest && 'Newest', formatSize(item.size), item.time && dates.format(item.time),
    item.folderName || item.source].filter(Boolean).join(' · ');
  const label = item.locked ? 'Locked' : selected ? 'Selected' : 'Select';
  const control = button('similar-file', [label, item.name, info].join(' · '), () => choose(item),
    element('span', '', element('bdi', '', item.name), element('small', '', info)),
    element('strong', '', label));
  control.disabled = item.locked || selected;
  return control;
}

// Render one batch at a time, even if a folder contains hundreds of versions.
function renderGroups(container, groups, type, selected, choose) {
  const entries = groups.flatMap((group, index) => {
    const sorted = group.toSorted((a,b) => (b.time || 0) - (a.time || 0));
    const newest = sorted[0].time && sorted[0].time > (sorted[1].time || 0);
    return sorted.map((item, position) => ({item, index, newest: newest && position === 0}));
  });
  let cursor = 0;
  const more = button('btn ghost', 'Show more files', () => next(true), 'Show more');
  function next(restoreFocus) {
    let first;
    let group;
    more.remove();
    for (const {index, item, newest} of entries.slice(cursor, cursor + 24)) {
      if (group !== index) {
        group = index;
        container.append(element('h3', '', type + ' · ' + (index + 1) + ' of ' + groups.length));
      }
      const control = row(item, newest, selected(item), choose);
      if (!control.disabled) first ??= control;
      container.append(control);
      cursor++;
    }
    if (cursor < entries.length) container.append(more);
    if (restoreFocus) first?.focus();
  }
  next(false);
}

export async function reviewSimilar(app) {
  await Promise.all([sheetStyle(), loadStyle(new URL('./similar.css', import.meta.url).href)]);
  const items = app.gallery.visibleItems;
  const names = versionGroups(items);
  const plan = comparisonPlan(items);
  const selected = item => app.selection.has(app.catalog.choice(item).id);
  const current = item => app.catalog.get(item.source === 'edit' ? 'local' : item.source).includes(item);
  const controller = new AbortController();
  const stop = () => controller.abort();
  const dialog = element('dialog', 'sheet similar');
  pressOnce(dialog);
  const title = 'Review similar files';
  dialog.setAttribute('aria-label', title);
  const close = tool('x', 'Close review', () => {
    stop();
    dialog.close();
  });
  dialog.addEventListener('cancel', stop, {once: true});
  const status = element('p');
  status.setAttribute('role', 'status');
  const results = element('div', 'similar-results');
  let chosen;
  function choose(item) {
    chosen = item;
    dialog.close();
  }

  const check = button('btn', 'Check for exact matches', async () => {
    check.hidden = true;
    results.hidden = true;
    close.focus();
    try {
      const {checked, skipped, groups} = await plan.compare({
        signal: controller.signal, current,
        onProgress: (index, total) => { status.textContent = 'Comparing file ' + index + ' of ' + total + '…'; },
      });
      if (!dialog.open) return;
      status.textContent = 'Checked ' + checked + ' of ' + plan.count + ' files using SHA-256.' +
        (skipped ? ' Skipped ' + skipped + ' unavailable.' : '') +
        (groups.length ? '' : ' No matches found among checked files.');
      const exact = element('div', 'similar-exact');
      renderGroups(exact, groups, 'Matching content', selected, choose);
      if (names.length) results.prepend(exact);
      else results.replaceChildren(exact);
    } catch (error) {
      if (error.name !== 'AbortError') status.textContent = 'File comparison unavailable.';
    } finally {
      results.hidden = false;
    }
  }, 'Check ' + plan.count + ' files for exact matches');
  check.hidden = !plan.count;
  status.textContent = plan.count ?
    'Compare same-size files in these results locally. Up to 24 files, 8 MiB each and 48 MiB total.' +
      (plan.limited ? ' Narrow your search to check more.' : '') :
    'No eligible same-size pairs to compare. Only readable local files up to 8 MiB qualify.';
  if (names.length) renderGroups(results, names, 'Similar names', selected, choose);
  else results.append(element('p', '', 'No similar names in these results.'));

  dialog.append(element('div', 'sheet-head', element('h2', '', title), close), status, check, results);
  document.body.append(dialog);
  window.addEventListener('pagehide', stop, {once: true});
  try {
    const done = new Promise(resolve => dialog.addEventListener('close', resolve, {once: true}));
    dialog.showModal();
    await done;
  } finally {
    stop();
    window.removeEventListener('pagehide', stop);
    dialog.remove();
  }
  if (chosen) {
    if (!current(chosen)) throw new Error('This file changed. Refresh and choose it again.');
    await app.selectForReview(app.catalog.choice(chosen));
  }
}
