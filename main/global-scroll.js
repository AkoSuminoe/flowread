// Hold a modifier key and turn the wheel: the script moves and the app under the pointer does not.
// The mouse hook exists only while the keys are held, so it costs nothing the rest of the time.
const { BrowserWindow, screen } = require('electron');
const { ctx, send } = require('./context');
const { SCROLL_KEYS, saveSettings } = require('./settings-store');
const { createCaptureProtection } = require('./capture-protection');

const KEYS = { shift: 0x10, ctrl: 0x11, alt: 0x12, win: 0x5b, rightWin: 0x5c };
const WM_MOUSEWHEEL = 0x20a, UNASSIGNED_KEY = 0xe8, SIZE = 26;

let api, hook, poll, mover, marker, protection, scrolled = false, problem = null;

function load() {
  const koffi = require('koffi');
  const user = koffi.load('user32.dll');
  const Info = koffi.struct({ x: 'int32_t', y: 'int32_t', data: 'int32_t', flags: 'uint32_t', time: 'uint32_t', extra: 'uintptr_t' });
  const Proc = koffi.proto('intptr_t __stdcall FlowReadWheel(int, uintptr_t, void *)');
  const next = user.func('intptr_t __stdcall CallNextHookEx(void *, int, uintptr_t, void *)');
  const install = user.func('void * __stdcall SetWindowsHookExW(int, FlowReadWheel *, void *, uint32_t)');
  const instance = koffi.load('kernel32.dll').func('void * __stdcall GetModuleHandleW(str16)')(null);
  const callback = koffi.register((code, message, info) => {
    try {
      if (code >= 0 && message === WM_MOUSEWHEEL && held()) {
        turn(koffi.decode(info, Info).data >> 16);
        return 1; // The app under the pointer never sees it.
      }
    } catch { /* Never hold back the mouse because of an error here. */ }
    return next(null, code, message, info);
  }, koffi.pointer(Proc));
  return {
    down: user.func('int16_t __stdcall GetAsyncKeyState(int)'),
    press: user.func('void __stdcall keybd_event(uint8_t, uint8_t, uint32_t, uintptr_t)'),
    hook: () => install(14, callback, instance, 0),
    unhook: user.func('int __stdcall UnhookWindowsHookEx(void *)'),
  };
}

function held() {
  const wanted = ctx.settings.scrollKey.split('+');
  const down = name => api.down(KEYS[name]) < 0;
  return ['shift', 'ctrl', 'alt'].every(name => down(name) === wanted.includes(name)) && !down('win') && !down('rightWin');
}

function turn(delta) {
  if (!scrolled) {
    scrolled = true;
    // Releasing Alt on its own opens the menu bar of many apps. A key that does nothing prevents that.
    api.press(UNASSIGNED_KEY, 0, 0, 0);
    api.press(UNASSIGNED_KEY, 0, 2, 0);
    setImmediate(showMark);
  }
  send('command', 'wheel', -delta / 120);
}

// Recorders draw the real pointer, so it stays as it is. This mark beside it is hidden from them.
function createMarker() {
  marker = new BrowserWindow({
    width: SIZE, height: SIZE, frame: false, transparent: true, resizable: false, focusable: false, skipTaskbar: true,
    hasShadow: false, show: false, title: 'FlowRead scroll mark', webPreferences: { sandbox: true, javascript: false },
  });
  marker.setIgnoreMouseEvents(true);
  marker.setAlwaysOnTop(true, 'screen-saver');
  protection = createCaptureProtection(marker, ({ enabled, state }) => { if (enabled && state !== 'on') hideMark(); });
  marker.on('show', protection.schedule); // Windows can drop the setting a moment later; check again.
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 26 26"><circle cx="13" cy="13" r="12" fill="#111215" stroke="#4FA8A8" stroke-width="1.5"/>'
    + '<path d="M9 11l4-4 4 4M9 15l4 4 4-4" fill="none" stroke="#F3F5F7" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  marker.loadURL('data:text/html,' + encodeURIComponent('<style>body{margin:0;overflow:hidden}svg{display:block}</style>' + svg)).catch(() => {});
  const mark = marker;
  const { dispose } = protection;
  mark.once('closed', () => { clearInterval(mover); dispose(); marker = null; });
  ctx.win.once('closed', () => { if (!mark.isDestroyed()) mark.destroy(); });
}

function hideMark() {
  scrolled = false;
  clearInterval(mover);
  marker?.hide();
}

function showMark() {
  if (!hook || !scrolled || !marker || !held()) return;
  const hide = ctx.settings.hideFromCapture;
  let last = {}, display;
  function follow() {
    if (!marker) return;
    const { x, y } = screen.getCursorScreenPoint();
    if (x === last.x && y === last.y) return;
    last = { x, y };
    const { id, bounds: b } = screen.getDisplayNearestPoint(last);
    const place = {
      x: x + 14 + SIZE > b.x + b.width ? x - 14 - SIZE : x + 14,
      y: y + 14 + SIZE > b.y + b.height ? y - 14 - SIZE : y + 14, width: SIZE, height: SIZE,
    };
    marker.setBounds(place);
    if (id !== display) marker.setBounds(place); // Another scale can mis-size it on the first call.
    display = id;
  }
  follow();
  if (hide && protection.apply(true).state !== 'on') return; // Rather no mark than one in a recording.
  if (!hide) protection.apply(false);
  marker.showInactive();
  if (hide && protection.apply(true).state !== 'on') return hideMark();
  clearInterval(mover);
  mover = setInterval(follow, 16);
}

function release() {
  if (hook) api.unhook(hook);
  hook = null;
  hideMark();
}

function watch() {
  const active = held() && !ctx.capturing && ctx.win?.isVisible();
  if (active && !hook) {
    if (!marker) createMarker(); // Slow, so before the hook: the mouse waits while the hook's thread works.
    hook = api.hook();
    problem = hook ? null : 'Windows did not allow FlowRead to use the wheel.';
  } else if (!active && hook) release();
}

function start() {
  stop();
  problem = null;
  if (process.platform !== 'win32' || ctx.settings.scrollKey === 'off') return;
  try {
    api ||= load();
    poll = setInterval(watch, 25);
  } catch { problem = 'Scrolling from other apps is not available.'; }
}

function stop() {
  clearInterval(poll);
  release();
}

const get = () => ({ key: ctx.settings.scrollKey, problem });
function set(key) {
  if (SCROLL_KEYS.includes(key)) {
    ctx.settings.scrollKey = key;
    saveSettings();
    start();
  }
  return get();
}

module.exports = { start, stop, get, set, hideMark };
