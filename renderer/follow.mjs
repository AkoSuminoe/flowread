import { state, store, doc, emit, on } from './state.mjs';
import { hash } from './script-parser.mjs';
import { paint } from './reader-view.mjs';
import { updateSlideLabel } from './slides.mjs';
import { scheduleScroll } from './scroll-controller.mjs';
import { createTracker } from './tracker.mjs';
import { createPlayback } from './playback.mjs';

let tracker, loadedScript, scriptHash, saveTimer;
function ensureScript() {
  if (tracker && loadedScript !== state.script) scriptLoaded();
}
const blocked = () => state.editing || state.marking || state.mode !== 'follow';
const playback = createPlayback({
  pacing: state.pacing, wpm: state.wpm, blocked,
  clock: {
    now: () => performance.now(),
    request: fn => requestAnimationFrame(fn),
    cancel: id => cancelAnimationFrame(id),
  },
  onChange: value => emit('playback', value),
  cost() {
    const next = doc.pointer + 1;
    return next === doc.words.length || doc.words[next]?.s !== doc.words[doc.pointer]?.s ? 1.35 : 1;
  },
  advance() {
    ensureScript();
    if (doc.pointer >= doc.words.length) return false;
    setPointer(tracker.moveTo(doc.pointer + 1), 'timed');
    return doc.pointer < doc.words.length;
  },
});

function flush() {
  if (saveTimer === undefined) return;
  clearTimeout(saveTimer);
  saveTimer = undefined;
  store.set('position', JSON.stringify({ hash: scriptHash, pointer: doc.pointer }));
}
window.addEventListener('pagehide', flush);

function setPointer(pointer, reason, instant = false) {
  const prev = doc.pointer;
  if (prev !== pointer || reason === 'load') {
    doc.pointer = pointer;
    paint(prev, pointer);
    updateSlideLabel();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 300);
    emit('pointer', { pointer, prev, reason });
  }
  scheduleScroll(instant, reason === 'manual' || reason === 'undo' || reason === 'load');
}

function tracking(status = 'holding') {
  emit('tracking', { status, canUndo: tracker.canUndo });
}

export function handleTranscript(ev) {
  if (!tracker) return;
  if (blocked() || state.pacing !== 'voice' || getPlayback().status !== 'running') {
    tracker.ignore(ev);
    return;
  }
  ensureScript();
  const result = tracker.update(ev);
  if (result.changed) setPointer(result.pointer, result.reason);
  tracking(result.status);
}

export function scriptLoaded({ restore = false } = {}) {
  loadedScript = state.script;
  scriptHash = hash(loadedScript);
  tracker = createTracker(doc.words);
  let saved;
  if (restore) {
    try { saved = JSON.parse(store.get('position', 'null')); } catch { /* Invalid saved position. */ }
  }
  const start = saved?.hash === scriptHash && Number.isInteger(saved.pointer) ? saved.pointer : 0;
  playback.seek();
  setPointer(tracker.moveTo(start), 'load', true);
  emit('playback', getPlayback());
  tracking();
}

export function jumpTo(i) {
  ensureScript();
  if (!tracker) return;
  playback.seek();
  setPointer(tracker.moveTo(i), 'manual');
  tracking();
}
on('scrolled', i => {
  ensureScript();
  if (!tracker || i === doc.pointer) return;
  setPointer(tracker.moveTo(i), 'scroll');
  tracking();
});
export function nudge(n) { jumpTo(doc.pointer + n); }
export function restart() { playback.restart(); jumpTo(0); }
const sentenceAt = p => doc.sentences.findLastIndex(w => w <= p);
export function prevSentence() {
  const s = sentenceAt(doc.pointer);
  jumpTo(doc.sentences[doc.pointer - doc.sentences[s] > 2 ? s : Math.max(0, s - 1)] ?? 0);
}
export function nextSentence() { jumpTo(doc.sentences[sentenceAt(doc.pointer) + 1] ?? doc.words.length); }
export function undoJump() {
  ensureScript();
  if (!tracker?.canUndo) return;
  playback.seek();
  setPointer(tracker.undo(), 'undo');
  tracking();
}
export function togglePlay() { playback.toggle(state.countdown); }
export function startCountdown() { playback.startCountdown(state.countdown); }
export function setPacing(p) {
  state.pacing = p;
  store.set('pacing', p);
  playback.setPacing(p);
}
const PACINGS = ['voice', 'timed', 'scroll'];
export function nextPacing() { return PACINGS[(PACINGS.indexOf(state.pacing) + 1) % PACINGS.length]; }
export function setWpm(n) {
  state.wpm = Math.max(60, Math.min(260, n));
  store.set('wpm', String(state.wpm));
  playback.setWpm(state.wpm);
}
export function getPlayback() { return playback.snapshot(); }
