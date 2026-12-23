import { glyphs } from './glyphs.js';

const svgNS = 'http://www.w3.org/2000/svg';
function shape(type, attributes) {
  const element = document.createElementNS(svgNS, type);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  return element;
}

export function icon(name, size = 18) {
  const svg = shape('svg', {
    width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    'aria-hidden': 'true', focusable: 'false',
  });
  for (const [type, attrs] of glyphs[name] ?? glyphs.file) svg.append(shape(type, attrs));
  return svg;
}

export function icons(root = document) {
  for (const el of root.querySelectorAll('[data-icon]')) {
    if (!el.querySelector(':scope > svg')) el.prepend(icon(el.dataset.icon, Number(el.dataset.size) || 18));
  }
}
