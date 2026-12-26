import { fileType, formatSize } from '../shared/files.js';
import { element, objectURL } from './view-dom.js';
import { display, failure, refusal } from './view-file.js';

let dates;
// The page count or dimensions are known only once the file is open. They
// come early, because a narrow pane cuts off the end of this line.
function describe(item, measured) {
  dates ??= new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const suffix = item.name.match(/\.([a-z0-9]{1,5})$/i)?.[1].toUpperCase();
  return [suffix || fileType(item.name, item.type) || 'File', measured, formatSize(item.size),
    item.time && dates.format(item.time), item.folderName].filter(Boolean).join(' · ');
}

// One stage, one live preview. Showing a file ends the previous one, and all
// of its reads, decoders, URLs and listeners end with its signal.
//
// explain(reason, text) may return [label, action] for a file that cannot be
// shown. It also takes over telling assistive technology about the problem.
// busy(on) brackets the time a requested preview needs the machine.
export function createViewer({
  stage, tools, keys, title, details, thumbnail, explain, busy,
}) {
  const zoom = { index: 0 };
  let live = null;
  let item = null;
  let loading = false;

  function working(on) {
    if (loading === on) return;
    loading = on;
    stage.setAttribute('aria-busy', String(on));
    busy?.(on);
  }

  function say(text, reason) {
    const status = element('p', 'preview-message', text);
    if (!explain) status.setAttribute('role', 'status');
    const [label, action] = explain?.(reason, text) || [];
    if (action) {
      const button = element('button', 'btn', label);
      button.type = 'button';
      button.addEventListener('click', action);
      status.append(button);
    }
    keepFocus();
    stage.replaceChildren(status);
    tools.replaceChildren();
  }

  // Replacing a focused control must not drop the keyboard onto the page body.
  function keepFocus() {
    const active = document.activeElement;
    if (active && active !== stage && (tools.contains?.(active) || stage.contains?.(active))) {
      stage.focus({ preventScroll: true });
    }
  }

  function placeholder(thumb, signal) {
    let node;
    if (thumb) {
      node = element('img', 'preview-thumb');
      node.alt = '';
      node.draggable = false;
      node.src = objectURL(thumb, signal);
    } else node = element('p', 'preview-message', 'Loading preview…');
    keepFocus();
    stage.replaceChildren(node);
    tools.replaceChildren();
  }

  function show(next, { delay = 0, remote } = {}) {
    live?.abort();
    live = new AbortController();
    const { signal } = live;
    item = next;
    title.textContent = title.title = next.name;
    details.textContent = describe(next);
    stage.scrollLeft = stage.scrollTop = 0;
    const refused = refusal(next, { remote });
    if (refused) {
      working(false);
      return say(refused[1], refused[0]);
    }
    working(true);
    const thumb = thumbnail?.(next) || null;
    placeholder(thumb, signal);
    const view = {
      stage, tools, keys, signal, zoom, thumb,
      fact: text => { if (!signal.aborted) details.textContent = describe(next, text); },
      message: (text, reason) => { if (!signal.aborted) say(text, reason); },
    };
    const start = () => display(next, view).catch(error => {
      const [reason, text] = failure(next, error);
      view.message(text, reason);
    }).finally(() => {
      if (!signal.aborted) working(false);
    });
    if (!delay) return void start();
    const timer = setTimeout(start, delay);
    signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  }

  function stop() {
    live?.abort();
    live = item = null;
    working(false);
    keepFocus();
    stage.replaceChildren();
    tools.replaceChildren();
  }

  return {
    show, stop,
    // End the preview but leave a reason in its place.
    end(text, reason) { stop(); say(text, reason); },
    pause() { stage.querySelector?.('video, audio')?.pause(); },
    get item() { return item; },
  };
}
