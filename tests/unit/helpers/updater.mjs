import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import manifestApi from '../../../main/updater/manifest.js';

const pair = crypto.generateKeyPairSync('ed25519');
export const identity = {
  app: 'flowread',
  keys: [{ publicKey: pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64') }],
};
export const bytes = Buffer.from('example installer');
export function release(version = '2.1.0') {
  const info = {
    size: bytes.length,
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    sha512: crypto.createHash('sha512').update(bytes).digest('base64'),
  };
  const manifest = {
    schema: 1, app: 'flowread', version, date: '2026-01-01', notes: 'Changes',
    channel: manifestApi.channelOf(version),
    files: { setup: { ...info, name: 'setup.exe' }, portable: { ...info, name: 'portable.exe' } },
  };
  const envelope = manifestApi.sealManifest(manifest, pair.privateKey.export({ format: 'pem', type: 'pkcs8' }));
  return { manifest, envelope, base: 'https://example.invalid/' };
}

export function fixture(t) {
  const root = path.resolve('tests/unit');
  const dir = fs.mkdtempSync(path.join(root, 'fixture-'));
  t.after(() => {
    if (path.dirname(dir) === root) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  return dir;
}
