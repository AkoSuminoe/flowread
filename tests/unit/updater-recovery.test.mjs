import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { fixture, identity, bytes, release } from './helpers/updater.mjs';
import { createRecovery } from '../../main/updater/recovery.js';
import { recover } from '../../main/updater/helper.js';
import { execFileSync } from 'node:child_process';
import { registry, readValue, waitForExit } from '../../main/updater/windows.js';
import { readJson, atomic } from '../../main/updater/files.js';

async function prepare(t, restart = false) {
  const root = fixture(t);
  const dir = path.join(root, 'recovery'), folder = path.join(root, 'installed');
  const executable = path.join(folder, 'FlowRead.exe'), installer = path.join(root, 'setup.exe');
  const archive = path.join(folder, 'resources', 'app.asar');
  const userData = path.join(root, 'profile');
  const settings = path.join(userData, 'settings.json'), keys = path.join(userData, 'keys.json');
  const script = path.join(userData, 'Local Storage', 'db');
  const other = path.join(userData, 'unrelated');
  fs.mkdirSync(path.dirname(archive), { recursive: true });
  fs.mkdirSync(path.dirname(script), { recursive: true });
  fs.writeFileSync(executable, 'old');
  fs.writeFileSync(installer, bytes);
  fs.writeFileSync(archive, '2.0.0');
  fs.writeFileSync(script, 'saved text');
  fs.writeFileSync(settings, 'before quit');
  fs.writeFileSync(other, 'before');
  const calls = [], launches = [], runs = [];
  const reg = registry('test-guid', dir, async (_exe, args) => {
    calls.push(args);
    if (args[0] === 'export') fs.writeFileSync(args[2], args[1]);
    if (args[0] === 'import') assert.match(fs.readFileSync(args[1], 'utf8'), /test-guid/);
  }, () => folder);
  const recovery = createRecovery({ dir, registry: reg, identity, launch: async (...args) => { launches.push(args); } });
  const options = { executable, userData, from: '2.0.0', restart, installer, envelope: release().envelope };
  await recovery.prepare(options);
  fs.writeFileSync(settings, 'after quit');
  const job = recovery.read();
  function install() {
    fs.writeFileSync(archive, job.to);
    fs.writeFileSync(executable, 'new');
    fs.writeFileSync(path.join(folder, 'extra'), 'added');
    fs.writeFileSync(script, 'overwritten');
    fs.writeFileSync(keys, 'created');
    fs.writeFileSync(settings, 'changed');
    fs.writeFileSync(other, 'after');
  }
  const deps = {
    identity, wait: async () => true,
    async run(file, args, timeout) {
      runs.push([file, args, timeout]);
      if (file === installer) install();
      else atomic(args[0].slice('--startup-check='.length), { id: job.id, version: job.to });
    },
  };
  function restored() {
    assert.equal(fs.readFileSync(executable, 'utf8'), 'old');
    assert.equal(fs.readFileSync(archive, 'utf8'), '2.0.0');
    assert.equal(fs.existsSync(path.join(folder, 'extra')), false);
    assert.equal(fs.readFileSync(script, 'utf8'), 'saved text');
    assert.equal(fs.readFileSync(settings, 'utf8'), 'after quit');
    assert.equal(fs.existsSync(keys), false);
    assert.equal(fs.readFileSync(other, 'utf8'), 'after');
    assert.equal(calls.filter(args => args[0] === 'import').length, 2);
  }
  return { recovery, options, job, deps, calls, launches, runs, install, restored, executable, installer, settings };
}

for (const stage of ['prepared', 'snapshotted', 'installing', 'checking', 'committed', 'restoring', 'done']) {
  test('recovery can resume from ' + stage, async t => {
    const { recovery: r, deps, job, calls, launches, runs, restored, install, executable } = await prepare(t, true);
    assert.equal(job.stage, 'prepared');
    assert.deepEqual(launches[0], [r.helper, ['--recover']]);
    assert.equal(fs.readFileSync(r.helper, 'utf8'), 'old');
    assert.ok(calls.some(args => args[0] === 'add' && args[3].startsWith('!')));
    if (stage !== 'prepared') {
      await r.snapshot(job);
      await r.registry.snapshot();
      if (stage !== 'snapshotted') install();
      r.record({ ...job, stage });
    }
    await recover(r, deps);
    assert.equal(r.read().stage, 'done');
    assert.equal(calls.at(-1)[0], 'delete');
    if (stage === 'done') {
      assert.equal(launches.length, 1);
      assert.equal(runs.length, 0);
      return;
    }
    const rolledBack = ['installing', 'restoring'].includes(stage);
    assert.equal(readJson(r.result).ok, !rolledBack);
    if (rolledBack) restored();
    else assert.equal(fs.readFileSync(executable, 'utf8'), 'new');
    if (['prepared', 'snapshotted'].includes(stage)) {
      assert.deepEqual(runs[0], [job.installer, ['/S', '--updated'], 300000]);
      assert.equal(runs[1][2], 45000);
    } else assert.equal(runs.length, stage === 'checking' ? 1 : 0);
    assert.deepEqual(launches[1], [executable, []]);
    await recover(r, deps);
    assert.equal(launches.length, 2);
  });
}

