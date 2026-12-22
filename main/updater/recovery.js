const path = require('path');
const { randomUUID } = require('crypto');
const { setTimeout: sleep } = require('timers/promises');
const pkg = require('../../package.json');
const { fs, inspect, atomic, readJson } = require('./files');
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
    let parent = path.dirname(root);
    while (parent !== path.dirname(parent)) {
      inspect(parent);
      parent = path.dirname(parent);
    }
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
    if (restoring) clear(live);
    const source = restoring ? saved : live;
    if (inspect(source)) walk(source, restoring ? live : saved);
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
  const running = path.join(dir, 'running.json');
  const read = () => readJson(journal);
  const record = job => atomic(journal, job);

  async function prepare({ installer, envelope, restart, executable, userData, from }) {
    const manifest = openEnvelope(envelope, identity);
    const folder = path.dirname(executable), exe = path.basename(executable);
    const job = {
      id: randomUUID(), stage: 'prepared', pid: process.pid, folder, exe, userData, installer,
      from, to: manifest.version, restart, envelope,
    };
    validatePaths(dir, job);
    const old = read();
    if (old && old.stage !== 'done') throw new Error('An update is already in progress.');
    if (compareVersions(job.to, from) <= 0 || !await registry.matches(folder)) throw new Error('Cannot install here.');
    fs.mkdirSync(dir, { recursive: true });
    const temp = previous + '.new';
    clear(temp);
    walk(folder, temp);
    fs.renameSync(path.join(temp, exe), path.join(temp, recoveryName));
    clear(previous);
    fs.renameSync(temp, previous);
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
    const active = readJson(running);
    if (active?.id === job.id) {
      try { process.kill(active.pid, 0); return true; } catch { /* Restart after an interruption. */ }
    }
    try { await launch(helper, ['--recover']); } catch {
      // Without its helper the job can never finish; do not keep the app from starting.
      record({ ...job, stage: 'done' });
      await registry.disarm();
      return false;
    }
    return true;
  }

  // Virus scanners can hold new files open for a moment.
  async function patiently(task, tries = 10) {
    for (let i = 1; ; i++) {
      try { return task(); } catch (err) {
        if (i === tries || !['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'].includes(err.code)) throw err;
        await sleep(1000);
      }
    }
  }

  async function restore(job) {
    walk(previous);
    if (!inspect(helper)?.isFile()) throw new Error('The recovery copy is missing.');
    await patiently(() => {
      clear(job.folder);
      walk(previous, job.folder);
    });
    fs.renameSync(path.join(job.folder, recoveryName), path.join(job.folder, job.exe));
    await patiently(() => copyData(dir, job.userData, true));
  }

  // The installer replaces the whole folder, but a .env placed there belongs to the user.
  function keepUserFiles(job) {
    const saved = path.join(previous, '.env'), live = path.join(job.folder, '.env');
    if (inspect(saved)?.isFile() && !inspect(live)) fs.copyFileSync(saved, live);
  }

  function tidy() {
    for (const name of fs.readdirSync(dir)) if (/^(probe|startup)-/.test(name)) {
      try { clear(path.join(dir, name)); } catch { /* Next time. */ }
    }
  }

  return {
    dir, registry, helper, previous, record, read, restore, keepUserFiles, tidy, prepare, resume, launch, result, running, request,
    snapshot: job => copyData(dir, job.userData, false),
    consumeResult: () => fs.rmSync(result, { force: true }),
  };
}

module.exports = { createRecovery, recoveryDir, validatePaths };
