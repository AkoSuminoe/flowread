import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';

const { ROOT, isPage } = createRequire(import.meta.url)('../../main/context.js');
const url = `file:///${path.join(ROOT, 'index.html').replaceAll('\\', '/').replaceAll(' ', '%20')}`;

test('the page is recognised however its address is written', () => {
  assert.ok(isPage(url));
  assert.ok(isPage(url.replace('index', '%69ndex')), 'escaped the way Node escapes ~ in short folder names');
  for (const other of [url.replace('index', 'other'), 'https://example.com/index.html', 'file:///', '', undefined]) assert.equal(isPage(other), false, String(other));
});

test('the changelog in the app starts with the newest release', () => {
  const { createState } = createRequire(import.meta.url)('../../main/updater/state.js');
  assert.match(createState(ROOT, '0.0.0').changelog(), /^## \d/);
});
