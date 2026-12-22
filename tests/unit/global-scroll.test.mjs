import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';

const require = createRequire(import.meta.url);
const down = new Set(), sent = [], pressed = [], hooks = new Set();
let callback, affinity = 0, refuses = false, noHook = false, crashed = false, visible = true, mark, installed = 0;

class Window extends EventEmitter {
  constructor() { super(); mark = this; }
  shown = false;
  isDestroyed() { return false; }
  getNativeWindowHandle() { return Buffer.alloc(8); }
  setContentProtection() {}
  setIgnoreMouseEvents() {}
  setAlwaysOnTop() {}
  setBounds(b) { this.bounds = b; }
  loadURL() { return Promise.resolve(); }
  showInactive() { this.shown = true; }
  moveTop() {}
  hide() { this.shown = false; }
  destroy() { this.shown = false; this.emit('closed'); }
}
const api = {
  GetAsyncKeyState: key => (down.has(key) ? -32768 : 0),
  keybd_event: key => pressed.push(key),
  SetWindowsHookExW: () => { if (noHook) return null; const id = ++installed; hooks.add(id); return id; },
  UnhookWindowsHookEx: id => hooks.delete(id),
  CallNextHookEx: () => 0,
  GetModuleHandleW: () => 1,
  GetWindowDisplayAffinity: (_w, out) => { out[0] = affinity; return 1; },
  SetWindowDisplayAffinity: (_w, value) => { if (!refuses) affinity = value; return refuses ? 0 : 1; },
  GetLastError: () => 5,
};
const koffi = {
  load: () => ({ func: text => api[/(\w+)\(/.exec(text)[1]] }),
  struct() {}, proto() {}, pointer() {},
  register: fn => { callback = fn; return fn; },
  decode: info => info,
};
const electron = {
  app: {}, BrowserWindow: Window,
  screen: { getCursorScreenPoint: () => ({ x: 10, y: 10 }), getDisplayNearestPoint: () => ({ id: 1, bounds: { x: 0, y: 0, width: 800, height: 600 } }) },
};
for (const [name, exports] of Object.entries({ electron, koffi })) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}
const { ctx } = require('../../main/context.js');
ctx.settings = { scrollKey: 'alt', hideFromCapture: true };
ctx.win = Object.assign(new EventEmitter(), {
  isVisible: () => visible, isDestroyed: () => false,
  webContents: { isCrashed: () => crashed, isLoading: () => false, send: (...args) => sent.push(args) },
});
const scroll = require('../../main/global-scroll.js');
const ALT = 0x12;
// True when the app under the pointer does not get this turn.
const wheel = (delta = -120) => callback(0, 0x20a, { data: delta << 16 }) === 1;

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'setImmediate', 'Date'] });
const pass = ms => mock.timers.tick(ms);

test('the hook exists only while the key is held, and a long hold renews it', { skip: process.platform !== 'win32' }, () => {
  scroll.start();
  assert.ok(mark, 'the mark is ready before the first turn');
  assert.equal(hooks.size, 0);
  down.add(ALT); pass(15);
  assert.equal(hooks.size, 1);
  assert.ok(wheel());
  assert.deepEqual(sent.at(-1), ['command', 'wheel', 1]);
  assert.deepEqual(pressed, [], 'nothing slow while the mouse waits');
  pass(1);
  assert.deepEqual(pressed, [0xe8, 0xe8]);
  const first = [...hooks][0];
  pass(600);
  assert.equal(hooks.size, 1);
  assert.notEqual([...hooks][0], first);
  noHook = true; pass(600);
  assert.equal(hooks.size, 1, 'a hook that works stays until there is a new one');
  noHook = false;
  down.clear();
  assert.equal(wheel(), false, 'normal at once, before the next check');
  pass(15);
  assert.deepEqual([hooks.size, mark.shown], [0, false]);
});

test('nothing is taken from other apps while FlowRead cannot scroll', { skip: process.platform !== 'win32' }, () => {
  down.add(ALT); pass(15);
  assert.ok(wheel());
  for (const [off, on] of [
    [() => { visible = false; }, () => { visible = true; }],
    [() => { ctx.capturing = true; }, () => { ctx.capturing = false; }],
    [() => { crashed = true; }, () => { crashed = false; }],
  ]) {
    off();
    assert.equal(wheel(), false);
    pass(15);
    assert.equal(hooks.size, 0);
    on(); pass(15);
    assert.ok(wheel());
  }
  down.clear(); pass(15);
});

test('the mark is shown only while Windows confirms that recordings leave it out', { skip: process.platform !== 'win32' }, () => {
  down.add(ALT); pass(15);
  wheel(); pass(1);
  assert.deepEqual([mark.shown, affinity], [true, 0x11]);
  affinity = 0; pass(50);
  assert.deepEqual([mark.shown, affinity], [true, 0x11], 'a setting that Windows dropped is put back');
  scroll.hideMark();
  wheel(); pass(1);
  affinity = 0; refuses = true; pass(50);
  assert.equal(mark.shown, false, 'or the mark goes');
  wheel(); pass(1);
  assert.equal(mark.shown, false, 'and stays away');
  refuses = false;
  down.clear(); pass(15);
  ctx.settings.scrollKey = 'off';
  scroll.start();
  assert.equal(ctx.win.listenerCount('closed'), 0);
  down.add(ALT); pass(100);
  assert.equal(hooks.size, 0);
  scroll.stop();
});
