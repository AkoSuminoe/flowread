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

function registry(guid, dir, execute = run) {
  const keys = ['HKCU\\Software\\' + guid, 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\' + guid];
  const reg = (...args) => execute(system('reg.exe'), args);
  const backup = i => path.join(dir, 'key' + i + '.reg');
  return {
    async matches(folder) {
      if (!guid) return false;
      try {
        const output = await reg('query', keys[0], '/v', 'InstallLocation');
        const location = output.match(/REG_SZ\s+([^\r\n]+)/i)?.[1].trim();
        return !!location && path.relative(location, folder) === '';
      } catch { return false; }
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

async function waitForExit({ pid, folder, installer }, execute = run) {
  const end = Date.now() + 60000;
  const command = [
    '$ErrorActionPreference="Stop"',
    '[Console]::OutputEncoding=[Text.Encoding]::UTF8',
    'Get-Process | Select-Object Id,Path | ConvertTo-Json -Compress',
  ].join(';');
  while (Date.now() < end) {
    const output = await execute(system('WindowsPowerShell\\v1.0\\powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', command], Math.max(1, end - Date.now()));
    const running = JSON.parse(output.replace(/^\uFEFF/, '')).some(p =>
      p.Id === pid || (p.Path && (p.Path.toLowerCase().startsWith(folder.toLowerCase() + path.sep)
        || p.Path.toLowerCase() === installer.toLowerCase())));
    if (!running) return true;
    await sleep(500);
  }
  return false;
}

module.exports = { registry, launch, run, waitForExit };
