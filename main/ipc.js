const path = require('path');
const fs = require('fs');
const { ipcMain, screen, dialog } = require('electron');
const { ROOT, ctx, send } = require('./context');
const { createProvider, providerName } = require('../stt');
const { DEFAULT_SIZE, fitsOn, rememberBounds, moveToDisplay, setGhost, setOpacity } = require('./window');
const { hotkeyLabel, bindingsInfo, setBinding, resetBindings, setCapturing } = require('./bindings');
const { CLAUDE_MODEL, hasAssistant, ask } = require('./assistant');

const BUILTIN_SCRIPT = path.join(ROOT, 'scripts', 'wattscale.txt');
let stt = null;

// ---------- IPC: config / UI ----------

ipcMain.handle('config:get', () => ({
  hotkeyLabel: hotkeyLabel(),
  hasAnthropic: hasAssistant(),
  sttProvider: providerName(),
  model: CLAUDE_MODEL,
  ghost: ctx.ghost,
  opacity: ctx.settings.opacity,
  platform: process.platform,
}));

ipcMain.on('ui:editing', (_e, on) => {
  if (!ctx.win) return;
  if (on) {
    if (ctx.ghost) setGhost(false);
    ctx.win.show();
    ctx.win.focus();
  } else {
    ctx.win.blur();
  }
});

ipcMain.handle('displays:list', () => {
  const current = ctx.win ? screen.getDisplayMatching(ctx.win.getBounds()).id : null;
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
  if (!ctx.win) return null;
  const display = screen.getDisplayMatching(ctx.win.getBounds());
  const wa = display.workArea;
  const w = Math.max(260, Math.min(Math.round(width) || DEFAULT_SIZE.width, wa.width));
  const h = Math.max(140, Math.min(Math.round(height) || DEFAULT_SIZE.height, wa.height));
  const b = { x: Math.round(wa.x + (wa.width - w) / 2), y: wa.y, width: w, height: h };
  ctx.win.setBounds(b);
  ctx.win.setBounds(b);
  rememberBounds();
  return ctx.win.getBounds();
});

ipcMain.handle('window:getBounds', () => (ctx.win ? ctx.win.getBounds() : null));

ipcMain.handle('window:setBounds', (_e, b) => {
  if (!ctx.win || !b) return null;
  // only accept bounds that are still on a connected screen
  const display = screen.getAllDisplays().find((d) => fitsOn(b, d));
  if (!display) return null;
  const nb = { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) };
  ctx.win.setBounds(nb);
  ctx.win.setBounds(nb);
  rememberBounds();
  return ctx.win.getBounds();
});

function readText(file) {
  return fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
}

ipcMain.handle('script:openFile', async () => {
  if (!ctx.win) return { ok: false };
  const res = await dialog.showOpenDialog(ctx.win, {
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

ipcMain.handle('bindings:get', () => bindingsInfo());
ipcMain.handle('bindings:set', (_e, id, accel) => setBinding(id, accel));
ipcMain.handle('bindings:resetAll', () => resetBindings());
// While the settings panel records a new shortcut, release all global shortcuts
// so the pressed combination reaches the window.
ipcMain.handle('bindings:capture', (_e, on) => setCapturing(on));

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

ipcMain.on('claude:ask', (_e, lines) => ask(lines));

// ---------- scaffold for the new preload API ----------

const captureStatus = () => ({ supported: true, enabled: true, state: 'unverified', affinity: null, message: '' });
const keysStatus = () => ({
  deepgram: process.env.DEEPGRAM_API_KEY ? 'env' : 'none',
  anthropic: process.env.ANTHROPIC_API_KEY ? 'env' : 'none',
  encryptionAvailable: true,
});
ipcMain.handle('capture:get', captureStatus);
ipcMain.handle('capture:set', captureStatus);
ipcMain.handle('keys:status', keysStatus);
ipcMain.handle('keys:set', () => ({ ...keysStatus(), ok: true }));
ipcMain.handle('window:expand', () => null);
ipcMain.handle('window:restore', () => null);
ipcMain.on('ghost:set', (_e, on) => setGhost(on));
ipcMain.on('ghost:hover', () => {});
ipcMain.on('claude:cancel', () => {});

module.exports = { stopStt };
