import { state, store, doc, emit } from './state.mjs';
import { hash } from './script-parser.mjs';
import { paint } from './reader-view.mjs';
import { updateSlideLabel } from './slides.mjs';
import { scheduleScroll } from './scroll-controller.mjs';
import { followTranscript, resetTracker } from './tracker.mjs';

// Scaffold: v1 tracking behind the final interface.
const playback = { status: 'running', pacing: state.pacing, countdown: 0 };

export function setPointer(p, reason = 'speech') {
  p = Math.max(0, Math.min(doc.words.length, p));
  const prev = doc.pointer;
  if (p !== prev) {
    doc.pointer = p;
    paint(prev, p);
    updateSlideLabel();
    store.set('position', JSON.stringify({ hash: hash(state.script), pointer: p }));
    emit('pointer', { pointer: p, prev, reason });
  }
  scheduleScroll();
}

export function handleTranscript(ev) {
  if (playback.status === 'running') followTranscript(ev.text, ev.isFinal);
}
export function scriptLoaded() { doc.consumed = 0; resetTracker(); }
export function jumpTo(p) { scriptLoaded(); setPointer(p, 'manual'); scheduleScroll(true); }
export function nudge(n) { jumpTo(doc.pointer + n); }
export function restart() { jumpTo(0); }
const sentenceAt = (p) => doc.sentences.findLastIndex((w) => w <= p);
export function prevSentence() {
  const s = sentenceAt(doc.pointer);
  jumpTo(doc.sentences[doc.pointer - doc.sentences[s] > 2 ? s : Math.max(0, s - 1)] ?? 0);
}
export function nextSentence() { jumpTo(doc.sentences[sentenceAt(doc.pointer) + 1] ?? doc.words.length); }
export function undoJump() {}
export function togglePlay() {
  playback.status = playback.status === 'running' ? 'paused' : 'running';
  emit('playback', { ...playback });
}
export function startCountdown() {}
export function setPacing(p) { state.pacing = playback.pacing = p; store.set('pacing', p); emit('playback', { ...playback }); }
export function setWpm(n) { state.wpm = Math.max(60, Math.min(260, n)); store.set('wpm', String(state.wpm)); }
export function getPlayback() { return { ...playback }; }
