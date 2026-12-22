import { $, store, state, doc } from './state.mjs';
import { status, renderChrome } from './chrome.mjs';
import { renderScript } from './reader-view.mjs';
import { onScriptChanged, leaveMarking } from './slides.mjs';
import { restartAudioIfListening } from './audio-session.mjs';

export function enterEdit() {
  if (state.marking) leaveMarking();
  state.panel = null;
  state.editing = true;
  const ta = $('scriptInput');
  ta.value = state.script;
  renderChrome();
  setTimeout(() => ta.focus(), 50);
}

export function leaveEdit() {
  const next = $('scriptInput').value;
  state.editing = false;
  $('scriptInput').blur();
  if (next !== state.script) {
    const wasEmpty = !state.script.trim();
    state.script = next;
    store.set('script', next);
    doc.pointer = 0;
    doc.consumed = 0;
    renderChrome();
    onScriptChanged(wasEmpty);
    restartAudioIfListening();
  } else {
    renderChrome();
    renderScript();
  }
}

export function loadScript(text, name) {
  state.script = text;
  store.set('script', text);
  doc.pointer = 0;
  doc.consumed = 0;
  if (state.editing) { state.editing = false; }
  state.panel = null;
  renderChrome();
  onScriptChanged(true);
  status(`Yüklendi: ${name}`, { info: true, ms: 2500 });
  restartAudioIfListening();
}
