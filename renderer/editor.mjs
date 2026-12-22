import { api, $, store, state, on, emit } from './state.mjs';
import { status, renderChrome, expandWindow, restoreWindow } from './chrome.mjs';
import { renderScript } from './reader-view.mjs';
import { onScriptChanged, leaveMarking } from './slides.mjs';
import * as follow from './follow.mjs';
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
  emit('view');
}

function saveScript(text) {
  if (store.set('script', text)) return true;
  status('Not saved: this script is too large to store. Shorten it and save again.', { ms: 8000 });
  return false;
}

// Returns false if the script could not be saved; the editor then stays open with the draft.
export function leaveEdit() {
  if (!state.editing) return true;
  const next = $('scriptInput').value;
  if (next !== state.script && !saveScript(next)) return false;
  state.editing = false;
  $('scriptInput').blur();
  if (next !== state.script) {
    const wasEmpty = !state.script.trim();
    state.script = next;
    renderChrome();
    restoreWindow();
    renderScript();
    follow.scriptLoaded({ restore: false });
    onScriptChanged(wasEmpty);
    restartAudioIfListening();
  } else {
    renderChrome();
    restoreWindow();
    emit('view');
  }
  return true;
}

export function loadScript(text, name) {
  if (!saveScript(text)) return;
  state.script = text;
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
// In the editor a file replaces the draft text only, so Cancel and Ctrl+Z still work.
export async function openScriptFile() {
  const r = await api.script.openFile();
  if (!r.ok) {
    if (!r.canceled) status('Could not read file: ' + (r.error || 'unknown error'), { ms: 5000 });
    return;
  }
  if (!state.editing) { loadScript(r.text, r.name); return; }
  const ta = $('scriptInput');
  ta.focus();
  ta.select();
  document.execCommand('insertText', false, r.text); // the only way that keeps the undo history
  ta.setSelectionRange(0, 0);
  ta.scrollTop = 0;
  updateEditorMeta();
  status(`${r.name} is in the editor. Save to use it, or Ctrl+Z to undo.`, { info: true, ms: 4000 });
}
$('btnEditorOpen').onclick = openScriptFile;

on('playback', () => { if (state.editing) updateEditorMeta(); });
