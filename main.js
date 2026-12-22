const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });

const {
  app, BrowserWindow, globalShortcut, ipcMain, screen, session, desktopCapturer, dialog,
} = require('electron');
const AnthropicModule = require('@anthropic-ai/sdk');
const { createProvider, providerName } = require('./stt');

const Anthropic = AnthropicModule.default || AnthropicModule;

// Optional global mouse hook (mouse-button shortcuts). The app works without it.
let uIOhook = null;
try { ({ uIOhook } = require('uiohook-napi')); } catch { uIOhook = null; }

const HOTKEY_PREFIX = process.env.HOTKEY_PREFIX || 'CommandOrControl+Alt';
const CLAUDE_MODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-5-5';
const OPACITY_DEFAULT = 0.92;
const OPACITY_MIN = 0.2;
const OPACITY_STEP = 0.08;
const DEFAULT_SIZE = { width: 900, height: 420 };
const BUILTIN_SCRIPT = path.join(__dirname, 'scripts', 'wattscale.txt');

const SYSTEM_PROMPT = [
  'You help a presenter answer questions live, during a talk or meeting.',
  'You receive the most recent lines of a speech transcript. Find the latest question in it and answer it.',
  'Reply with at most 4 very short bullet points (start each with "- "), each one a phrase the presenter can say out loud.',
  'No preamble, no headings, no closing remarks. Answer in the same language as the question.',
  'If the transcript has no clear question, give 1-2 bullets with the most useful thing to say next.',
].join(' ');

let win = null;
let ghost = false;
let stt = null;
let anthropic = null;
let askSeq = 0;
let currentStream = null;

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

if (process.env.ANTHROPIC_API_KEY) {
  anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
}

// ---------- persisted settings (window placement, opacity, key bindings) ----------

let settingsFile = null;
let settings = { displayId: null, bounds: null, opacity: OPACITY_DEFAULT, bindings: {} };

function loadSettings() {
  settingsFile = path.join(app.getPath('userData'), 'settings.json');
  try {
    const data = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    settings = { ...settings, ...data, bindings: { ...(data.bindings || {}) } };
  } catch { /* first run */ }
  if (typeof settings.opacity !== 'number') settings.opacity = OPACITY_DEFAULT;
}

let saveTimer = null;
function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2)); } catch { /* ignore */ }
  }, 300);
}

function send(channel, ...args) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
}

function pushState() {
  send('command', 'state', { ghost, opacity: Math.round(settings.opacity * 100) / 100 });
}

function hotkeyLabel() {
  const mac = process.platform === 'darwin';
  return HOTKEY_PREFIX
    .replace(/CommandOrControl|CmdOrCtrl/g, mac ? 'Cmd' : 'Ctrl')
    .replace(/Control/g, 'Ctrl')
    .replace(/Option/g, 'Alt');
}

// ---------- window placement ----------

function topCenter(display, width, height) {
  const wa = display.workArea;
  const w = Math.min(width, wa.width - 32);
  const h = Math.min(height, wa.height - 32);
  return { x: Math.round(wa.x + (wa.width - w) / 2), y: Math.round(wa.y + 16), width: w, height: h };
}

function fitsOn(b, display) {
  const wa = display.workArea;
  return b && b.x >= wa.x - 8 && b.y >= wa.y - 8
    && b.x + b.width <= wa.x + wa.width + 8 && b.y + b.height <= wa.y + wa.height + 8;
}

function initialBounds() {
  const displays = screen.getAllDisplays();
  const display = displays.find((d) => d.id === settings.displayId) || screen.getPrimaryDisplay();
  if (fitsOn(settings.bounds, display)) return settings.bounds;
  return topCenter(display, DEFAULT_SIZE.width, DEFAULT_SIZE.height);
}

function rememberBounds() {
  if (!win || win.isDestroyed()) return;
  const b = win.getBounds();
  settings.bounds = b;
  settings.displayId = screen.getDisplayMatching(b).id;
  saveSettings();
}

function moveToDisplay(id) {
  if (!win) return false;
  const display = screen.getAllDisplays().find((d) => d.id === id);
  if (!display) return false;
  const cur = win.getBounds();
  const b = topCenter(display, cur.width, cur.height);
  // Twice: crossing monitors with different DPI scaling can mis-size on the first call.
  win.setBounds(b);
  win.setBounds(b);
  rememberBounds();
  return true;
}

