import { api, $, store, state, on, emit } from './state.mjs';
import { setIcon, icon } from './icons.mjs';
import { status, renderChrome } from './chrome.mjs';
import * as follow from './follow.mjs';
import { enterEdit } from './editor.mjs';
import { openSettings, closeSettings, syncRangeFill, syncReadingControls } from './settings.mjs';
import { ask, clearAssist } from './assistant.mjs';
import { bindInfo, accelLabel } from './shortcuts.mjs';

let ghostActive = false;
let ghostHovered = false;
let barHideTimer = null;
let pointerInBar = false;

let lastAudioStatus = 'off';
let lastPlayback = { status: 'running', pacing: state.pacing, countdown: 0 };
let lastTracking = { status: 'following', canUndo: false };

// ---------- Accessible in-page listbox (never uses native <select>) ----------
const selectInstances = new Set();

export function hasOpenSelect() {
  for (const inst of selectInstances) {
    if (inst.isOpen()) return true;
  }
  return false;
}

export function closeOpenSelects(except = null, restoreFocus = false) {
  for (const inst of selectInstances) {
    if (inst !== except && inst.isOpen()) inst.close(restoreFocus);
  }
}

export function createSelect(btn, { onChange } = {}) {
  const wrap = btn.closest('.cselect');
  const list = document.getElementById(btn.getAttribute('aria-controls'));
  for (const name of ['aria-label', 'aria-labelledby']) if (btn.hasAttribute(name)) list.setAttribute(name, btn.getAttribute(name));
  const valEl = btn.querySelector('.cselect-val');
  const icoEl = btn.querySelector('.cselect-ico');
  if (icoEl) setIcon(icoEl, 'chevronDown', { size: 14 });

  let options = [];
  let value = '';
  let activeIdx = -1;
  let open = false;
  let typeBuf = '';
  let typeTimer = null;

  function readInitialOptions() {
    const items = [...list.querySelectorAll('.cselect-opt')];
    if (!items.length) return;
    options = items.map((li) => ({ value: li.dataset.value ?? '', label: li.textContent.trim() }));
    renderOptions();
    if (options.length) setValue(options[0].value, false);
  }

  function renderOptions() {
    list.textContent = '';
    options.forEach((opt, i) => {
      const li = document.createElement('li');
      li.className = 'cselect-opt';
      li.setAttribute('role', 'option');
      li.id = `${btn.id}-opt-${i}`;
      li.dataset.value = opt.value;
      li.setAttribute('aria-selected', opt.value === value ? 'true' : 'false');
      const txt = document.createElement('span');
      txt.textContent = opt.label;
      li.appendChild(txt);
      if (opt.value === value) {
        li.appendChild(icon('check', { size: 14 }));
      }
      li.addEventListener('pointerenter', () => setActive(i));
      li.addEventListener('mousedown', (e) => e.preventDefault());
      li.addEventListener('click', (e) => {
        e.stopPropagation();
        commit(i);
      });
      list.appendChild(li);
    });
  }

  function setActive(i) {
    const items = list.children;
    if (activeIdx >= 0 && items[activeIdx]) items[activeIdx].classList.remove('active');
    activeIdx = Math.max(0, Math.min(options.length - 1, i));
    const el = items[activeIdx];
    if (el) {
      el.classList.add('active');
      list.setAttribute('aria-activedescendant', el.id);
      el.scrollIntoView({ block: 'nearest' });
    }
  }

  function setValue(next, fire = false, force = false) {
    const found = options.find((o) => o.value === next);
    const nextVal = found ? found.value : (options.length ? options[0].value : '');
    const nextLabel = found ? found.label : (options.length ? options[0].label : '');
    const unchanged = !force && nextVal === value && valEl.textContent === nextLabel && list.childElementCount === options.length;
    value = nextVal;
    valEl.textContent = nextLabel;
    if (!unchanged) renderOptions();
    if (fire && onChange) onChange(value);
  }

  function positionMenu() {
    const rect = btn.getBoundingClientRect();
    const estHeight = Math.min(210, Math.max(36, options.length * 30 + 10));
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    const openUp = spaceBelow < estHeight && spaceAbove > spaceBelow;
    wrap.classList.toggle('open-up', openUp);
    const maxH = Math.max(40, Math.min(210, openUp ? spaceAbove : spaceBelow));
    list.style.maxHeight = `${Math.floor(maxH)}px`;
  }

  function openMenu() {
    if (open || !options.length) return;
    closeOpenSelects(inst);
    open = true;
    wrap.classList.add('open');
    btn.setAttribute('aria-expanded', 'true');
    positionMenu();
    list.hidden = false;
    const cur = options.findIndex((o) => o.value === value);
    setActive(cur >= 0 ? cur : 0);
    list.focus({ preventScroll: true });
  }

  function close(restoreFocus = true) {
    if (!open) return;
    open = false;
    wrap.classList.remove('open', 'open-up');
    btn.setAttribute('aria-expanded', 'false');
    list.hidden = true;
    list.removeAttribute('aria-activedescendant');
    if (restoreFocus) btn.focus({ preventScroll: true });
  }

  function commit(i) {
    const opt = options[i];
    if (!opt) { close(true); return; }
    const changed = opt.value !== value;
    setValue(opt.value, false);
    close(true);
    if (changed && onChange) onChange(opt.value);
  }

  function handleTypeAhead(ch) {
    clearTimeout(typeTimer);
    const lower = ch.toLowerCase();
    const repeated = typeBuf.length === 1 && typeBuf === lower;
    typeBuf = repeated ? lower : typeBuf + lower;
    typeTimer = setTimeout(() => { typeBuf = ''; }, 600);

    const start = repeated ? (activeIdx + 1) % options.length : 0;
    for (let offset = 0; offset < options.length; offset++) {
      const idx = (start + offset) % options.length;
      if (options[idx].label.toLowerCase().startsWith(typeBuf)) {
        setActive(idx);
        return;
      }
    }
  }

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (open) close(true); else openMenu();
  });

  btn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openMenu();
    }
  });

  list.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive(activeIdx + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(activeIdx - 1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActive(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setActive(options.length - 1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      commit(activeIdx);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === 'Tab') {
      close(false);
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      handleTypeAhead(e.key);
    }
  });

  const inst = {
    isOpen: () => open,
    close,
    getValue: () => value,
    setValue: (v) => setValue(v, false),
    setOptions(nextOpts, selectedValue) {
      options = nextOpts.map((o) => ({ value: String(o.value), label: String(o.label) }));
      const target = selectedValue !== undefined ? String(selectedValue) : value;
      setValue(target, false, true);
    },
  };

  readInitialOptions();
  selectInstances.add(inst);
  return inst;
}

