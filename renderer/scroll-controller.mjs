import { $, state, doc, on } from './state.mjs';
import { wordBox } from './reader-view.mjs';

let frame = null, motion, target, manualUntil = 0, manualPointer;
export function readingRatio() { return { top: 0.12, upper: 0.26, center: 0.5 }[state.focusPos] ?? 0.26; }
export function isManual() { return performance.now() < manualUntil; }

function stop() {
  if (frame !== null) cancelAnimationFrame(frame);
  frame = null;
  motion = null;
}

function suspend() {
  stop();
  target = undefined;
  manualUntil = performance.now() + 2500;
  manualPointer = doc.pointer;
}

export function manualScroll(deltaPx) {
  suspend();
  $('follow').scrollTop += deltaPx;
}

function reduced() {
  return document.documentElement.dataset.motion === 'reduced' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// Cubic Hermite interpolation carries the old velocity into the new path.
function sample(now) {
  const { start, duration, from, velocity } = motion;
  const u = Math.min(1, Math.max(0, (now - start) / duration));
  const d = target - from;
  return {
    top: from + d * u * u * (3 - 2 * u) + velocity * duration * u * (1 - u) ** 2,
    speed: 6 * d * u * (1 - u) / duration + velocity * (1 - u) * (1 - 3 * u),
    done: u === 1,
  };
}

function tick(now) {
  frame = null;
  if (state.marking || state.editing) {
    target = undefined;
    return stop();
  }
  const point = sample(now);
  if (point.done || reduced()) {
    $('follow').scrollTop = target;
    return stop();
  }
  $('follow').scrollTop = point.top;
  frame = requestAnimationFrame(tick);
}

export function scheduleScroll(instant = false, explicit = false) {
  if (explicit) {
    manualUntil = 0;
    manualPointer = undefined;
  }
  const root = $('follow');
  const marker = $('lineMarker');
  if (!doc.words.length || !root?.classList.contains('active') || state.marking || state.editing) {
    if (marker) marker.style.display = 'none';
    target = undefined;
    return stop();
  }
  const { top, height } = wordBox(Math.min(doc.pointer, doc.words.length - 1));
  if (marker) {
    marker.style.display = state.marker === 'off' ? 'none' : 'block';
    marker.style.top = (top - 3) + 'px';
    marker.style.height = (height + 6) + 'px';
  }
  if (isManual()) {
    manualPointer = doc.pointer;
    return;
  }
  if (manualPointer === doc.pointer) return;
  manualPointer = undefined;
  const next = Math.max(0, top + height / 2 - root.clientHeight * readingRatio());
  if (!instant && next === target && !(motion && reduced())) return;
  const now = performance.now();
  const { top: from, speed: velocity } = motion ? sample(now) : { top: root.scrollTop, speed: 0 };
  target = next;
  if (instant || (explicit && Math.abs(next - from) > 1.5 * root.clientHeight) || reduced() || Math.abs(next - from) < 0.5) {
    stop();
    if (root.scrollTop !== next) root.scrollTop = next;
    return;
  }
  const lines = Math.abs(next - from) / Math.max(1, height * state.lineHeight);
  motion = { start: now, from, velocity, duration: Math.min(450, 240 + Math.max(0, lines - 1) * 45) };
  if (frame === null) frame = requestAnimationFrame(tick);
}

window.addEventListener('wheel', event => {
  if ($('follow')?.contains(event.target)) suspend();
}, { passive: true, capture: true });
const realign = () => scheduleScroll(true);
window.addEventListener('resize', realign);
document.fonts?.addEventListener('loadingdone', realign);
on('view', realign);
