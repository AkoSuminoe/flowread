import { api, $, state } from './state.mjs';

// ---------- status line ----------
let statusTimer = null;
export function status(msg, { info = false, ms = 5000 } = {}) {
  const el = $('status');
  el.textContent = msg;
  el.classList.toggle('info', info);
  el.classList.add('show');
  clearTimeout(statusTimer);
  if (ms) statusTimer = setTimeout(() => el.classList.remove('show'), ms);
}

// The window needs focus + real mouse clicks while any of these UIs is open.
let interactive = false;
export function syncInteractive() {
  const need = !!(state.editing || state.panel || state.marking || state.choice || state.capturing);
  if (need !== interactive) { interactive = need; api.setEditing(need); }
}

// ---------- views / top bar ----------
export function renderChrome() {
  $('modeLabel').textContent = state.mode === 'follow' ? 'TAKİP' : 'ASİSTAN';
  $('sourceLabel').textContent = state.source === 'mic' ? 'MİK' : 'SİSTEM SESİ';
  $('editBadge').classList.toggle('on', state.editing);
  const showFollow = !state.editing && !state.panel && state.mode === 'follow';
  $('follow').classList.toggle('active', showFollow || (state.marking && !state.editing));
  $('editor').classList.toggle('active', state.editing);
  $('assist').classList.toggle('active', !state.editing && !state.panel && !state.marking && state.mode === 'assist');
  $('settings').classList.toggle('active', !state.editing && state.panel === 'settings' && !state.marking);
  $('markBar').classList.toggle('on', state.marking);
  $('follow').classList.toggle('marking', state.marking);
  $('choice').classList.toggle('on', state.choice);
  syncInteractive();
}
