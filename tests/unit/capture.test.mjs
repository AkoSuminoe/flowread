import test from 'node:test';
import assert from 'node:assert/strict';
import { createCaptureProtection } from '../../main/capture-protection.js';

function fixture(load, build = 19041, size = 8) {
  const calls = [], events = [];
  const win = {
    isDestroyed: () => false,
    setContentProtection: on => calls.push(on),
    getNativeWindowHandle: () => Buffer.alloc(size, 255),
  };
  const capture = createCaptureProtection(win, event => events.push(event), { platform: 'win32', build, load });
  return { calls, events, capture };
}

test('repairs, verifies, coalesces and restores using the full pointer', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let affinity = 0, reads = 0;
  const { capture, calls, events } = fixture(() => ({
    get(hwnd) {
      assert.equal(hwnd, 0xffffffffffffffffn);
      reads++;
      return { affinity };
    },
    set(_, wanted) { affinity = wanted; },
  }));
  assert.equal(capture.apply(true).state, 'on');
  capture.schedule();
  capture.schedule();
  t.mock.timers.tick(60);
  assert.equal(reads, 3);
  assert.equal(events.length, 1);
  assert.equal(capture.apply(false).affinity, 0);
  assert.deepEqual(calls, [true, false]);
});

test('failed repair retains the Windows error and never claims protection', () => {
  const { capture } = fixture(() => ({
    get: hwnd => ({ affinity: hwnd === 0xffffffff ? 1 : 17 }), set: () => 5,
  }), 22000, 4);
  assert.equal(capture.apply(true).state, 'failed');
  assert.match(capture.get().message, /error 5/);
  assert.equal(fixture(() => { throw Error(); }).capture.apply(true).state, 'unverified');
  assert.equal(fixture(null, 19040).capture.apply(true).state, 'unsupported');
});
