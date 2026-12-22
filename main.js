const path = require('path');
if (!process.env.FLOWREAD_NO_DOTENV) require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });

const { app } = require('electron');

// The folder name predates the FlowRead name; changing it would lose saved scripts.
app.setPath('userData', process.env.FLOWREAD_USER_DATA || path.join(app.getPath('appData'), 'presenter-notes-overlay'));

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

const { ctx } = require('./main/context');
const { loadSettings } = require('./main/settings-store');
const { createWindow } = require('./main/window');
const { applyBindings, stopBindings } = require('./main/bindings');
const { setupMediaHandlers } = require('./main/media');
const { initAssistant, abortAssistant } = require('./main/assistant');
const { stopStt } = require('./main/ipc');

initAssistant();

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
  stopBindings();
  stopStt();
  abortAssistant();
});

app.on('window-all-closed', () => app.quit());
