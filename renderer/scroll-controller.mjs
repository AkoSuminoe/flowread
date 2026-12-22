import { $, state, doc, on, emit } from './state.mjs';
import { wordBox } from './reader-view.mjs';

const GLIDE_MS = 85; // time constant: most of the way in a fifth of a second, then a soft stop
let frame = null, motion, target, manualUntil = 0, manualPointer, glide = null;
export function readingRatio() { return { top: 0.12, upper: 0.26, center: 0.5 }[state.focusPos] ?? 0.26; }
export function isManual() { return performance.now() < manualUntil; }

function stop() {
  if (frame !== null) cancelAnimationFrame(frame);
  frame = null;
  motion = null;
  glide = null;
}

function suspend() {
  stop();
  hold();
}

// Your own scrolling wins for a moment.
function hold() {
  target = undefined;
  manualUntil = performance.now() + 2500;
  manualPointer = doc.pointer;
}

// Glides towards the new place. Turning the wheel again moves the goal, so quick turns add up.
export function manualScroll(deltaPx) {
  const root = $('follow');
  const position = glide?.position ?? root.scrollTop;
  const goal = Math.max(0, Math.min(root.scrollHeight - root.clientHeight, (glide?.goal ?? position) + deltaPx));
  if (glide && !reduced()) { // Only the goal moves: a fast wheel must not hold back the next frame.
    glide.goal = goal;
    hold();
    return;
  }
  suspend();
  if (reduced()) {
    root.scrollTop = goal;
    return;
  }
  glide = { position, goal, last: performance.now() };
  frame = requestAnimationFrame(glideOn);
}

// Moves one step closer; true when it has arrived.
function approach(box, g, now) {
  const elapsed = Math.min(50, Math.max(0, now - g.last));
  g.last = now;
  g.position += (g.goal - g.position) * (1 - Math.exp(-elapsed / GLIDE_MS));
  const done = Math.abs(g.goal - g.position) < 0.5;
  box.scrollTop = done ? g.goal : g.position;
  return done;
}

function glideOn(now) {
  if (approach($('follow'), glide, now)) return stop();
  frame = requestAnimationFrame(glideOn);
}

// The same glide for the editor, settings and other boxes. Returns where it will stop.
let boxGlide = null;
export function glideBox(box, deltaPx) {
  const running = boxGlide?.box === box ? boxGlide : null;
  const position = running?.position ?? box.scrollTop;
  const goal = Math.max(0, Math.min(box.scrollHeight - box.clientHeight, (running?.goal ?? position) + deltaPx));
  if (running && !reduced()) {
    running.goal = goal;
    return goal;
  }
  stopBox();
  if (reduced()) {
    box.scrollTop = goal;
    return goal;
  }
  const g = boxGlide = { box, position, goal, last: performance.now() };
  const step = now => {
    if (approach(box, g, now)) boxGlide = null;
    else g.frame = requestAnimationFrame(step);
  };
  g.frame = requestAnimationFrame(step);
  return goal;
}

function stopBox() {
  if (boxGlide) cancelAnimationFrame(boxGlide.frame);
  boxGlide = null;
}

// One turn of the wheel moves about two and a half lines, whatever the text size.
export function wheelStep(notches) {
  return notches * Math.max(60, 2.5 * state.fontSize * state.lineHeight);
}

// The word that starts the line nearest to the reading line.
function wordAtReadingLine() {
  const root = $('follow');
  const y = root.scrollTop + root.clientHeight * readingRatio();
  const halfLine = state.fontSize * state.lineHeight / 2;
  let low = 0, high = doc.words.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    const { top, height } = wordBox(mid);
    if (top + height / 2 + halfLine < y) low = mid + 1;
    else high = mid;
  }
  // Below the last line the search ends on its last word.
  const { top } = wordBox(low);
  while (low > 0 && Math.abs(wordBox(low - 1).top - top) < halfLine) low--;
  return low;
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
  if (instant && state.pacing === 'scroll') {
    // The layout changed and nothing else will bring your place back to the reading line.
    if (glide) return;
    manualUntil = 0;
  } else if (isManual()) {
    manualPointer = doc.pointer;
    return;
  } else if (manualPointer === doc.pointer) return;
  manualPointer = undefined;
  const next = Math.max(0, top + height / 2 - root.clientHeight * readingRatio());
  if (!instant && next === target && !(motion && reduced())) return;
  if (glide) stop(); // A jump wins over a wheel that is still gliding.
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
  if (boxGlide?.box.contains(event.target)) stopBox();
}, { passive: true, capture: true });
// Without speech or a set speed, your own scrolling decides where you are in the script.
window.addEventListener('scroll', event => {
  if (state.pacing !== 'scroll' || event.target !== $('follow') || !doc.words.length || !isManual()) return;
  if (state.marking || state.editing) return;
  emit('scrolled', wordAtReadingLine());
}, { passive: true, capture: true });
const realign = () => scheduleScroll(true);
window.addEventListener('resize', realign);
document.fonts?.addEventListener('loadingdone', realign);
on('view', realign);
