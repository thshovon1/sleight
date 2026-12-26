import { control, element, plainKey } from './view-dom.js';

const steps = [1, 1.5, 2, 3, 4];

// Fit the original proportions to the current stage, then zoom relative to fit.
export function addZoom({ keys, stage, tools, signal, zoom }, visual) {
  const less = control('minus', 'Zoom out', () => resize(zoom.index - 1), '-');
  const more = control('plus', 'Zoom in', () => resize(zoom.index + 1), 'Plus');
  const reset = element('button', 'btn ghost', 'Fit');
  reset.type = 'button';
  reset.title = 'Fit to window (0)';
  reset.setAttribute('aria-keyshortcuts', '0');
  reset.addEventListener('click', () => resize(0));
  tools.append(less, reset, more);

  visual.addEventListener('dblclick', () => resize(zoom.index ? 0 : 2), { signal });
  keys.addEventListener('keydown', event => {
    if (!plainKey(event) || !['+', '=', '-', '0'].includes(event.key)) return;
    event.preventDefault();
    resize(event.key === '0' ? 0 : zoom.index + (event.key === '-' ? -1 : 1));
  }, { signal });

  function resize(next = zoom.index) {
    if (signal.aborted) return;
    const index = Math.max(0, Math.min(next, steps.length - 1));
    zoom.index = index;
    const width = visual.naturalWidth || visual.width;
    const height = visual.naturalHeight || visual.height;
    const fit = Math.min((stage.clientWidth - 24) / width, (stage.clientHeight - 24) / height, 1);
    visual.style.width = Math.max(1, Math.floor(width * fit * steps[index])) + 'px';
    if ((index === 0 && document.activeElement === less) ||
        (index === steps.length - 1 && document.activeElement === more)) reset.focus();
    less.disabled = index === 0;
    more.disabled = index === steps.length - 1;
    reset.textContent = index ? steps[index] + '×' : 'Fit';
    stage.scrollLeft = (stage.scrollWidth - stage.clientWidth) / 2;
    stage.scrollTop = (stage.scrollHeight - stage.clientHeight) / 2;
  }

  const observer = new ResizeObserver(() => resize());
  observer.observe(stage);
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  resize();
  return resize;
}
