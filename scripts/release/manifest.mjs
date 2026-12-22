import { createHash } from 'node:crypto';
import { copyFileSync, createReadStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import updater from '../../main/updater/manifest.js';
import keys from '../../main/updater/keys.json' with { type: 'json' };
import pkg from '../../package.json' with { type: 'json' };
import { releaseNotes } from './lib.mjs';

export const { version } = pkg;
export const names = { setup: 'FlowRead-Setup-' + version + '.exe', portable: 'FlowRead-Portable-' + version + '.exe' };
export const assets = [...Object.values(names), 'update.json', 'SHA256SUMS.txt'];

export function notes() {
  return releaseNotes(readFileSync(new URL('../../CHANGELOG.md', import.meta.url), 'utf8'), version);
}

async function describe(dir, name) {
  const sha256 = createHash('sha256');
  const sha512 = createHash('sha512');
  let size = 0;
  for await (const chunk of createReadStream(join(dir, name))) {
    size += chunk.length;
    sha256.update(chunk);
    sha512.update(chunk);
  }
  if (!size) throw new Error('Empty file ' + name);
  return { name, size, sha256: sha256.digest('hex'), sha512: sha512.digest('base64') };
}

async function filesIn(dir) {
  return { setup: await describe(dir, names.setup), portable: await describe(dir, names.portable) };
}

function sums(files) {
  return Object.values(files).map(f => f.sha256 + '  ' + f.name + '\n').join('');
}

export async function writeChecksums(dir) {
  writeFileSync(join(dir, 'SHA256SUMS.txt'), sums(await filesIn(dir)));
}

const trust = { keys, app: pkg.name };

export async function verify(dir) {
  const signed = updater.openEnvelope(readFileSync(join(dir, 'update.json'), 'utf8'), trust);
  const { date, notes: body } = notes();
  if (signed.version !== version || signed.date !== date || signed.notes !== body) {
    throw new Error('The release does not match this version and changelog.');
  }
  const files = await filesIn(dir);
  for (const [kind, file] of Object.entries(files)) {
    for (const [key, value] of Object.entries(file)) {
      if (signed.files[kind][key] !== value) throw new Error(file.name + ' has the wrong ' + key);
    }
  }
  if (readFileSync(join(dir, 'SHA256SUMS.txt'), 'utf8') !== sums(files)) throw new Error('Incorrect SHA256SUMS.txt');
  console.log('Verified FlowRead ' + version + ' in ' + dir);
}

export async function create(dist, out, keyFile) {
  const key = keyFile ? readFileSync(keyFile, 'utf8') : process.env.UPDATE_SIGNING_KEY;
  if (!key) throw new Error('Set UPDATE_SIGNING_KEY or pass --key-file.');
  const files = await filesIn(dist);
  const envelope = updater.sealManifest({
    schema: 1, app: pkg.name, version, channel: updater.channelOf(version), ...notes(), files,
  }, key);
  updater.openEnvelope(envelope, trust);
  mkdirSync(out, { recursive: true });
  if (resolve(dist) !== resolve(out)) {
    for (const name of Object.values(names)) copyFileSync(join(dist, name), join(out, name));
  }
  writeFileSync(join(out, 'update.json'), envelope);
  writeFileSync(join(out, 'SHA256SUMS.txt'), sums(files));
  await verify(out);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [action, dir, out, flag, file, ...extra] = process.argv.slice(2);
  try {
    if (action === 'verify' && dir && out === undefined) await verify(dir);
    else if (action === 'create' && dir && out && (!flag || (flag === '--key-file' && file)) && !extra.length) {
      await create(dir, out, file);
    } else throw new Error('Use create <dist> <out> [--key-file file] or verify <dir>.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
