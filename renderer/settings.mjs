import { api, $, store, state, doc, on, emit } from './state.mjs';
import { status, renderChrome, expandWindow, restoreWindow } from './chrome.mjs';
import { applyView, renderProfile, switchProfile, placeUnderCamera } from './profiles.mjs';
import { paraStarts, updateSlideSummary, setSlideMode, enterMarking, leaveMarking } from './slides.mjs';
import { enterEdit, leaveEdit, loadScript, openScriptFile } from './editor.mjs';
import * as follow from './follow.mjs';
import { startAudio } from './audio-session.mjs';
import { clearBindMsg, refreshBindings, stopCapture } from './shortcuts.mjs';
import { createSelect, closeOpenSelects } from './controls.mjs';

let selHighlight = null;
let selRead = null;
let selFocus = null;
let selDisplay = null;
let selMic = null;
let lastCapture = null;

function ensureSelects() {
  if (selHighlight) return;
  selHighlight = createSelect($('setHighlight'), {
    onChange: (v) => { state.highlight = v; applyView(); },
  });
  selRead = createSelect($('setRead'), {
    onChange: (v) => { state.readStyle = v; applyView(); },
  });
  selFocus = createSelect($('setFocus'), {
    onChange: (v) => { state.focusPos = v; applyView(); },
  });
  selDisplay = createSelect($('setDisplay'), {
    onChange: async (v) => {
      await api.displays.moveTo(Number(v));
      refreshDisplays();
    },
  });
  selMic = createSelect($('setMic'), {
    onChange: (v) => {
      if (v === 'system') {
        state.source = 'system';
      } else {
        state.source = 'mic';
        state.micId = v.slice(4);
        store.set('micId', state.micId);
      }
      store.set('source', state.source);
      renderChrome();
      startAudio();
    },
  });
}

function syncPreview() {
  const inner = $('previewInner');
  const band = $('appearancePreview');
  if (inner) {
    inner.dataset.read = state.readStyle;
    inner.dataset.highlight = state.highlight;
  }
  if (band) band.dataset.ticks = state.marker;
}

function syncReadingControls(pb) {
  const pacing = (pb && pb.pacing) || state.pacing;
  const vBtn = $('setPacingVoice');
  const tBtn = $('setPacingTimed');
  if (vBtn) {
    vBtn.classList.toggle('on', pacing === 'voice');
    vBtn.setAttribute('aria-pressed', pacing === 'voice' ? 'true' : 'false');
  }
  if (tBtn) {
    tBtn.classList.toggle('on', pacing === 'timed');
    tBtn.setAttribute('aria-pressed', pacing === 'timed' ? 'true' : 'false');
  }
  const wpmEl = $('setWpm');
  const outWpm = $('outWpm');
  if (wpmEl) wpmEl.value = String(state.wpm);
  if (outWpm) outWpm.textContent = `${state.wpm} wpm`;

  const cdEl = $('setCountdown');
  const outCd = $('outCountdown');
  if (cdEl) cdEl.value = String(state.countdown);
  if (outCd) outCd.textContent = state.countdown === 0 ? 'Off' : `${state.countdown} s`;
}

export function syncViewControls() {
  ensureSelects();
  $('setFont').value = String(state.fontSize);
  $('outFont').textContent = `${state.fontSize}px`;
  $('setWeight').value = String(state.fontWeight);
  $('outWeight').textContent = String(state.fontWeight);
  $('setLh').value = String(state.lineHeight);
  $('outLh').textContent = state.lineHeight.toFixed(2);
  $('setCol').value = String(state.col);
  $('outCol').textContent = state.col >= 80 ? 'Full' : `${state.col} ch`;

  const textPct = Math.round(state.textOpacity * 100);
  $('setTextOpacity').value = String(textPct);
  $('outTextOpacity').textContent = `${textPct}%`;

  selHighlight.setValue(state.highlight);
  selRead.setValue(state.readStyle);
  selFocus.setValue(state.focusPos);

  const ticksOn = state.marker !== 'off';
  const markerBtn = $('setMarker');
  markerBtn.setAttribute('aria-checked', ticksOn ? 'true' : 'false');
  $('outMarker').textContent = ticksOn ? 'On' : 'Off';

  syncReadingControls(follow.getPlayback());
  renderProfile();
  syncPreview();
}

