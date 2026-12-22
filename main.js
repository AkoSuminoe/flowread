const path = require('path');
const { app } = require('electron');

const probe = process.argv.find(arg => arg.startsWith('--startup-check='));
if (process.argv.includes('--recover')) {
  require('./main/updater/helper').startHelper(app);
} else if (probe) {
  require('./main/updater/startup').startupCheck(require('electron'), probe.slice('--startup-check='.length))
    .catch(() => app.exit(1));
} else {
  start().catch(() => app.exit(1));
}

async function start() {
  const updates = require('./main/updater/integration').integration(app);
  if (!app.requestSingleInstanceLock()) return app.quit();
  if (await updates.resume()) {
    app.releaseSingleInstanceLock(); // The helper may open FlowRead at this very moment.
    return app.quit();
  }

  const folders = [__dirname];
  if (app.isPackaged) folders.push(process.env.PORTABLE_EXECUTABLE_DIR, path.dirname(app.getPath('exe')));
  if (!process.env.FLOWREAD_NO_DOTENV) require('dotenv').config({ path: folders.filter(Boolean).map(dir => path.join(dir, '.env')), quiet: true });

  const { loadSettings, flushSettings } = require('./main/settings-store');
  const { createWindow } = require('./main/window');
  const { applyBindings, stopBindings } = require('./main/bindings');
  const wheel = require('./main/global-scroll');
  const { setupMediaHandlers } = require('./main/media');
  const { abortAssistant } = require('./main/assistant');
  const { stopStt } = require('./main/ipc');

  app.whenReady().then(() => {
    if (process.platform === 'darwin' && app.dock) app.dock.hide();
    loadSettings();
    updates.start();
    setupMediaHandlers();
    createWindow();
    applyBindings();
    wheel.start();
  });

  app.on('second-instance', updates.show);

  app.on('will-quit', () => {
    flushSettings();
    stopBindings();
    wheel.stop();
    stopStt();
    abortAssistant();
  });

  app.on('window-all-closed', () => app.quit());
}
