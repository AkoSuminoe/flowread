const SVG_NS = 'http://www.w3.org/2000/svg';

// 16px grid, 1.5px stroke, round caps and joins.
const PATHS = {
  play: ['M5 3.5L12.5 8L5 12.5V3.5Z'],
  pause: ['M5.5 3.5V12.5', 'M10.5 3.5V12.5'],
  prev: ['M4 4V12', 'M12 4L7 8L12 12V4Z'],
  undo: ['M4.5 6.5H10A3 3 0 0 1 10 12.5H7.5', 'M7 4L4.5 6.5L7 9'],
  restart: ['M3.5 8A4.5 4.5 0 1 0 5 4.65L3.5 6', 'M3.5 3.5V6H6'],
  timer: ['M8 9V6.25', 'M6.5 2.5H9.5', 'M8 4.25A4.75 4.75 0 1 0 8 13.75A4.75 4.75 0 1 0 8 4.25Z'],
  mic: ['M8 2.75A2 2 0 0 0 6 4.75V8A2 2 0 0 0 10 8V4.75A2 2 0 0 0 8 2.75Z', 'M4.25 7.75A3.75 3.75 0 0 0 11.75 7.75', 'M8 11.5V13.5', 'M6 13.5H10'],
  clock: ['M8 2.75A5.25 5.25 0 1 0 8 13.25A5.25 5.25 0 1 0 8 2.75Z', 'M8 5.25V8L10 9.25'],
  ghost: ['M3 6V4.5A1.5 1.5 0 0 1 4.5 3H6', 'M10 3H11.5A1.5 1.5 0 0 1 13 4.5V6', 'M13 10V11.5A1.5 1.5 0 0 1 11.5 13H10', 'M6 13H4.5A1.5 1.5 0 0 1 3 11.5V10', 'M6 6L10.5 7.75L8.25 8.5L7.5 10.75L6 6Z'],
  edit: ['M11.2 2.8A1.5 1.5 0 0 1 13.3 4.9L6.4 11.8L3.25 12.75L4.2 9.6L11.2 2.8Z'],
  settings: ['M2.75 4.75H5.5', 'M8.5 4.75H13.25', 'M7 3.25A1.5 1.5 0 1 0 7 6.25A1.5 1.5 0 1 0 7 3.25Z', 'M2.75 11.25H9.5', 'M12.5 11.25H13.25', 'M11 9.75A1.5 1.5 0 1 0 11 12.75A1.5 1.5 0 1 0 11 9.75Z'],
  scroll: ['M5 6L8 3L11 6', 'M5 10L8 13L11 10'],
  chevronDown: ['M4.5 6.25L8 9.75L11.5 6.25'],
  check: ['M3.75 8.25L6.5 11L12.25 5'],
  minus: ['M4 8H12'],
  plus: ['M8 4V12', 'M4 8H12'],
  trash: ['M3.5 4.75H12.5', 'M6.25 4.75V3.5A0.75 0.75 0 0 1 7 2.75H9A0.75 0.75 0 0 1 9.75 3.5V4.75', 'M4.75 4.75L5.3 12.25A1 1 0 0 0 6.3 13.25H9.7A1 1 0 0 0 10.7 12.25L11.25 4.75'],
  reset: ['M4.25 6.5A4.25 4.25 0 1 1 4.5 10', 'M4.25 3.5V6.5H7.25'],
  close: ['M4.5 4.5L11.5 11.5', 'M11.5 4.5L4.5 11.5'],
  refresh: ['M12.5 8A4.5 4.5 0 1 1 11.1 4.75L12.5 6', 'M12.5 3.5V6H10'],
  download: ['M8 3V10.25', 'M5.25 7.5L8 10.25L10.75 7.5', 'M3.25 11.25V12.25A1 1 0 0 0 4.25 13.25H11.75A1 1 0 0 0 12.75 12.25V11.25'],
  checkCircle: ['M8 2.75A5.25 5.25 0 1 0 8 13.25A5.25 5.25 0 1 0 8 2.75Z', 'M5.75 8.25L7.25 9.75L10.5 6.5'],
  shield: ['M8 2.5L12.75 4.25V7.75C12.75 10.5 10.75 12.5 8 13.5C5.25 12.5 3.25 10.5 3.25 7.75V4.25L8 2.5Z'],
  alert: ['M8 2.75A5.25 5.25 0 1 0 8 13.25A5.25 5.25 0 1 0 8 2.75Z', 'M8 5.5V8.5', 'M8 10.75V10.85'],
  offline: ['M3 3L13 13', 'M5 8.5A4.75 4.75 0 0 1 8.6 6.75', 'M11.25 8.75A4.75 4.75 0 0 0 10.1 7.6', 'M6.75 10.5A2 2 0 0 1 9.25 10.5', 'M8 12.35V12.45'],
};

export function icon(name, { size = 16, className = '' } = {}) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.5');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  if (className) svg.setAttribute('class', className);
  for (const d of PATHS[name] || []) {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  }
  return svg;
}

export function setIcon(el, name, opts) {
  if (!el) return;
  el.textContent = '';
  el.appendChild(icon(name, opts));
}