for (const fault of ['installer', 'version', 'nonce', 'timeout']) {
  test('rollback restores app, settings and storage after failed ' + fault, async t => {
    const { recovery: r, deps, restored, launches, executable } = await prepare(t);
    assert.equal(await r.resume(executable), true);
    assert.equal(launches.length, 2);
    await recover(r, {
      ...deps,
      async run(file, args, ms) {
        await deps.run(file, args, ms);
        if (fault === 'installer' || (file === executable && fault === 'timeout')) throw new Error();
        if (file === executable && fault === 'nonce') atomic(args[0].split('=')[1], { id: 'wrong', version: '2.1.0' });
        if (file === executable && fault === 'version') atomic(args[0].split('=')[1], { id: r.read().id, version: '2.0.0' });
      },
    });
    assert.equal(readJson(r.result).ok, false);
    restored();
    assert.deepEqual(launches.at(-1), [executable, []]);
  });
}

for (const fault of ['app still running', 'signature', 'size', 'digest']) {
  test('no installation on ' + fault, async t => {
    const { recovery: r, job, deps, runs, installer, settings } = await prepare(t);
    if (fault === 'app still running') deps.wait = async () => false;
    if (fault === 'signature') r.record({ ...job, envelope: job.envelope.replace('Changes', 'Fake') });
    if (fault === 'size') fs.writeFileSync(installer, 'short');
    if (fault === 'digest') fs.writeFileSync(installer, Buffer.alloc(bytes.length));
    await recover(r, deps);
    assert.equal(readJson(r.result).ok, false);
    assert.equal(runs.length, 0);
    assert.equal(fs.readFileSync(settings, 'utf8'), 'after quit');
  });
}

test('waits for the installer and every process in the installation folder', async () => {
  let attempts = 0;
  const folder = path.resolve('tests/unit');
  const rows = [[{ Path: 'setup.exe' }], [{ Path: path.join(folder, 'sub', 'app.exe') }], [{ Path: null }, { Path: folder + ' other.exe' }]];
  assert.ok(await waitForExit({ folder, installer: 'setup.exe' }, async () => JSON.stringify(rows[attempts++])));
  assert.equal(attempts, 3);
});

test('registry values keep letters outside the console code page', t => {
  const key = 'Software\\flowread-unit-' + process.pid, folder = 'C:\\Users\\José Ğış 日本\\FlowRead';
  t.after(() => execFileSync('reg.exe', ['delete', 'HKCU\\' + key, '/f']));
  execFileSync('reg.exe', ['add', 'HKCU\\' + key, '/v', 'InstallLocation', '/d', folder, '/f']);
  assert.equal(readValue(key, 'InstallLocation'), folder);
  assert.equal(readValue(key, 'Missing'), null);
});

test('a restore that cannot copy leaves the current settings alone', async t => {
  const { recovery: r, job, settings, install, executable } = await prepare(t);
  await r.snapshot(job);
  install();
  t.mock.method(fs, 'copyFileSync', () => { throw Object.assign(new Error(), { code: 'ENOSPC' }); }, { times: 1 });
  const saved = path.join(r.dir, 'previous');
  assert.ok(fs.existsSync(saved));
  await assert.rejects(r.restore(job), { code: 'ENOSPC' });
  assert.equal(fs.readFileSync(settings, 'utf8'), 'changed');
  assert.equal(fs.readFileSync(executable, 'utf8'), 'new', 'an app is still there');
  assert.equal(fs.existsSync(path.join(job.folder, '.restore')), false, 'and the disk is free again');
  t.mock.restoreAll();
  await r.restore(job);
  assert.equal(fs.readFileSync(executable, 'utf8'), 'old');
  assert.equal(fs.readFileSync(settings, 'utf8'), 'after quit');
  assert.deepEqual(fs.readdirSync(job.folder).sort(), ['FlowRead.exe', 'resources']);
});

