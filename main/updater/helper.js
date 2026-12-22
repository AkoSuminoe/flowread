const path = require('path');
const { fs, atomic, inspect, readJson, verify } = require('./files');
const { openEnvelope, compareVersions } = require('./manifest');
const { trust } = require('./feed');
const { createRecovery, validatePaths } = require('./recovery');
const windows = require('./windows');

async function recover(recovery, {
  identity = trust, wait = windows.waitForExit, run = windows.run,
} = {}) {
  const { dir, registry, helper, request, read, record } = recovery;
  const job = read();
  if (!job || job.stage === 'done') return registry.disarm();
  validatePaths(dir, job);
  const executable = path.join(job.folder, job.exe);
  const probe = path.join(dir, 'startup-' + job.id + '.json');
  function stage(name) {
    job.stage = name;
    record(job);
  }

  // Someone may have installed FlowRead by hand since this job began. That choice wins.
  function superseded() {
    const { folder, version } = registry.installed();
    if (folder && path.relative(folder, job.folder)) return true;
    const ours = !['prepared', 'snapshotted'].includes(job.stage) && version === job.to;
    try { return !ours && compareVersions(version, job.from) > 0; } catch { return false; }
  }

  function finish(ok, message, untouched = false) {
    atomic(recovery.result, { ok, untouched, from: job.from, to: job.to, message });
    return close();
  }

  async function close() {
    try { await recovery.keepUserFiles(job); } catch { /* The copy stays; the next update tries again. */ }
    stage('done');
    recovery.tidy(job);
    await registry.disarm();
    if (job.restart || readJson(request) === job.id) await recovery.launch(executable, []);
  }

  async function checkInstaller() {
    const m = openEnvelope(job.envelope, identity);
    if (m.version !== job.to || compareVersions(job.to, job.from) <= 0) throw new Error('Unexpected version.');
    await verify(job.installer, m.files.setup);
  }

  async function checkStartup() {
    if (!inspect(executable)?.isFile()) throw new Error('Installation incomplete.');
    fs.rmSync(probe, { force: true });
    // Ask the app for its version. Reading its app.asar here would keep it open and block a rollback.
    await run(executable, ['--startup-check=' + probe], 45000);
    const answer = readJson(probe);
    if (answer?.id !== job.id || answer.version !== job.to) throw new Error('Startup check failed.');
  }

  await registry.arm(helper);
  if (job.stage === 'committed') return await finish(true, 'FlowRead was updated.');
  const untouched = ['prepared', 'snapshotted'].includes(job.stage);
  const exited = await wait(job).catch(() => false);
  if (!exited) {
    if (untouched) return await finish(false, 'FlowRead could not close. Nothing was changed.', true);
    throw new Error('Waiting for FlowRead to close.');
  }

  if (superseded()) return await close();

  // An interrupted installer may have replaced only part of the app. It registers the version last.
  if (job.stage === 'installing') stage(registry.installed().version === job.to ? 'checking' : 'restoring');
  if (job.stage === 'prepared') {
    try {
      if (!await registry.matches(job.folder)) throw new Error('Install location changed.');
      await recovery.snapshot(job);
      await registry.snapshot();
    } catch { return await finish(false, 'Could not save a recovery copy. Nothing was changed.', true); }
    stage('snapshotted');
  }
  if (job.stage === 'snapshotted') {
    try { await checkInstaller(); }
    catch { return await finish(false, 'Could not verify the installer. Nothing was changed.', true); }
    if (!recovery.roomToReturn(job)) return await finish(false, 'There is not enough disk space to update. Nothing was changed.', true);
    if (superseded()) return await close();
    stage('installing');
    try {
      await run(job.installer, ['/S', '--updated'], 300000);
      stage('checking');
    } catch { stage('restoring'); }
  }
  if (job.stage === 'checking') {
    try { await checkStartup(); stage('committed'); }
    catch { stage('restoring'); }
  }
  if (job.stage === 'committed') return await finish(true, 'FlowRead was updated.');
  if (job.stage === 'restoring') {
    if (!await wait(job)) throw new Error('Cannot restore while FlowRead is running.');
    if (superseded()) return await close();
    await recovery.restore(job);
    await registry.restore();
    return await finish(false, 'The update failed. Your previous version was restored.');
  }
  throw new Error('Unknown recovery stage.');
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
