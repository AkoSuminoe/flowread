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

module.exports = { createCaptureProtection };