test('a job that an installation by hand has overtaken changes nothing', async t => {
  for (const [stage, installed] of [['installing', { version: '2.3.0' }], ['restoring', { version: '2.3.0' }], ['installing', { version: '2.0.5' }], ['prepared', { version: '2.1.0' }], ['checking', { version: '2.3.0' }],
    ['prepared', { version: '2.0.1' }], ['snapshotted', { version: '2.0.1' }], ['installing', { version: '2.1.0', folder: 'C:\\elsewhere' }]]) {
    const { recovery: r, deps, job, runs, executable, settings, launches } = await prepare(t, true);
    r.record({ ...job, stage });
    fs.writeFileSync(executable, 'by hand');
    r.registry.installed = () => ({ folder: job.folder, ...installed });
    fs.writeFileSync(path.join(r.previous, '.env'), 'KEY=1');
    await recover(r, deps);
    assert.equal(r.read().stage, 'done');
    assert.equal(fs.readFileSync(path.join(job.folder, '.env'), 'utf8'), 'KEY=1', 'the only copy of the keys is not lost');
    assert.equal(fs.readFileSync(executable, 'utf8'), 'by hand', stage);
    assert.equal(fs.readFileSync(settings, 'utf8'), 'after quit');
    assert.equal(runs.length, 0);
    assert.equal(fs.existsSync(r.result), false);
    assert.deepEqual(launches.at(-1), [executable, []]);
  }
});

test('too little room for a rollback, or a newer version at the last moment, stops before setup', async t => {
  for (const reason of ['space', 'newer']) {
    const { recovery: r, deps, job, runs, executable } = await prepare(t);
    if (reason === 'space') r.roomToReturn = () => false;
    else {
      const versions = ['2.0.0', '2.0.5'];
      r.registry.installed = () => ({ folder: job.folder, version: versions.length > 1 ? versions.shift() : versions[0] });
    }
    await recover(r, deps);
    assert.deepEqual([r.read().stage, runs.length, fs.readFileSync(executable, 'utf8')], ['done', 0, 'old'], reason);
  }
});

test('keys that could not be put back are put back before the next update', async t => {
  const { recovery: r, deps, job, options } = await prepare(t);
  fs.writeFileSync(path.join(r.previous, '.env'), 'KEY=1');
  const copy = t.mock.method(fs, 'copyFileSync', () => { throw Object.assign(new Error(), { code: 'EIO' }); });
  r.record({ ...job, stage: 'committed' });
  await recover(r, deps);
  assert.equal(fs.readFileSync(path.join(r.previous, '.env'), 'utf8'), 'KEY=1');
  copy.mock.restore();
  await r.prepare(options);
  assert.equal(fs.readFileSync(path.join(job.folder, '.env'), 'utf8'), 'KEY=1');
});

test('an installer that finished before the helper stopped is checked, not undone', async t => {
  const { recovery: r, deps, job, install, executable } = await prepare(t);
  await r.snapshot(job);
  install();
  r.record({ ...job, stage: 'installing' });
  r.registry.installed = () => ({ folder: job.folder, version: job.to });
  await recover(r, deps);
  assert.equal(readJson(r.result).ok, true);
  assert.equal(fs.readFileSync(executable, 'utf8'), 'new');
});

test('a linked recovery folder is refused and .env is not kept twice', async t => {
  const { recovery: r, deps, job, options } = await prepare(t);
  fs.writeFileSync(path.join(r.previous, '.env'), 'KEY=1');
  await recover(r, deps);
  assert.equal(fs.readFileSync(path.join(job.folder, '.env'), 'utf8'), 'KEY=1');
  assert.equal(fs.existsSync(path.join(r.previous, '.env')), false);
  const real = r.dir + '-real';
  fs.renameSync(r.dir, real);
  fs.symlinkSync(real, r.dir, 'junction');
  await assert.rejects(r.prepare(options), /linked folder/);
});

test('an attempt that changed nothing may be tried again', async t => {
  const { recovery: r, deps } = await prepare(t);
  await recover(r, { ...deps, wait: async () => false });
  assert.equal(readJson(r.result).untouched, true);
});
