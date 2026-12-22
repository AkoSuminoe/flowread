const assert = require('node:assert');
const { suite } = require('./suite.cjs');
const { sleep } = require('./harness.cjs');

const SCRIPT = '# Intro\nHello and welcome to this **important** talk about focus. We begin now with a second sentence.\n\n# Next\nAnother slide begins here with more words to read aloud today.';

const DEFAULT_PREFS = {
  check: true,
  download: true,
  installOnQuit: true,
  notify: true,
  channel: 'stable',
};

const baseStatus = (over = {}) => ({
  supported: true,
  portable: false,
  canInstall: true,
  state: 'idle',
  currentVersion: '2.1.0',
  latestVersion: null,
  date: null,
  size: null,
  notes: null,
  progress: null,
  lastCheck: null,
  error: null,
  result: null,
  prefs: { ...DEFAULT_PREFS, ...(over.prefs || {}) },
  dataFallback: false,
  ...over,
  ...(over.prefs ? { prefs: { ...DEFAULT_PREFS, ...over.prefs } } : {}),
});

const overflow = (t) => t.page.evaluate(() => {
  const wide = [...document.querySelectorAll('body *')].filter((e) => {
    const r = e.getBoundingClientRect();
    if (!r.width || !r.height || getComputedStyle(e).visibility === 'hidden') return false;
    for (let p = e.parentElement; p; p = p.parentElement) {
      if (/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowX) && p !== document.body && p.id !== 'panel') {
        return p.scrollWidth > p.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(p).overflowX);
      }
    }
    return r.right > innerWidth + 1 || r.left < -1;
  });
  return [...new Set(wide.map((e) => e.id || e.className || e.tagName))].slice(0, 6);
});

async function installMock(t, { status = baseStatus(), whatsNew = null, changelog = '## 2.1.0\n- Initial release.' } = {}) {
  await t.app.evaluate(({ ipcMain, BrowserWindow }, init) => {
    const m = {
      status: init.status,
      whatsNew: init.whatsNew,
      changelog: init.changelog,
      calls: [],
      busy: [],
    };
    globalThis.__updMock = m;
    const sendStatus = () => {
      const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith('/index.html'));
      if (w && !w.isDestroyed()) w.webContents.send('updates:status', m.status);
    };
    const handle = (method, fn) => {
      const ch = `updates:${method}`;
      ipcMain.removeHandler(ch);
      ipcMain.handle(ch, (_e, ...args) => {
        m.calls.push([method, ...args]);
        return fn(...args);
      });
    };
    handle('get', () => m.status);
    handle('check', () => m.status);
    handle('download', () => m.status);
    handle('cancel', () => m.status);
    handle('retry', () => m.status);
    handle('setPrefs', (partial) => {
      m.status = { ...m.status, prefs: { ...m.status.prefs, ...(partial || {}) } };
      sendStatus();
      return m.status;
    });
    handle('install', () => ({ ok: true }));
    handle('reveal', () => ({ ok: true }));
    handle('openReleases', () => ({ ok: true }));
    handle('whatsNew', () => m.whatsNew);
    handle('dismissWhatsNew', () => { m.whatsNew = null; return { ok: true }; });
    handle('changelog', () => m.changelog);

    ipcMain.removeAllListeners('updates:busy');
    ipcMain.on('updates:busy', (_e, val) => { m.busy.push(!!val); });
  }, { status, whatsNew, changelog });
}

async function pushStatus(t, patch) {
  await t.app.evaluate(({ BrowserWindow }, p) => {
    const m = globalThis.__updMock;
    m.status = {
      ...m.status,
      ...p,
      prefs: p.prefs ? { ...m.status.prefs, ...p.prefs } : m.status.prefs,
    };
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith('/index.html'));
    if (w && !w.isDestroyed()) w.webContents.send('updates:status', m.status);
  }, patch);
  await sleep(60);
}

const getMock = (t) => t.app.evaluate(() => {
  const m = globalThis.__updMock;
  return { calls: [...m.calls], busy: [...m.busy], status: m.status };
});

async function reloadReady(t) {
  await t.page.reload();
  await t.page.waitForFunction(() => document.querySelector('#follow .w, #editor.active'), null, { timeout: 8000 });
  await sleep(120);
}

async function openUpdatesTab(t) {
  await t.command('settings');
  await t.page.waitForSelector('#settings.active');
  await t.page.click('#tab-updates');
  await t.page.waitForSelector('#pane-updates:not([hidden])');
  await sleep(80);
}

