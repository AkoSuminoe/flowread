// End-to-end update test with real installers. Installs, updates, breaks, rolls back and uninstalls a separate test app.
// usage: node tests/update/run.mjs [update|rollback|repair|portable]   All groups run side by side without a name.
// UPDATE_WORK sets the work folder; REUSE_BUILDS=1 keeps installers built there earlier.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { APP, GROUPS, buildApp, release, testKey } from './build.mjs';
import { serve } from './server.mjs';
import { readValue } from '../../main/updater/windows.js';

const root = path.resolve(process.env.UPDATE_WORK || mkdtempSync(path.join(os.tmpdir(), 'flowread-update-')));
const group = process.argv[2];
if (!group) {
  const codes = await Promise.all(GROUPS.map((name) => new Promise((resolve) => {
    let out = '';
    const p = spawn(process.execPath, [fileURLToPath(import.meta.url), name], { env: { ...process.env, UPDATE_WORK: root }, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d; });
    p.on('close', (code) => { console.log(`== ${name}\n${out.trim()}\n`); resolve(code); });
  })));
  process.exit(codes.some((code) => code !== 0) ? 1 : 0);
}
assert.ok(GROUPS.includes(group), `unknown group ${group}`);
const work = path.join(root, group);
mkdirSync(work, { recursive: true });
const { LOCALAPPDATA, APPDATA } = process.env;
const DATA = path.join(APPDATA, APP.name);
const RECOVERY = path.join(LOCALAPPDATA, `${APP.name}-recovery`);
const CACHE = path.join(LOCALAPPDATA, `${APP.name}-updater`);
const UNINSTALL = `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${APP.guid}`;
const RUN_ONCE = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce';
const SCRIPT = 'My own script stays here. '.repeat(30).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, what, ms = 60000, every = 200) {
  const end = Date.now() + ms;
  for (;;) {
    let v; try { v = await fn(); } catch { v = null; }
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(every);
  }
}
const reg = (key, name) => readValue(key.replace('HKCU\\', ''), name) ?? undefined;
const installDir = () => reg(`HKCU\\Software\\${APP.guid}`, 'InstallLocation');
const exe = () => path.join(installDir(), `${APP.product}.exe`);
const installed = () => reg(UNINSTALL, 'DisplayVersion');
// Only processes of the test app: started from its own folders.
function processes() {
  const rows = JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', 'ConvertTo-Json -Compress @(Get-CimInstance Win32_Process | Where-Object { $_.Path } | Select-Object ProcessId,Path,CommandLine)'], { encoding: 'utf8', maxBuffer: 1e8 }));
  const roots = [installDir(), RECOVERY, CACHE, work].filter(Boolean).map((p) => p.toLowerCase());
  return rows.filter((r) => r.ProcessId !== process.pid && (r.Path.endsWith(`\\${APP.product}.exe`) || roots.some((p) => r.Path.toLowerCase().startsWith(p))));
}
const kill = () => { for (const p of processes()) try { process.kill(p.ProcessId); } catch { /* gone */ } };
const quiet = () => until(() => !processes().length, 'the app and its helper to finish', 180000);

let port = 47700 + 40 * GROUPS.indexOf(group);
const env = { ...process.env, FLOWREAD_NO_DOTENV: '1', DEEPGRAM_API_KEY: '', ANTHROPIC_API_KEY: '', STT_PROVIDER: 'whisper', STT_WS_URL: 'ws://127.0.0.1:9', HOTKEY_PREFIX: 'CommandOrControl+Shift+Alt+Super' };
delete env.ELECTRON_RUN_AS_NODE; delete env.FLOWREAD_USER_DATA;

