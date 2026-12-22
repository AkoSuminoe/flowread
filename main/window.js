const path = require('path');
const { BrowserWindow, screen } = require('electron');
const { ROOT, ctx, send } = require('./context');
const { OPACITY_MIN, saveSettings } = require('./settings-store');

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
  if (fitsOn(ctx.settings.bounds, display)) return ctx.settings.bounds;
  return topCenter(display, DEFAULT_SIZE.width, DEFAULT_SIZE.height);
}

function rememberBounds() {
  if (!ctx.win || ctx.win.isDestroyed()) return;
  const b = ctx.win.getBounds();
  ctx.settings.bounds = b;
  ctx.settings.displayId = screen.getDisplayMatching(b).id;
  saveSettings();
}

function moveToDisplay(id) {
  if (!ctx.win) return false;
  const display = screen.getAllDisplays().find((d) => d.id === id);
  if (!display) return false;
  const cur = ctx.win.getBounds();
  const b = topCenter(display, cur.width, cur.height);
  // Twice: crossing monitors with different DPI scaling can mis-size on the first call.
  ctx.win.setBounds(b);
  ctx.win.setBounds(b);
  rememberBounds();
  return true;
}

function createWindow() {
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
      backgroundThrottling: false,
    },
  });

  // Exclude from capture BEFORE the window is ever shown.
  // Windows: SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE); macOS: NSWindow.sharingType = none.
  ctx.win.setContentProtection(true);
  ctx.win.setAlwaysOnTop(true, 'screen-saver');
  ctx.win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  ctx.win.setOpacity(ctx.settings.opacity);

  ctx.win.loadFile(path.join(ROOT, 'index.html'));
  ctx.win.once('ready-to-show', () => {
    ctx.win.showInactive(); // don't steal focus from PowerPoint
    // Re-assert after show; some window managers reset these on first map.
    ctx.win.setContentProtection(true);
    ctx.win.setAlwaysOnTop(true, 'screen-saver');
  });
  let boundsTimer = null;
  const onBounds = () => { clearTimeout(boundsTimer); boundsTimer = setTimeout(rememberBounds, 500); };
  ctx.win.on('move', onBounds);
  ctx.win.on('resize', onBounds);
  ctx.win.on('closed', () => { ctx.win = null; });
}

// ---------- window-level actions ----------

function toggleVisible() {
  if (!ctx.win) return;
  if (ctx.win.isVisible()) ctx.win.hide();
  else {
    ctx.win.showInactive();
    ctx.win.setAlwaysOnTop(true, 'screen-saver');
  }
}

function setGhost(on) {
  if (!ctx.win) return;
  ctx.ghost = on;
  if (on) ctx.win.setIgnoreMouseEvents(true, { forward: true });
  else ctx.win.setIgnoreMouseEvents(false);
  pushState();
}

function setOpacity(v) {
  if (!ctx.win) return;
  ctx.settings.opacity = Math.min(1, Math.max(OPACITY_MIN, v));
  ctx.win.setOpacity(ctx.settings.opacity);
  saveSettings();
  pushState();
}

module.exports = {
  DEFAULT_SIZE, fitsOn, rememberBounds, moveToDisplay, createWindow, toggleVisible, setGhost, setOpacity,
};
