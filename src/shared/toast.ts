// Sleight's toast for web pages: a dark, rounded message near the bottom of
// the window, in a closed shadow root so the page's styles can't reach it.

const STYLE = [
  'position:fixed', 'left:50%', 'bottom:28px', 'transform:translateX(-50%)', 'z-index:2147483647',
  'max-width:min(460px,calc(100vw - 32px))', 'box-sizing:border-box', 'padding:11px 16px', 'border-radius:12px',
  'background:rgba(24,26,31,.94)', 'color:#f4f5f7', '-webkit-backdrop-filter:blur(12px)', 'backdrop-filter:blur(12px)',
  'font:13px/1.45 "Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,sans-serif', 'letter-spacing:normal',
  'box-shadow:0 0 0 1px rgba(255,255,255,.08),0 12px 32px -8px rgba(0,0,0,.45)', 'pointer-events:none',
  'animation:fp-toast 200ms cubic-bezier(.16,1,.3,1)',
].join(';');
const KEYFRAMES = '@keyframes fp-toast{from{opacity:0;transform:translate(-50%,8px)}}@media (prefers-reduced-motion: reduce){div{animation:none!important}}';

/** A toast element, ready to append to the page. */
export function makeToast(text: string): HTMLElement {
  const host = document.createElement('sleight-toast');
  host.style.setProperty('all', 'initial', 'important');
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = KEYFRAMES;
  const box = document.createElement('div');
  box.setAttribute('role', 'status');
  box.textContent = text;
  box.style.cssText = STYLE;
  shadow.append(style, box);
  return host;
}