async function open(file = exe()) {
  const p = ++port;
  const child = spawn(file, [`--remote-debugging-port=${p}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'], { env, detached: true, stdio: 'ignore' });
  child.unref(); child.on('error', () => {}); // the wait below reports it
  const browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${p}`), 'the app window', 60000);
  const page = await until(() => browser.contexts()[0].pages().find((x) => x.url().endsWith('index.html')), 'the page');
  await page.waitForFunction(() => document.querySelector('#follow .w, #editor.active'));
  const app = {
    page, child,
    status: () => page.evaluate(() => window.overlay.updates.get()),
    call: (name, arg) => page.evaluate(([n, a]) => window.overlay.updates[n](a), [name, arg]),
    reaches: (state, ms = 90000) => until(async () => { const s = await app.status(); return (Array.isArray(state) ? state : [state]).includes(s.state) && s; }, `state ${state}`, ms),
    async quit() { await page.evaluate(() => window.close()).catch(() => {}); await browser.close().catch(() => {}); },
  };
  return app;
}
const userData = (app) => app.page.evaluate(() => ({ script: localStorage.getItem('script'), fontSize: localStorage.getItem('fontSize') }));
const mine = { script: SCRIPT, fontSize: '31' };

console.log(`work folder: ${work}`);
assert.equal(installed(), undefined, 'the test app is already installed; uninstall it first');
rmSync(DATA, { recursive: true, force: true });
const pem = testKey(work);
const started = Date.now();
const broken = { change: (dir) => appendFileSync(path.join(dir, 'renderer/boot.mjs'), "\nthrow new Error('broken on purpose');\n") };
const both = { targets: ['portable'] };
const jobs = {
  update: [['2.0.0'], ['2.1.0']],
  rollback: [['2.1.0'], ['2.2.0', broken], ['2.3.0-beta.1']],
  repair: [['2.0.0'], ['2.1.0']],
  portable: [['2.0.0', both], ['2.1.0', both]],
}[group];
const readdirSafe = (d) => (existsSync(d) ? readdirSync(d) : []);
const builds = {};
const reuse = process.env.REUSE_BUILDS;
await Promise.all([0].map(async () => {
  for (let job; (job = jobs.shift());) {
    const out = path.join(work, `out-${job[0]}`);
    builds[job[0]] = reuse && readdirSafe(out).some((f) => /^FlowRead-.*\.exe$/.test(f))
      ? { version: job[0], setup: path.join(out, `FlowRead-Setup-${job[0]}.exe`), portable: path.join(out, `FlowRead-Portable-${job[0]}.exe`) }
      : await buildApp(work, ...job);
  }
}));
console.log(`built in ${Math.round((Date.now() - started) / 1000)} s`);
const server = await serve();
const offer = (...list) => { server.state.releases = list; server.state.log.length = 0; };