export async function openSettings() {
  ensureSelects();
  if (state.marking) leaveMarking();
  state.panel = 'settings';
  if (state.editing && !leaveEdit()) { state.panel = null; return; } // draft not saved: stay in the editor
  expandWindow();
  renderChrome();
  syncViewControls();
  updateSlideSummary();
  await Promise.all([
    refreshDisplays(),
    refreshMics(),
    refreshBindings(),
    refreshCapture(),
    refreshKeys(),
  ]);
}

export function closeSettings() {
  closeOpenSelects();
  if (state.capturing) stopCapture();
  state.panel = null;
  renderChrome();
  restoreWindow();
  emit('view');
}

// ---------- Capture protection ----------
function renderCaptureStatus(cap) {
  if (!cap) return;
  lastCapture = cap;
  const sw = $('setCapture');
  const out = $('outCapture');
  const txt = $('captureStatusText');
  if (!sw || !out || !txt) return;

  sw.disabled = cap.supported === false;
  // "On" only when Windows confirmed it.
  const active = cap.enabled && cap.state !== 'unsupported';
  sw.setAttribute('aria-checked', active ? 'true' : 'false');
  out.textContent = !cap.enabled ? 'Off' : ({ on: 'On', unsupported: 'Not available', failed: 'Not working' }[cap.state] || 'Not confirmed');
  txt.dataset.state = cap.state || 'off';

  if (cap.message) {
    txt.textContent = cap.message;
  } else if (cap.state === 'on') {
    txt.textContent = 'Active — hidden from screen sharing and capture.';
  } else if (cap.state === 'off') {
    txt.textContent = 'Off — this window is visible in screen sharing and capture.';
  } else if (cap.state === 'failed') {
    txt.textContent = 'Failed — screen capture protection could not be applied.';
  } else if (cap.state === 'unverified') {
    txt.textContent = 'Unverified — Windows did not confirm capture protection.';
  } else {
    txt.textContent = 'Not supported on this system.';
  }
}

async function refreshCapture() {
  try {
    const cap = await api.capture.get();
    renderCaptureStatus(cap);
  } catch { /* ignore */ }
}

on('capture', renderCaptureStatus);

// ---------- Displays & Audio ----------
async function refreshDisplays() {
  ensureSelects();
  const list = await api.displays.list();
  const opts = list.map((d) => ({ value: String(d.id), label: d.label }));
  const cur = list.find((d) => d.current) || list[0];
  selDisplay.setOptions(opts, cur ? String(cur.id) : '');
}

let micRefresh = 0;
export async function refreshMics() {
  ensureSelects();
  const turn = ++micRefresh;
  let devices = [];
  try {
    devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
  } catch { /* ignore */ }

  if (turn !== micRefresh) return; // a newer refresh is on its way
  const opts = [{ value: 'mic:', label: 'Default microphone' }];
  devices.forEach((d, i) => {
    if (d.deviceId === 'default') return;
    opts.push({ value: 'mic:' + d.deviceId, label: d.label || `Microphone ${i + 1}` });
  });
  opts.push({ value: 'system', label: 'System audio (all desktop sound)' });

  const desired = state.source === 'system' ? 'system' : 'mic:' + state.micId;
  if (!opts.some((o) => o.value === desired)) opts.push({ value: desired, label: 'Selected microphone (disconnected)' });
  selMic.setOptions(opts, desired);
}

if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
  navigator.mediaDevices.addEventListener('devicechange', () => {
    if (state.panel === 'settings') refreshMics();
  });
}

// ---------- API keys (show source only, never key values) ----------
const SOURCE_TEXT = {
  settings: 'Source: saved in settings',
  env: 'Source: environment variable',
  none: 'Not set',
};

