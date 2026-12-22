import { api, $, store, state, doc } from './state.mjs';
import { status, renderChrome } from './chrome.mjs';
import { applyView, renderProfile, switchProfile, placeUnderCamera } from './profiles.mjs';
import { hash } from './script-parser.mjs';
import { renderScript, setPointer, jumpTo } from './reader-view.mjs';
import { computeSlides, gotoSlide, slideStep, onScriptChanged, enterMarking, leaveMarking } from './slides.mjs';
import { resetTracker } from './tracker.mjs';
import { scheduleScroll } from './scroll-controller.mjs';
import { enterEdit, leaveEdit } from './editor.mjs';
import { ask, clearAssist, scrollActive } from './assistant.mjs';
import { startAudio } from './audio-session.mjs';
import { openSettings, closeSettings, refreshMics } from './settings.mjs';
import { ACTION_LABELS, bindInfo, refreshBindings } from './shortcuts.mjs';

api.onCommand((name, arg) => {
  switch (name) {
    case 'state':
      $('ghostBadge').classList.toggle('on', !!arg.ghost);
      $('setOpacity').value = Math.round(arg.opacity * 100);
      $('outOpacity').textContent = Math.round(arg.opacity * 100) + '%';
      break;
    case 'toggle-mode':
      state.mode = state.mode === 'follow' ? 'assist' : 'follow';
      store.set('mode', state.mode);
      doc.consumed = 0;
      renderChrome();
      if (state.mode === 'follow') scheduleScroll(true);
      else { const b = $('transcript'); b.scrollTop = b.scrollHeight; }
      break;
    case 'toggle-edit':
      state.editing ? leaveEdit() : enterEdit();
      break;
    case 'settings':
      state.panel === 'settings' ? closeSettings() : openSettings();
      break;
    case 'mark-mode':
      state.marking ? leaveMarking() : (state.panel = null, enterMarking());
      break;
    case 'slide':
      slideStep(arg);
      break;
    case 'goto-slide':
      gotoSlide(arg);
      break;
    case 'jump-digits': {
      const b = $('jumpBadge');
      b.classList.toggle('on', arg !== null);
      b.textContent = arg === null ? '' : `Slayt: ${arg || '_'}`;
      break;
    }
    case 'reset':
      jumpTo(0);
      break;
    case 'nudge':
      doc.consumed = 0;
      resetTracker();
      setPointer(doc.pointer + arg);
      break;
    case 'font':
      state.fontSize = Math.max(12, Math.min(64, state.fontSize + arg));
      applyView();
      if (state.panel === 'settings') { $('setFont').value = state.fontSize; $('outFont').textContent = state.fontSize; }
      break;
    case 'ask':
      ask();
      break;
    case 'toggle-source':
      state.source = state.source === 'mic' ? 'system' : 'mic';
      store.set('source', state.source);
      renderChrome();
      startAudio();
      if (state.panel === 'settings') refreshMics();
      break;
    case 'clear':
      clearAssist();
      break;
    case 'under-camera':
      placeUnderCamera();
      break;
    case 'profile-toggle':
      switchProfile(state.profile === 'stand' ? 'sit' : 'stand');
      break;
    case 'scroll':
      scrollActive(arg);
      break;
  }
});

(async () => {
  const cfg = await api.getConfig();
  $('ghostBadge').classList.toggle('on', !!cfg.ghost);
  $('setOpacity').value = Math.round(cfg.opacity * 100);
  $('outOpacity').textContent = Math.round(cfg.opacity * 100) + '%';

  applyView();
  renderProfile();
  renderChrome();

  if (!state.script.trim()) {
    const r = await api.script.builtin();
    if (r.ok) { state.script = r.text; store.set('script', r.text); }
  }
  renderScript();
  if (!doc.slideInfo || doc.slideInfo.hash !== hash(state.script)) onScriptChanged(true);
  else computeSlides();

  await refreshBindings();
  const warnings = [];
  const fails = bindInfo.failures.filter((id) => bindInfo.values[id]);
  if (fails.length) warnings.push(`Başka uygulamada kullanılan kısayollar: ${fails.map((id) => ACTION_LABELS[id] || id).join(', ')}`);
  if (warnings.length) status(warnings.join(' · '), { ms: 9000 });

  if (!state.script.trim()) enterEdit();
  startAudio();
})();
