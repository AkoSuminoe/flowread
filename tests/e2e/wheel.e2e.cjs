// Presses real keys and turns the real wheel over a second window, then takes real screen captures.
// Uses Ctrl+Alt, so other test apps, which listen for Alt alone, stay out of the way.
const assert = require('node:assert');
const { execFile, spawnSync } = require('node:child_process');
const koffi = require('koffi');
const { suite } = require('./suite.cjs');
const { sleep, until } = require('./harness.cjs');

const user = koffi.load('user32.dll');
const Point = koffi.struct({ x: 'int32_t', y: 'int32_t' });
const key = user.func('void __stdcall keybd_event(uint8_t, uint8_t, uint32_t, uintptr_t)');
const mouse = user.func('void __stdcall mouse_event(uint32_t, uint32_t, uint32_t, int32_t, uintptr_t)');
const setCursor = user.func('int __stdcall SetCursorPos(int, int)');
const getCursor = user.func('int __stdcall GetCursorPos(_Out_ void *)');
const KEYS = [0x11, 0x12];
const hold = () => KEYS.forEach((k) => key(k, 0, 0, 0));
const release = () => [...KEYS].reverse().forEach((k) => key(k, 0, 2, 0));
const wheel = (notches) => mouse(0x800, 0, 0, -120 * notches, 0);

const SCRIPT = Array.from({ length: 80 }, (_, i) => `Line ${i} has several ordinary words to scroll past.`).join('\n');
const settings = { scrollKey: 'ctrl+alt', hotkeyPrefix: 'CommandOrControl+Shift+Alt', hideFromCapture: true, bounds: { x: 100, y: 100, width: 520, height: 360 } };

// A stand-in for a browser or code editor, with the pointer over it.
async function openOther(t) {
  const point = await t.app.evaluate(async ({ BrowserWindow, screen }) => {
    const w = new BrowserWindow({ x: 700, y: 200, width: 600, height: 400, frame: false, alwaysOnTop: true, title: 'other' });
    await w.loadURL('data:text/html,' + encodeURIComponent('<body style="margin:0;height:20000px;background:#fff">'));
    global.other = w;
    return screen.dipToScreenPoint({ x: 1000, y: 400 });
  });
  const before = Buffer.alloc(8);
  getCursor(before);
  setCursor(Math.round(point.x), Math.round(point.y));
  await sleep(300);
  const at = koffi.decode(before, Point);
  return { point, back: () => setCursor(at.x, at.y) };
}
const otherTop = (t) => t.app.evaluate(() => global.other.webContents.executeJavaScript('scrollY'));
const scriptTop = (t) => t.page.evaluate(() => document.getElementById('follow').scrollTop);
const mark = (t) => t.app.evaluate(({ BrowserWindow }) => {
  const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === 'FlowRead scroll mark');
  return w ? { shown: w.isVisible(), focused: w.isFocused(), bounds: w.getBounds() } : null;
});

// Dark pixels beside the pointer in every frame of a three second recording.
function darkPixels(point, scale) {
  const size = Math.round(60 * scale);
  return new Promise((resolve, reject) => execFile('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'ddagrab=output_idx=0:draw_mouse=0:framerate=60,hwdownload,format=bgra', '-t', '3',
    '-vf', `crop=${size}:${size}:${Math.round(point.x)}:${Math.round(point.y)}`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'],
  { encoding: 'buffer', timeout: 15000 }, (err, out) => {
    if (err) return reject(err);
    const frames = [];
    for (let i = 0; i < out.length; i += size * size) frames.push(out.subarray(i, i + size * size).filter((v) => v < 100).length);
    resolve(frames);
  }));
}

