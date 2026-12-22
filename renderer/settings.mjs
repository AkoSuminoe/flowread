import { api, $, store, state, doc } from './state.mjs';
import { status, renderChrome } from './chrome.mjs';
import { applyView, renderProfile, switchProfile, placeUnderCamera } from './profiles.mjs';
import { paraStarts, updateSlideSummary, setSlideMode, enterMarking, leaveMarking } from './slides.mjs';
import { scheduleScroll } from './scroll-controller.mjs';
import { enterEdit, leaveEdit, loadScript } from './editor.mjs';
import { startAudio } from './audio-session.mjs';
import { clearBindMsg, refreshBindings, stopCapture } from './shortcuts.mjs';

export async function openSettings() {
  if (state.editing) leaveEdit();
  if (state.marking) leaveMarking();
  state.panel = 'settings';
  renderChrome();
  syncViewControls();
  updateSlideSummary();
  await Promise.all([refreshDisplays(), refreshMics(), refreshBindings()]);
}

export function syncViewControls() {
  $('setFont').value = state.fontSize; $('outFont').textContent = state.fontSize;
  $('setLh').value = state.lineHeight; $('outLh').textContent = state.lineHeight.toFixed(2);
  $('setCol').value = state.col; $('outCol').textContent = state.col >= 80 ? 'tam' : state.col;
  $('setRead').value = state.readStyle;
  $('setFocus').value = state.focusPos;
  $('setMarker').value = state.marker;
  renderProfile();
}

export function closeSettings() {
  if (state.capturing) stopCapture();
  state.panel = null;
  renderChrome();
  scheduleScroll(true);
}

async function refreshDisplays() {
  const list = await api.displays.list();
  const sel = $('setDisplay');
  sel.textContent = '';
  for (const d of list) {
    const o = document.createElement('option');
    o.value = String(d.id);
    o.textContent = d.label;
    if (d.current) o.selected = true;
    sel.appendChild(o);
  }
}
$('setDisplay').onchange = async (e) => {
  await api.displays.moveTo(Number(e.target.value));
  refreshDisplays();
};

export async function refreshMics() {
  let devices = [];
  try { devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput'); } catch { /* ignore */ }
  const sel = $('setMic');
  sel.textContent = '';
  const add = (value, label) => {
    const o = document.createElement('option');
    o.value = value; o.textContent = label;
    sel.appendChild(o);
  };
  add('mic:', 'Varsayılan mikrofon');
  devices.forEach((d, i) => {
    if (d.deviceId === 'default') return;
    add('mic:' + d.deviceId, d.label || `Mikrofon ${i + 1}`);
  });
  add('system', 'Sistem sesi (bilgisayarın çaldığı her şey)');
  sel.value = state.source === 'system' ? 'system' : 'mic:' + state.micId;
  if (sel.selectedIndex < 0) sel.value = 'mic:';
}
navigator.mediaDevices.addEventListener('devicechange', () => { if (state.panel === 'settings') refreshMics(); });
$('setMic').onchange = (e) => {
  const v = e.target.value;
  if (v === 'system') state.source = 'system';
  else { state.source = 'mic'; state.micId = v.slice(4); store.set('micId', state.micId); }
  store.set('source', state.source);
  renderChrome();
  startAudio();
};

$('setOpacity').oninput = (e) => { $('outOpacity').textContent = e.target.value + '%'; api.setOpacity(e.target.value / 100); };
$('setFont').oninput = (e) => { state.fontSize = +e.target.value; $('outFont').textContent = state.fontSize; applyView(); };
$('setLh').oninput = (e) => { state.lineHeight = +e.target.value; $('outLh').textContent = state.lineHeight.toFixed(2); applyView(); };
$('setRead').onchange = (e) => { state.readStyle = e.target.value; applyView(); };
$('setFocus').onchange = (e) => { state.focusPos = e.target.value; applyView(); };
$('setMarker').onchange = (e) => { state.marker = e.target.value; applyView(); };
$('setCol').oninput = (e) => { state.col = +e.target.value; $('outCol').textContent = state.col >= 80 ? 'tam' : state.col; applyView(); };
$('btnUnderCam').onclick = () => placeUnderCamera();
$('profSit').onclick = () => switchProfile('sit');
$('profStand').onclick = () => switchProfile('stand');

$('btnBuiltin').onclick = async () => {
  const r = await api.script.builtin();
  if (r.ok) loadScript(r.text, r.name); else status('Hazır metin okunamadı: ' + (r.error || ''), { ms: 5000 });
};
$('btnOpen').onclick = async () => {
  const r = await api.script.openFile();
  if (r.ok) loadScript(r.text, r.name);
  else if (!r.canceled) status('Dosya okunamadı: ' + (r.error || ''), { ms: 5000 });
};
$('btnEdit').onclick = () => enterEdit();
$('btnMark').onclick = () => { state.panel = null; enterMarking(); };
$('btnAuto').onclick = () => {
  if (doc.heads.some((x) => x.w < doc.words.length)) { setSlideMode('auto'); status(`${doc.slides.length} slayt (# başlıklarından)`, { info: true, ms: 2500 }); }
  else if (paraStarts().length >= 2) { setSlideMode('para'); status(`${doc.slides.length} slayt (paragraflardan)`, { info: true, ms: 2500 }); }
  else status('Otomatik bulunacak başlık ya da paragraf yok — elle işaretle', { ms: 3500 });
};
$('btnNoSlides').onclick = () => { setSlideMode('none'); };
$('setClose').onclick = () => closeSettings();
$('bindResetAll').onclick = async () => { clearBindMsg(); await refreshBindings(await api.bindings.resetAll()); };
$('gear').onclick = () => (state.panel === 'settings' ? closeSettings() : openSettings());

// ---------- settings tabs ----------
function showTab(name) {
  if (!document.querySelector(`.pane[data-pane="${name}"]`)) name = 'view';
  document.querySelectorAll('#tabs .tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === name));
  document.querySelectorAll('#settings .pane').forEach((p) => p.classList.toggle('on', p.dataset.pane === name));
  store.set('settingsTab', name);
}
document.querySelectorAll('#tabs .tab').forEach((t) => { t.onclick = () => showTab(t.dataset.tab); });
showTab(store.get('settingsTab', 'view'));
