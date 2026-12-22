const path = require('path');
const { app } = require('electron');
const folders = [__dirname];
if (app.isPackaged) folders.push(process.env.PORTABLE_EXECUTABLE_DIR, path.dirname(app.getPath('exe')));
if (!process.env.FLOWREAD_NO_DOTENV) require('dotenv').config({ path: folders.filter(Boolean).map(dir => path.join(dir, '.env')), quiet: true });

// The folder name predates the FlowRead name; changing it would lose saved scripts.
app.setPath('userData', process.env.FLOWREAD_USER_DATA || path.join(app.getPath('appData'), 'presenter-notes-overlay'));

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

const { ctx } = require('./main/context');
const { loadSettings, flushSettings } = require('./main/settings-store');
const { createWindow } = require('./main/window');
const { applyBindings, stopBindings } = require('./main/bindings');
const { setupMediaHandlers } = require('./main/media');
const { abortAssistant } = require('./main/assistant');
const { stopStt } = require('./main/ipc');

app.whenReady().then(() => {
  if (process.platform === 'darwin' && app.dock) app.dock.hide();
  loadSettings();
  setupMediaHandlers();
  createWindow();
  applyBindings();
});

app.on('second-instance', () => {
  if (ctx.win) { ctx.win.showInactive(); }
});

app.on('will-quit', () => {
  flushSettings();
  stopBindings();
  stopStt();
  abortAssistant();
});

app.on('window-all-closed', () => app.quit());
