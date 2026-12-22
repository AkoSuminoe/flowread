const path = require('path');
const { fs, atomic, inspect, readJson, verify } = require('./files');
const { openEnvelope, compareVersions } = require('./manifest');
const { trust } = require('./feed');
const { createRecovery, validatePaths } = require('./recovery');
const windows = require('./windows');

function versionIn(folder) {
  const file = path.join(folder, 'resources', 'app.asar', 'package.json');
  return JSON.parse(require('fs').readFileSync(file, 'utf8')).version;
}

async function recover(recovery, {
  identity = trust, wait = windows.waitForExit, run = windows.run, version = versionIn,
} = {}) {
  const { dir, registry, helper, running, request, read, record } = recovery;
  const job = read();
  if (!job || job.stage === 'done') return registry.disarm();
  validatePaths(dir, job);
  const executable = path.join(job.folder, job.exe);
  const probe = path.join(dir, 'startup-' + job.id + '.json');
  function stage(name) {
    job.stage = name;
    record(job);
  }

  async function finish(ok, message) {
    atomic(recovery.result, { ok, from: job.from, to: job.to, message });
    stage('done');
    recovery.tidy();
    await registry.disarm();
    if (job.restart || readJson(request) === job.id) await recovery.launch(executable, []);
  }

  async function checkInstaller() {
    const m = openEnvelope(job.envelope, identity);
    if (m.version !== job.to || compareVersions(job.to, job.from) <= 0) throw new Error('Unexpected version.');
    await verify(job.installer, m.files.setup);
  }

  async function checkStartup() {
    if (!inspect(executable)?.isFile() || version(job.folder) !== job.to) throw new Error('Installation incomplete.');
    fs.rmSync(probe, { force: true });
    await run(executable, ['--startup-check=' + probe], 45000);
    const answer = readJson(probe);
    if (answer?.id !== job.id || answer.version !== job.to) throw new Error('Startup check failed.');
  }

  atomic(running, { id: job.id, pid: process.pid });
  try {
    await registry.arm(helper);
    if (job.stage === 'committed') return await finish(true, 'FlowRead was updated.');
    const untouched = ['prepared', 'snapshotted'].includes(job.stage);
    const exited = await wait(job).catch(() => false);
    if (!exited) {
      if (untouched) return await finish(false, 'FlowRead could not close. Nothing was changed.');
      throw new Error('Waiting for FlowRead to close.');
    }

    // An interrupted installer may have replaced only part of the app.
    if (job.stage === 'installing') stage('restoring');
    if (job.stage === 'prepared') {
      try {
        if (!await registry.matches(job.folder)) throw new Error('Install location changed.');
        recovery.snapshot(job);
        await registry.snapshot();
      } catch { return await finish(false, 'Could not save a recovery copy. Nothing was changed.'); }
      stage('snapshotted');
    }
    if (job.stage === 'snapshotted') {
      try { await checkInstaller(); }
      catch { return await finish(false, 'Could not verify the installer. Nothing was changed.'); }
      stage('installing');
      try {
        await run(job.installer, ['/S', '--updated'], 300000);
        stage('checking');
      } catch { stage('restoring'); }
    }
    if (job.stage === 'checking') {
      try { await checkStartup(); recovery.keepUserFiles(job); stage('committed'); }
      catch { stage('restoring'); }
    }
    if (job.stage === 'committed') return await finish(true, 'FlowRead was updated.');
    if (job.stage === 'restoring') {
      if (!await wait(job)) throw new Error('Cannot restore while FlowRead is running.');
      await recovery.restore(job);
      await registry.restore();
      return await finish(false, 'The update failed. Your previous version was restored.');
    }
    throw new Error('Unknown recovery stage.');
  } finally { fs.rmSync(running, { force: true }); }
}

function startHelper(app) {
  app.disableHardwareAcceleration();
  const recovery = createRecovery();
  if (path.relative(recovery.helper, app.getPath('exe'))) return app.exit(1);
  const userData = path.join(recovery.dir, 'helper');
  fs.mkdirSync(userData, { recursive: true });
  app.setPath('userData', userData);
  app.setPath('sessionData', userData);
  if (!app.requestSingleInstanceLock()) return app.quit();
  app.whenReady().then(() => recover(recovery)).then(() => app.quit(), () => app.exit(1));
}

module.exports = { recover, startHelper };