function renderKeyStatus(info) {
  if (!info) return;
  const dg = info.deepgram || 'none';
  const an = info.anthropic || 'none';
  $('srcDeepgram').textContent = SOURCE_TEXT[dg] || 'Not set';
  $('srcAnthropic').textContent = SOURCE_TEXT[an] || 'Not set';
  $('btnRemoveDeepgram').disabled = dg !== 'settings';
  $('btnRemoveAnthropic').disabled = an !== 'settings';

  const encNote = $('keyEncryptNote');
  if (info.encryptionAvailable === false) {
    encNote.textContent = 'OS credential encryption is unavailable on this machine; keys cannot be stored in settings.';
    encNote.hidden = false;
  } else {
    encNote.hidden = true;
    encNote.textContent = '';
  }
}

async function refreshKeys() {
  try {
    renderKeyStatus(await api.keys.status());
  } catch { /* ignore */ }
}

async function saveKey(name, inputId, label) {
  const input = $(inputId);
  const val = input.value.trim();
  if (!val) {
    status(`Enter a ${label} API key before saving, or use Remove.`, { ms: 3000 });
    return;
  }
  const res = await api.keys.set(name, val);
  input.value = '';
  renderKeyStatus(res);
  if (res && res.ok === false) {
    status(res.error || `Could not save ${label} API key.`, { ms: 5000 });
  } else {
    status(`${label} API key saved`, { info: true, ms: 2500 });
  }
}

async function removeKey(name, inputId, label) {
  const res = await api.keys.set(name, '');
  $(inputId).value = '';
  renderKeyStatus(res);
  if (res && res.ok === false) {
    status(res.error || `Could not remove ${label} API key.`, { ms: 5000 });
  } else {
    status(`${label} API key removed`, { info: true, ms: 2500 });
  }
}

// ---------- Event wiring ----------
$('setFont').oninput = (e) => {
  state.fontSize = +e.target.value;
  $('outFont').textContent = `${state.fontSize}px`;
  applyView();
};
$('setWeight').oninput = (e) => {
  state.fontWeight = +e.target.value;
  $('outWeight').textContent = String(state.fontWeight);
  applyView();
};
$('setLh').oninput = (e) => {
  state.lineHeight = +e.target.value;
  $('outLh').textContent = state.lineHeight.toFixed(2);
  applyView();
};
$('setCol').oninput = (e) => {
  state.col = +e.target.value;
  $('outCol').textContent = state.col >= 80 ? 'Full' : `${state.col} ch`;
  applyView();
};
$('setTextOpacity').oninput = (e) => {
  const pct = +e.target.value;
  state.textOpacity = pct / 100;
  $('outTextOpacity').textContent = `${pct}%`;
  applyView();
};
$('setOpacity').oninput = (e) => {
  const pct = +e.target.value;
  const v = pct / 100;
  $('outOpacity').textContent = `${pct}%`;
  document.documentElement.style.setProperty('--bg-opacity', String(v));
  document.documentElement.dataset.lowBg = v < 0.8 ? '1' : '0';
  api.setOpacity(v);
};
$('setMarker').onclick = () => {
  state.marker = state.marker === 'off' ? 'on' : 'off';
  const onNow = state.marker !== 'off';
  $('setMarker').setAttribute('aria-checked', onNow ? 'true' : 'false');
  $('outMarker').textContent = onNow ? 'On' : 'Off';
  applyView();
};

$('profSit').onclick = () => switchProfile('sit');
$('profStand').onclick = () => switchProfile('stand');

$('setPacingVoice').onclick = () => follow.setPacing('voice');
$('setPacingTimed').onclick = () => follow.setPacing('timed');
$('setWpm').oninput = (e) => {
  const wpm = +e.target.value;
  $('outWpm').textContent = `${wpm} wpm`;
  follow.setWpm(wpm);
  const barSpeedVal = $('barSpeedVal');
  if (barSpeedVal) barSpeedVal.textContent = String(state.wpm);
};
$('setCountdown').oninput = (e) => {
  state.countdown = +e.target.value;
  $('outCountdown').textContent = state.countdown === 0 ? 'Off' : `${state.countdown} s`;
  applyView();
};

