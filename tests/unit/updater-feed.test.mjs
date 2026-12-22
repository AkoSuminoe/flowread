import test from 'node:test';
import assert from 'node:assert/strict';
import { createFeed } from '../../main/updater/feed.js';
import { openEnvelope } from '../../main/updater/manifest.js';
import { release, identity } from './helpers/updater.mjs';

test('only an intact envelope signed by the expected key is accepted', () => {
  const { envelope, manifest } = release();
  assert.deepEqual(openEnvelope(envelope, identity), manifest);
  assert.throws(() => openEnvelope(envelope.replace('Changes', 'Other'), identity), { code: 'ERR_SIGNATURE' });
  assert.throws(() => openEnvelope(envelope, { ...identity, keys: requirePublicKeys() }), { code: 'ERR_SIGNATURE' });
});

function requirePublicKeys() {
  return [{ publicKey: 'MCowBQYDK2VwAyEA44J7I9YWsJWGYuu5MYDfHbcJLh9UOQBsmqARkz9pBF4=' }];
}

const config = { url: 'http://127.0.0.1:54321' };
function feed(reply) {
  return createFeed({ identity, config, fetch: async url => new Response(await reply(url)) });
}

test('stable rejects betas, equal versions and downgrades', async () => {
  for (const version of ['3.0.0-beta.1', '2.0.0', '1.9.9']) {
    assert.equal(await feed(() => release(version).envelope).check('stable', '2.0.0'), null);
  }
  assert.throws(() => createFeed({ config: { url: 'http://example.invalid' } }));
  assert.throws(() => createFeed({ config: { url: 'file:///test' } }));
});

test('beta picks highest non-draft and binds manifest to the selected tag', async () => {
  const list = JSON.stringify([
    { tag_name: 'v2.0.0-beta.10' }, { tag_name: 'v2.0.0-beta.9' },
    { tag_name: 'v3.0.0', draft: true }, { tag_name: 'junk' },
  ]);
  const check = version => feed(url => url.includes('/api/') ? list : release(version).envelope).check('beta', '1.0.0');
  const result = await check('2.0.0-beta.10');
  assert.equal(result.base, config.url + '/releases/download/v2.0.0-beta.10/');
  assert.equal(await check('2.0.0-beta.9'), null);
});

test('beta falls back to stable on empty or unavailable API', async () => {
  for (const response of ['[]', '[{"tag_name":"v1.0.0"}]', 'unavailable']) {
    const requests = [];
    const result = await feed(url => {
      requests.push(url);
      if (!url.includes('/api/')) return release().envelope;
      if (response === 'unavailable') throw new Error();
      return response;
    }).check('beta', '1.0.0');
    assert.equal(result.manifest.version, '2.1.0');
    assert.deepEqual(requests, [config.url + '/api/releases?per_page=30', config.url + '/releases/latest/download/update.json']);
  }
});

test('HTML, connection errors and oversized bodies are offline, bad signatures are distinct', async () => {
  for (const reply of [() => '<html>Log in</html>', () => '{}', () => 'x'.repeat(1048577), () => { throw new Error(); }]) {
    await assert.rejects(feed(reply).check('stable', '1.0.0'), { code: 'offline' });
  }
  await assert.rejects(feed(() => release().envelope.replace('Changes', 'X')).check('stable', '1.0.0'), { code: 'ERR_SIGNATURE' });
});
