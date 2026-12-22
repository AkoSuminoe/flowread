const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const koffi = require('koffi');
const { suite } = require('./suite.cjs');
const { sleep, launch } = require('./harness.cjs');

// Reads the native value from outside the app, independent of the app's own check.
const user32 = koffi.load('user32.dll');
const getAffinity = user32.func('int __stdcall GetWindowDisplayAffinity(intptr_t hwnd, _Out_ uint32_t *affinity)');
async function affinity(t) {
  const hex = await t.win((w) => w.getNativeWindowHandle().toString('hex'));
  const out = [0];
  assert.ok(getAffinity(Buffer.from(hex, 'hex').readBigInt64LE(), out), 'GetWindowDisplayAffinity succeeded');
  return out[0];
}
const saved = (t) => JSON.parse(fs.readFileSync(path.join(t.dir, 'settings.json'), 'utf8'));

const native = {
  next: user32.func('uintptr_t __stdcall FindWindowExW(uintptr_t, uintptr_t, str16, str16)'),
  owner: user32.func('uint32_t __stdcall GetWindowThreadProcessId(uintptr_t, _Out_ uint32_t *)'),
  visible: user32.func('int __stdcall IsWindowVisible(uintptr_t)'),
  affinity: user32.func('int __stdcall GetWindowDisplayAffinity(uintptr_t, _Out_ uint32_t *)'),
  post: user32.func('int __stdcall PostMessageW(uintptr_t, uint32_t, uintptr_t, intptr_t)'),
};
function dialogOf(pid) {
  for (let h = native.next(0, 0, '#32770', null); Number(h); h = native.next(0, h, '#32770', null)) {
    const p = [0];
    native.owner(h, p);
    if (p[0] === pid && native.visible(h)) return h;
  }
  return 0;
}

suite([
  ['hidden from capture by default and stays hidden through window changes', {}, async (t) => {
    assert.equal(await affinity(t), 0x11);
    assert.equal((await t.page.evaluate(() => window.overlay.capture.get())).state, 'on');
    await t.win((w) => { w.hide(); w.showInactive(); }); await sleep(200);
    assert.equal(await affinity(t), 0x11, 'after hide/show');
    await t.page.evaluate(() => window.overlay.ghost.set(true)); await sleep(200);
    assert.equal(await affinity(t), 0x11, 'click-through on');
    assert.equal(await t.win((w) => w.isAlwaysOnTop()), true);
    await t.page.evaluate(() => window.overlay.ghost.set(false));
    await t.page.evaluate(() => window.overlay.setOpacity(0.4)); await sleep(200);
    assert.equal(await affinity(t), 0x11, 'after opacity change');
    assert.equal(await t.win((w) => w.getOpacity()), 1, 'text is not faded by the window');
    await t.win((w) => w.setBounds({ x: 100, y: 100, width: 500, height: 300 })); await sleep(200);
    assert.equal(await affinity(t), 0x11, 'after move and resize');
  }],
  ['capture toggle restores WDA_NONE and is remembered', {}, async (t) => {
    const off = await t.page.evaluate(() => window.overlay.capture.set(false));
    assert.equal(off.state, 'off');
    assert.equal(await affinity(t), 0);
    await t.until(() => { try { return saved(t).hideFromCapture === false; } catch { return false; } }, 'saved preference', 2000);
    await t.close();
    const again = await launch({ profile: t.dir });
    try {
      assert.equal(await affinity(again), 0, 'still off after restart');
      assert.equal((await again.page.evaluate(() => window.overlay.capture.set(true))).state, 'on');
      assert.equal(await affinity(again), 0x11);
    } finally { await again.close(); }
  }],
  ['v1 settings and script carry over', {
    settings: { displayId: null, bounds: { x: 120, y: 80, width: 640, height: 360 }, opacity: 0.7, bindings: { reset: 'Ctrl+Alt+F9' } },
    script: '# One\nHello there my friend.\n\n# Two\nSecond part starts here now.',
    storage: { fontSize: '31', lineHeight: '1.5', col: '40', readStyle: 'faint', focusPos: 'center', profile: 'stand', profiles: JSON.stringify({ stand: { fontSize: 31, lineHeight: 1.5, col: 40, focusPos: 'center' } }) },
  }, async (t) => {
    const b = await t.win((w) => w.getBounds());
    assert.deepEqual([b.x, b.y, b.width, b.height], [120, 80, 640, 360]);
    assert.equal(await t.page.evaluate(() => getComputedStyle(document.querySelector('#follow .w')).fontSize), '31px');
    const info = await t.page.evaluate(() => window.overlay.bindings.get());
    assert.equal(info.values.reset, 'Ctrl+Alt+F9');
    assert.equal(await t.page.evaluate(() => document.querySelectorAll('#follow .w').length), 9);
    await t.command('goto-slide', 2); await sleep(80);
    assert.equal(await t.pointer(), 4);
    assert.ok(fs.existsSync(path.join(t.dir, 'settings.v1.json')), 'v1 settings backed up');
  }],
  ['settings enlarge a small window, then restore it without saving the temporary size', { settings: { bounds: { x: 200, y: 100, width: 300, height: 160 } } }, async (t) => {
    const before = await t.win((w) => w.getBounds());
    await t.command('settings'); await sleep(400);
    const open = await t.win((w) => w.getBounds());
    assert.ok(open.width >= 720 && open.height >= 560, JSON.stringify(open));
    assert.equal(await affinity(t), 0x11);
    await sleep(800);
    assert.equal(saved(t).bounds?.width ?? 300, 300, 'temporary size not saved');
    await t.command('settings'); await sleep(400);
    assert.deepEqual(await t.win((w) => w.getBounds()), before);
  }],
  ['quitting right after a change keeps it', {}, async (t) => {
    await t.page.evaluate(() => window.overlay.setOpacity(0.55));
    await sleep(30);
    await t.app.evaluate(({ app }) => app.quit()).catch(() => {});
    await t.until(() => { try { return Math.abs(saved(t).opacity - 0.55) < 0.001; } catch { return false; } }, 'opacity on disk', 4000);
  }],
  ['the file picker is hidden from capture too, and visible when hiding is off', {}, async (t) => {
    const pid = await t.app.evaluate(() => process.pid);
    for (const [on, wanted] of [[true, 0x11], [false, 0]]) {
      await t.page.evaluate((v) => window.overlay.capture.set(v), on);
      t.page.evaluate(() => { window.overlay.script.openFile(); });
      const hwnd = await t.until(() => dialogOf(pid), 'file picker', 8000);
      await sleep(300);
      const out = [0];
      native.affinity(hwnd, out);
      native.post(hwnd, 0x10, 0, 0); // WM_CLOSE
      await t.until(() => !dialogOf(pid), 'file picker to close', 4000);
      assert.equal(out[0], wanted, `hiding ${on}: picker affinity ${out[0]}, expected ${wanted}`);
    }
  }],
  ['the second monitor is remembered', {}, async (t) => {
    const list = await t.page.evaluate(() => window.overlay.displays.list());
    if (list.length < 2) { t.note('one monitor, skipped'); return; }
    const other = list.find((d) => !d.current);
    await t.page.evaluate((id) => window.overlay.displays.moveTo(id), other.id); await sleep(800);
    assert.equal((await t.page.evaluate(() => window.overlay.displays.list())).find((d) => d.current).id, other.id);
    assert.equal(await affinity(t), 0x11);
    await t.close();
    const again = await launch({ profile: t.dir });
    try { assert.equal((await again.page.evaluate(() => window.overlay.displays.list())).find((d) => d.current).id, other.id); } finally { await again.close(); }
  }],
]);
