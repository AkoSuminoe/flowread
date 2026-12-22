const path = require('path');
const { spawn } = require('child_process');
const { setTimeout: sleep } = require('timers/promises');

const system = name => path.join(process.env.SystemRoot, 'System32', name);
const runOnce = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce';
const value = '!' + require('../../package.json').name + '-recovery'; // The uninstaller removes it by this name.

function launch(file, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd: path.dirname(file), detached: true, windowsHide: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

function run(file, args, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    let stdout = '', expired = false;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => { stdout += chunk; });
    const timer = setTimeout(() => {
      expired = true;
      if (!child.pid || child.exitCode !== null) return;
      const kill = spawn(system('taskkill.exe'), ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true, stdio: 'ignore' });
      kill.once('error', () => child.kill());
      kill.once('exit', code => { if (code && child.exitCode === null) child.kill(); });
    }, timeout);
    child.once('error', err => { clearTimeout(timer); reject(err); });
    child.once('close', code => {
      clearTimeout(timer);
      if (code || expired || code === null) reject(new Error('The update process failed.'));
      else resolve(stdout);
    });
  });
}

// reg.exe prints in the console code page, which breaks folder names such as C:\Users\José.
let getValue;
function readValue(key, name) {
  getValue ||= require('koffi').load('advapi32.dll')
    .func('int32_t __stdcall RegGetValueW(intptr_t, str16, str16, uint32_t, void *, void *, _Inout_ uint32_t *)');
  const data = Buffer.alloc(65536), size = [data.length];
  const error = getValue(-0x7fffffff, key, name, 2, null, data, size); // HKEY_CURRENT_USER, RRF_RT_REG_SZ
  return error ? null : data.toString('utf16le', 0, size[0]).replace(/\0+$/, '');
}

function registry(guid, dir, execute = run, readLocation = readValue) {
  const keys = ['HKCU\\Software\\' + guid, 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\' + guid];
  const reg = (...args) => execute(system('reg.exe'), args);
  const backup = i => path.join(dir, 'key' + i + '.reg');
  const installed = () => guid ? {
    folder: readLocation('Software\\' + guid, 'InstallLocation'),
    version: readLocation(keys[1].slice(5), 'DisplayVersion'),
  } : {};
  return {
    installed,
    async matches(folder) {
      const location = installed().folder;
      return !!location && path.relative(location, folder) === '';
    },
    arm: exe => reg('add', runOnce, '/v', value, '/t', 'REG_SZ', '/d', '"' + exe + '" --recover', '/f'),
    disarm: () => reg('delete', runOnce, '/v', value, '/f').catch(() => {}),
    async snapshot() {
      for (const [i, key] of keys.entries()) await reg('export', key, backup(i), '/y');
    },
    async restore() {
      for (const i of keys.keys()) await reg('import', backup(i));
    },
  };
}

// By path, not process id: Windows gives the id of a closed app to another one.
async function waitForExit({ folder, installer }, execute = run) {
  const end = Date.now() + 60000;
  const command = [
    '$ErrorActionPreference="Stop"',
    '[Console]::OutputEncoding=[Text.Encoding]::UTF8',
    'Get-Process | Select-Object Path | ConvertTo-Json -Compress',
  ].join(';');
  while (Date.now() < end) {
    const output = await execute(system('WindowsPowerShell\\v1.0\\powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', command], Math.max(1, end - Date.now()));
    const running = JSON.parse(output.replace(/^\uFEFF/, '')).some(p =>
      p.Path && (p.Path.toLowerCase().startsWith(folder.toLowerCase() + path.sep)
        || p.Path.toLowerCase() === installer.toLowerCase()));
    if (!running) return true;
    await sleep(500);
  }
  return false;
}

module.exports = { registry, readValue, launch, run, waitForExit };
