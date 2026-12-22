const path = require('path');
const { randomUUID } = require('crypto');
const { fs, readJson } = require('./files');
const { createService } = require('./service');
const { createRecovery } = require('./recovery');
const { ctx, send } = require('../context');
const { flowread } = require('../../package.json');

function chooseData(app, portableExe, override) {
  const fallback = path.join(app.getPath('appData'), flowread.dataFolder);
  if (override || !portableExe) return { dir: override || fallback, dataFallback: false };
  const dir = path.join(path.dirname(portableExe), 'FlowRead Data');
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, randomUUID());
    fs.writeFileSync(probe, 'test', { flag: 'wx' });
    try { fs.unlinkSync(probe); } catch { /* Held by a virus scanner; the folder is writable. */ }
    return { dir, dataFallback: false };
  } catch { return { dir: fallback, dataFallback: true }; }
}

function integration(app) {
  const executable = app.getPath('exe');
  const portableExe = app.isPackaged && (process.env.PORTABLE_EXECUTABLE_FILE ||
    (process.env.PORTABLE_EXECUTABLE_DIR && path.join(process.env.PORTABLE_EXECUTABLE_DIR, path.basename(executable))));
  const { dir, dataFallback } = chooseData(app, portableExe, process.env.FLOWREAD_USER_DATA);
  app.setPath('userData', dir);
  app.setPath('sessionData', dir);
  const recovery = app.isPackaged && !portableExe && process.platform === 'win32'
    ? createRecovery({ shuttingDown: () => ctx.shuttingDown }) : null;
  const currentVersion = app.getVersion();
  let quitting = false, reopen = false;

  function start() {
    const { powerMonitor, shell } = require('electron');
    const { saveSettings } = require('../settings-store');
    powerMonitor.on('shutdown', () => { ctx.shuttingDown = true; });
    const service = ctx.updates = createService({
      dir, currentVersion, supported: app.isPackaged, portableExe, dataFallback,
      cacheDir: process.env.LOCALAPPDATA || dir, installDir: path.dirname(executable),
      prefs: ctx.settings.updates,
      savePrefs(prefs) { ctx.settings.updates = prefs; saveSettings(); },
      push: status => send('updates:status', status),
      result: recovery && readJson(recovery.result),
      consumeResult: recovery?.consumeResult,
      revealFile: file => shell.showItemInFolder(file),
      openPage: url => shell.openExternal(url),
      async prepare(options) {
        if (ctx.shuttingDown) throw new Error('Windows is shutting down.');
        ctx.win?.hide();
        try {
          await recovery.prepare({ ...options, executable, userData: dir, from: currentVersion });
          if (reopen) await recovery.resume(executable);
          if (options.restart) {
            quitting = true;
            setImmediate(() => app.quit());
          }
        } catch (err) {
          reopen = false;
          if (options.restart) ctx.win?.showInactive();
          throw err;
        }
      },
    });
    if (recovery) recovery.registry.matches(path.dirname(executable)).then(service.setInstallable);
    else service.start();
    app.on('before-quit', event => {
      if (quitting || ctx.shuttingDown) return;
      const status = service.get();
      if (status.state === 'installing') return event.preventDefault();
      if (status.state !== 'ready' || !status.canInstall || !status.prefs.installOnQuit) return;
      event.preventDefault();
      service.install(false).finally(() => { quitting = true; app.quit(); });
    });
    app.on('will-quit', () => service.stop());
  }

  return {
    start,
    resume: () => recovery?.resume(executable),
    show() {
      if (ctx.updates?.get().state === 'installing') reopen = true;
      else ctx.win?.showInactive();
    },
  };
}

module.exports = { chooseData, integration };