const install = (version) => ['clean silent install: per user, shortcuts, uninstall entry', async () => {
  // An old record of a folder that now belongs to another project, with keys of its own.
  const stale = path.join(work, 'other project'); mkdirSync(stale, { recursive: true }); writeFileSync(path.join(stale, '.env'), 'SECRET=1');
  execFileSync('reg', ['add', `HKCU\\Software\\${APP.guid}`, '/v', 'InstallLocation', '/d', stale, '/f'], { stdio: 'ignore' });
  // Letters outside the console code page and an apostrophe, as in many Windows user names. NSIS wants /D last and without quotes.
  const target = path.join(LOCALAPPDATA, 'Programs', `${APP.product} José O'Ğış`);
  execFileSync(builds[version].setup, ['/S', `/D=${target}`], { windowsVerbatimArguments: true });
  assert.equal(installDir(), target);
  assert.ok(!existsSync(path.join(target, '.env')), 'nothing taken from the other project');
  assert.equal(readFileSync(path.join(stale, '.env'), 'utf8'), 'SECRET=1');
  assert.equal(installed(), version);
  assert.ok(installDir().toLowerCase().startsWith(LOCALAPPDATA.toLowerCase()), installDir());
  assert.ok(existsSync(path.join(APPDATA, 'Microsoft/Windows/Start Menu/Programs', `${APP.product}.lnk`)), 'Start menu entry');
  assert.throws(() => execFileSync('reg', ['query', `HKLM\\Software\\${APP.guid}`], { stdio: 'ignore' }), 'nothing for all users');
}];
const extra = [
  ['a folder with other files is refused and left alone', async () => {
    const mineDir = path.join(work, `${APP.product} notes`), file = path.join(mineDir, 'thesis.txt');
    mkdirSync(path.join(mineDir, 'resources'), { recursive: true }); writeFileSync(file, 'years of work');
    writeFileSync(path.join(mineDir, 'resources', 'app.asar'), 'another app');
    const code = await new Promise((resolve) => spawn(builds['2.0.0'].setup, ['/S', `/D=${mineDir}`], { windowsVerbatimArguments: true }).on('close', resolve));
    assert.notEqual(code, 0);
    // The same when an installation once was there and its folder now holds something else.
    execFileSync('reg', ['add', `HKCU\\Software\\${APP.guid}`, '/v', 'InstallLocation', '/d', mineDir, '/f'], { stdio: 'ignore' });
    const again = await new Promise((resolve) => spawn(builds['2.0.0'].setup, ['/S']).on('close', resolve));
    execFileSync('reg', ['delete', `HKCU\\Software\\${APP.guid}`, '/f'], { stdio: 'ignore' });
    assert.notEqual(again, 0);
    assert.deepEqual(readdirSync(mineDir), ['resources', 'thesis.txt']); assert.equal(installed(), undefined);
  }],
  ['installing again closes the running app, but nothing in a folder with a similar name', async () => {
    const near = mkdtempSync(`${installDir()} Tools `), tool = path.join(near, 'tool.exe');
    copyFileSync(path.join(process.env.SystemRoot, 'System32', 'PING.EXE'), tool);
    const other = spawn(tool, ['-n', '600', '127.0.0.1'], { stdio: 'ignore' });
    try {
      const app = await open();
      writeFileSync(path.join(installDir(), '.env'), 'MINE=1');
      execFileSync(builds['2.0.0'].setup, ['/S']);
      assert.equal(installed(), '2.0.0');
      assert.equal(readFileSync(path.join(installDir(), '.env'), 'utf8'), 'MINE=1', 'the keys beside the app stay');
      assert.ok(!existsSync(path.join(LOCALAPPDATA, `${APP.name}-setup`)), 'without a second copy');
      await until(() => app.child.exitCode !== null || app.child.signalCode, 'the app to close', 10000);
      assert.equal(other.exitCode, null, 'the other program still runs');
      await app.quit();
    } finally {
      const gone = new Promise((resolve) => other.once('close', resolve)); other.kill(); await gone;
      rmSync(near, { recursive: true, force: true, maxRetries: 5 });
    }
    await quiet();
  }],
];
const firstLaunch = (version) => ['first launch works, settings and script are saved', async () => {
  offer(release(builds[version], pem));
  const app = await open();
  await app.page.evaluate(([s, f]) => { localStorage.setItem('script', s); localStorage.setItem('fontSize', f); }, [SCRIPT, '31']);
  await app.page.reload();
  await app.page.waitForFunction(() => document.querySelector('#follow .w'));
  await app.call('check');
  const s = await app.reaches('current');
  assert.equal(s.currentVersion, version); assert.equal(s.canInstall, true); assert.ok(s.lastCheck);
  await sleep(500); await app.quit(); await quiet();
}];
const uninstall = ['silent uninstall removes the app, keeps the user data', async () => {
  const dir = installDir();
  execFileSync(path.join(dir, `Uninstall ${APP.product}.exe`), ['/currentuser', '/S']);
  await until(() => !installed() && !existsSync(path.join(dir, `${APP.product}.exe`)), 'removal');
  await until(() => !existsSync(RECOVERY), 'the recovery folder to go', 15000);
  assert.ok(!existsSync(path.join(APPDATA, 'Microsoft/Windows/Start Menu/Programs', `${APP.product}.lnk`)));
  assert.ok(existsSync(path.join(DATA, 'settings.json')), 'user data stays');
}];

