// Launches the real app in an isolated profile with a fake microphone and a scripted speech server.
// Never touches the user's data, microphone, API keys or shortcuts.
const path = require('path');
const fs = require('fs');
const os = require('os');
const { WebSocketServer } = require('ws');
const { _electron } = require('playwright-core');

const ROOT = path.join(__dirname, '..', '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, what, ms = 6000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(40);
  }
}

async function launch({ profile, script, storage = {}, settings, env = {}, args = [], executablePath } = {}) {
  const dir = profile || fs.mkdtempSync(path.join(os.tmpdir(), 'flowread-e2e-'));
  if (settings) fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(settings));
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((r) => wss.once('listening', r));
  let sock = null;
  wss.on('connection', (s) => { sock = s; });

  const exe = executablePath || process.env.FR_EXE; // test a packaged build
  const childEnv = {
    ...process.env, FLOWREAD_USER_DATA: dir, FLOWREAD_NO_DOTENV: '1',
    STT_PROVIDER: 'whisper', STT_WS_URL: `ws://127.0.0.1:${wss.address().port}`,
    DEEPGRAM_API_KEY: '', ANTHROPIC_API_KEY: '', HOTKEY_PREFIX: 'CommandOrControl+Shift+Alt+Super', ...env,
  };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({
    executablePath: exe || require('electron'),
    args: [...(exe ? [] : [ROOT]), '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', ...args],
    env: childEnv, timeout: 30000,
  });
  const page = await app.firstWindow();
  const problems = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  const ready = () => page.waitForFunction(() => document.querySelector('#follow .w, #editor.active'), null, { timeout: 25000 }); // a cold, busy build machine is slow
  if (script !== undefined || Object.keys(storage).length) {
    await ready(); // first run stores the sample script; writing earlier would be overwritten
    await page.evaluate(([s, st]) => {
      if (s !== undefined) localStorage.setItem('script', s);
      for (const [k, v] of Object.entries(st)) localStorage.setItem(k, v);
    }, [script, storage]);
    await page.reload();
    problems.length = 0;
  }
  await ready();

  const t = {
    app, page, dir, problems,
    until,
    win: (fn, arg) => app.evaluate(({ BrowserWindow }, [src, a]) => new Function('w', 'a', `return (${src})(w, a)`)(BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith('/index.html')), a), [fn.toString(), arg]),
    command: (name, arg) => app.evaluate(({ BrowserWindow }, [n, a]) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith('/index.html')).webContents.send('command', n, a), [name, arg]),
    say: async (text, isFinal = false) => {
      await until(() => sock && sock.readyState === 1, 'speech connection');
      // Wait until the renderer has handled this exact event, however busy the machine is.
      const before = await page.evaluate(() => {
        if (!window.speechCount) { window.speechCount = { n: 0 }; window.overlay.stt.onEvent((e) => { if (e.type === 'transcript') window.speechCount.n++; }); }
        return window.speechCount.n;
      });
      sock.send(JSON.stringify({ text, is_final: isFinal }));
      await page.waitForFunction((n) => window.speechCount.n > n, before, { timeout: 4000 });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    },
    connected: () => until(() => sock && sock.readyState === 1, 'speech connection'),
    listening: () => !!sock && sock.readyState === 1,
    dropSpeech: () => { const s = sock; sock = null; s.terminate(); },
    pointer: () => page.evaluate(() => { const e = document.querySelector('#follow .w.cur'); return e ? [...document.querySelectorAll('#follow .w')].indexOf(e) : -1; }),
    word: (i) => page.locator('#follow .w').nth(i),
    // Distance in px between the current word's line centre and the reading line.
    lineError: () => page.evaluate(() => {
      const f = document.getElementById('follow'), e = f.querySelector('.w.cur');
      const r = e.getClientRects()[0], fr = f.getBoundingClientRect();
      const ratio = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--reading-ratio')) || 0.26;
      return Math.round((r.top + r.height / 2) - (fr.top + fr.height * ratio));
    }),
    close: async () => { await app.close().catch(() => {}); wss.close(); for (const c of wss.clients) c.terminate(); },
  };
  return t;
}

module.exports = { launch, until, sleep, ROOT };
