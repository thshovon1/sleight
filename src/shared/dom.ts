// Tiny DOM helpers for Sleight's extension pages (no framework, no innerHTML of data).

type Child = Node | string | null | undefined | false;

export interface ElProps {
  class?: string;
  text?: string;
  attrs?: Record<string, string>;
  hidden?: boolean;
  type?: string;
  title?: string;
  onClick?: (e: MouseEvent) => void;
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: ElProps = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.class) node.className = props.class;
  if (props.text !== undefined) node.textContent = props.text;
  if (props.hidden) node.hidden = true;
  if (props.type) node.setAttribute('type', props.type);
  if (props.title) node.title = props.title;
  if (props.attrs) for (const [k, v] of Object.entries(props.attrs)) node.setAttribute(k, v);
  if (props.onClick) node.addEventListener('click', props.onClick as EventListener);
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}

// One icon family: 16-unit grid, 1.5 px rounded strokes, drawn for Sleight.
const S = (body: string, vb = '0 0 16 16') =>
  `<svg viewBox="${vb}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

const SVG: Record<string, string> = {
  crop: S('<path d="M4.25 1.75v9.5a1 1 0 0 0 1 1h9"/><path d="M1.75 4.25h9a1 1 0 0 1 1 1v9"/>'),
  check: '<svg viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.6 6.3l2.2 2.2 4.6-4.9"/></svg>',
  close: S('<path d="M4.25 4.25l7.5 7.5M11.75 4.25l-7.5 7.5"/>'),
  folder: S('<path d="M1.75 4.5a1.25 1.25 0 0 1 1.25-1.25h3.1c.36 0 .7.15.93.42l1.02 1.16h4.95a1.25 1.25 0 0 1 1.25 1.25v5.92a1.25 1.25 0 0 1-1.25 1.25H3a1.25 1.25 0 0 1-1.25-1.25z"/><path d="M1.75 6.5h12.5"/>'),
  gear: S('<path d="M6.63 3.45l.1-1.72h2.54l.1 1.72a4.75 4.75 0 0 1 1.88 1.09l1.55-.77 1.27 2.19-1.45.96a4.75 4.75 0 0 1 0 2.16l1.45.96-1.27 2.19-1.55-.77a4.75 4.75 0 0 1-1.88 1.09l-.1 1.72H6.73l-.1-1.72a4.75 4.75 0 0 1-1.88-1.09l-1.55.77-1.27-2.19 1.45-.96a4.75 4.75 0 0 1 0-2.16l-1.45-.96 1.27-2.19 1.55.77a4.75 4.75 0 0 1 1.88-1.09z"/><circle cx="8" cy="8" r="1.85"/>'),
  more: '<svg viewBox="0 0 16 16" aria-hidden="true" fill="currentColor"><circle cx="3.5" cy="8" r="1.25"/><circle cx="8" cy="8" r="1.25"/><circle cx="12.5" cy="8" r="1.25"/></svg>',
  clipboard: S('<rect x="3" y="2.75" width="10" height="11.5" rx="1.75"/><path d="M5.75 2.75V2.5a.75.75 0 0 1 .75-.75h3a.75.75 0 0 1 .75.75v.25a.75.75 0 0 1-.75.75h-3a.75.75 0 0 1-.75-.75z"/><path d="M5.75 7.25h4.5M5.75 10h3"/>'),
  download: S('<path d="M8 2v7.5M4.75 6.5 8 9.75l3.25-3.25"/><path d="M2.25 10.5v1.75c0 .69.56 1.25 1.25 1.25h9c.69 0 1.25-.56 1.25-1.25V10.5"/>'),
  save: S('<path d="M8 2v7.5M4.75 6.5 8 9.75l3.25-3.25"/><path d="M2.25 10.5v1.75c0 .69.56 1.25 1.25 1.25h9c.69 0 1.25-.56 1.25-1.25V10.5"/>'),
  trash: S('<path d="M2.75 4.25h10.5M6.25 4.25V3c0-.41.34-.75.75-.75h2c.41 0 .75.34.75.75v1.25"/><path d="M4 4.25l.6 8.4c.05.62.57 1.1 1.2 1.1h4.4c.63 0 1.15-.48 1.2-1.1l.6-8.4"/>'),
  capture: S('<path d="M1.75 5V3.25c0-.83.67-1.5 1.5-1.5H5M11 1.75h1.75c.83 0 1.5.67 1.5 1.5V5M14.25 11v1.75c0 .83-.67 1.5-1.5 1.5H11M5 14.25H3.25c-.83 0-1.5-.67-1.5-1.5V11"/><rect x="4.75" y="5.25" width="6.5" height="5.5" rx="1"/>'),
  chevron: S('<path d="M6 3.75 10.25 8 6 12.25"/>'),
  external: S('<path d="M9.25 2.25h4.5v4.5M13.5 2.5 7.75 8.25"/><path d="M12 9.5v2.75c0 .83-.67 1.5-1.5 1.5H3.75c-.83 0-1.5-.67-1.5-1.5V5.5c0-.83.67-1.5 1.5-1.5H6.5"/>'),
  keyboard: S('<rect x="1.75" y="4" width="12.5" height="8" rx="1.5"/><path d="M4.5 6.75h.01M7 6.75h.01M9.5 6.75h.01M12 6.75h.01M5.5 9.5h5"/>'),
  shield: S('<path d="M8 1.75 2.75 3.75v4c0 3.1 2.2 5.4 5.25 6.5 3.05-1.1 5.25-3.4 5.25-6.5v-4z"/><path d="m5.75 8 1.6 1.6 2.9-3.1"/>'),
  globe: S('<circle cx="8" cy="8" r="6.25"/><path d="M1.75 8h12.5M8 1.75c1.7 1.75 2.5 3.83 2.5 6.25S9.7 12.5 8 14.25C6.3 12.5 5.5 10.42 5.5 8S6.3 3.5 8 1.75z"/>'),
  image: S('<rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.75"/><circle cx="5.6" cy="6.3" r="1.1"/><path d="m2.25 11.75 3.6-3.6a1 1 0 0 1 1.4 0l1.5 1.5 1.6-1.6a1 1 0 0 1 1.4 0l2.5 2.5"/>'),
  warn: S('<path d="M8 2.25 1.75 13.25h12.5z"/><path d="M8 6.5v3M8 11.5h.01"/>'),
  file: '<svg viewBox="0 0 36 44" aria-hidden="true"><path d="M7 1.5h16.6c.6 0 1.17.24 1.6.66l8.64 8.64c.42.43.66 1 .66 1.6V39A3.5 3.5 0 0 1 31 42.5H7A3.5 3.5 0 0 1 3.5 39V5A3.5 3.5 0 0 1 7 1.5z" fill="var(--file-bg)" stroke="var(--file-line)" stroke-width="1.25"/><path d="M23.5 1.75V9a3 3 0 0 0 3 3h7.25" fill="var(--file-fold)" stroke="var(--file-line)" stroke-width="1.25" stroke-linejoin="round"/></svg>',
};

export function icon(name: keyof typeof SVG): SVGElement {
  const tpl = document.createElement('template');
  tpl.innerHTML = SVG[name] ?? '';
  return tpl.content.firstElementChild as SVGElement;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatWhen(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (sameDay) return `Today ${time}`;
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' })} ${time}`;
}

export function isMac(): boolean {
  return /Mac|iPhone|iPad/.test(navigator.platform);
}

export function pasteShortcut(): string {
  return isMac() ? '⌘V' : 'Ctrl+V';
}

/** The system's own keys for a screenshot to the clipboard, where there is one. */
export function screenshotShortcut(): string {
  if (isMac()) return '⌃⇧⌘4';
  return /Win/.test(navigator.platform) ? 'Win+Shift+S' : '';
}

/** Put the named icon at the start of every element with data-icon="name". */
export function hydrateIcons(root: ParentNode = document): void {
  for (const node of root.querySelectorAll<HTMLElement>('[data-icon]')) {
    const name = node.dataset['icon'] as keyof typeof SVG;
    if (SVG[name] && !node.querySelector(':scope > svg')) node.prepend(icon(name));
  }
}
