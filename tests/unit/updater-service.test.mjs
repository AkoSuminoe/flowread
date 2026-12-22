import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { once, EventEmitter } from 'node:events';
import { createService } from '../../main/updater/service.js';
import { downloadInstalled } from '../../main/updater/installed-download.js';
import { chooseData } from '../../main/updater/integration.js';
import { offline } from '../../main/updater/feed.js';
import { fixture, identity, release, bytes } from './helpers/updater.mjs';

function setup(t, options = {}) {
  const dir = fixture(t);
  const file = path.join(dir, 'setup.exe');
  fs.writeFileSync(file, bytes);
  const events = new EventEmitter();
  const states = [];
  const candidate = release();
  const settings = {
    dir, identity, currentVersion: '2.0.0', supported: true, canInstall: true,
    feed: { check: async () => candidate }, statfs: async () => ({ bavail: 1024, bsize: 1024 ** 2 }),
    download: async () => file,
    push(status) { states.push(status.state); events.emit(status.state); },
    ...options,
  };
  function start(overrides) {
    const s = createService({ ...settings, ...overrides });
    t.after(() => s.stop());
    return s;
  }
  return { file, dir, states, events, start, s: start() };
}

test('one operation at a time, busy defers an automatic download until idle', async t => {
  let checks = 0;
  const { s, states } = setup(t, { feed: { async check() { checks++; return release(); } } });
  s.setBusy(true);
  await Promise.all([s.check(), s.check(), s.download()]);
  assert.equal(checks, 1);
  assert.equal(s.get().state, 'available');
  await s.setBusy(false);
  assert.deepEqual(states, ['checking', 'available', 'downloading', 'verifying', 'ready']);
});

test('failed verification persists across starts until explicit retry', async t => {
  let calls = 0;
  const { file, s, start } = setup(t, { download: async () => { calls++; return file; } });
  fs.writeFileSync(file, Buffer.alloc(bytes.length));
  assert.equal((await s.check()).error.code, 'verification');
  const second = start();
  assert.equal(second.get().lastCheck, s.get().lastCheck);
  fs.writeFileSync(file, bytes);
  assert.equal((await second.check()).error.code, 'blocked');
  await second.download();
  assert.equal(calls, 1);
  assert.equal((await second.retry()).state, 'ready');
  assert.equal(calls, 2);
});

test('cached signed installer is verified offline, including checks for tampering', async t => {
  const { s, start, file } = setup(t);
  await s.check();
  const second = start({ download: assert.fail });
  await second.start();
  assert.equal(second.get().state, 'ready');
  fs.writeFileSync(file, 'short');
  const third = start({ download: assert.fail });
  await third.start();
  assert.equal(third.get().state, 'idle');
  let downloads = 0;
  const fourth = start({ async download() { downloads++; fs.writeFileSync(file, bytes); return file; } });
  assert.equal((await fourth.check()).state, 'ready', 'a damaged copy is downloaded again');
  assert.equal(downloads, 1);
});

test('a drive that filled up after the download stops the installation', async t => {
  let free = 5000;
  const { s } = setup(t, { statfs: async () => ({ bavail: free, bsize: 1024 ** 2 }), prepare: assert.fail });
  await s.check();
  free = 500;
  assert.equal((await s.install()).ok, false);
  assert.deepEqual([s.get().state, s.get().error.code], ['ready', 'space']);
});

test('a withdrawn update does not come back, but being offline keeps it', async t => {
  const { s, start } = setup(t);
  await s.check();
  const away = start({ feed: { releases: 'x', check: async () => { throw offline(); } }, download: assert.fail });
  await away.check();
  const withdrawn = start({ feed: { releases: 'x', check: async () => null }, download: assert.fail });
  await withdrawn.start();
  assert.equal(withdrawn.get().state, 'ready', 'still there after being offline');
  assert.equal((await withdrawn.check()).state, 'current');
  const later = start({ download: assert.fail });
  await later.start();
  assert.equal(later.get().state, 'idle');
});

test('cancel and offline do not block the next check', async t => {
  let count = 0;
  const { s, file, events } = setup(t, {
    async download({ signal }) {
      if (++count === 1) {
        await once(signal, 'abort');
        signal.throwIfAborted();
      }
      if (count === 2) throw offline();
      return file;
    },
  });
  const downloading = once(events, 'downloading');
  const pending = s.check();
  await downloading;
  s.cancel();
  assert.equal((await pending).state, 'available');
  assert.equal((await s.check()).state, 'offline');
  assert.equal((await s.check()).state, 'ready');
});

