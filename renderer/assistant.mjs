import { api, $, state, on } from './state.mjs';
import { status } from './chrome.mjs';
import { glideBox, manualScroll, wheelStep } from './scroll-controller.mjs';

const MAX_LINES = 500;
const finals = [];
let autoScrollTranscript = true;
let askCount = 0;
let currentAskId = null; // only events of this question are shown
let lastSig = null;

function handleTranscript(text, isFinal) {
  const sig = `${isFinal ? '1' : '0'}|${text}`;
  if (sig === lastSig) return;
  lastSig = sig;
  queueMicrotask(() => { lastSig = null; });

  const box = $('transcript');
  const linesEl = $('transcriptLines');
  const interim = $('interim');
  $('transcriptHint').hidden = true;

  if (isFinal) {
    const t = String(text || '').trim();
    interim.textContent = '';
    if (t) {
      finals.push(t);
      const div = document.createElement('div');
      div.className = 'line';
      div.textContent = t;
      linesEl.appendChild(div);

      while (finals.length > MAX_LINES) finals.shift();
      while (linesEl.childElementCount > MAX_LINES && linesEl.firstElementChild) {
        linesEl.firstElementChild.remove();
      }

      autoScrollTranscript = true;
      if (state.mode === 'assist' && /[?？]\s*$/.test(t)) ask();
    }
  } else {
    interim.textContent = text || '';
  }

  if (autoScrollTranscript) box.scrollTop = box.scrollHeight;
}

export function onAssistTranscript(text, isFinal) {
  handleTranscript(text, isFinal);
}

on('transcript', (ev) => {
  if (ev) handleTranscript(ev.text, !!ev.isFinal);
});

export function ask() {
  const lines = finals.slice(-12);
  const pending = $('interim').textContent.trim();
  if (pending) lines.push(pending);
  if (!lines.length) {
    status('Transcript is empty — speak or switch audio source to capture questions.', { info: true, ms: 3000 });
    return;
  }
  const wrap = $('answerWrap');
  const a = $('answer');
  wrap.hidden = false;
  a.className = 'thinking';
  a.textContent = 'Thinking…';
  currentAskId = ++askCount;
  api.claude.ask(lines, currentAskId);
}

api.claude.onEvent((ev) => {
  if (!ev || currentAskId === null || ev.id !== currentAskId) return;
  const a = $('answer');

  if (ev.type === 'error') {
    currentAskId = null;
    a.className = 'error';
    a.textContent = ev.message ? `Claude error: ${ev.message}` : 'Claude request failed.';
    return;
  }

  if (ev.type === 'delta') {
    if (a.classList.contains('thinking')) {
      a.className = '';
      a.textContent = '';
    }
    a.textContent += ev.text || '';
    a.scrollTop = a.scrollHeight;
  } else if (ev.type === 'done') {
    if (a.classList.contains('thinking')) {
      a.className = '';
      a.textContent = '(No response)';
    }
    currentAskId = null;
  }
});

export function clearAssist() {
  currentAskId = null;
  api.claude.cancel();

  finals.length = 0;
  $('transcriptLines').textContent = '';
  $('interim').textContent = '';
  $('transcriptHint').hidden = false;
  $('answer').textContent = '';
  $('answer').className = '';
  $('answerWrap').hidden = true;
  autoScrollTranscript = true;
}

// Scrolls whatever is on screen: release notes, settings, editor, transcript or script.
function scrollView(delta) {
  let box = null;
  if (state.whatsNew) box = $('whatsNewBody');
  else if (state.panel === 'settings') box = document.querySelector('#settings .pane:not([hidden])');
  else if (state.marking) box = null;
  else if (state.editing) box = $('scriptInput');
  else if (state.mode === 'assist') box = $('transcript');
  if (!box) return manualScroll(delta);
  const goal = glideBox(box, delta);
  if (box.id === 'transcript') autoScrollTranscript = goal >= box.scrollHeight - box.clientHeight - 4;
}
export function scrollActive(dir) { scrollView(90 * dir); }
// The wheel, turned over any app while the scroll keys are held.
export function wheelActive(notches) { scrollView(wheelStep(notches)); }
