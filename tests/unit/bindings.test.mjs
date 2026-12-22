import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';

const require = createRequire(import.meta.url);
const commands = [], shortcuts = new Map();
const displays = [0, 1].map(id => ({ id, workArea: { x: id * 1000, y: 0, width: id ? 600 : 1000, height: 500 } }));
class Window extends EventEmitter {
  webContents = Object.assign(new EventEmitter(), {
    setWindowOpenHandler() {},
    send: (...args) => commands.push(args),
  });
  isDestroyed() { return false; }
  setBounds(b) { this.bounds = b; this.emit('move'); }
  getBounds() { return this.bounds; }
  setAlwaysOnTop() {}
  setContentProtection() {}
  setVisibleOnAllWorkspaces() {}
  loadFile() {}
}
const electron = {
  app: {},
  BrowserWindow: Window,
  globalShortcut: {
    register(key, fn) { shortcuts.set(key, fn); return true; },
    unregisterAll() { shortcuts.clear(); },
  },
  screen: {
    getAllDisplays: () => displays,
    getPrimaryDisplay: () => displays[0],
    getDisplayMatching: b => displays[Number(b.x >= 1000)],
  },
};
require.cache[require.resolve('electron')] = { loaded: true, exports: electron };
require.cache[require.resolve('uiohook-napi')] = { loaded: true, exports: { uIOhook: null } };
const handlers = new Map();
electron.ipcMain = {
  handle: (name, fn) => handlers.set(name, fn),
  on: (name, fn) => handlers.set(name, fn),
};
require.cache[require.resolve('../../main/assistant')] = { loaded: true, exports: { abortAssistant() {} } };
require('../../main/ipc');
const bindings = require('../../main/bindings');
const win = require('../../main/window');
const { ctx } = require('../../main/context');
delete process.env.HOTKEY_PREFIX;
win.createWindow();

test('new shortcuts, overrides and renderer recovery', () => {
  const defaults = bindings.bindingsInfo().defaults;
  assert.equal(defaults['play-pause'], 'CommandOrControl+Shift+Alt+Enter');
  process.env.HOTKEY_PREFIX = 'Ctrl+Shift';
  bindings.applyBindings();
  shortcuts.get('Ctrl+Shift+.')();
  assert.deepEqual(commands.at(-1), ['command', 'speed', 10]);
  assert.equal(bindings.setBinding('countdown', 'Shift+Ctrl+.').conflictWith, 'speed-up');
  for (const event of ['did-start-loading', 'render-process-gone']) {
    bindings.setCapturing(true);
    assert.equal(shortcuts.size, 0);
    ctx.win.webContents.emit(event);
    assert.ok(shortcuts.has('Ctrl+Shift+Z'));
  }
});

test('temporary bounds never persist across display changes', () => {
  const b = { x: 500, y: 200, width: 400, height: 200 };
  ctx.win.setBounds(b);
  win.expand(2000, 1000);
  win.expand(500, 300);
  win.moveToDisplay(1);
  assert.deepEqual(ctx.settings.bounds, b);
  assert.deepEqual(win.restore(), { x: 1200, y: 200, width: 400, height: 200 });
  assert.equal(ctx.settings.displayId, 1);
});

test('IPC and media permissions require the application frame and reject video', () => {
  const page = require('node:url').pathToFileURL(require('node:path').join(require('../../main/context').ROOT, 'index.html')).href;
  const wc = ctx.win.webContents;
  wc.mainFrame = { url: page };
  const get = handlers.get('window:getBounds');
  assert.throws(() => get({ senderFrame: { url: page } }), /Untrusted/);
  assert.deepEqual(get({ senderFrame: wc.mainFrame }), ctx.win.getBounds());
  let check, request, display;
  electron.session = { defaultSession: {
    setPermissionRequestHandler(fn) { request = fn; },
    setPermissionCheckHandler(fn) { check = fn; },
    setDisplayMediaRequestHandler(fn) { display = fn; },
  } };
  require('../../main/media').setupMediaHandlers();
  assert.equal(check(wc, 'media', 'file://', { mediaType: 'audio' }), true);
  assert.equal(check(wc, 'media', 'file://', { mediaType: 'video' }), false);
  assert.equal(check(wc, 'media', 'https://example.org', { mediaType: 'audio' }), false);
  assert.equal(check(wc, 'notifications', 'file://', {}), false);
  request(wc, 'media', allowed => assert.equal(allowed, false), { mediaTypes: ['audio', 'video'] });
  request(wc, 'display-capture', allowed => assert.equal(allowed, true), { requestingUrl: page });
  display({ frame: { url: page } }, result => assert.deepEqual(result, {}));
  wc.mainFrame.url = 'file:///other.html';
  assert.throws(() => get({ senderFrame: wc.mainFrame }), /Untrusted/);
});

test('hover changes click handling only in ghost mode', () => {
  const calls = [];
  ctx.win.setIgnoreMouseEvents = ignore => calls.push(ignore);
  win.hover(true);
  win.setGhost(true);
  win.hover(true);
  win.hover(false);
  win.setGhost(false);
  win.hover(false);
  assert.deepEqual(calls, [true, false, true, false]);
});
