import { api, $, store, state, on, emit } from './state.mjs';
import { status, renderChrome, expandWindow, restoreWindow } from './chrome.mjs';
import { renderScript } from './reader-view.mjs';
import { onScriptChanged, leaveMarking } from './slides.mjs';
import * as follow from './follow.mjs';
import { restartAudioIfListening } from './audio-session.mjs';

let statsTimer = null;
let draftTimer = null;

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

export function hasUnsavedText() {
  const ta = $('scriptInput');
  return !!(state.editing && ta && ta.value !== state.script.replace(/\r\n?/g, '\n')); // as a text box stores it
}

// A new value puts the caret at the end, and focus would then scroll there.
function fill(ta, text) {
  ta.value = text;
  ta.setSelectionRange(0, 0);
}

export function enterEdit() {
  const already = state.editing;
  if (state.marking) leaveMarking();
  state.panel = null;
  state.editing = true;
  expandWindow();
  const ta = $('scriptInput');
  if (!already) fill(ta, state.script);
  updateEditorMeta();
  renderChrome();
  emit('editor');
  setTimeout(() => ta.focus(), 50);
}

export function cancelEdit() {
  if (!state.editing) return;
  clearTimeout(draftTimer);
  const ta = $('scriptInput');
  ta.value = state.script;
  state.editing = false;
  store.set('draft', '');
  ta.blur();
  renderChrome();
  restoreWindow();
  emit('editor');
  emit('view');
}

function saveScript(text) {
  if (store.set('script', text)) return true;
  // The stored draft of the same text takes up room. Try without it.
  const draft = store.get('draft', '');
  store.set('draft', '');
  if (store.set('script', text)) return true;
  store.set('draft', draft);
  status('Not saved: this script is too large to store. Shorten it and save again.', { ms: 8000 });
  return false;
}

// Returns false if the script could not be saved; the editor then stays open with the draft.
export function leaveEdit() {
  if (!state.editing) return true;
  const next = $('scriptInput').value, changed = hasUnsavedText();
  if (changed && !saveScript(next)) return false;
  clearTimeout(draftTimer);
  state.editing = false;
  store.set('draft', '');
  $('scriptInput').blur();
  if (changed) {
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
  emit('editor');
  return true;
}

// Unsaved text survives quitting, a crash, and an update installed on the way out.
function saveDraft() {
  clearTimeout(draftTimer);
  return store.set('draft', hasUnsavedText() ? $('scriptInput').value : '');
}
addEventListener('pagehide', saveDraft);
export function restoreDraft() {
  const draft = store.get('draft', '');
  if (!draft) return;
  enterEdit();
  fill($('scriptInput'), draft);
  updateEditorMeta();
  emit('editor');
  status('Your unsaved changes are back. Save or cancel them.', { info: true, ms: 5000 });
}

// While editing, a new text replaces only the draft, so Cancel and Ctrl+Z still work.
export function bringIn(text, name) {
  if (!state.editing) { loadScript(text, name); return; }
  enterEdit(); // Settings may cover the editor
  const ta = $('scriptInput');
  ta.focus();
  ta.select();
  document.execCommand('insertText', false, text); // the only way that keeps the undo history
  ta.setSelectionRange(0, 0);
  ta.scrollTop = 0;
  updateEditorMeta();
  emit('editor');
  status(`${name} is in the editor. Save to use it, or Ctrl+Z to undo.`, { info: true, ms: 4000 });
}

function loadScript(text, name) {
  if (!saveScript(text)) return;
  state.script = text;
  const ta = $('scriptInput');
  if (ta) ta.value = text;
  state.panel = null;
  renderChrome();
  restoreWindow();
  renderScript();
  follow.scriptLoaded({ restore: false });
  onScriptChanged(true);
  status(`Loaded: ${name}`, { info: true, ms: 2500 });
  restartAudioIfListening();
  emit('editor');
}

$('scriptInput').addEventListener('input', () => {
  scheduleEditorMeta();
  emit('editor');
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    if (!saveDraft()) status('This text is too large to store, so quitting would lose it. Shorten it or keep a copy.', { ms: 8000 });
  }, 1000);
});
$('btnEditorSave').onclick = () => leaveEdit();
$('btnEditorCancel').onclick = () => cancelEdit();
export async function openScriptFile() {
  const r = await api.script.openFile();
  if (!r.ok) {
    if (!r.canceled) status('Could not read file: ' + (r.error || 'unknown error'), { ms: 5000 });
    return;
  }
  bringIn(r.text, r.name);
}
$('btnEditorOpen').onclick = openScriptFile;

on('playback', () => { if (state.editing) updateEditorMeta(); });
