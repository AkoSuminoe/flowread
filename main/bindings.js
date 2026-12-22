const { app, globalShortcut } = require('electron');
const { ctx, send } = require('./context');
const { OPACITY_STEP, saveSettings } = require('./settings-store');
const { toggleVisible, setGhost, setOpacity } = require('./window');

// Optional global mouse hook (mouse-button shortcuts). The app works without it.
let uIOhook = null;
try { ({ uIOhook } = require('uiohook-napi')); } catch { uIOhook = null; }

const prefix = () => process.env.HOTKEY_PREFIX || ctx.settings.hotkeyPrefix;

function hotkeyLabel() {
  const mac = process.platform === 'darwin';
  return prefix()
    .replace(/CommandOrControl|CmdOrCtrl/g, mac ? 'Cmd' : 'Ctrl')
    .replace(/Control/g, 'Ctrl')
    .replace(/Option/g, 'Alt');
}

// ---------- actions + key/mouse bindings ----------

const cmd = (name, arg) => () => send('command', name, arg);

// id -> [default key (after prefix), handler]
const ACTIONS = {
  'play-pause': ['Enter', cmd('play-pause')],
  countdown: ['3', cmd('countdown')],
  'prev-sentence': ['B', cmd('prev-sentence')],
  'next-sentence': ['N', cmd('next-sentence')],
  'undo-jump': ['Z', cmd('undo-jump')],
  'toggle-pacing': ['A', cmd('toggle-pacing')],
  'speed-down': [',', cmd('speed', -10)],
  'speed-up': ['.', cmd('speed', 10)],
  'toggle-visible': ['H', () => toggleVisible()],
  'toggle-mode': ['T', cmd('toggle-mode')],
  'toggle-edit': ['E', cmd('toggle-edit')],
  settings: ['S', cmd('settings')],
  'slide-next': ['PageDown', cmd('slide', 1)],
  'slide-prev': ['PageUp', cmd('slide', -1)],
  'slide-jump': ['J', () => startJump()],
  'mark-mode': ['K', cmd('mark-mode')],
  reset: ['R', cmd('reset')],
  'nudge-back': ['Left', cmd('nudge', -5)],
  'nudge-fwd': ['Right', cmd('nudge', 5)],
  'font-up': ['Plus', cmd('font', 2)],
  'font-down': ['-', cmd('font', -2)],
  ghost: ['G', () => setGhost(!ctx.ghost)],
  'opacity-down': ['9', () => setOpacity(ctx.settings.opacity - OPACITY_STEP)],
  'opacity-up': ['0', () => setOpacity(ctx.settings.opacity + OPACITY_STEP)],
  ask: ['Space', cmd('ask')],
  'toggle-source': ['M', cmd('toggle-source')],
  clear: ['C', cmd('clear')],
  'scroll-up': ['Up', cmd('scroll', -1)],
  'scroll-down': ['Down', cmd('scroll', 1)],
  'under-camera': ['U', cmd('under-camera')],
  'profile-toggle': ['P', cmd('profile-toggle')],
  quit: ['Q', () => app.quit()],
};
const GOTO_PREFIX = 'goto-slide:';

function defaultBinding(id) {
  return ACTIONS[id] ? `${prefix()}+${ACTIONS[id][0]}` : null;
}

function effectiveBindings() {
  const out = {};
  for (const id of Object.keys(ACTIONS)) {
    out[id] = Object.prototype.hasOwnProperty.call(ctx.settings.bindings, id) ? ctx.settings.bindings[id] : defaultBinding(id);
  }
  for (const [id, v] of Object.entries(ctx.settings.bindings)) {
    if (id.startsWith(GOTO_PREFIX)) out[id] = v;
  }
  return out;
}

function runAction(id) {
  if (ACTIONS[id]) return ACTIONS[id][1]();
  if (id.startsWith(GOTO_PREFIX)) send('command', 'goto-slide', parseInt(id.slice(GOTO_PREFIX.length), 10));
  return undefined;
}

const MOD_ORDER = ['Ctrl', 'Alt', 'Shift', 'Super'];
const MOD_ALIASES = {
  commandorcontrol: 'Ctrl', cmdorctrl: 'Ctrl', control: 'Ctrl', ctrl: 'Ctrl',
  alt: 'Alt', option: 'Alt', altgr: 'Alt',
  shift: 'Shift',
  super: 'Super', meta: 'Super', command: 'Super', cmd: 'Super',
};

// Canonical form for comparing bindings: "Ctrl+Alt+Shift+KEY".
function canonical(accel) {
  if (!accel) return '';
  const parts = String(accel).split('+').filter(Boolean);
  const mods = new Set();
  let key = '';
  for (const p of parts) {
    const m = MOD_ALIASES[p.toLowerCase()];
    if (m) mods.add(m); else key = p;
  }
  return [...MOD_ORDER.filter((m) => mods.has(m)), key.toLowerCase()].join('+');
}

const isMouse = (accel) => /(^|\+)Mouse[1-5]$/i.test(accel || '');


let failures = new Set();
const mouseMap = new Map(); // canonical mouse binding -> action id
let hookRunning = false;
let hookError = null;