$('setCapture').onclick = async () => {
  if ($('setCapture').disabled) return;
  const nextOn = !(lastCapture && lastCapture.enabled);
  const res = await api.capture.set(nextOn);
  renderCaptureStatus(res);
};
$('btnUnderCam').onclick = () => placeUnderCamera();

$('btnSaveDeepgram').onclick = () => saveKey('deepgram', 'keyDeepgram', 'Deepgram');
$('btnRemoveDeepgram').onclick = () => removeKey('deepgram', 'keyDeepgram', 'Deepgram');
$('btnSaveAnthropic').onclick = () => saveKey('anthropic', 'keyAnthropic', 'Anthropic');
$('btnRemoveAnthropic').onclick = () => removeKey('anthropic', 'keyAnthropic', 'Anthropic');

$('btnBuiltin').onclick = async () => {
  const r = await api.script.builtin();
  if (r.ok) loadScript(r.text, r.name);
  else status('Could not load sample script: ' + (r.error || 'unknown error'), { ms: 5000 });
};
$('btnOpen').onclick = openScriptFile;
$('btnEdit').onclick = () => enterEdit();
$('btnMark').onclick = () => {
  if (!doc.words.length) {
    enterMarking();
    return;
  }
  closeSettings();
  enterMarking();
};
$('btnAuto').onclick = () => {
  if (doc.heads.some((x) => x.w < doc.words.length)) {
    setSlideMode('auto');
    status(`${doc.slides.length} slides detected from # headings`, { info: true, ms: 2500 });
  } else if (paraStarts().length >= 2) {
    setSlideMode('para');
    status(`${doc.slides.length} slides detected from paragraphs`, { info: true, ms: 2500 });
  } else {
    status('No headings or paragraphs found — mark slides manually.', { ms: 3500 });
  }
};
$('btnNoSlides').onclick = () => {
  setSlideMode('none');
  status('Slides cleared', { info: true, ms: 2000 });
};
$('setClose').onclick = () => closeSettings();
$('bindResetAll').onclick = async () => {
  clearBindMsg();
  await refreshBindings(await api.bindings.resetAll());
};

on('view', syncPreview);
on('playback', syncReadingControls);

// ---------- ARIA tabs ----------
const TAB_ALIAS = { view: 'appearance' };
const tabButtons = [...document.querySelectorAll('#tabs [role="tab"]')];

function showTab(rawName, moveFocus = false) {
  if (state.capturing) stopCapture();
  let name = TAB_ALIAS[rawName] || rawName;
  if (!document.querySelector(`#settings .pane[data-pane="${name}"]`)) name = 'appearance';
  if (selHighlight) closeOpenSelects();
  tabButtons.forEach((btn) => {
    const active = btn.dataset.tab === name;
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
    btn.tabIndex = active ? 0 : -1;
    if (active && moveFocus) btn.focus();
    if (active) btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  document.querySelectorAll('#settings .pane').forEach((pane) => {
    pane.hidden = pane.dataset.pane !== name;
  });
  store.set('settingsTab', name);
}

tabButtons.forEach((btn, idx) => {
  btn.onclick = () => showTab(btn.dataset.tab);
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      showTab(tabButtons[(idx + 1) % tabButtons.length].dataset.tab, true);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      showTab(tabButtons[(idx - 1 + tabButtons.length) % tabButtons.length].dataset.tab, true);
    } else if (e.key === 'Home') {
      e.preventDefault();
      showTab(tabButtons[0].dataset.tab, true);
    } else if (e.key === 'End') {
      e.preventDefault();
      showTab(tabButtons[tabButtons.length - 1].dataset.tab, true);
    }
  });
});

showTab(store.get('settingsTab', 'appearance'));