document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest || !e.target.closest('.cselect')) closeOpenSelects();
});

// ---------- In-page tooltips after 500ms (no native title tooltips) ----------
let tipTimer = null;
let tipTarget = null;

function hideTooltip() {
  clearTimeout(tipTimer);
  tipTimer = null;
  tipTarget = null;
  const el = $('tooltip');
  if (el) el.hidden = true;
}

function showTooltip(target) {
  const text = target && target.dataset && target.dataset.tip;
  const tip = $('tooltip');
  if (!text || !tip || !document.contains(target)) return;
  tip.textContent = text;
  tip.hidden = false;

  const r = target.getBoundingClientRect();
  const tw = tip.offsetWidth;
  const th = tip.offsetHeight;
  let left = r.left + (r.width - tw) / 2;
  left = Math.max(8, Math.min(window.innerWidth - tw - 8, left));
  let top = r.bottom + 6;
  if (top + th > window.innerHeight - 8) top = Math.max(8, r.top - th - 6);
  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(top)}px`;
}

function scheduleTooltip(target) {
  if (target === tipTarget) return;
  hideTooltip();
  if (!target || !target.dataset || !target.dataset.tip) return;
  tipTarget = target;
  tipTimer = setTimeout(() => showTooltip(target), 500);
}

function initTooltips() {
  document.addEventListener('pointerover', (e) => {
    const t = e.target.closest && e.target.closest('[data-tip]');
    if (t) scheduleTooltip(t);
  });
  document.addEventListener('pointerout', (e) => {
    if (!tipTarget) return;
    const rel = e.relatedTarget;
    if (!rel || !tipTarget.contains(rel)) hideTooltip();
  });
  document.addEventListener('focusin', (e) => {
    const t = e.target.closest && e.target.closest('[data-tip]');
    if (t) scheduleTooltip(t);
  });
  document.addEventListener('focusout', hideTooltip);
  document.addEventListener('pointerdown', hideTooltip);
  document.addEventListener('keydown', hideTooltip);
  document.addEventListener('scroll', hideTooltip, true);
}

// ---------- Status dot & playback / tracking UI ----------
function syncStatusDot() {
  const dot = $('dot');
  if (!dot) return;
  let dotState = 'off';
  if (state.mode !== 'follow' && lastPlayback.pacing !== 'voice') {
    dotState = lastAudioStatus; // Assist listens whatever the pacing is.
  } else if (lastPlayback.pacing === 'scroll') {
    dotState = 'off';
  } else if (lastPlayback.pacing === 'timed') {
    if (lastPlayback.status === 'running') dotState = 'live';
    else if (lastPlayback.status === 'paused' || lastPlayback.status === 'countdown') dotState = 'paused';
    else dotState = 'off';
  } else {
    if (lastAudioStatus === 'error') dotState = 'error';
    else if (lastPlayback.status === 'paused' || lastPlayback.status === 'countdown') dotState = 'paused';
    else if (lastAudioStatus === 'connecting') dotState = 'connecting';
    else if (lastAudioStatus === 'live') {
      dotState = (lastTracking.status === 'holding' || lastTracking.status === 'searching')
        ? lastTracking.status
        : 'live';
    }
  }
  dot.dataset.state = dotState;
  dot.classList.toggle('live', dotState === 'live');
  dot.classList.toggle('connecting', dotState === 'connecting' || dotState === 'paused');
}

function syncPlaybackUI(pb) {
  lastPlayback = pb || follow.getPlayback();
  const btn = $('btnPlayPause');
  const running = lastPlayback.status === 'running' || lastPlayback.status === 'countdown';
  if (btn) {
    setIcon(btn, running ? 'pause' : 'play');
    const lbl = running ? 'Pause' : (lastPlayback.status === 'ready' ? 'Start' : 'Resume');
    btn.setAttribute('aria-label', lbl);
    btn.dataset.tip = lbl;
    btn.classList.toggle('is-paused', !running);
  }

  document.documentElement.dataset.pacing = lastPlayback.pacing;
  const pacingBtn = $('btnPacing');
  if (pacingBtn) {
    const pacing = { voice: ['mic', 'Voice', 'timed'], timed: ['clock', 'Timed', 'scroll'], scroll: ['scroll', 'Scroll', 'voice'] }[lastPlayback.pacing];
    const ico = pacingBtn.querySelector('.pill-ico');
    const lbl = pacingBtn.querySelector('.pill-lbl');
    if (ico) setIcon(ico, pacing[0], { size: 14 });
    if (lbl) lbl.textContent = pacing[1];
    pacingBtn.setAttribute('aria-label', `${pacing[1]} pacing — switch to ${pacing[2]}`);
  }

  // There is nothing to start or pause while you scroll yourself.
  for (const id of ['btnPlayPause', 'btnCountdown']) $(id).hidden = lastPlayback.pacing === 'scroll';

  const speedWrap = $('barSpeed');
  if (speedWrap) speedWrap.hidden = lastPlayback.pacing !== 'timed';
  const speedVal = $('barSpeedVal');
  if (speedVal) speedVal.textContent = String(state.wpm);

  const stage = $('readerStage');
  const cd = $('countdownOverlay');
  if (stage && cd) {
    const activeCd = lastPlayback.status === 'countdown' && lastPlayback.countdown > 0;
    stage.classList.toggle('is-countdown', activeCd);
    cd.hidden = !activeCd;
    cd.textContent = activeCd ? String(lastPlayback.countdown) : '';
  }

  syncStatusDot();
}

function syncTrackingUI(tr) {
  lastTracking = tr || lastTracking;
  const undoBtn = $('btnUndoJump');
  if (undoBtn) undoBtn.hidden = !lastTracking.canUndo;
  syncStatusDot();
}

// ---------- Floating top bar hover/focus reveal ----------
function revealBar(persist = false) {
  if (ghostActive) return;
  const bar = $('topBar');
  if (!bar) return;
  bar.classList.add('revealed');
  clearTimeout(barHideTimer);
  if (!persist && !pointerInBar && !bar.matches(':focus-within')) {
    barHideTimer = setTimeout(() => {
      if (!pointerInBar && !bar.matches(':focus-within')) {
        bar.classList.remove('revealed');
      }
    }, 1800);
  }
}

function hideBarSoon(delay = 220) {
  clearTimeout(barHideTimer);
  barHideTimer = setTimeout(() => {
    const bar = $('topBar');
    if (bar && !pointerInBar && !bar.matches(':focus-within')) {
      bar.classList.remove('revealed');
    }
  }, delay);
}

// ---------- Click-through & window state ----------
export function updateGhostLabel() {
  const btn = $('ghostExit');
  if (!btn) return;
  const accel = bindInfo && bindInfo.values ? bindInfo.values.ghost : null;
  const shortcut = accel ? accelLabel(accel) : '';
  btn.textContent = shortcut ? `Click-through · ${shortcut}` : 'Click-through';
}

export function showJumpDigits(text) {
  const b = $('jumpBadge');
  b.classList.toggle('on', text !== null);
  b.textContent = text === null ? '' : `Slide ${text || '_'}`;
}

export function setWindowState({ ghost, opacity }) {
  if (typeof ghost === 'boolean') {
    ghostActive = ghost;
    $('panel').classList.toggle('ghost', ghost);
    const exitBtn = $('ghostExit');
    if (exitBtn) exitBtn.hidden = !ghost;
    if (!ghost && ghostHovered) {
      ghostHovered = false;
      api.ghost.hover(false);
    }
    if (ghost) {
      $('topBar').classList.remove('revealed');
      updateGhostLabel();
    }
    emit('ghost', ghost);
  }
  if (typeof opacity === 'number' && Number.isFinite(opacity)) {
    const clamped = Math.max(0.2, Math.min(1, opacity));
    document.documentElement.style.setProperty('--bg-opacity', String(clamped));
    document.documentElement.dataset.lowBg = clamped < 0.8 ? '1' : '0';
    const pct = Math.round(clamped * 100);
    const range = $('setOpacity');
    const out = $('outOpacity');
    if (range) {
      range.value = String(pct);
      syncRangeFill(range);
    }
    if (out) out.textContent = `${pct}%`;
  }
}

export function setMode(mode) {
  state.mode = mode;
  store.set('mode', mode);
  renderChrome();
  emit('mode');
  syncStatusDot();
  if (mode === 'follow') emit('view');
  else { const b = $('transcript'); b.scrollTop = b.scrollHeight; }
}

// ---------- Window-focused reading shortcuts ----------
function isInteractiveTarget(el) {
  if (!el || el === document.body || el === document.documentElement) return false;
  if (el.id === 'follow' || el.id === 'panel' || el.id === 'readerStage') return false;
  return !!el.closest(
    'input, textarea, button, a, [role="combobox"], [role="listbox"], [role="option"], [role="switch"], [role="tab"], [contenteditable]'
  );
}

function onReadingKeydown(e) {
  if (state.editing || state.panel || state.marking || state.choice || state.capturing || state.whatsNew) return;
  if (state.mode !== 'follow' || hasOpenSelect()) return;
  if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
  if (isInteractiveTarget(e.target) || isInteractiveTarget(document.activeElement)) return;

  if (e.code === 'Space') {
    e.preventDefault();
    follow.togglePlay();
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault();
    follow.prevSentence();
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    follow.nextSentence();
  }
}

// ---------- Init ----------
export function initControls(cfg) {
  if (cfg && cfg.version) {
    const ver = $('appVersion');
    if (ver) ver.textContent = `v${cfg.version}`;
  }

  // Wire SVG icons.
  setIcon($('btnPlayPause'), 'pause');
  setIcon($('btnPrevSent'), 'prev');
  setIcon($('btnUndoJump'), 'undo');
  setIcon($('btnRestart'), 'restart');
  setIcon($('btnCountdown'), 'timer');
  setIcon($('btnSpeedDown'), 'minus', { size: 12 });
  setIcon($('btnSpeedUp'), 'plus', { size: 12 });
  setIcon($('btnGhost'), 'ghost');
  setIcon($('btnEditBar'), 'edit');
  setIcon($('gear'), 'settings');

  setIcon($('btnAssistClear'), 'trash');
  setIcon($('btnGhostAssist'), 'ghost');
  setIcon($('btnSettingsAssist'), 'settings');

  // Bar actions.
  $('btnPlayPause').onclick = () => follow.togglePlay();
  $('btnPrevSent').onclick = () => follow.prevSentence();
  $('btnUndoJump').onclick = () => follow.undoJump();
  $('btnRestart').onclick = () => follow.restart();
  $('btnCountdown').onclick = () => follow.startCountdown();
  $('btnPacing').onclick = () => {
    follow.setPacing(follow.nextPacing());
  };
  $('btnSpeedDown').onclick = () => {
    follow.setWpm(state.wpm - 10);
    $('barSpeedVal').textContent = String(state.wpm);
    syncReadingControls();
    status(`${state.wpm} words per minute`, { info: true, ms: 1200 });
  };
  $('btnSpeedUp').onclick = () => {
    follow.setWpm(state.wpm + 10);
    $('barSpeedVal').textContent = String(state.wpm);
    syncReadingControls();
    status(`${state.wpm} words per minute`, { info: true, ms: 1200 });
  };
  $('btnGhost').onclick = () => api.ghost.set(true);
  $('btnEditBar').onclick = () => enterEdit();
  $('gear').onclick = () => (state.panel === 'settings' ? closeSettings() : openSettings());

  // Assist bar actions.
  $('btnAssistAsk').onclick = () => ask();
  $('btnAssistClear').onclick = () => clearAssist();
  $('btnAssistFollow').onclick = () => setMode('follow');
  $('btnGhostAssist').onclick = () => api.ghost.set(true);
  $('btnSettingsAssist').onclick = () => (state.panel === 'settings' ? closeSettings() : openSettings());

  // Click-through exit button hover/click.
  const ghostExit = $('ghostExit');
  ghostExit.addEventListener('pointerenter', () => {
    if (!ghostActive) return;
    ghostHovered = true;
    api.ghost.hover(true);
  });
  ghostExit.addEventListener('pointerleave', () => {
    if (!ghostHovered) return;
    ghostHovered = false;
    api.ghost.hover(false);
  });
  ghostExit.addEventListener('click', () => {
    ghostHovered = false;
    api.ghost.hover(false);
    api.ghost.set(false);
  });

  // Floating bar reveal on pointer proximity or keyboard focus.
  const panel = $('panel');
  const bar = $('topBar');
  panel.addEventListener('pointerenter', () => revealBar(false));
  panel.addEventListener('pointermove', () => revealBar(false));
  panel.addEventListener('pointerleave', () => { pointerInBar = false; hideBarSoon(200); });
  bar.addEventListener('pointerenter', () => { pointerInBar = true; revealBar(true); });
  bar.addEventListener('pointerleave', () => { pointerInBar = false; revealBar(false); });
  bar.addEventListener('focusin', () => revealBar(true));
  bar.addEventListener('focusout', () => hideBarSoon(180));
  window.addEventListener('blur', () => { pointerInBar = false; hideBarSoon(0); });

  // Prevent native OS context menus (not capture-protected).
  panel.addEventListener('contextmenu', (e) => e.preventDefault());

  window.addEventListener('keydown', onReadingKeydown);

  on('playback', syncPlaybackUI);
  on('tracking', syncTrackingUI);
  on('audio', (au) => {
    if (!au) return;
    lastAudioStatus = au.status || 'off';
    syncStatusDot();
    if (au.status === 'error' && au.message) status(au.message, { ms: 6000 });
  });
  on('view', () => {
    const speedVal = $('barSpeedVal');
    if (speedVal) speedVal.textContent = String(state.wpm);
  });

  initTooltips();
  syncPlaybackUI(follow.getPlayback());
  syncTrackingUI(lastTracking);
  updateGhostLabel();
}
