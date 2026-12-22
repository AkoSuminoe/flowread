// Builds real installers of separate test apps ("FlowRead Test …") with its own identity, folders, feed and key.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { sealManifest, channelOf } = require('../../main/updater/manifest.js');

export const GROUPS = ['update', 'rollback', 'repair', 'portable'];
// Every group has its own identity, so groups can run side by side.
const index = Math.max(0, GROUPS.indexOf(process.argv[2]));
export const APP = { name: `flowread-test-${GROUPS[index]}`, product: `FlowRead Test ${GROUPS[index]}`, guid: `5d0c7f7e-3c0e-5f55-9f0a-7e57f10a7e5${index}`, port: 47615 + index };
const SOURCES = ['main.js', 'preload.js', 'index.html', 'package.json', 'package-lock.json', 'CHANGELOG.md', 'main', 'renderer', 'styles', 'stt', 'scripts/sample.txt', 'build'];

export function testKey(dir) {
  const file = path.join(dir, 'key.pem');
  if (!existsSync(file)) writeFileSync(file, crypto.generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }));
  return readFileSync(file, 'utf8');
}
const publicOf = (pem) => crypto.createPublicKey(pem).export({ type: 'spki', format: 'der' }).toString('base64');

// change(stageDir) can damage a build on purpose.
export async function buildApp(dir, version, { targets = ['nsis'], change } = {}) {
  const stage = path.join(dir, `stage-${version}`), out = path.join(dir, `out-${version}`);
  const link = path.join(stage, 'node_modules');
  if (existsSync(link)) unlinkSync(link); // a link: never delete through it
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });
  for (const s of SOURCES) cpSync(path.join(ROOT, s), path.join(stage, s), { recursive: true });
  const pkg = JSON.parse(readFileSync(path.join(stage, 'package.json'), 'utf8'));
  Object.assign(pkg, { name: APP.name, productName: APP.product, version });
  pkg.flowread = { ...pkg.flowread, guid: APP.guid, dataFolder: APP.name, feed: { url: `http://127.0.0.1:${APP.port}` } };
  Object.assign(pkg.build, { appId: `com.flowread.test.${GROUPS[index]}`, productName: APP.product, compression: 'store' });
  pkg.build.nsis.guid = APP.guid;
  pkg.build.win.target = targets.map((target) => ({ target, arch: ['x64'] }));
  writeFileSync(path.join(stage, 'package.json'), JSON.stringify(pkg, null, 2));
  writeFileSync(path.join(stage, 'main/updater/keys.json'), JSON.stringify([{ id: 'test', publicKey: publicOf(testKey(dir)) }]));
  writeFileSync(path.join(stage, 'CHANGELOG.md'), `# Changelog\n\n## ${version}\n\n- Notes for ${version}\n`);
  const yml = path.join(stage, 'build', 'app-update.yml');
  if (existsSync(yml)) writeFileSync(yml, readFileSync(yml, 'utf8').replaceAll('flowread-updater', `${APP.name}-updater`));
  // The uninstaller can delete the data folder: it must never be the real one.
  const nsh = path.join(stage, 'build', 'installer.nsh'), script = readFileSync(nsh, 'utf8');
  if (!script.includes('presenter-notes-overlay')) throw new Error('installer.nsh no longer names the data folder');
  writeFileSync(nsh, script.replaceAll('presenter-notes-overlay', APP.name));
  change?.(stage);
  symlinkSync(path.join(ROOT, 'node_modules'), link, 'junction');
  await new Promise((resolve, reject) => execFile(process.execPath, [path.join(ROOT, 'node_modules/electron-builder/cli.js'), '--win', '--projectDir', stage, `-c.directories.output=${out}`, '--publish', 'never'],
    { maxBuffer: 1e8, env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' } }, (err, stdout, stderr) => (err ? reject(new Error(`build ${version} failed\n${(stdout + stderr).slice(-3000)}`)) : resolve())));
  unlinkSync(link);
  return { version, dir: out, setup: path.join(out, `FlowRead-Setup-${version}.exe`), portable: path.join(out, `FlowRead-Portable-${version}.exe`) };
}

const describe = (file, name) => {
  const data = readFileSync(file);
  return { name, size: data.length, sha256: crypto.createHash('sha256').update(data).digest('hex'), sha512: crypto.createHash('sha512').update(data).digest('base64') };
};

// A release as the server offers it. `as` publishes the files of one build under another version.
export function release(build, pem, { as = build.version, corrupt = false } = {}) {
  const setupName = `FlowRead-Setup-${as}.exe`, portableName = `FlowRead-Portable-${as}.exe`;
  // A group builds only the kind it needs; the other entry points to the same file.
  const [setupFile, portableFile] = [[build.setup, build.portable], [build.portable, build.setup]].map((pair) => pair.find((f) => existsSync(f)));
  const setup = describe(setupFile, setupName);
  const manifest = { schema: 1, app: APP.name, version: as, channel: channelOf(as), date: new Date().toISOString(), notes: `- Notes for ${as}`, files: { setup, portable: describe(portableFile, portableName) } };
  return { version: as, corrupt, envelope: sealManifest(manifest, pem), files: { [setupName]: setupFile, [portableName]: portableFile } };
}