function createWindow() {
  const b = initialBounds();

  win = new BrowserWindow({
    ...b,
    minWidth: 260,
    minHeight: 140,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    resizable: true,
    maximizable: false,
    fullscreenable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  // Exclude from capture BEFORE the window is ever shown.
  // Windows: SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE); macOS: NSWindow.sharingType = none.
  win.setContentProtection(true);
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setOpacity(settings.opacity);

  win.loadFile(path.join(__dirname, 'index.html'));
  win.once('ready-to-show', () => {
    win.showInactive(); // don't steal focus from PowerPoint
    // Re-assert after show; some window managers reset these on first map.
    win.setContentProtection(true);
    win.setAlwaysOnTop(true, 'screen-saver');
  });
  let boundsTimer = null;
  const onBounds = () => { clearTimeout(boundsTimer); boundsTimer = setTimeout(rememberBounds, 500); };
  win.on('move', onBounds);
  win.on('resize', onBounds);
  win.on('closed', () => { win = null; });
}

// ---------- window-level actions ----------

function toggleVisible() {
  if (!win) return;
  if (win.isVisible()) win.hide();
  else {
    win.showInactive();
    win.setAlwaysOnTop(true, 'screen-saver');
  }
}

function setGhost(on) {
  if (!win) return;
  ghost = on;
  if (on) win.setIgnoreMouseEvents(true, { forward: true });
  else win.setIgnoreMouseEvents(false);
  pushState();
}

function setOpacity(v) {
  if (!win) return;
  settings.opacity = Math.min(1, Math.max(OPACITY_MIN, v));
  win.setOpacity(settings.opacity);
  saveSettings();
  pushState();
}

// ---------- actions + key/mouse bindings ----------

const cmd = (name, arg) => () => send('command', name, arg);

// id -> [default key (after prefix), handler]
const ACTIONS = {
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
  ghost: ['G', () => setGhost(!ghost)],
  'opacity-down': ['9', () => setOpacity(settings.opacity - OPACITY_STEP)],
  'opacity-up': ['0', () => setOpacity(settings.opacity + OPACITY_STEP)],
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
  return ACTIONS[id] ? `${HOTKEY_PREFIX}+${ACTIONS[id][0]}` : null;
}

function effectiveBindings() {
  const out = {};
  for (const id of Object.keys(ACTIONS)) {
    out[id] = Object.prototype.hasOwnProperty.call(settings.bindings, id) ? settings.bindings[id] : defaultBinding(id);
  }
  for (const [id, v] of Object.entries(settings.bindings)) {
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

let capturing = false;
let failures = new Set();
const mouseMap = new Map(); // canonical mouse binding -> action id
let hookRunning = false;
let hookError = null;

function applyBindings() {
  globalShortcut.unregisterAll();
  mouseMap.clear();
  failures = new Set();
  endJump(true);
  if (!capturing) {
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
    hookError = err.message || String(err);
    for (const id of mouseMap.values()) failures.add(id);
  }
}

if (uIOhook) {
  uIOhook.on('mousedown', (e) => {
    if (capturing || !mouseMap.size) return;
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

// ---------- capture permissions / system audio ----------

function setupMediaHandlers() {
  const ses = session.defaultSession;

  ses.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === 'media' || permission === 'display-capture');
  });
  ses.setPermissionCheckHandler((_wc, permission) => permission === 'media' || permission === 'display-capture');

  // getDisplayMedia() in the renderer lands here. We hand back the primary screen
  // plus loopback (system) audio; the renderer immediately drops the video track.
  ses.setDisplayMediaRequestHandler((_request, callback) => {
    desktopCapturer.getSources({ types: ['screen'] })
      .then((sources) => {
        if (!sources.length) return callback({});
        callback({ video: sources[0], audio: 'loopback' });
      })
      .catch(() => callback({}));
  });
}

// ---------- IPC: config / UI ----------

ipcMain.handle('config:get', () => ({
  hotkeyLabel: hotkeyLabel(),
  hasAnthropic: !!anthropic,
  sttProvider: providerName(),
  model: CLAUDE_MODEL,
  ghost,
  opacity: settings.opacity,
  platform: process.platform,
}));

ipcMain.on('ui:editing', (_e, on) => {
  if (!win) return;
  if (on) {
    if (ghost) setGhost(false);
    win.show();
    win.focus();
  } else {
    win.blur();
  }
});

ipcMain.handle('displays:list', () => {
  const current = win ? screen.getDisplayMatching(win.getBounds()).id : null;
  const primary = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((d, i) => ({
    id: d.id,
    label: `Ekran ${i + 1} — ${d.size.width}×${d.size.height}${d.id === primary ? ' (ana monitör)' : ''}`,
    primary: d.id === primary,
    current: d.id === current,
  }));
});

ipcMain.handle('window:moveToDisplay', (_e, id) => moveToDisplay(id));
ipcMain.on('window:setOpacity', (_e, v) => setOpacity(Number(v)));

// Narrow strip flush with the top edge of the current screen, horizontally centred (right under a monitor-top camera).
ipcMain.handle('window:underCamera', (_e, width, height) => {
  if (!win) return null;
  const display = screen.getDisplayMatching(win.getBounds());
  const wa = display.workArea;
  const w = Math.max(260, Math.min(Math.round(width) || DEFAULT_SIZE.width, wa.width));
  const h = Math.max(140, Math.min(Math.round(height) || DEFAULT_SIZE.height, wa.height));
  const b = { x: Math.round(wa.x + (wa.width - w) / 2), y: wa.y, width: w, height: h };
  win.setBounds(b);
  win.setBounds(b);
  rememberBounds();
  return win.getBounds();
});

ipcMain.handle('window:getBounds', () => (win ? win.getBounds() : null));

ipcMain.handle('window:setBounds', (_e, b) => {
  if (!win || !b) return null;
  // only accept bounds that are still on a connected screen
  const display = screen.getAllDisplays().find((d) => fitsOn(b, d));
  if (!display) return null;
  const nb = { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) };
  win.setBounds(nb);
  win.setBounds(nb);
  rememberBounds();
  return win.getBounds();
});

function readText(file) {
  return fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
}

ipcMain.handle('script:openFile', async () => {
  if (!win) return { ok: false };
  const res = await dialog.showOpenDialog(win, {
    title: 'Konuşma metnini seç',
    defaultPath: path.dirname(BUILTIN_SCRIPT),
    filters: [{ name: 'Metin', extensions: ['txt', 'md'] }, { name: 'Tüm dosyalar', extensions: ['*'] }],
    properties: ['openFile'],
  });
  if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
  try {
    return { ok: true, text: readText(res.filePaths[0]), name: path.basename(res.filePaths[0]) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('script:builtin', () => {
  try { return { ok: true, text: readText(BUILTIN_SCRIPT), name: path.basename(BUILTIN_SCRIPT) }; } catch (err) { return { ok: false, error: err.message }; }
});

// ---------- IPC: bindings ----------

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
    mouseError: uIOhook ? hookError : 'uiohook-napi yüklenemedi',
  };
}

ipcMain.handle('bindings:get', () => bindingsInfo());

ipcMain.handle('bindings:set', (_e, id, accel) => {
  if (!ACTIONS[id] && !String(id).startsWith(GOTO_PREFIX)) return { ok: false, error: 'Bilinmeyen eylem' };
  if (accel === '__default__') accel = undefined;
  const target = accel === undefined ? defaultBinding(id) : accel;
  if (target) {
    const c = canonical(target);
    const values = effectiveBindings();
    const other = Object.keys(values).find((k) => k !== id && values[k] && canonical(values[k]) === c);
    if (other) return { ok: false, conflictWith: other };
  }
  if (accel === undefined) delete settings.bindings[id]; // back to default
  else settings.bindings[id] = accel || null;
  saveSettings();
  applyBindings();
  return { ok: true, info: bindingsInfo() };
});

ipcMain.handle('bindings:resetAll', () => {
  settings.bindings = {};
  saveSettings();
  applyBindings();
  return bindingsInfo();
});

// While the settings panel records a new shortcut, release all global shortcuts
// so the pressed combination reaches the window.
ipcMain.handle('bindings:capture', (_e, on) => {
  capturing = !!on;
  applyBindings();
  return bindingsInfo();
});

// ---------- IPC: speech-to-text (proxied so keys stay in main) ----------

function stopStt() {
  if (stt) {
    try { stt.stop(); } catch { /* ignore */ }
    stt = null;
  }
}

ipcMain.handle('stt:start', (_e, opts) => {
  stopStt();
  try {
    const provider = createProvider((ev) => {
      if (stt === provider) send('stt:event', ev);
    }, opts || {});
    stt = provider;
    provider.start();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('stt:stop', () => {
  stopStt();
  return { ok: true };
});

ipcMain.on('stt:chunk', (_e, chunk) => {
  if (stt && chunk) stt.send(Buffer.from(chunk));
});

// ---------- IPC: Claude (API key never leaves main) ----------

ipcMain.on('claude:ask', async (_e, lines) => {
  const id = ++askSeq;
  if (currentStream) {
    try { currentStream.abort(); } catch { /* ignore */ }
    currentStream = null;
  }
  if (!anthropic) {
    send('claude:event', { id, type: 'error', message: 'ANTHROPIC_API_KEY missing in .env' });
    return;
  }
  const transcript = (Array.isArray(lines) ? lines : [])
    .map((l) => String(l).trim())
    .filter(Boolean)
    .slice(-12)
    .join('\n');
  if (!transcript) {
    send('claude:event', { id, type: 'error', message: 'Transcript is empty' });
    return;
  }

  send('claude:event', { id, type: 'start' });
  const stream = anthropic.messages.stream({
    model: CLAUDE_MODEL,
    max_tokens: 600,
    system: SYSTEM_PROMPT,
    messages: [{
      role: 'user',
      content: `Transcript (oldest first, most recent last):\n${transcript}`,
    }],
  });
  currentStream = stream;

  stream.on('text', (delta) => {
    if (id === askSeq) send('claude:event', { id, type: 'delta', text: delta });
  });

  try {
    await stream.finalMessage();
    if (id === askSeq) send('claude:event', { id, type: 'done' });
  } catch (err) {
    if (id === askSeq) send('claude:event', { id, type: 'error', message: err.message || String(err) });
  } finally {
    if (currentStream === stream) currentStream = null;
  }
});

// ---------- lifecycle ----------

app.whenReady().then(() => {
  if (process.platform === 'darwin' && app.dock) app.dock.hide();
  loadSettings();
  setupMediaHandlers();
  createWindow();
  applyBindings();
});

app.on('second-instance', () => {
  if (win) { win.showInactive(); }
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (hookRunning) { try { uIOhook.stop(); } catch { /* ignore */ } }
  stopStt();
  if (currentStream) { try { currentStream.abort(); } catch { /* ignore */ } }
});

app.on('window-all-closed', () => app.quit());
