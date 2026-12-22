import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, statSync, writeSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { writeChecksums } from '../release/manifest.mjs';

process.chdir(fileURLToPath(new URL('../../', import.meta.url)));
const { values } = parseArgs({ options: { 'no-open': { type: 'boolean' }, yes: { type: 'boolean' } } });
mkdirSync('logs', { recursive: true });
const log = resolve('logs/build.log');
const fd = openSync(log, 'w');

function run(command, ...args) {
  const result = spawnSync(command, args, { stdio: ['ignore', fd, fd] });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('Command failed: ' + [command, ...args].join(' '));
}

function npm(...args) {
  run(process.env.ComSpec || 'cmd.exe', '/d', '/c', 'npm.cmd', ...args);
}

try {
  console.log('1/6 Checking dependencies');
  const modules = lstatSync('node_modules', { throwIfNoEntry: false });
  // npm writes this file last, so an interrupted install does not count as complete.
  const complete = statSync('node_modules/.package-lock.json', { throwIfNoEntry: false });
  if (!complete || complete.mtimeMs < statSync('package-lock.json').mtimeMs) {
    if (modules?.isSymbolicLink()) throw new Error('Shared dependencies are out of date. Build in a separate checkout.');
    console.log('    Installing. Close FlowRead first if it runs from this folder.');
    npm('ci');
  }

  console.log('2/6 Checking Electron');
  const exe = 'node_modules/electron/dist/electron.exe';
  if (!existsSync(exe) || !existsSync('node_modules/electron/path.txt')) {
    if (modules?.isSymbolicLink()) throw new Error('The shared Electron installation is incomplete.');
    run(process.execPath, 'node_modules/electron/install.js');
  }
  if (!statSync(exe).size) throw new Error('The Electron executable is empty.');

  console.log('3/6 Checking code');
  npm('run', 'lint');
  console.log('4/6 Running unit tests');
  npm('test');
  console.log('5/6 Building the installer and portable app');
  npm('run', 'dist');
  console.log('6/6 Writing checksums');
  await writeChecksums('dist');
  console.log('Build complete in ' + resolve('dist'));
  if (!values['no-open']) spawnSync('explorer.exe', [resolve('dist')]);
} catch (error) {
  writeSync(fd, '\n' + error.message + '\n');
  console.error(readFileSync(log, 'utf8').trimEnd().split(/\r?\n/).slice(-24).join('\n'));
  console.error('Build log: ' + log);
  process.exitCode = 1;
} finally {
  closeSync(fd);
}
