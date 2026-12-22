const path = require('path');
const { BrowserWindow, screen } = require('electron');
const { ROOT, ctx, send } = require('./context');
const { OPACITY_MIN, saveSettings } = require('./settings-store');

const { createCaptureProtection } = require('./capture-protection');
const { hideMark } = require('./global-scroll');
let original = null;
let capture;
const DEFAULT_SIZE = { width: 900, height: 420 };

function pushState() {
  send('command', 'state', { ghost: ctx.ghost, opacity: Math.round(ctx.settings.opacity * 100) / 100 });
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
  const display = displays.find((d) => d.id === ctx.settings.displayId) || screen.getPrimaryDisplay();
  if (fitsOn(ctx.settings.bounds, display)) return clamp(ctx.settings.bounds, display.workArea);
  return topCenter(display, DEFAULT_SIZE.width, DEFAULT_SIZE.height);
}

function rememberBounds() {
  if (original || !ctx.win || ctx.win.isDestroyed()) return;
  const b = ctx.win.getBounds();
  ctx.settings.bounds = b;
  ctx.settings.displayId = screen.getDisplayMatching(b).id;
  saveSettings();
}

// While Settings or the editor enlarge the window, placement commands change where it
// returns to, not the enlarged window itself.
function place(b) {
  if (!ctx.win) return null;
  if (original) {
    original = { b, area: screen.getDisplayMatching(b).workArea, exact: true };
    return b;
  }
  // Twice: crossing monitors with different DPI scaling can mis-size on the first call.
  ctx.win.setBounds(b);
  ctx.win.setBounds(b);
  rememberBounds();
  return ctx.win.getBounds();
}

function readingBounds() {
  if (!ctx.win) return null;
  return original ? original.b : ctx.win.getBounds();
}

function moveToDisplay(id) {
  if (!ctx.win) return false;
  const display = screen.getAllDisplays().find((d) => d.id === id);
  if (!display) return false;
  const cur = ctx.win.getBounds();
  if (original) original.exact = false;
  const b = topCenter(display, cur.width, cur.height);
  // Twice: crossing monitors with different DPI scaling can mis-size on the first call.
  ctx.win.setBounds(b);
  ctx.win.setBounds(b);
  rememberBounds();
  return true;
}

function clamp(b, area) {
  const width = Math.min(area.width, Math.max(260, Math.round(b.width)));
  const height = Math.min(area.height, Math.max(140, Math.round(b.height)));
  return {
    x: Math.max(area.x, Math.min(b.x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(b.y, area.y + area.height - height)),
    width, height,
  };
}

function expand(width, height) {
  if (!ctx.win || ![width, height].every(Number.isFinite)) return null;
  const b = ctx.win.getBounds();
  const area = screen.getDisplayMatching(b).workArea;
  if (!original) {
    rememberBounds();
    original = { b, area };
  }
  const next = clamp({ ...b, width: Math.max(width, b.width), height: Math.max(height, b.height) }, area);
  ctx.win.setBounds(next);
  return ctx.win.getBounds();
}

function restore() {
  if (!ctx.win) return null;
  if (original) {
    const { b, area, exact } = original;
    const target = exact ? area : screen.getDisplayMatching(ctx.win.getBounds()).workArea;
    const next = clamp({ ...b, x: b.x - area.x + target.x, y: b.y - area.y + target.y }, target);
    ctx.win.setBounds(next);
    ctx.win.setBounds(next);
    original = null;
    rememberBounds();
  }
  return ctx.win.getBounds();
}

function setCapture(on) {
  ctx.settings.hideFromCapture = !!on;
  saveSettings();
  hideMark(); // The next turn of the wheel shows it again with the new setting.
  return capture.apply(!!on);
}

function createWindow() {
  original = null;
  const b = initialBounds();

  ctx.win = new BrowserWindow({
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
      preload: path.join(ROOT, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: ctx.startupCheck ? ['--flowread-probe'] : [],
      backgroundThrottling: false,
    },
  });

  const win = ctx.win;
  for (const event of ['query-session-end', 'session-end']) {
    win.on(event, () => { ctx.shuttingDown = true; });
  }
  const wc = win.webContents;
  const protection = createCaptureProtection(win, value => send('capture:status', value));
  capture = protection;
  protection.apply(ctx.settings.hideFromCapture);
  for (const event of ['show', 'hide', 'always-on-top-changed']) win.on(event, protection.schedule);
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  protection.schedule();
  if (ctx.ghost) setGhost(true);

  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  for (const event of ['will-navigate', 'will-frame-navigate', 'will-attach-webview']) {
    wc.on(event, e => e.preventDefault());
  }
  function resetRenderer() {
    if (ctx.win !== win) return;
    if (ctx.capturing) require('./bindings').setCapturing(false);
    require('./ipc').stopStt();
    require('./assistant').abortAssistant();
    restore();
    hover(false);
    hideMark();
  }
  wc.on('render-process-gone', resetRenderer);
  wc.on('did-start-loading', resetRenderer);
  wc.on('did-navigate', resetRenderer); // The old page could still start something until now.
  win.once('ready-to-show', () => {
    if (ctx.startupCheck) return;
    win.showInactive();
    win.setAlwaysOnTop(true, 'screen-saver');
    protection.schedule();
  });
  win.on('move', rememberBounds);
  win.on('resize', rememberBounds);
  win.on('closed', () => {
    protection.dispose();
    if (ctx.win === win) ctx.win = null;
  });
  return win.loadFile(path.join(ROOT, 'index.html'));
}

// ---------- window-level actions ----------

function toggleVisible() {
  if (!ctx.win) return;
  if (ctx.win.isVisible()) ctx.win.hide();
  else {
    ctx.win.showInactive();
    ctx.win.setAlwaysOnTop(true, 'screen-saver');
    capture.schedule();
  }
}

function hover(over) {
  if (!ctx.win || !ctx.ghost) return;
  ctx.win.setIgnoreMouseEvents(!over, { forward: true });
  capture.schedule();
}

function setGhost(on) {
  if (!ctx.win) return;
  ctx.ghost = on;
  if (on) ctx.win.setIgnoreMouseEvents(true, { forward: true });
  else ctx.win.setIgnoreMouseEvents(false);
  capture.schedule();
  pushState();
}

function setOpacity(v) {
  if (!ctx.win || !Number.isFinite(v)) return;
  ctx.settings.opacity = Math.min(1, Math.max(OPACITY_MIN, v));
  saveSettings();
  pushState();
}

module.exports = {
  expand, restore, hover, setCapture, getCapture: () => capture.get(),
  DEFAULT_SIZE, fitsOn, place, readingBounds, moveToDisplay, createWindow, toggleVisible, setGhost, setOpacity,
};