function applyBindings() {
  globalShortcut.unregisterAll();
  mouseMap.clear();
  failures = new Set();
  endJump(true);
  if (!ctx.capturing) {
    for (const [id, accel] of Object.entries(effectiveBindings())) {
      if (!accel) continue;
      if (isMouse(accel)) {
        mouseMap.set(canonical(accel), id);
        continue;
      }
      let ok = false;
      try { ok = globalShortcut.register(accel, () => runAction(id)); } catch { ok = false; }
      if (!ok) failures.add(id);
    }
  }
  updateMouseHook();
}

function updateMouseHook() {
  if (!uIOhook) {
    for (const id of mouseMap.values()) failures.add(id);
    return;
  }
  const need = mouseMap.size > 0;
  try {
    if (need && !hookRunning) { uIOhook.start(); hookRunning = true; hookError = null; }
    else if (!need && hookRunning) { uIOhook.stop(); hookRunning = false; }
  } catch (err) {
    hookError = 'Could not enable mouse shortcuts.';
    for (const id of mouseMap.values()) failures.add(id);
  }
}

if (uIOhook) {
  uIOhook.on('mousedown', (e) => {
    if (ctx.capturing || !mouseMap.size) return;
    const mods = [];
    if (e.ctrlKey) mods.push('Ctrl');
    if (e.altKey) mods.push('Alt');
    if (e.shiftKey) mods.push('Shift');
    if (e.metaKey) mods.push('Super');
    const id = mouseMap.get(canonical([...mods, `Mouse${e.button}`].join('+')));
    if (id) runAction(id);
  });
}

// ---------- "jump to slide N": prefix+J, then type digits ----------

let jump = null;
const JUMP_KEYS = [...'0123456789'.split(''), ...'0123456789'.split('').map((d) => `num${d}`), 'Enter', 'Escape', 'Backspace'];

function startJump() {
  if (jump) { endJump(false); return; }
  jump = { digits: '', timer: null, keys: [] };
  for (const k of JUMP_KEYS) {
    let ok = false;
    try {
      ok = globalShortcut.register(k, () => onJumpKey(k));
    } catch { ok = false; }
    if (ok) jump.keys.push(k);
  }
  send('command', 'jump-digits', '');
  armJumpTimer();
}

function onJumpKey(k) {
  if (!jump) return;
  if (k === 'Enter') { endJump(false); return; }
  if (k === 'Escape') { endJump(true); return; }
  if (k === 'Backspace') jump.digits = jump.digits.slice(0, -1);
  else jump.digits += k.replace('num', '');
  send('command', 'jump-digits', jump.digits);
  if (jump.digits.length >= 2) { endJump(false); return; }
  armJumpTimer();
}

function armJumpTimer() {
  clearTimeout(jump.timer);
  jump.timer = setTimeout(() => endJump(false), jump.digits ? 1400 : 3000);
}

function endJump(cancel) {
  if (!jump) return;
  const j = jump;
  jump = null;
  clearTimeout(j.timer);
  for (const k of j.keys) { try { globalShortcut.unregister(k); } catch { /* ignore */ } }
  send('command', 'jump-digits', null);
  if (!cancel && j.digits) send('command', 'goto-slide', parseInt(j.digits, 10));
}

function bindingsInfo() {
  const values = effectiveBindings();
  const defaults = {};
  for (const id of Object.keys(ACTIONS)) defaults[id] = defaultBinding(id);
  return {
    order: Object.keys(ACTIONS),
    values,
    defaults,
    failures: [...failures],
    mouseAvailable: !!uIOhook && !hookError,
    mouseError: uIOhook ? hookError : 'Mouse shortcuts are unavailable.',
  };
}

// Returns the same shapes the settings panel expects.
function setBinding(id, accel) {
  if (typeof id !== 'string' || (!Object.hasOwn(ACTIONS, id) && !/^goto-slide:\d+$/.test(id))
    || (accel != null && (typeof accel !== 'string' || accel.length > 128))) return { ok: false, error: 'Invalid action or shortcut.' };
  if (accel === '__default__') accel = undefined;
  const target = accel === undefined ? defaultBinding(id) : accel;
  if (target) {
    const c = canonical(target);
    const values = effectiveBindings();
    const other = Object.keys(values).find((k) => k !== id && values[k] && canonical(values[k]) === c);
    if (other) return { ok: false, conflictWith: other };
  }
  if (accel === undefined) delete ctx.settings.bindings[id]; // back to default
  else ctx.settings.bindings[id] = accel || null;
  saveSettings();
  applyBindings();
  return { ok: true, info: bindingsInfo() };
}

function resetBindings() {
  ctx.settings.bindings = {};
  saveSettings();
  applyBindings();
  return bindingsInfo();
}

function setCapturing(on) {
  ctx.capturing = !!on;
  applyBindings();
  return bindingsInfo();
}

function stopBindings() {
  globalShortcut.unregisterAll();
  if (hookRunning) { try { uIOhook.stop(); } catch { /* ignore */ } }
}

module.exports = { hotkeyLabel, applyBindings, bindingsInfo, setBinding, resetBindings, setCapturing, stopBindings };