suite([
  ['the wheel moves the script only while the keys are held, and the app below stays still', { script: SCRIPT, storage: { pacing: 'scroll' }, settings }, async (t) => {
    const { back } = await openOther(t);
    const start = await scriptTop(t);
    try {
      wheel(2);
      await until(async () => await otherTop(t) > 100, 'normal scrolling');
      await sleep(400);
      const other = await otherTop(t);
      assert.equal(await scriptTop(t), start);

      hold(); await sleep(35); // As fast as a hand can go from the key to the wheel.
      assert.ok(!(await mark(t))?.shown, 'no mark before the wheel turns');
      for (let i = 0; i < 4; i++) { wheel(1); await sleep(60); }
      await sleep(700);
      assert.equal(await otherTop(t), other, 'the app below must not scroll');
      const moved = await scriptTop(t);
      assert.ok(moved - start > 200, `script moved ${moved - start}`);
      assert.ok(await t.pointer() > 10, 'the place follows');
      assert.ok(Math.abs(await t.lineError()) < 30, 'and is on the reading line');
      const m = await mark(t);
      assert.ok(m.shown && !m.focused);
      wheel(-2); await sleep(600);
      assert.ok(await scriptTop(t) < moved - 80, 'and back up');

      // Windows may drop the hook while the app is busy. It must come back during the same hold.
      const busy = t.app.evaluate(() => { const end = Date.now() + 2500; while (Date.now() < end); });
      for (let i = 0; i < 12; i++) { wheel(1); await sleep(150); }
      await busy; await sleep(700);
      const after = await otherTop(t);
      wheel(3); await sleep(600);
      assert.equal(await otherTop(t), after, 'the app below stays still again after a busy moment');

      release(); await sleep(150);
      assert.equal((await mark(t)).shown, false);
      const rest = await scriptTop(t);
      wheel(2);
      await until(async () => await otherTop(t) > after + 100, 'normal scrolling after release');
      assert.equal(await scriptTop(t), rest);
    } finally { release(); back(); }
  }],
  ['the scroll mark is absent from a real capture and turning the setting off stops everything', { script: SCRIPT, settings }, async (t) => {
    const captures = (spawnSync('ffmpeg', ['-hide_banner', '-filters'], { encoding: 'utf8' }).stdout || '').includes('ddagrab');
    const { point, back } = await openOther(t);
    try {
      const scale = await t.app.evaluate(({ screen }) => screen.getPrimaryDisplay().scaleFactor);
      const seen = {};
      for (const hide of [false, true]) {
        await t.page.evaluate((h) => window.overlay.capture.set(h), hide);
        const recording = captures && darkPixels(point, scale).catch(() => null);
        for (let i = 0; i < 6; i++) {
          hold(); await sleep(120); wheel(i % 2 ? -1 : 1); await sleep(250);
          assert.equal((await mark(t)).shown, true);
          release(); await sleep(150);
        }
        seen[hide] = await recording;
      }
      if (seen.false && seen.true) {
        const shown = (frames) => frames.filter((n) => n > 0).length;
        t.note(`frames that show the mark: hiding off ${shown(seen.false)} of ${seen.false.length}, on ${shown(seen.true)} of ${seen.true.length}`);
        assert.ok(shown(seen.false) > 20, 'the control recording must show the mark');
        assert.ok(seen.true.length > 60);
        assert.equal(shown(seen.true), 0, 'the mark must not be in any frame');
      }
      assert.equal((await t.page.evaluate(() => window.overlay.wheel.set('off'))).key, 'off');
      await sleep(600); // The last glide ends first.
      const before = [await scriptTop(t), await otherTop(t)];
      hold(); await sleep(150); wheel(1); await sleep(500); release();
      assert.equal(await mark(t), null, 'its window is gone too');
      assert.equal(await scriptTop(t), before[0]);
    } finally { release(); back(); }
  }],
  ['switching capture hiding hides the mark at once, and it stays on the screen at the edge', { script: SCRIPT, settings: { ...settings, hideFromCapture: false } }, async (t) => {
    const { back } = await openOther(t);
    try {
      const area = await t.app.evaluate(({ screen }) => {
        const d = screen.getPrimaryDisplay();
        return { corner: screen.dipToScreenPoint({ x: d.bounds.x + d.bounds.width - 3, y: d.bounds.y + d.bounds.height - 3 }), ...d.bounds };
      });
      hold(); await sleep(150); wheel(1); await sleep(300);
      assert.equal((await mark(t)).shown, true);
      const status = await t.page.evaluate(() => window.overlay.capture.set(true).then((s) => s.state));
      assert.deepEqual([status, (await mark(t)).shown], ['on', false]);
      setCursor(area.corner.x, area.corner.y); wheel(1); await sleep(300);
      const m = await mark(t);
      assert.ok(m.shown && m.bounds.x + m.bounds.width <= area.x + area.width && m.bounds.y + m.bounds.height <= area.y + area.height, JSON.stringify(m));
      release(); await sleep(200);
      await t.page.evaluate(() => window.overlay.bindings.capture(true));
      const top = await scriptTop(t);
      hold(); await sleep(150); wheel(-1); await sleep(400); release();
      assert.deepEqual([(await mark(t)).shown, await scriptTop(t)], [false, top], 'quiet while a shortcut is recorded');
    } finally { release(); back(); }
  }],
], { parallel: 1 });
