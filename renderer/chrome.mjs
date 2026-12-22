import { api, $, state, on, emit } from './state.mjs';

let statusTimer = null;

export function status(msg, { info = false, ms = 5000 } = {}) {
  const el = $('status');
  clearTimeout(statusTimer);
  if (!msg) {
    el.classList.remove('show');
    el.textContent = '';
    return;
  }
  el.textContent = msg;
  el.classList.toggle('info', info);
  el.classList.add('show');
  if (ms) {
    statusTimer = setTimeout(() => {
      el.classList.remove('show');
    }, ms);
  }
}

// Persistent capture protection warning — never dismissed by a timer.
function updateCaptureWarning(cap) {
  const el = $('captureWarn');
  if (!el || !cap) return;
  const failed = cap.state === 'failed';
  const unverified = !!(cap.enabled && ['unverified', 'unsupported'].includes(cap.state));
  if (failed || unverified) {
    el.textContent = cap.message || (
      failed
        ? 'Screen capture protection failed — this window may appear in recordings.'
        : 'Screen capture protection could not be verified — this window may appear in recordings.'
    );
    el.classList.toggle('is-error', failed);
    el.hidden = false;
  } else {
    el.hidden = true;
    el.textContent = '';
  }
}
on('capture', updateCaptureWarning);

// Keep focus + real clicks enabled while any modal/editing UI is open.
let interactive = false;
export function syncInteractive() {
  const need = !!(state.editing || state.panel || state.marking || state.choice || state.capturing || state.whatsNew);
  if (need !== interactive) {
    interactive = need;
    api.setEditing(need);
  }
}

// Shared temporary window expansion for Settings, Editor and What's new.
let windowExpanded = false;
export function expandWindow() {
  if (!windowExpanded) {
    windowExpanded = true;
    api.win.expand(720, 560);
  }
}

export function restoreWindow() {
  if (windowExpanded && !state.editing && state.panel !== 'settings' && !state.whatsNew) {
    windowExpanded = false;
    api.win.restore();
  }
}

export function renderChrome() {
  const inWhatsNew = !!state.whatsNew;
  const inSettings = state.panel === 'settings' && !state.marking;
  const inEditor = state.editing && !inSettings && !state.marking;
  const inAssist = !inEditor && !state.panel && !state.marking && state.mode === 'assist';
  const inFollow = (!inEditor && !state.panel && state.mode === 'follow') || (state.marking && !inEditor);

  $('readerStage').classList.toggle('active', inFollow);
  $('follow').classList.toggle('active', inFollow);
  $('follow').classList.toggle('marking', state.marking);

  $('editor').classList.toggle('active', inEditor);
  $('assist').classList.toggle('active', inAssist);
  $('settings').classList.toggle('active', inSettings);
  $('markBar').classList.toggle('on', state.marking);
  $('choice').classList.toggle('on', state.choice);

  $('panel').classList.toggle('solid-surface', inSettings || inEditor || inWhatsNew);
  $('topBar').classList.toggle('hidden-bar', inSettings || inEditor || state.marking || inWhatsNew);
  $('progressBar').hidden = !inFollow || state.marking || inWhatsNew;
  $('slideLabel').hidden = !inFollow;

  $('followControls').hidden = !inFollow;
  $('assistControls').hidden = !inAssist;
  $('assistBadge').classList.toggle('on', inAssist);

  syncInteractive();
  emit('chrome');
}
