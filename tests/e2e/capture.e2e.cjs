// Takes real screen captures with the Windows capture methods recorders use, hiding off (control) and on.
// Frames are analysed in memory and never written to disk.
const assert = require('node:assert');
const { execFile, spawnSync } = require('node:child_process');
const { suite } = require('./suite.cjs');
const { sleep } = require('./harness.cjs');

const filters = spawnSync('ffmpeg', ['-hide_banner', '-filters'], { encoding: 'utf8' }).stdout || '';
const METHODS = {
  'DXGI desktop duplication': filters.includes('ddagrab') && (() => ['-f', 'lavfi', '-i', 'ddagrab=output_idx=0:draw_mouse=0,hwdownload,format=bgra']),
  'Windows Graphics Capture (monitor)': filters.includes('gfxcapture') && (() => ['-f', 'lavfi', '-i', 'gfxcapture=monitor_idx=0:capture_cursor=0,hwdownload,format=bgra']),
  'GDI BitBlt': filters && (() => ['-f', 'gdigrab', '-draw_mouse', '0', '-offset_x', '0', '-offset_y', '0', '-video_size', '2560x1440', '-i', 'desktop']),
};

function measure(input, r) {
  return new Promise((resolve, reject) => {
    execFile('ffmpeg', ['-v', 'error', ...input, '-frames:v', '1', '-vf', `crop=${r.width}:${r.height}:${r.x}:${r.y},scale=160:90:flags=neighbor`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
      { encoding: 'buffer', maxBuffer: 1e8, timeout: 15000 }, (err, out) => {
        if (err) return reject(err);
        let magenta = 0, black = 0;
        for (let i = 0; i < out.length; i += 3) {
          if (out[i] > 200 && out[i + 1] < 60 && out[i + 2] > 200) magenta++;
          if (out[i] < 4 && out[i + 1] < 4 && out[i + 2] < 4) black++;
        }
        const n = out.length / 3;
        resolve({ magenta: Math.round(100 * magenta / n), black: Math.round(100 * black / n) });
      });
  });
}

suite([
  ['real captures: visible with hiding off, absent with hiding on', { settings: { hideFromCapture: false, opacity: 1, bounds: { x: 700, y: 300, width: 800, height: 400 } } }, async (t) => {
    await t.page.evaluate(() => { const d = document.createElement('div'); d.style.cssText = 'position:fixed;inset:0;background:#ff00ff;z-index:999999'; document.body.append(d); });
    const s = await t.app.evaluate(({ screen }) => screen.getPrimaryDisplay().scaleFactor);
    const b = await t.win((w) => w.getBounds());
    const r = { x: Math.round(b.x * s) + 24, y: Math.round(b.y * s) + 24, width: Math.round(b.width * s) - 48, height: Math.round(b.height * s) - 48 };
    const results = {};
    for (const hide of [false, true]) {
      const status = await t.page.evaluate((h) => window.overlay.capture.set(h), hide);
      assert.equal(status.state, hide ? 'on' : 'off');
      await sleep(400);
      for (const [name, input] of Object.entries(METHODS)) {
        if (!input) continue;
        (results[name] ??= {})[hide ? 'on' : 'off'] = await measure(input(), r).catch((e) => ({ error: e.message.split('\n')[1] || e.message }));
      }
    }
    for (const [name, v] of Object.entries(results)) t.note(`${name}: hiding off ${JSON.stringify(v.off)}, on ${JSON.stringify(v.on)}`);
    for (const [name, v] of Object.entries(results)) {
      if (v.off.error) continue;
      assert.ok(v.off.magenta > 95, `${name} control capture must show the window`);
      assert.equal(v.on.magenta, 0, `${name} must not show the window`);
    }
    assert.ok(Object.values(results).some((v) => !v.off.error), 'at least one capture method ran');
  }],
], { parallel: 1 });
