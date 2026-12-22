import { api, $, store, state, doc, on, emit } from './state.mjs';
import { status, renderChrome } from './chrome.mjs';
import { applyView, renderProfile, toggleProfile, placeUnderCamera } from './profiles.mjs';
import { hash } from './script-parser.mjs';
import { renderScript } from './reader-view.mjs';
import { computeSlides, gotoSlide, slideStep, onScriptChanged, enterMarking, leaveMarking } from './slides.mjs';
import * as follow from './follow.mjs';
import { scheduleScroll } from './scroll-controller.mjs';
import { enterEdit, leaveEdit } from './editor.mjs';
import { ask, clearAssist, scrollActive } from './assistant.mjs';
import { startAudio } from './audio-session.mjs';
import { openSettings, closeSettings, refreshMics } from './settings.mjs';
import { ACTION_LABELS, bindInfo, refreshBindings } from './shortcuts.mjs';
import { initControls, showJumpDigits, setWindowState } from './controls.mjs';

// Commands from global shortcuts (main process).
const COMMANDS = {
  state: setWindowState,
  'toggle-mode'() {
    state.mode = state.mode === 'follow' ? 'assist' : 'follow';
    store.set('mode', state.mode);
    renderChrome();
    if (state.mode === 'follow') scheduleScroll(true);
    else { const b = $('transcript'); b.scrollTop = b.scrollHeight; }
  },
  'toggle-edit': () => (state.editing ? leaveEdit() : enterEdit()),
  settings: () => (state.panel === 'settings' ? closeSettings() : openSettings()),
  'mark-mode'() {
    if (state.marking) { leaveMarking(); return; }
    if (state.panel) closeSettings();
    enterMarking();
  },
  slide: slideStep,
  'goto-slide': gotoSlide,
  'jump-digits': showJumpDigits,
  reset: () => follow.restart(),
  nudge: (n) => follow.nudge(n),
  'play-pause': () => follow.togglePlay(),
  countdown: () => follow.startCountdown(),
  'prev-sentence': () => follow.prevSentence(),
  'next-sentence': () => follow.nextSentence(),
  'undo-jump': () => follow.undoJump(),
  'toggle-pacing': () => follow.setPacing(follow.getPlayback().pacing === 'voice' ? 'timed' : 'voice'),
  speed: (d) => { follow.setWpm(state.wpm + d); status(`${state.wpm} words per minute`, { info: true, ms: 1200 }); },
  font(d) {
    state.fontSize = Math.max(12, Math.min(64, state.fontSize + d));
    applyView();
  },
  ask,
  'toggle-source'() {
    state.source = state.source === 'mic' ? 'system' : 'mic';
    store.set('source', state.source);
    renderChrome();
    startAudio();
    if (state.panel === 'settings') refreshMics();
  },
  clear: clearAssist,
  'under-camera': placeUnderCamera,
  'profile-toggle': toggleProfile,
  scroll: scrollActive,
};

async function boot() {
  api.onCommand((name, arg) => COMMANDS[name]?.(arg));
  api.capture.onStatus((s) => emit('capture', s));
  const cfg = await api.getConfig();
  initControls(cfg);
  setWindowState({ ghost: cfg.ghost, opacity: cfg.opacity });
  if (cfg.capture) emit('capture', cfg.capture);
  applyView();
  renderProfile();
  renderChrome();

  if (!state.script.trim()) {
    const r = await api.script.builtin();
    if (r.ok) { state.script = r.text; store.set('script', r.text); }
  }
  renderScript();
  follow.scriptLoaded({ restore: true });
  if (!doc.slideInfo || doc.slideInfo.hash !== hash(state.script)) onScriptChanged(true);
  else computeSlides();

  await refreshBindings();
  const fails = bindInfo.failures.filter((id) => bindInfo.values[id]);
  if (fails.length) {
    status(fails.length === 1
      ? `“${ACTION_LABELS[fails[0]] || fails[0]}” shortcut is used by another app. Change it in Settings › Shortcuts.`
      : `${fails.length} shortcuts are used by another app. Change them in Settings › Shortcuts.`, { ms: 6000 });
  }

  if (!state.script.trim()) enterEdit();
  startAudio();
}

boot();
