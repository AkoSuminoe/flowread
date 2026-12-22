import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const dir = fs.mkdtempSync(path.resolve('tests/unit/fixture-'));
test.after(() => {
  for (const file of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, file));
  fs.rmdirSync(dir);
});
const electron = { app: { getPath: () => dir } };
require.cache[require.resolve('electron')] = { exports: electron };

electron.safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: value => Buffer.from([...value].reverse().join('')),
  decryptString: bytes => [...bytes.toString()].reverse().join(''),
};
const keys = require('../../main/keys');

test('stored credentials override the environment immediately and stay out of responses', () => {
  process.env.DEEPGRAM_API_KEY = 'fallback';
  delete process.env.ANTHROPIC_API_KEY;
  assert.equal(keys.status().deepgram, 'env');
  const result = keys.set('deepgram', 'example');
  assert.deepEqual(result, { ok: true, deepgram: 'settings', anthropic: 'none', encryptionAvailable: true });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'keys.json'))), { deepgram: Buffer.from('elpmaxe').toString('base64') });
  keys.withKey('deepgram', key => assert.equal(key, 'example'));
  keys.set('anthropic', 'other');
  assert.equal(keys.set('deepgram', '').deepgram, 'env');
  keys.withKey('deepgram', key => assert.equal(key, 'fallback'));
  assert.equal(keys.status().anthropic, 'settings');
  assert.equal(keys.set('constructor', 'test').ok, false);
  electron.safeStorage.isEncryptionAvailable = () => false;
  assert.equal(keys.set('deepgram', 'unsafe').ok, false);
  assert.ok(!fs.readFileSync(path.join(dir, 'keys.json'), 'utf8').includes('unsafe'));
});

test('cancelling the assistant invalidates pending deltas and suppressed failures', async () => {
  const { ctx } = require('../../main/context');
  const events = [];
  ctx.win = { isDestroyed: () => false, webContents: { send: (_, ev) => events.push(ev) } };
  const pending = Promise.withResolvers();
  let delta, aborted = false;
  const stream = {
    on(_, fn) { delta = fn; },
    finalMessage() { return pending.promise; },
    abort() { aborted = true; pending.reject(new Error('Cancelled')); },
  };
  class FakeClient {
    messages = { stream: () => stream };
  }
  require.cache[require.resolve('@anthropic-ai/sdk')] = { loaded: true, exports: FakeClient };
  process.env.ANTHROPIC_API_KEY = 'test';
  const { ask, abortAssistant } = require('../../main/assistant');
  const running = ask(['What time is it?']);
  abortAssistant();
  delta('Late text');
  await running;
  assert.equal(aborted, true);
  assert.deepEqual(events.map(e => e.type), ['start']);
});