const all = [
  ['offline: the app works and says so', async () => {
    await server.stop();
    const app = await open();
    await app.call('check');
    const s = await app.reaches('offline');
    assert.deepEqual(await userData(app), mine);
    assert.equal(s.error?.code, 'offline');
    await app.quit(); await quiet(); await server.again();
  }],
  ['detects 2.1.0, downloads in the background, installs on quit', async () => {
    offer(release(builds['2.0.0'], pem), release(builds['2.1.0'], pem));
    const app = await open();
    await app.call('check');
    const s = await app.reaches('ready');
    assert.equal(s.latestVersion, '2.1.0'); assert.match(s.notes, /Notes for 2\.1\.0/);
    assert.equal(server.count('Setup-2.1.0.exe'), 1, 'one download');
    const from = Date.now();
    await app.quit();
    await until(() => installed() === '2.1.0', 'version 2.1.0', 180000); await quiet();
    console.log(`        quit to finished: ${Math.round((Date.now() - from) / 1000)} s`);
    assert.ok(existsSync(path.join(RECOVERY, 'previous')), 'the previous version is kept');
  }],
  ['2.1.0 runs with the same script and settings, shows what is new once', async () => {
    const app = await open();
    const s = await app.status();
    assert.equal(s.currentVersion, '2.1.0'); assert.deepEqual([s.result?.ok, s.result?.from, s.result?.to], [true, '2.0.0', '2.1.0']);
    assert.deepEqual(await userData(app), mine);
    await app.page.waitForSelector('#whatsNew:not([hidden])', { timeout: 8000 });
    await app.page.keyboard.press('Escape');
    await until(async () => (await app.call('whatsNew')) === null, 'whats new to be dismissed', 5000);
    await app.quit(); await quiet();
  }],
  ['corrupted download is rejected and not fetched again', async () => {
    rmSync(CACHE, { recursive: true, force: true }); // 2.1.1 has the bytes of 2.1.0; do not let the updater reuse them
    offer(release(builds['2.1.0'], pem), release(builds['2.1.0'], pem, { as: '2.1.1', corrupt: true }));
    let app = await open();
    await app.call('check');
    const s = await app.reaches('failed');
    console.log(`        message: ${s.error.message}`);
    const n = server.count('Setup-2.1.1.exe');
    await app.call('check'); await sleep(2500);
    assert.equal(server.count('Setup-2.1.1.exe'), n, 'no second automatic download');
    await app.quit(); await quiet(); assert.equal(installed(), '2.1.0');
    app = await open(); await app.call('check'); await sleep(2500);
    assert.equal(server.count('Setup-2.1.1.exe'), n, 'still remembered after a restart');
    await app.quit(); await quiet(); assert.equal(installed(), '2.1.0');
  }],
  ['release signed with another key is rejected without a download', async () => {
    const other = path.join(work, 'other'); mkdirSync(other, { recursive: true });
    offer(release(builds['2.1.0'], testKey(other), { as: '2.1.2' }));
    const app = await open();
    await app.call('check');
    const s = await app.reaches('failed', 15000);
    assert.equal(s.error.code, 'signature'); assert.equal(server.count('.exe'), 0);
    await app.quit(); await quiet(); assert.equal(installed(), '2.1.0');
  }],
  ['older release is never installed', async () => {
    offer(release(builds['2.1.0'], pem));
    const app = await open();
    await app.call('check'); await app.reaches('current'); assert.equal(server.count('.exe'), 0);
    await app.quit(); await quiet();
  }],
  ['version that crashes at startup is rolled back, data intact', async () => {
    offer(release(builds['2.1.0'], pem), release(builds['2.2.0'], pem));
    let app = await open();
    await app.call('check'); await app.reaches('ready'); await app.quit();
    await until(() => existsSync(path.join(RECOVERY, 'result.json')), 'the helper result', 240000); await quiet();
    assert.equal(installed(), '2.1.0', 'uninstall entry restored');
    app = await open();
    const s = await app.status();
    assert.equal(s.currentVersion, '2.1.0'); assert.equal(s.result?.ok, false); console.log(`        message: ${s.result.message}`);
    assert.deepEqual(await userData(app), mine);
    server.state.log.length = 0; await app.call('check'); await sleep(2500);
    assert.equal(server.count('.exe'), 0, 'the bad version is not downloaded again');
    await app.quit(); await quiet(); assert.equal(installed(), '2.1.0');
  }],
  ['beta is invisible on Stable, offered on Beta; restart and update reopens the app', async () => {
    offer(release(builds['2.1.0'], pem), release(builds['2.3.0-beta.1'], pem));
    const app = await open();
    await app.call('check'); await app.reaches('current'); assert.equal(server.count('/api/'), 0);
    await app.call('setPrefs', { channel: 'beta' });
    await app.call('check'); await app.reaches('ready');
    assert.deepEqual(await app.call('install'), { ok: true });
    await until(() => installed() === '2.3.0-beta.1', 'the beta', 180000);
    await until(() => processes().some((p) => p.Path.toLowerCase() === exe().toLowerCase() && !/--startup-check|--type=/.test(p.CommandLine)), 'the app to reopen', 90000);
    await sleep(4000);
    assert.ok(processes().some((p) => p.Path.toLowerCase() === exe().toLowerCase()), 'the app is running again');
    kill(); await quiet();
    const again = await open(); assert.equal((await again.status()).currentVersion, '2.3.0-beta.1'); assert.deepEqual(await userData(again), mine); await again.quit(); await quiet();
  }],
  ['installation interrupted halfway is repaired from the RunOnce entry', async () => {
    offer(release(builds['2.1.0'], pem));
    const app = await open();
    await app.call('check'); await app.reaches('ready'); await app.quit();
    const asar = path.join(installDir(), 'resources', 'app.asar'), app0 = exe();
    await until(() => { try { return JSON.parse(readFileSync(path.join(RECOVERY, 'job.json'), 'utf8')).stage === 'installing'; } catch { return false; } }, 'the installing stage', 120000, 20);
    await until(() => !existsSync(asar), 'the old files to be gone', 20000, 20);
    for (let i = 0; i < 5 && processes().length; i++) { kill(); await sleep(300); }
    const before = existsSync(app0);
    assert.notEqual(installed(), '2.1.0', 'setup must be stopped before it finishes');
    const command = reg(RUN_ONCE, `!${APP.name}-recovery`);
    assert.ok(command, 'recovery is registered for the next login');
    const [, file, args] = /^"([^"]+)"\s*(.*)$/.exec(command);
    spawn(file, args.split(/\s+/).filter(Boolean), { env, detached: true, stdio: 'ignore' }).unref();
    await until(() => !reg(RUN_ONCE, `!${APP.name}-recovery`), 'recovery to finish', 240000); await quiet();
    console.log(`        app present right after the interruption: ${before}; version after repair: ${installed()}`);
    const fixed = await open(); const s = await fixed.status();
    assert.equal(s.currentVersion, installed()); assert.deepEqual(await userData(fixed), mine);
    await fixed.quit(); await quiet();
  }],
  ['an old unfinished job does not undo a newer installation', async () => {
    const file = path.join(RECOVERY, 'job.json'), job = JSON.parse(readFileSync(file, 'utf8')), version = installed();
    writeFileSync(file, JSON.stringify({ ...job, stage: 'installing', from: '1.0.0', to: '1.5.0' }));
    spawn(exe(), [], { env, detached: true, stdio: 'ignore' }).unref();
    await until(() => JSON.parse(readFileSync(file, 'utf8')).stage === 'done', 'the job to be closed', 90000);
    await until(() => processes().some((p) => p.Path.toLowerCase() === exe().toLowerCase() && !/--type=/.test(p.CommandLine)), 'the app to reopen', 30000);
    await sleep(3000); kill(); await quiet();
    assert.equal(installed(), version);
    const app = await open(); assert.equal((await app.status()).currentVersion, version); assert.deepEqual(await userData(app), mine);
    await app.quit(); await quiet();
  }],
  ['portable: own data folder, manual download that resumes, new file keeps the data', async () => {
    rmSync(DATA, { recursive: true, force: true });
    const usb = path.join(work, 'usb stick ü'); rmSync(usb, { recursive: true, force: true }); mkdirSync(usb);
    const old = path.join(usb, 'FlowRead-Portable-2.0.0.exe'); copyFileSync(builds['2.0.0'].portable, old);
    offer(release(builds['2.1.0'], pem));
    let app = await open(old);
    await app.page.evaluate(([s, f]) => { localStorage.setItem('script', s); localStorage.setItem('fontSize', f); }, [SCRIPT, '31']);
    assert.ok(existsSync(path.join(usb, 'FlowRead Data')));
    const second = spawn(old, [], { env, stdio: 'ignore' }); // opened twice by mistake
    await new Promise((resolve) => second.on('close', resolve));
    await app.page.reload(); await app.page.waitForFunction(() => document.querySelector('#follow .w'));
    assert.ok(!existsSync(DATA), 'nothing in the Windows profile');
    await app.call('check'); let s = await app.reaches('available'); assert.equal(s.portable, true); assert.equal(s.canInstall, false);
    await sleep(1500); assert.equal(server.count('.exe'), 0, 'no automatic download');
    server.state.rate = 40e6; app.call('download').catch(() => {});
    await until(async () => (await app.status()).progress?.percent > 15, 'some progress'); await app.call('cancel'); await sleep(500);
    const part = readdirSync(usb).find((f) => f.endsWith('.part')); assert.ok(part, 'partial file kept');
    server.state.rate = 0; await app.call('download'); await app.reaches('ready');
    assert.ok(server.state.log.some((l) => /Portable-2\.1\.0\.exe bytes=[1-9]/.test(l)), 'resumed');
    await sleep(500); await app.quit(); await quiet();
    assert.ok(existsSync(old), 'the old file is untouched');
    app = await open(path.join(usb, 'FlowRead-Portable-2.1.0.exe'));
    s = await app.status(); assert.equal(s.currentVersion, '2.1.0'); assert.deepEqual(await userData(app), mine);
    await app.quit(); await quiet(); assert.ok(!existsSync(DATA));
    assert.equal(reg(`HKCU\\Software\\${APP.guid}`, 'InstallLocation'), undefined, 'no registry entries');
  }],
];

