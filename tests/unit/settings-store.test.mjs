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

const { loadSettings, saveSettings, flushSettings } = require('../../main/settings-store');
const { ctx } = require('../../main/context');
const file = path.join(dir, 'settings.json');
const backup = path.join(dir, 'settings.v1.json');

test('migrates v1 once and flushes pending changes', () => {
  loadSettings();
  assert.equal(ctx.settings.hotkeyPrefix, 'CommandOrControl+Shift+Alt');
  assert.equal(ctx.settings.hideFromCapture, true);
  assert.equal(ctx.settings.scrollKey, 'alt');
  const v1 = { opacity: 0.4, displayId: 3, bindings: { ask: null, reset: 'Alt+F' } };
  fs.writeFileSync(file, JSON.stringify(v1));
  loadSettings();
  assert.equal(ctx.settings.opacity, 0.4);
  assert.deepEqual(ctx.settings.bindings, v1.bindings);
  assert.equal(ctx.settings.hotkeyPrefix, 'CommandOrControl+Alt');
  ctx.settings.hideFromCapture = false;
  saveSettings();
  flushSettings();
  loadSettings();
  assert.equal(ctx.settings.hideFromCapture, false);
  assert.deepEqual(JSON.parse(fs.readFileSync(backup)), v1);
  assert.ok(!fs.existsSync(file + '.tmp'));
});

test('invalid fields and corrupt files are handled separately', () => {
  fs.writeFileSync(file, JSON.stringify({ opacity: 4, bounds: {}, bindings: { ask: 2 }, displayId: 'x' }));
  loadSettings();
  assert.equal(ctx.settings.opacity, 1);
  assert.equal(ctx.settings.bounds, null);
  assert.equal(ctx.settings.displayId, null);
  assert.deepEqual(ctx.settings.bindings, {});
  fs.writeFileSync(file, '{broken');
  loadSettings();
  flushSettings();
  const corrupt = fs.readdirSync(dir).find(name => name.includes('.corrupt-'));
  assert.equal(fs.readFileSync(path.join(dir, corrupt), 'utf8'), '{broken');
});
