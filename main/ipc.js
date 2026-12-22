const path = require('path');
const fs = require('fs');
const { app, ipcMain, screen, dialog } = require('electron');
const { ROOT, ctx, send, trusted } = require('./context');
const { createProvider, providerName } = require('../stt');
const wheel = require('./global-scroll');
const { expand, restore, hover, setCapture, getCapture, DEFAULT_SIZE, fitsOn, place, readingBounds, moveToDisplay, setGhost, setOpacity } = require('./window');
const { hotkeyLabel, bindingsInfo, setBinding, resetBindings, setCapturing } = require('./bindings');
const { abortAssistant, CLAUDE_MODEL, hasAssistant, ask } = require('./assistant');

const BUILTIN_SCRIPT = path.join(ROOT, 'scripts', 'sample.txt');
let stt = null;
const keys = require('./keys');
const { protectDialogs } = require('./capture-protection');
const { validBounds } = require('./settings-store');

function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!trusted(event.senderFrame)) throw new Error('Untrusted sender.');
    return fn(event, ...args);
  });
}

function on(channel, fn) {
  ipcMain.on(channel, (event, ...args) => {
    if (trusted(event.senderFrame)) fn(event, ...args);
  });
}

// ---------- IPC: config / UI ----------

handle('config:get', () => ({
  version: app.getVersion(),
  capture: getCapture(),
  keys: ctx.startupCheck ? { deepgram: 'none', anthropic: 'none', encryptionAvailable: false } : keys.status(),
  hotkeyLabel: hotkeyLabel(),
  hasAnthropic: !ctx.startupCheck && hasAssistant(),
  sttProvider: ctx.startupCheck ? 'deepgram' : providerName(),
  model: CLAUDE_MODEL,
  ghost: ctx.ghost,
  opacity: ctx.settings.opacity,
  platform: process.platform,
}));

on('ui:editing', (_e, on) => {
  if (!ctx.win || ctx.startupCheck) return;
  if (on) {
    if (ctx.ghost) setGhost(false);
    ctx.win.show();
    ctx.win.focus();
  } else {
    ctx.win.blur();
  }
});

handle('displays:list', () => {
  const current = ctx.win ? screen.getDisplayMatching(ctx.win.getBounds()).id : null;
  const primary = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((d, i) => ({
    id: d.id,
    label: `Display ${i + 1} — ${d.size.width}×${d.size.height}${d.id === primary ? ' (primary)' : ''}`,
    primary: d.id === primary,
    current: d.id === current,
  }));
});

handle('window:moveToDisplay', (_e, id) => moveToDisplay(id));
on('window:setOpacity', (_e, v) => setOpacity(Number(v)));

// Narrow strip flush with the top edge of the current screen, horizontally centred (right under a monitor-top camera).
handle('window:underCamera', (_e, width, height) => {
  if (!ctx.win) return null;
  const display = screen.getDisplayMatching(ctx.win.getBounds());
  const wa = display.workArea;
  const w = Math.max(260, Math.min(Math.round(width) || DEFAULT_SIZE.width, wa.width));
  const h = Math.max(140, Math.min(Math.round(height) || DEFAULT_SIZE.height, wa.height));
  return place({ x: Math.round(wa.x + (wa.width - w) / 2), y: wa.y, width: w, height: h });
});

handle('window:getBounds', readingBounds);

handle('window:setBounds', (_e, b) => {
  if (!ctx.win || !validBounds(b)) return null;
  // only accept bounds that are still on a connected screen
  const display = screen.getAllDisplays().find((d) => fitsOn(b, d));
  if (!display) return null;
  return place({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) });
});

function readText(file) {
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
}

handle('script:openFile', async () => {
  if (!ctx.win) return { ok: false };
  const stopProtecting = protectDialogs(() => ctx.settings.hideFromCapture);
  const res = await dialog.showOpenDialog(ctx.win, {
    title: 'Choose a script',
    defaultPath: path.dirname(BUILTIN_SCRIPT),
    filters: [{ name: 'Text files', extensions: ['txt', 'md'] }, { name: 'All files', extensions: ['*'] }],
    properties: ['openFile'],
  }).finally(stopProtecting);
  if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
  try {
    return { ok: true, text: readText(res.filePaths[0]), name: path.basename(res.filePaths[0]) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

handle('script:builtin', () => {
  try { return { ok: true, text: readText(BUILTIN_SCRIPT), name: path.basename(BUILTIN_SCRIPT) }; } catch (err) { return { ok: false, error: err.message }; }
});

// ---------- IPC: bindings ----------

handle('bindings:get', () => bindingsInfo());
handle('bindings:set', (_e, id, accel) => setBinding(id, accel));
handle('bindings:resetAll', () => resetBindings());
// While the settings panel records a new shortcut, release all global shortcuts
// so the pressed combination reaches the window.
handle('bindings:capture', (_e, on) => setCapturing(on));

// ---------- IPC: speech-to-text (proxied so keys stay in main) ----------

function stopStt() {
  if (stt) {
    try { stt.stop(); } catch { /* ignore */ }
    stt = null;
  }
}

handle('stt:start', (_e, opts) => {
  if (ctx.startupCheck) return { ok: false };
  stopStt();
  try {
    const provider = createProvider((ev) => {
      if (stt === provider) send('stt:event', { ...ev, session: opts?.session });
    }, opts || {});
    stt = provider;
    provider.start();
    return { ok: true };
  } catch {
    stopStt();
    return { ok: false, error: 'Could not start speech recognition.' };
  }
});

handle('stt:stop', () => {
  stopStt();
  return { ok: true };
});

on('stt:chunk', (_e, chunk) => {
  if (stt && chunk instanceof Uint8Array) stt.send(Buffer.from(chunk));
});

// ---------- IPC: Claude (API key never leaves main) ----------

on('claude:ask', (_e, lines, id) => { if (!ctx.startupCheck) ask(lines, Number(id)); });

for (const method of ['get', 'check', 'download', 'cancel', 'retry', 'install', 'reveal', 'openReleases',
  'whatsNew', 'dismissWhatsNew', 'changelog']) {
  handle('updates:' + method, () => ctx.updates[method]());
}
handle('updates:setPrefs', (_e, partial) => ctx.updates.setPrefs(partial));
on('updates:busy', (_e, busy) => ctx.updates.setBusy(busy));

handle('wheel:get', wheel.get);
handle('wheel:set', (_e, key) => wheel.set(key));
handle('capture:get', getCapture);
handle('capture:set', (_e, value) => setCapture(value));
handle('keys:status', keys.status);
handle('keys:set', (_e, name, value) => {
  const result = keys.set(name, value);
  if (result.ok && name === 'deepgram' && providerName() === name) {
    send('stt:event', { type: 'status', state: 'key-changed' });
  }
  return result;
});
handle('window:expand', (_e, width, height) => expand(width, height));
handle('window:restore', restore);
on('ghost:set', (_e, value) => setGhost(!!value));
on('ghost:hover', (_e, over) => hover(!!over));
on('claude:cancel', abortAssistant);

module.exports = { stopStt };
