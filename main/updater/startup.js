const path = require('path');
const { fs, atomic } = require('./files');
const { createRecovery } = require('./recovery');

async function startupCheck({ app, ipcMain, session }, file) {
  const recovery = createRecovery();
  const job = recovery.read();
  if (!job || job.stage !== 'checking' || file !== path.join(recovery.dir, 'startup-' + job.id + '.json')
      || app.getVersion() !== job.to) throw new Error('Invalid startup check.');
  const dir = fs.mkdtempSync(path.join(recovery.dir, 'probe-'));
  app.setPath('userData', dir);
  app.setPath('sessionData', dir);
  app.commandLine.appendSwitch('disable-background-networking');
  await app.whenReady();
  require('koffi');
  require('uiohook-napi');
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, _permission, answer) => answer(false));
  ses.setPermissionCheckHandler(() => false);
  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (_request, answer) => answer({ cancel: true }));

  const { ctx, trusted } = require('../context');
  ctx.startupCheck = true;
  require('../ipc');
  ctx.updates = require('./service').createService({ dir, currentVersion: job.to, supported: false });
  const boot = new Promise(resolve => {
    ipcMain.on('startup:booted', event => { if (trusted(event.senderFrame)) resolve(); });
    ipcMain.on('startup:error', () => app.exit(1));
  });
  const load = require('../window').createWindow();
  const wc = ctx.win.webContents;
  for (const event of ['preload-error', 'render-process-gone']) wc.on(event, () => app.exit(1));
  wc.on('console-message', (_event, details) => {
    if (details.level === 'error') app.exit(1);
  });
  await Promise.all([boot, load]);
  await wc.executeJavaScript('new Promise(resolve => setTimeout(resolve, 0))');
  atomic(file, { id: job.id, version: app.getVersion() });
  app.quit();
}

module.exports = { startupCheck };
