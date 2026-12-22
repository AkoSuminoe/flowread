import { $, state, doc } from './state.mjs';

// smooth auto-scroll keeping the current word at the reading line
let scrollQueued = false;
let scrollInstant = false;
export function scheduleScroll(instant = false) {
  scrollInstant = scrollInstant || instant;
  if (scrollQueued) return;
  scrollQueued = true;
  requestAnimationFrame(() => {
    scrollQueued = false;
    const instantNow = scrollInstant;
    scrollInstant = false;
    const root = $('follow');
    updateMarker();
    if (!doc.words.length || !root.classList.contains('active') || state.marking) return;
    const el = doc.words[Math.min(doc.pointer, doc.words.length - 1)].el;
    const ratio = { top: 0.12, upper: 0.3, center: 0.5 }[state.focusPos] || 0.5;
    const top = el.offsetTop - root.clientHeight * ratio + el.offsetHeight / 2;
    root.scrollTo({ top: Math.max(0, top), behavior: instantNow ? 'auto' : 'smooth' });
  });
}

function updateMarker() {
  const m = $('lineMarker');
  if (!m) return;
  if (!doc.words.length || state.marker === 'off') { m.style.display = 'none'; return; }
  const el = doc.words[Math.min(doc.pointer, doc.words.length - 1)].el;
  m.style.display = 'block';
  m.style.top = (el.offsetTop - 3) + 'px';
  m.style.height = (el.offsetHeight + 6) + 'px';
}
window.addEventListener('resize', () => scheduleScroll(true));

export function readingRatio() { return { top: 0.12, upper: 0.26, center: 0.5 }[state.focusPos] || 0.26; }
export function manualScroll(delta) { $('follow').scrollBy({ top: delta, behavior: 'smooth' }); }
export function isManual() { return false; }