suite([
  ['every update state shows the right text, progress, buttons, result and stable layout', { script: SCRIPT }, async (t) => {
    await installMock(t, { status: baseStatus({ state: 'idle', lastCheck: null }) });
    await reloadReady(t);
    await openUpdatesTab(t);

    const visibleBtns = () => t.page.evaluate(() => (
      [...document.querySelectorAll('#updActions button')]
        .filter((b) => !b.hidden)
        .map((b) => ({ id: b.id, text: b.textContent.trim(), disabled: b.disabled }))
    ));
    const statusText = () => t.page.locator('#updStatusText').innerText();
    const notesTop = () => t.page.evaluate(() => Math.round(document.getElementById('updNotesGroup').getBoundingClientRect().top));

    assert.equal(await t.page.locator('#updVersion').innerText(), '2.1.0');
    assert.equal(await t.page.locator('#updKind').innerText(), 'Installed');
    assert.equal(await t.page.locator('#updLastCheck').innerText(), 'Never');
    assert.deepEqual(await visibleBtns(), [{ id: 'btnUpdCheck', text: 'Check for updates', disabled: false }]);
    await t.page.click('#btnUpdCheck');
    assert.ok((await getMock(t)).calls.some(([m]) => m === 'check'));

    await pushStatus(t, { state: 'checking' });
    assert.match(await statusText(), /Checking for updates/);
    assert.deepEqual(await visibleBtns(), [{ id: 'btnUpdCheck', text: 'Check for updates', disabled: true }]);

    const todayMs = Date.now();
    await pushStatus(t, { state: 'current', lastCheck: todayMs, result: null });
    assert.equal(await statusText(), 'FlowRead is up to date.');
    assert.match(await t.page.locator('#updLastCheck').innerText(), /^Today at \d\d:\d\d$/);
    assert.deepEqual(await visibleBtns(), [{ id: 'btnUpdCheck', text: 'Check for updates', disabled: false }]);
    const baseTop = await notesTop();

    const earlier = new Date(new Date().getFullYear(), 0, 5, 9, 5).getTime();
    await pushStatus(t, {
      state: 'available',
      latestVersion: '2.2.0',
      size: 84 * 1024 * 1024,
      lastCheck: earlier,
      notes: '## 2.2.0\n- **New** updates tab',
    });
    assert.equal(await t.page.locator('#updLatest').innerText(), '2.2.0');
    assert.match(await t.page.locator('#updLastCheck').innerText(), /5 January.*at 09:05|Today at 09:05/);
    assert.match(await statusText(), /2\.2\.0.*available/);
    assert.deepEqual(await visibleBtns(), [{ id: 'btnUpdDownload', text: 'Download', disabled: false }]);
    assert.match(await t.page.locator('#updNotes').innerText(), /New updates tab/);
    assert.ok(Math.abs(await notesTop() - baseTop) <= 2, 'layout stable in available');
    await t.page.click('#btnUpdDownload');
    assert.ok((await getMock(t)).calls.some(([m]) => m === 'download'));

    await pushStatus(t, {
      state: 'downloading',
      progress: { percent: 45, transferred: 38 * 1024 * 1024, total: 84 * 1024 * 1024 },
    });
    assert.match(await statusText(), /Downloading FlowRead 2\.2\.0/);
    assert.equal(await t.page.locator('#updProgressBar').getAttribute('role'), 'progressbar');
    assert.equal(await t.page.locator('#updProgressBar').getAttribute('aria-valuenow'), '45');
    assert.equal(await t.page.locator('#updProgressText').innerText(), '38 of 84 MB');
    assert.deepEqual(await visibleBtns(), [{ id: 'btnUpdCancel', text: 'Cancel', disabled: false }]);
    assert.ok(Math.abs(await notesTop() - baseTop) <= 2, 'layout stable while downloading');
    await t.page.click('#btnUpdCancel');
    assert.ok((await getMock(t)).calls.some(([m]) => m === 'cancel'));

    await pushStatus(t, { state: 'verifying', progress: null });
    assert.match(await statusText(), /Verifying download/);
    assert.deepEqual(await visibleBtns(), []);
    assert.ok(Math.abs(await notesTop() - baseTop) <= 2, 'layout stable while verifying');

    await pushStatus(t, { state: 'ready' });
    assert.match(await statusText(), /2\.2\.0 is ready to install/);
    assert.deepEqual(await visibleBtns(), [{ id: 'btnUpdInstall', text: 'Restart and update', disabled: false }]);
    assert.ok(Math.abs(await notesTop() - baseTop) <= 2, 'layout stable in ready');
    await t.page.click('#btnUpdInstall');
    assert.ok((await getMock(t)).calls.some(([m]) => m === 'install'));

    await pushStatus(t, { state: 'installing' });
    assert.match(await statusText(), /Installing update/);
    assert.deepEqual(await visibleBtns(), [{ id: 'btnUpdInstall', text: 'Restart and update', disabled: true }]);

    await pushStatus(t, { state: 'failed', error: { code: 'NET', message: 'The download timed out.' } });
    assert.equal(await statusText(), 'The download timed out. FlowRead 2.1.0 still works.');
    assert.deepEqual(await visibleBtns(), [
      { id: 'btnUpdRetry', text: 'Retry', disabled: false },
      { id: 'btnUpdManual', text: 'Download manually', disabled: false },
    ]);
    assert.ok(Math.abs(await notesTop() - baseTop) <= 2, 'layout stable in failed');
    await t.page.click('#btnUpdRetry');
    await t.page.click('#btnUpdManual');
    const calls = (await getMock(t)).calls;
    assert.ok(calls.some(([m]) => m === 'retry'));
    assert.ok(calls.some(([m]) => m === 'openReleases'));

    await pushStatus(t, { state: 'offline', error: null });
    assert.match(await statusText(), /offline/i);
    assert.deepEqual(await visibleBtns(), [{ id: 'btnUpdRetry', text: 'Retry', disabled: false }]);

    await pushStatus(t, { state: 'idle', result: { ok: true, from: '2.1.0', to: '2.2.0', message: '' } });
    assert.equal(await statusText(), 'Updated to FlowRead 2.2.0.');

    await pushStatus(t, { state: 'idle', result: { ok: false, from: '2.1.0', to: '2.2.0', message: 'Update failed. FlowRead 2.1.0 was restored.' } });
    assert.equal(await statusText(), 'Update failed. FlowRead 2.1.0 was restored.');
  }],

  ['preferences, channel, portable and dataFallback', { script: SCRIPT }, async (t) => {
    await installMock(t, { status: baseStatus({ state: 'current' }) });
    await reloadReady(t);
    await openUpdatesTab(t);

    // The other switches also apply to a manual check, so they stay available.
    await t.page.click('#setUpdCheck');
    await sleep(60);
    assert.equal(await t.page.locator('#setUpdCheck').getAttribute('aria-checked'), 'false');
    for (const id of ['Download', 'InstallOnQuit', 'Notify']) assert.equal(await t.page.locator('#setUpd' + id).isDisabled(), false);

    await t.page.click('#setUpdDownload');
    await t.page.click('#setUpdInstallOnQuit');
    await t.page.click('#setUpdNotify');
    await sleep(60);

    // Channel selector
    await t.page.click('#setUpdChannel');
    await t.page.click('#setUpdChannel-list [data-value="beta"]');
    await sleep(60);
    assert.equal(await t.page.locator('#setUpdChannel .cselect-val').innerText(), 'Beta');
    assert.match(await t.page.locator('#updChannelNote').innerText(), /Beta versions arrive earlier/);

    const prefCalls = (await getMock(t)).calls.filter(([m]) => m === 'setPrefs').map(([, p]) => p);
    assert.ok(prefCalls.some((p) => p.check === false));
    assert.ok(prefCalls.some((p) => p.download === false));
    assert.ok(prefCalls.some((p) => p.installOnQuit === false));
    assert.ok(prefCalls.some((p) => p.notify === false));
    assert.ok(prefCalls.some((p) => p.channel === 'beta'));

    // Portable + dataFallback
    await pushStatus(t, { portable: true, dataFallback: true, state: 'ready', latestVersion: '2.2.0' });
    assert.equal(await t.page.locator('#updKind').innerText(), 'Portable');
    assert.equal(await t.page.locator('#fieldUpdDownload').isVisible(), false);
    assert.equal(await t.page.locator('#fieldUpdInstallOnQuit').isVisible(), false);
    await pushStatus(t, { dataFallback: false });
    assert.equal(await t.page.locator('#updPortableNote').isVisible(), true);
    assert.match(await t.page.locator('#updPortableNote').innerText(), /FlowRead Data/);
    await pushStatus(t, { dataFallback: true });
    assert.equal(await t.page.locator('#updDataFallback').isVisible(), true);
    assert.equal(
      await t.page.locator('#updDataFallback').innerText(),
      'This folder cannot be written to, so scripts and settings are kept in your Windows profile on this computer.',
    );
    assert.equal(await t.page.locator('#btnUpdInstall').isVisible(), false);
    assert.equal(await t.page.locator('#btnUpdReveal').isVisible(), true);
    await t.page.click('#btnUpdReveal');
    assert.ok((await getMock(t)).calls.some(([m]) => m === 'reveal'));
  }],

  ['unsupported build hides controls and renders notes safely without HTML', { script: SCRIPT }, async (t) => {
    const rawNotes = [
      '## 2.1.0',
      'Plain paragraph with **bold** and `inline code`.',
      '- <img src=x onerror="window.__xss=1"><script>window.__xss=2</script>',
      '- <a href="https://evil.example">html link</a> and [md link](https://evil.example)',
    ].join('\n');
    await installMock(t, { status: baseStatus({ supported: false }), changelog: rawNotes });
    await reloadReady(t);
    await openUpdatesTab(t);
    await t.page.waitForSelector('#updNotes h4');

    assert.equal(await t.page.locator('#updVersion').innerText(), '2.1.0');
    assert.equal(await t.page.locator('#updKind').isVisible(), false);
    assert.equal(await t.page.locator('#updUnsupported').isVisible(), true);
    assert.equal(await t.page.locator('#updUnsupported').innerText(), 'Updates are available in the installed and portable versions.');
    assert.equal(await t.page.locator('#updLatestRow').isVisible(), false);
    assert.equal(await t.page.locator('#updLastCheckRow').isVisible(), false);
    assert.equal(await t.page.locator('#updStatusWrap').isVisible(), false);
    assert.equal(await t.page.locator('#updPrefsGroup').isVisible(), false);

    const notesInfo = await t.page.evaluate(() => {
      const box = document.getElementById('updNotes');
      return {
        h4: box.querySelectorAll('h4').length,
        strong: box.querySelectorAll('strong').length,
        code: box.querySelectorAll('code').length,
        li: box.querySelectorAll('li').length,
        unsafe: box.querySelectorAll('img, script, a, iframe, svg').length,
        xss: window.__xss,
        text: box.textContent,
      };
    });
    assert.equal(notesInfo.h4, 1);
    assert.equal(notesInfo.strong, 1);
    assert.equal(notesInfo.code, 1);
    assert.equal(notesInfo.li, 2);
    assert.equal(notesInfo.unsafe, 0);
    assert.equal(notesInfo.xss, undefined);
    assert.ok(notesInfo.text.includes('<img src=x'));
    assert.ok(notesInfo.text.includes('[md link](https://evil.example)'));
  }],

  ['a copy that cannot update itself offers the manual download; failures stay readable', { script: SCRIPT }, async (t) => {
    const buttons = () => t.page.locator('#updActions button:visible').allInnerTexts();
    const text = () => t.page.innerText('#updStatusText');
    await installMock(t, { status: baseStatus({ state: 'available', latestVersion: '2.2.0', canInstall: false }) });
    await reloadReady(t);
    await openUpdatesTab(t);
    assert.deepEqual(await buttons(), ['Download manually']);
    assert.equal(await t.page.isVisible('#setUpdDownload'), false);
    await pushStatus(t, { portable: true, dataFallback: true });
    assert.deepEqual(await buttons(), ['Download manually']);
    assert.equal(await t.page.isVisible('#updPortableNote'), false);
    await pushStatus(t, { portable: false, dataFallback: false, canInstall: true, state: 'ready', error: { code: 'prepare', message: 'Could not prepare the update.' } });
    assert.equal(await text(), 'Could not prepare the update.');
    await pushStatus(t, { state: 'failed', error: { code: 'blocked', message: 'This version failed before.' }, result: { ok: false, message: 'The update failed. Your previous version was restored.' } });
    assert.match(await text(), /previous version was restored/);
    assert.match(await t.page.getAttribute('#tab-updates', 'aria-label'), /failed/);
    await t.page.focus('#btnUpdRetry');
    await pushStatus(t, { state: 'downloading', result: null, error: null });
    assert.equal(await t.page.evaluate(() => document.activeElement.id), 'btnUpdCancel', 'focus moves to the next button');
  }],
  ['update dot on settings buttons and Updates tab obeys prefs.notify', { script: SCRIPT }, async (t) => {
    await installMock(t, { status: baseStatus({ state: 'available', latestVersion: '2.2.0', prefs: { notify: true } }) });
    await reloadReady(t);

    const readDots = () => t.page.evaluate(() => {
      const ids = ['gear', 'btnSettingsAssist', 'tab-updates'];
      return {
        dots: ids.map((id) => {
          const el = document.getElementById(id);
          return {
            id,
            has: el.classList.contains('has-update'),
            tip: el.dataset.tip || null,
            aria: el.getAttribute('aria-label') || null,
            afterW: getComputedStyle(el, '::after').width,
          };
        }),
        toast: document.getElementById('status').classList.contains('show') && /update|2\.2\.0/i.test(document.getElementById('status').textContent),
      };
    });

    let info = await readDots();
    assert.equal(info.toast, false, 'no toast over reader');
    for (const d of info.dots) assert.equal(d.has, true, `${d.id} has dot`);
    assert.equal(info.dots[0].afterW, '6px');
    assert.equal(info.dots[0].tip, 'Settings, update available');
    assert.equal(info.dots[0].aria, 'Settings, update available');
    assert.equal(info.dots[1].tip, 'Settings, update available');
    assert.equal(info.dots[1].aria, 'Settings, update available');

    await pushStatus(t, { state: 'ready', latestVersion: '2.2.0' });
    info = await readDots();
    assert.equal(info.toast, false, 'no toast when ready');
    assert.equal(info.dots[0].tip, 'Settings, update ready');
    assert.equal(info.dots[0].aria, 'Settings, update ready');
    assert.equal(info.dots[1].tip, 'Settings, update ready');
    assert.equal(info.dots[1].aria, 'Settings, update ready');

    await pushStatus(t, { prefs: { notify: false } });
    info = await readDots();
    for (const d of info.dots) assert.equal(d.has, false, `${d.id} dot hidden when notify=false`);
    assert.equal(info.dots[0].tip, 'Settings');
    assert.equal(info.dots[0].aria, 'Open settings');
    assert.equal(info.dots[1].tip, 'Settings');
    assert.equal(info.dots[1].aria, 'Open settings');
  }],

  ['unsaved editor blocks restart and reports busy', { script: SCRIPT }, async (t) => {
    await installMock(t, { status: baseStatus({ state: 'ready', latestVersion: '2.2.0' }) });
    await reloadReady(t);

    await t.command('toggle-edit');
    await t.page.waitForSelector('#editor.active');
    await t.page.fill('#scriptInput', '# Draft\nUnsaved teleprompter words here.');
    await t.until(async () => (await getMock(t)).busy.at(-1) === true, 'busy=true for unsaved editor');

    await openUpdatesTab(t);
    assert.equal(await t.page.locator('#btnUpdInstall').isDisabled(), true);
    assert.match(await t.page.locator('#updStatusText').innerText(), /Save or discard/);
    await t.page.click('#btnUpdInstall', { force: true });
    await sleep(60);
    assert.equal((await getMock(t)).calls.some(([m]) => m === 'install'), false, 'install blocked while unsaved');

    // Close settings -> returns to editor with draft intact, then save.
    await t.page.keyboard.press('Escape');
    await t.page.waitForSelector('#editor.active');
    await t.page.click('#btnEditorSave');
    await t.until(async () => (await getMock(t)).busy.at(-1) === false, 'busy=false after saving');

    await openUpdatesTab(t);
    assert.equal(await t.page.locator('#btnUpdInstall').isDisabled(), false);
    await t.page.click('#btnUpdInstall');
    await sleep(60);
    assert.ok((await getMock(t)).calls.some(([m]) => m === 'install'), 'install allowed after saving');
  }],

  ['What\'s new opens once, traps focus, closes with Esc, restores 260x140 window and escapes HTML', { script: SCRIPT }, async (t) => {
    await t.win((w) => w.setBounds({ x: 100, y: 100, width: 260, height: 140 }));
    await sleep(150);
    const small = await t.win((w) => w.getBounds());

    await installMock(t, {
      status: baseStatus({ state: 'current', currentVersion: '2.2.0' }),
      whatsNew: {
        version: '2.2.0',
        notes: '## Highlights\n- **Cleaner** updates\n- `Ed25519` verification\n- <script>window.__wnXss=1</script><img src=x onerror="window.__wnXss=2">',
      },
    });
    await reloadReady(t);
    await t.page.waitForSelector('#whatsNew:not([hidden])');
    await sleep(150);

    const expanded = await t.win((w) => w.getBounds());
    assert.ok(expanded.width > small.width && expanded.height > small.height, `expanded from ${small.width}x${small.height} to ${expanded.width}x${expanded.height}`);
    assert.equal(await t.page.locator('#whatsNew').getAttribute('role'), 'dialog');
    assert.match(await t.page.locator('#whatsNewTitle').innerText(), /2\.2\.0/);

    const safe = await t.page.evaluate(() => ({
      unsafe: document.querySelectorAll('#whatsNewBody script, #whatsNewBody img, #whatsNewBody a').length,
      xss: window.__wnXss,
      inside: document.getElementById('whatsNew').contains(document.activeElement),
    }));
    assert.equal(safe.unsafe, 0);
    assert.equal(safe.xss, undefined);
    assert.equal(safe.inside, true, 'initial focus inside dialog');

    // Focus trap stays inside #whatsNew across Tab presses.
    for (let i = 0; i < 3; i++) {
      await t.page.keyboard.press('Tab');
      const trapped = await t.page.evaluate(() => document.getElementById('whatsNew').contains(document.activeElement));
      assert.equal(trapped, true, `Tab ${i + 1} stays inside dialog`);
    }

    await t.page.keyboard.press('Escape');
    await t.page.waitForSelector('#whatsNew[hidden]', { state: 'attached' });
    await sleep(200);
    assert.ok((await getMock(t)).calls.some(([m]) => m === 'dismissWhatsNew'));

    const restored = await t.win((w) => w.getBounds());
    assert.ok(
      Math.abs(restored.width - small.width) <= 4 && Math.abs(restored.height - small.height) <= 4,
      `restored to ${small.width}x${small.height}, got ${restored.width}x${restored.height}`,
    );

    // Reloading must not open What's new again.
    await reloadReady(t);
    await sleep(200);
    assert.equal(await t.page.locator('#whatsNew').isVisible(), false);
  }],

  ['What\'s new waits during click-through and dismisses with Got it', { script: SCRIPT }, async (t) => {
    await installMock(t, {
      status: baseStatus({ state: 'current', currentVersion: '2.2.0' }),
      whatsNew: { version: '2.2.0', notes: '## Notes\n- Ready when click-through ends.' },
    });
    await t.page.evaluate(() => window.overlay.ghost.set(true));
    await sleep(100);
    await reloadReady(t);
    await sleep(250);
    assert.equal(await t.page.locator('#whatsNew').isVisible(), false, 'suppressed in click-through');

    await t.page.evaluate(() => window.overlay.ghost.set(false));
    await t.page.waitForSelector('#whatsNew:not([hidden])');
    await t.page.click('#whatsNewClose');
    await t.page.waitForSelector('#whatsNew[hidden]', { state: 'attached' });
    assert.ok((await getMock(t)).calls.some(([m]) => m === 'dismissWhatsNew'));
  }],

  ['no layout overflow on Updates tab at 520x380 across states', { script: SCRIPT }, async (t) => {
    await installMock(t, {
      status: baseStatus({ state: 'available', latestVersion: '2.2.0', size: 84 * 1024 * 1024 }),
      changelog: '## 2.1.0\n- Long changelog entry with `some_long_identifier_name_that_should_wrap_cleanly` and **bold text**.\n- Second bullet item.',
    });
    await reloadReady(t);
    await openUpdatesTab(t);
    await t.win((w) => w.setSize(520, 380));
    await sleep(250);

    const states = [
      { state: 'available', latestVersion: '2.2.0', size: 84 * 1024 * 1024, notes: '## 2.2.0\n- Ready to download with `https://example.com/very/long/unbroken/path/file.exe`' },
      { state: 'downloading', progress: { percent: 45, transferred: 38 * 1024 * 1024, total: 84 * 1024 * 1024 } },
      { state: 'ready', portable: false, dataFallback: false },
      { state: 'failed', error: { code: 'NET', message: 'The update server did not respond in time.' } },
      { state: 'ready', portable: true, dataFallback: true },
      { supported: false },
    ];
    for (const patch of states) {
      await pushStatus(t, patch);
      assert.deepEqual(await overflow(t), [], `overflow at 520x380 for ${JSON.stringify(patch.state || patch)}`);
    }
  }],
]);
