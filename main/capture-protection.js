function windowsApi() {
  const koffi = require('koffi');
  const user = koffi.load('user32.dll');
  const get = user.func('int __stdcall GetWindowDisplayAffinity(uintptr_t, _Out_ uint32_t *)');
  const set = user.func('int __stdcall SetWindowDisplayAffinity(uintptr_t, uint32_t)');
  const lastError = koffi.load('kernel32.dll').func('uint32_t __stdcall GetLastError()');
  return {
    get(hwnd) {
      const out = [0];
      return get(hwnd, out) ? { affinity: out[0] } : { error: lastError() };
    },
    set(hwnd, value) {
      const ok = set(hwnd, value);
      const error = lastError();
      return ok ? undefined : error;
    },
  };
}

// The file picker is a separate window that Electron cannot protect. While it is open, look for
// this process's own dialog windows and exclude them too. Returns a function that stops looking.
function protectDialogs(enabled) {
  if (process.platform !== 'win32') return () => {};
  let timer;
  try {
    const koffi = require('koffi');
    const user = koffi.load('user32.dll');
    const next = user.func('uintptr_t __stdcall FindWindowExW(uintptr_t, uintptr_t, str16, str16)');
    const owner = user.func('uint32_t __stdcall GetWindowThreadProcessId(uintptr_t, _Out_ uint32_t *)');
    const api = windowsApi();
    const done = new Set();
    timer = setInterval(() => {
      if (!enabled()) return;
      for (let hwnd = next(0, 0, '#32770', null); Number(hwnd); hwnd = next(0, hwnd, '#32770', null)) {
        const pid = [0];
        owner(hwnd, pid);
        if (pid[0] !== process.pid || done.has(hwnd)) continue;
        api.set(hwnd, 0x11);
        if (api.get(hwnd).affinity === 0x11) done.add(hwnd);
      }
    }, 15);
  } catch { /* the main window's own status still reports whether protection works */ }
  return () => clearInterval(timer);
}

function createCaptureProtection(win, push, {
  platform = process.platform, build = Number(require('os').release().split('.')[2]), load = windowsApi,
} = {}) {
  const supported = platform === 'win32' && build >= 19041;
  let api, status, timer, enabled;
  function verify() {
    clearTimeout(timer);
    if (win.isDestroyed()) return status;
    const wanted = enabled ? 0x11 : 0;
    function report(state, message, affinity = null) {
      const next = { supported, enabled, state, affinity, message };
      if (JSON.stringify(next) !== JSON.stringify(status)) {
        status = next;
        push(next);
      }
      return status;
    }
    if (!supported) return report('unsupported', 'Capture exclusion requires Windows 10 build 19041 or later.');
    try {
      api ??= load();
      const handle = win.getNativeWindowHandle();
      const hwnd = handle.length === 8 ? handle.readBigUInt64LE() : handle.readUInt32LE();
      let result = api.get(hwnd);
      let error;
      if (result.affinity !== wanted) {
        error = api.set(hwnd, wanted);
        result = api.get(hwnd);
      }
      if (result.affinity === wanted) {
        return enabled
          ? report('on', 'Windows confirms this window is excluded from capture.', wanted)
          : report('off', 'Windows confirms this window can appear in recordings.', wanted);
      }
      const code = error ?? result.error;
      const suffix = code == null ? '' : ' (error ' + code + ')';
      return report('failed', enabled
        ? 'Windows could not hide this window' + suffix + '. It may appear in recordings.'
        : 'Windows could not restore capture' + suffix + '.', result.affinity);
    } catch {
      return report('unverified', 'Capture protection could not be verified. This window may appear in recordings.');
    }
  }
  function apply(on) {
    enabled = !!on;
    try { win.setContentProtection(enabled); } catch { /* Try the Windows API directly. */ }
    return verify();
  }
  function schedule() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(verify, 50);
  }
  return { apply, schedule, get: () => status, dispose: () => clearTimeout(timer) };
}

module.exports = { createCaptureProtection, protectDialogs };
