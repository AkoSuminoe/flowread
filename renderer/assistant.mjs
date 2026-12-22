import { api, $, state, on } from './state.mjs';
import { status } from './chrome.mjs';

const MAX_LINES = 500;
const finals = [];
let autoScrollTranscript = true;
let currentAskId = null;
let expectingStart = false;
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
  expectingStart = true;
  currentAskId = null;
  api.claude.ask(lines);
}

api.claude.onEvent((ev) => {
  if (!ev) return;
  const wrap = $('answerWrap');
  const a = $('answer');

  if (ev.type === 'start') {
    if (!expectingStart) return;
    expectingStart = false;
    currentAskId = ev.id;
    wrap.hidden = false;
    a.className = 'thinking';
    a.textContent = 'Thinking…';
    return;
  }

  if (ev.type === 'error') {
    if (!expectingStart && (currentAskId === null || (ev.id !== undefined && ev.id !== currentAskId))) return;
    expectingStart = false;
    currentAskId = null;
    wrap.hidden = false;
    a.className = 'error';
    a.textContent = ev.message ? `Claude error: ${ev.message}` : 'Claude request failed.';
    return;
  }

  if (currentAskId === null || ev.id !== currentAskId) return;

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
  expectingStart = false;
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

export function scrollActive(dir) {
  const step = 90 * dir;
  const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  if (state.panel === 'settings') {
    const pn = document.querySelector('#settings .pane:not([hidden])');
    if (pn) pn.scrollBy({ top: step, behavior });
    return;
  }
  if (state.mode === 'assist') {
    const box = $('transcript');
    box.scrollBy({ top: step, behavior });
    setTimeout(() => {
      autoScrollTranscript = box.scrollTop + box.clientHeight >= box.scrollHeight - 4;
    }, 300);
  } else {
    $('follow').scrollBy({ top: step, behavior });
  }
}