const pick = (...parts) => parts.map((part) => all.find(([name]) => name.includes(part)));
const scenarios = {
  update: [extra[0], install('2.0.0'), firstLaunch('2.0.0'), extra[1], ...pick('offline', 'installs on quit', 'same script and settings', 'corrupted', 'another key'), uninstall],
  rollback: [install('2.1.0'), firstLaunch('2.1.0'), ...pick('crashes at startup', 'beta is invisible', 'older release'), uninstall],
  repair: [install('2.0.0'), firstLaunch('2.0.0'), ...pick('interrupted halfway', 'an old unfinished job'), uninstall],
  portable: pick('portable:'),
}[group];
let failed = 0;
for (const [name, run] of scenarios) {
  const from = Date.now();
  try { await run(); console.log(`  pass  ${name} (${Math.round((Date.now() - from) / 1000)} s)`); } catch (err) {
    failed++; console.log(`  FAIL  ${name}: ${err.message.split('\n').slice(0, 8).join(' ')}`);
    for (const f of [path.join(DATA, 'logs/updates.log'), path.join(RECOVERY, 'job.json'), path.join(RECOVERY, 'result.json')]) if (existsSync(f)) console.log(`--- ${path.basename(f)}\n${readFileSync(f, 'utf8').replace(/,"envelope":.*/, '').slice(-600)}`);
    kill(); await quiet().catch(() => {});
    if (!server.state) break;
  }
}

// Leave nothing of the test app behind.
kill();
const dir = installDir();
if (dir) { try { execFileSync(path.join(dir, `Uninstall ${APP.product}.exe`), ['/currentuser', '/S']); await until(() => !installed(), 'cleanup', 30000); } catch (e) { console.log(`cleanup: ${e.message}`); } }
for (const d of [DATA, RECOVERY, CACHE]) rmSync(d, { recursive: true, force: true, maxRetries: 5 });
await server.stop().catch(() => {});
writeFileSync(path.join(work, 'finished'), new Date().toISOString());
console.log(failed ? `${failed} scenarios failed` : 'all update scenarios passed');
process.exit(failed ? 1 : 0);
