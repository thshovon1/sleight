import { byId, notify, button, element } from './elements.js';
import { menu, pressOnce } from './sheets.js';

// Keep content extraction an explicit operation, isolated to this picker.
export async function indexContents(app) {
  const available = typeof globalThis.TextDetector === 'function';
  const choice = await menu('Search inside files?',
    'Read up to 24 files in the current tab and type filter, regardless of your search phrase. ' +
    'Include text files and the first four pages of each PDF. ' +
    (available ? 'You can also use browser text recognition for images and scanned covers. ' :
      'Image text recognition is unavailable in this browser. ') +
    'The index is cleared when you close the picker.', [
      ['text', 'search', 'Read files locally'],
      available && ['ocr', 'image', 'Also recognize image text'],
      ['cancel', 'x', 'Cancel'],
    ]);
  if (choice !== 'text' && choice !== 'ocr') return;
  const controller = new AbortController();
  const stop = () => controller.abort();
  const panel = element('dialog', 'sheet indexing');
  pressOnce(panel);
  panel.setAttribute('aria-label', 'Reading file contents');
  const progress = element('progress');
  const label = element('p', '', 'Preparing search…');
  label.setAttribute('role', 'status');
  panel.append(label, progress, button('btn ghost cancel', 'Stop reading', stop, 'Stop'));
  panel.addEventListener('cancel', event => { event.preventDefault(); stop(); });
  window.addEventListener('pagehide', stop, {once:true});
  document.body.append(panel);
  panel.showModal();
  try {
    const result = await app.catalog.indexContents(app.source, {
      kind: byId('kind').value, signal: controller.signal, recognizeImages: choice === 'ocr',
      onProgress({done,total}) {
        label.textContent = 'Reading files · ' + done + ' of ' + total;
        progress.max = total || 1;
        progress.value = done;
      },
    });
    let message = result.indexed ? 'Search now includes text from ' + result.indexed +
      (result.indexed === 1 ? ' file.' : ' files.') : 'No readable text found.';
    if (choice === 'ocr' && !result.ocrSupported) message += ' Image text recognition unavailable.';
    if (result.limited) message += ' Narrow the type filter to scan a smaller set.';
    if (result.skipped) message += ' Skipped ' + result.skipped + '.';
    app.indexed ||= result.indexed > 0;
    notify(message);
  } catch (error) {
    if (error.name !== 'AbortError') throw error;
    notify('Stopped reading. No new text was added.');
  } finally {
    panel.close();
    panel.remove();
    window.removeEventListener('pagehide', stop);
    app.draw();
    byId('query').focus({preventScroll:true});
  }
}
