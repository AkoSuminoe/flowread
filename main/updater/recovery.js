const path = require('path');
const { randomUUID } = require('crypto');
const { setTimeout: sleep } = require('timers/promises');
const pkg = require('../../package.json');
const { fs, inspect, locked, atomic, readJson } = require('./files');
const { openEnvelope, compareVersions } = require('./manifest');
const { trust } = require('./feed');
const windows = require('./windows');

const recoveryName = pkg.productName + ' Recovery.exe';
const dataFiles = ['settings.json', 'keys.json', 'Local Storage'];

function recoveryDir() {
  return path.join(process.env.LOCALAPPDATA, pkg.name + '-recovery');
}

function walk(source, destination) {
  const stat = inspect(source);
  if (!stat) throw new Error('The backup is missing.');
  if (stat.isDirectory()) {
    if (destination) fs.mkdirSync(destination);
    for (const name of fs.readdirSync(source)) walk(path.join(source, name), destination && path.join(destination, name));
  } else if (destination) {
    fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL);
  }
}

function clear(target) {
  if (!inspect(target)) return;
  walk(target);
  fs.rmSync(target, { recursive: true, maxRetries: 3 });
}

function validatePaths(dir, { folder, userData, exe }) {
  if (exe !== pkg.productName + '.exe') throw new Error('Unexpected application name.');
  const roots = [folder, userData, dir].map(p => path.resolve(p).toLowerCase() + path.sep);
  for (const [i, root] of roots.entries()) {
    if (roots.some((other, j) => i !== j && other.startsWith(root))) throw new Error('Overlapping update folders.');
    for (let part = path.resolve(root); part !== path.dirname(part); part = path.dirname(part)) inspect(part);
  }
}

function copyData(dir, userData, restoring) {
  const snapshot = path.join(dir, 'data');
  if (!restoring) {
    clear(snapshot);
    fs.mkdirSync(snapshot);
  } else {
    walk(snapshot);
    fs.mkdirSync(userData, { recursive: true });
  }
  for (const name of dataFiles) {
    const live = path.join(userData, name), saved = path.join(snapshot, name);
    if (!restoring) { if (inspect(live)) walk(live, saved); continue; }
    // Copy first, so a full disk cannot leave the user with neither version.
    const incoming = live + '.restore';
    clear(incoming);
    if (inspect(saved)) walk(saved, incoming);
    clear(live);
    if (inspect(incoming)) fs.renameSync(incoming, live);
  }
}

function createRecovery({
  dir = recoveryDir(), registry = windows.registry(pkg.flowread.guid, dir), launch = windows.launch,
  identity = trust, shuttingDown = () => false,
} = {}) {
  const previous = path.join(dir, 'previous');
  const helper = path.join(previous, recoveryName);
  const journal = path.join(dir, 'job.json');
  const result = path.join(dir, 'result.json');
  const request = path.join(dir, 'open.json');
  const read = () => readJson(journal);
  const record = job => atomic(journal, job);

  async function prepare({ installer, envelope, restart, executable, userData, from }) {
    const manifest = openEnvelope(envelope, identity);
    const folder = path.dirname(executable), exe = path.basename(executable);
    const job = {
      id: randomUUID(), stage: 'prepared', folder, exe, userData, installer,
      from, to: manifest.version, restart, envelope,
    };
    validatePaths(dir, job);
    const old = read();
    if (old && old.stage !== 'done') throw new Error('An update is already in progress.');
    if (compareVersions(job.to, from) <= 0 || !await registry.matches(folder)) throw new Error('Cannot install here.');
    fs.mkdirSync(dir, { recursive: true });
    await keepUserFiles(job); // Whatever an earlier job could not put back. The copy is replaced below.
    const temp = previous + '.new';
    clear(temp);
    walk(folder, temp);
    await patiently(() => fs.renameSync(path.join(temp, exe), path.join(temp, recoveryName)));
    await patiently(() => clear(previous));
    await patiently(() => fs.renameSync(temp, previous));
    if (shuttingDown()) throw new Error('Windows is shutting down.');
    record(job);
    try {
      await registry.arm(helper);
      if (shuttingDown()) throw new Error('Windows is shutting down.');
      await launch(helper, ['--recover']);
    } catch (err) {
      record({ ...job, stage: 'done' });
      await registry.disarm();
      throw err;
    }
  }

  async function resume(executable) {
    const job = read();
    if (!job || job.stage === 'done' || path.relative(job.folder, path.dirname(executable))) return false;
    atomic(request, job.id);
    if (read()?.stage === 'done') return false;
    // A second helper quits at once if the first is still at work.
    try { await launch(helper, ['--recover']); } catch {
      // Without its helper the job can never finish; do not keep the app from starting.
      record({ ...job, stage: 'done' });
      await registry.disarm();
      return false;
    }
    return true;
  }

  async function patiently(task, tries = 30) {
    for (let i = 1; ; i++) {
      try { return task(); } catch (err) {
        if (i === tries || !locked(err)) throw err;
        await sleep(1000);
      }
    }
  }

  async function restore(job) {
    walk(previous);
    if (!inspect(helper)?.isFile()) throw new Error('The recovery copy is missing.');
    // Copy into the folder first: a full disk must not leave the user without any app.
    const incoming = path.join(job.folder, '.restore');
    try {
      await patiently(() => {
        fs.mkdirSync(job.folder, { recursive: true });
        clear(incoming);
        walk(previous, incoming);
        fs.renameSync(path.join(incoming, recoveryName), path.join(incoming, job.exe));
      });
    } catch (err) {
      try { clear(incoming); } catch { /* The next attempt clears it. */ }
      throw err;
    }
    await patiently(() => {
      for (const name of fs.readdirSync(job.folder)) if (name !== '.restore') clear(path.join(job.folder, name));
    });
    await patiently(() => {
      for (const name of fs.readdirSync(incoming)) fs.renameSync(path.join(incoming, name), path.join(job.folder, name));
      fs.rmdirSync(incoming);
    });
    await patiently(() => copyData(dir, job.userData, true));
  }

  // The installer replaces the whole folder, but a .env placed there belongs to the user.
  async function keepUserFiles({ folder }) {
    const saved = path.join(previous, '.env'), live = path.join(folder, '.env');
    if (!inspect(saved)?.isFile() || !await registry.matches(folder)) return;
    await patiently(() => { if (!inspect(live)) fs.copyFileSync(saved, live); });
  }

  // A rollback needs a second copy of the app on its drive.
  function roomToReturn({ folder }) {
    const { bavail, bsize } = fs.statfsSync(folder);
    return bavail * bsize > 500 * 1024 ** 2;
  }

  function tidy(job) {
    const old = fs.readdirSync(dir).filter(name => /^((probe|startup)-|data$)/.test(name));
    // No second copy of the user's keys stays behind, but never delete the only one.
    if (inspect(path.join(job.folder, '.env'))) old.push(path.join('previous', '.env'));
    for (const name of old) {
      try { clear(path.join(dir, name)); } catch { /* Next time. */ }
    }
  }

  return {
    dir, registry, helper, previous, record, read, restore, keepUserFiles, roomToReturn, tidy, prepare, resume, launch, result, request,
    snapshot: job => patiently(() => copyData(dir, job.userData, false)),
    consumeResult: () => fs.rmSync(result, { force: true }),
  };
}

module.exports = { createRecovery, recoveryDir, validatePaths };
