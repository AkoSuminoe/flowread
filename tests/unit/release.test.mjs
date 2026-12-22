import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import keys from '../../main/updater/keys.json' with { type: 'json' };
import { linkDownloads, newestStable, nextVersion, moveUnreleased, releaseNotes } from '../../scripts/release/lib.mjs';
import { names, create, verify } from '../../scripts/release/manifest.mjs';

test('stable and beta choices', () => {
  for (const [choice, expected] of Object.entries({
    patch: '2.1.1', minor: '2.2.0', major: '3.0.0', beta: '2.2.0-beta.1',
  })) assert.equal(nextVersion('2.1.0', choice), expected);
  assert.equal(nextVersion('2.2.0-beta.1', 'minor'), '2.2.0');
  assert.equal(nextVersion('2.2.0-beta.9', 'beta'), '2.2.0-beta.10');
  assert.equal(nextVersion('3.0.0-beta.1', 'major'), '3.0.0');
  assert.throws(() => nextVersion('2.1.0-rc.1', 'minor'));
  assert.throws(() => nextVersion('2.1.0', 'other'));
});

test('move only pending notes and keep a dated first release intact', () => {
  const empty = '# App\n\n## Unreleased\n\n';
  const old = '## 1.0.0 - 2026-01-01\n\nInitial release.\n';
  const date = '2026-12-22', version = '1.1.0-beta.1';
  const notes = '### Reading\n\n- A fix';
  const text = moveUnreleased(empty + notes + '\n\n' + old, version, date);
  assert.equal(text, empty + '## ' + version + ' - ' + date + '\n\n' + notes + '\n\n' + old);
  assert.deepEqual(releaseNotes(text, version), { date, notes });
  assert.equal(moveUnreleased(text, version, '2026-12-23'), text);
  assert.equal(releaseNotes(moveUnreleased(empty, version, date, '- Draft'), version).notes, '- Draft');
  assert.throws(() => moveUnreleased(empty, version, date));
  assert.throws(() => moveUnreleased(old, version, date, 'draft'));
  assert.throws(() => moveUnreleased(empty + notes + '\n' + old, '1.0.0', date));
  assert.throws(() => releaseNotes(text + old, '1.0.0'));
});

test('sign and verify both variants, rejecting unknown keys and changed files', async t => {
  const dist = mkdtempSync('tests/unit/release-');
  const out = join(dist, 'published');
  t.after(() => rmSync(dist, { recursive: true, force: true }));
  for (const name of Object.values(names)) writeFileSync(join(dist, name), name);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  process.env.UPDATE_SIGNING_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' });
  t.after(() => { delete process.env.UPDATE_SIGNING_KEY; });
  await assert.rejects(create(dist, out), { code: 'ERR_SIGNATURE' });
  assert.equal(existsSync(out), false);
  keys.push({ publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') });
  t.after(() => keys.pop());
  await create(dist, out);
  for (const name of [...Object.values(names), 'SHA256SUMS.txt', 'update.json']) {
    const path = join(out, name);
    const original = readFileSync(path);
    writeFileSync(path, 'changed');
    await assert.rejects(verify(out));
    writeFileSync(path, original);
  }
  await verify(out);
});

test('README links follow stable releases only', () => {
  const text = 'https://x/releases/download/v2.1.0/FlowRead-Setup-2.1.0.exe and FlowRead-Portable-<version>.exe, Electron 45.2.3';
  assert.equal(linkDownloads(text, '2.2.0'), 'https://x/releases/download/v2.2.0/FlowRead-Setup-2.2.0.exe and FlowRead-Portable-<version>.exe, Electron 45.2.3');
  assert.equal(linkDownloads(text, '2.2.0-beta.1'), text);
});

test('a stable release must be newer than every stable release before it', () => {
  const published = ['v2.9.0', 'v2.10.0', 'v3.0.0-beta.1', ''];
  assert.equal(newestStable('v2.10.1', published), true);
  assert.equal(newestStable('v2.9.1', published), false);
  assert.equal(newestStable('v2.10.0', published), false);
  assert.equal(newestStable('v2.9.1-beta.1', published), true);
  assert.equal(newestStable('v2.1.0', ['']), true);
});
