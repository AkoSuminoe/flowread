import { api, $, store, state, on } from './state.mjs';
import { status, renderChrome, expandWindow, restoreWindow } from './chrome.mjs';
import { renderScript } from './reader-view.mjs';
import { onScriptChanged, leaveMarking } from './slides.mjs';
import * as follow from './follow.mjs';
import { scheduleScroll } from './scroll-controller.mjs';
import { restartAudioIfListening } from './audio-session.mjs';

let statsTimer = null;

function countSpokenWords(text) {
  if (!text || !text.trim()) return 0;
  let count = 0;
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;
    const cleaned = line.replace(/\*\*/g, '');
    const tokens = cleaned.split(/\s+/);
    for (let j = 0; j < tokens.length; j++) {
      if (/[\p{L}\p{N}]/u.test(tokens[j])) count++;
    }
  }
  return count;
}

export function updateEditorMeta() {
  const el = $('editorStats');
  const ta = $('scriptInput');
  if (!el || !ta) return;
  const words = countSpokenWords(ta.value);
  const wpm = Math.max(60, state.wpm || 140);
  if (!words) {
    el.textContent = `0 words · 0 min at ${wpm} wpm`;
    return;
  }
  const mins = words / wpm;
  const minLabel = mins < 1 ? '< 1 min' : `~${Math.round(mins)} min`;
  el.textContent = `${words.toLocaleString('en-US')} ${words === 1 ? 'word' : 'words'} · ${minLabel} at ${wpm} wpm`;
}

function scheduleEditorMeta() {
  clearTimeout(statsTimer);
  statsTimer = setTimeout(updateEditorMeta, 80);
}

export function enterEdit() {
  if (state.marking) leaveMarking();
  state.panel = null;
  state.editing = true;
  expandWindow();
  const ta = $('scriptInput');
  ta.value = state.script;
  updateEditorMeta();
  renderChrome();
  setTimeout(() => ta.focus(), 50);
}

export function cancelEdit() {
  if (!state.editing) return;
  state.editing = false;
  $('scriptInput').blur();
  renderChrome();
  restoreWindow();
  scheduleScroll(true);
}

export function leaveEdit() {
  if (!state.editing) return;
  const next = $('scriptInput').value;
  state.editing = false;
  $('scriptInput').blur();
  if (next !== state.script) {
    const wasEmpty = !state.script.trim();
    state.script = next;
    store.set('script', next);
    renderChrome();
    restoreWindow();
    renderScript();
    follow.scriptLoaded({ restore: false });
    onScriptChanged(wasEmpty);
    restartAudioIfListening();
  } else {
    renderChrome();
    restoreWindow();
    scheduleScroll(true);
  }
}

export function loadScript(text, name) {
  state.script = text;
  store.set('script', text);
  if (state.editing) state.editing = false;
  state.panel = null;
  renderChrome();
  restoreWindow();
  renderScript();
  follow.scriptLoaded({ restore: false });
  onScriptChanged(true);
  status(`Loaded: ${name}`, { info: true, ms: 2500 });
  restartAudioIfListening();
}

$('scriptInput').addEventListener('input', scheduleEditorMeta);
$('btnEditorSave').onclick = () => leaveEdit();
$('btnEditorCancel').onclick = () => cancelEdit();
$('btnEditorOpen').onclick = async () => {
  const r = await api.script.openFile();
  if (r.ok) loadScript(r.text, r.name);
  else if (!r.canceled) status('Could not read file: ' + (r.error || 'unknown error'), { ms: 5000 });
};

on('playback', () => { if (state.editing) updateEditorMeta(); });