test('recovery failure is visible until check and retry unblocks that version', async t => {
  const result = { ok: false, from: '2.0.0', to: '2.1.0', message: 'Failed' };
  const { s } = setup(t, { result });
  assert.deepEqual(s.get().result, result);
  assert.equal((await s.check()).error.code, 'blocked');
  assert.equal(s.get().result, null);
  assert.equal((await s.retry()).state, 'ready');
});

test('space check includes recovery allowance, and portable requires manual download', async t => {
  const { s, start, dir, file } = setup(t, { statfs: async () => ({ bavail: 900, bsize: 1024 ** 2 }) });
  assert.equal((await s.check()).error.code, 'space');
  const other = start({ installDir: 'D:\\apps', statfs: async folder => ({ bavail: folder === 'D:\\apps' ? 900 : 9000, bsize: 1024 ** 2 }) });
  assert.equal((await other.check()).error.code, 'space', 'the app may be on another drive');
  const portable = start({ portableExe: path.join(dir, 'app.exe'), download: async ({ verifying }) => { verifying(); return file; } });
  assert.equal((await portable.check()).state, 'available');
  assert.equal((await portable.download()).state, 'ready');
  assert.equal((await portable.install()).ok, false);
});

test('scheduling waits ten seconds, then six hours, stops on quit', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let checks = 0;
  const { s } = setup(t, { feed: { async check() { checks++; return null; } } });
  s.start();
  t.mock.timers.tick(9999);
  assert.equal(checks, 0);
  t.mock.timers.tick(1);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(checks, 1);
  t.mock.timers.tick(21600000);
  assert.equal(checks, 2);
  s.stop();
  t.mock.timers.tick(21600000);
  assert.equal(checks, 2);
});

test('preferences accept only valid partial settings, whats new is dismissed per version', t => {
  const { s, start } = setup(t);
  const { prefs } = s.setPrefs({ notify: false, check: 0, download: 'no', channel: 'other', extra: true });
  assert.deepEqual(prefs, { check: true, download: true, notify: false, installOnQuit: true, channel: 'stable' });
  assert.equal(s.whatsNew(), null);
  const next = start({ currentVersion: '2.1.0' });
  assert.equal(next.whatsNew().version, '2.1.0');
  next.dismissWhatsNew();
  assert.equal(start({ currentVersion: '2.1.0' }).whatsNew(), null);
});

test('portable data is probed, with fallback and explicit override', t => {
  const dir = fixture(t);
  const app = { getPath: () => dir };
  const exe = path.join(dir, 'app.exe');
  const data = path.join(dir, 'FlowRead Data');
  assert.deepEqual(chooseData(app, exe), { dir: data, dataFallback: false });
  fs.rmdirSync(data);
  fs.writeFileSync(data, 'blocked');
  assert.equal(chooseData(app, exe).dataFallback, true);
  assert.deepEqual(chooseData(app, exe, dir), { dir, dataFallback: false });
});

test('NSIS receives a provider class, exact signed asset and safe flags after channel', async () => {
  const { manifest } = release();
  const info = manifest.files.setup;
  const url = 'https://example.invalid/setup.exe';
  class Fake extends EventEmitter {
    constructor({ provider, updateProvider }) {
      super();
      assert.equal(provider, 'custom');
      const client = new updateProvider();
      assert.equal(client.getLatestVersion().version, manifest.version);
      assert.equal(client.resolveFiles()[0].info.sha512, info.sha512);
      assert.equal(client.resolveFiles()[0].url.href, url);
      this.configOnDisk = { value: Promise.reject(Object.assign(new Error(), { code: 'ENOENT' })) };
    }
    set channel(value) { this.allowDowngrade = true; }
    checkForUpdates() {
      assert.equal(this.allowDowngrade, false);
      assert.equal(this.autoDownload, false);
      assert.equal(this.autoInstallOnAppQuit, false);
      assert.equal(this.autoRunAppAfterInstall, false);
      assert.ok(this.disableDifferentialDownload && this.disableWebInstaller);
      return { isUpdateAvailable: true };
    }
    downloadUpdate() { return ['setup.exe']; }
  }
  const signal = new AbortController().signal;
  assert.equal(await downloadInstalled({ manifest, info, url, signal }, Fake), 'setup.exe');
});

test('a portable app in a read-only folder never starts a download', async t => {
  const { s } = setup(t, { portableExe: 'C:\\stick\\FlowRead.exe', dataFallback: true, download: assert.fail });
  assert.equal((await s.retry()).state, 'available');
  assert.equal((await s.retry()).state, 'available');
  assert.equal((await s.download()).state, 'available');
});
