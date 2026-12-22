import { api, $, state } from './state.mjs';
import { status } from './chrome.mjs';

const finals = [];            // finalized transcript lines
let autoScrollTranscript = true;
let currentAskId = 0;

export function onAssistTranscript(text, isFinal) {
  const box = $('transcript');
  const interim = $('interim');
  $('transcriptHint').style.display = 'none';
  if (isFinal) {
    const t = text.trim();
    interim.textContent = '';
    if (t) {
      finals.push(t);
      if (finals.length > 500) finals.shift();
      const div = document.createElement('div');
      div.className = 'line';
      div.textContent = t;
      box.insertBefore(div, interim);
      autoScrollTranscript = true;
      if (state.mode === 'assist' && /[?？]\s*$/.test(t)) ask();
    }
  } else {
    interim.textContent = text;
  }
  if (autoScrollTranscript) box.scrollTop = box.scrollHeight;
}

export function ask() {
  const lines = finals.slice(-12);
  const pending = $('interim').textContent.trim();
  if (pending) lines.push(pending);
  if (!lines.length) { status('Transkript henüz boş', { info: true, ms: 2500 }); return; }
  const a = $('answer');
  a.className = 'thinking';
  a.textContent = 'Düşünüyor…';
  api.claude.ask(lines);
}

api.claude.onEvent((ev) => {
  const a = $('answer');
  if (ev.type === 'start') {
    currentAskId = ev.id;
    a.className = 'thinking';
    a.textContent = 'Düşünüyor…';
    return;
  }
  if (ev.id !== currentAskId && ev.type !== 'error') return;
  if (ev.type === 'delta') {
    if (a.classList.contains('thinking')) { a.className = ''; a.textContent = ''; }
    a.textContent += ev.text;
    a.scrollTop = a.scrollHeight;
  } else if (ev.type === 'error') {
    a.className = 'error';
    a.textContent = 'Claude hatası: ' + ev.message;
  } else if (ev.type === 'done') {
    if (a.classList.contains('thinking')) { a.className = ''; a.textContent = '(cevap yok)'; }
  }
});

export function clearAssist() {
  finals.length = 0;
  const box = $('transcript');
  box.querySelectorAll('.line').forEach((n) => n.remove());
  $('interim').textContent = '';
  $('transcriptHint').style.display = '';
  $('answer').textContent = '';
  $('answer').className = '';
  autoScrollTranscript = true;
}

export function scrollActive(dir) {
  const step = 90 * dir;
  if (state.panel === 'settings') { const pn = document.querySelector('#settings .pane.on'); if (pn) pn.scrollBy({ top: step, behavior: 'smooth' }); return; }
  if (state.mode === 'assist') {
    const box = $('transcript');
    box.scrollBy({ top: step, behavior: 'smooth' });
    setTimeout(() => {
      autoScrollTranscript = box.scrollTop + box.clientHeight >= box.scrollHeight - 4;
    }, 300);
  } else {
    $('follow').scrollBy({ top: step, behavior: 'smooth' });
  }
}
