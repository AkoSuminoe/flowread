const assert = require('node:assert');
const { suite } = require('./suite.cjs');
const { sleep, until } = require('./harness.cjs');

// One test per defect found in the interface code review.
const SCRIPT = '# Intro\nHello and welcome to this talk about focus. We begin now with a second sentence.\n\n# Next\nAnother slide begins here with more words to read aloud today.\n\n# Last\nThe end is near now.';
const send = (t, channel, value) => t.app.evaluate(({ BrowserWindow }, [c, v]) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith('/index.html')).webContents.send(c, v), [channel, value]);
const bounds = (t) => t.win((w) => w.getBounds());

suite([
  ['returning from assist to timed reading stops listening', { script: SCRIPT, storage: { pacing: 'timed' } }, async (t) => {
    await t.until(() => !t.listening(), 'the connection from before the reload to close', 5000);
    await sleep(300);
    assert.equal(t.listening(), false, 'timed mode does not listen');
    await t.command('toggle-mode');
    await t.connected();
    await t.page.evaluate(() => document.getElementById('btnAssistFollow').click());
    await t.until(() => !t.listening(), 'speech connection to close', 3000);
  }],
  ['manual slide marks and names survive an edit elsewhere', { script: SCRIPT }, async (t) => {
    await t.command('mark-mode'); await sleep(150);
    await t.page.locator('#follow .sbadge').nth(1).click(); await sleep(100); // removes slide 2
    await t.page.locator('#follow .sbadge').nth(1).click({ button: 'right' });
    await t.page.fill('#follow .sbadge input', 'Finale');
    await t.page.keyboard.press('Enter');
    await t.page.keyboard.press('Escape'); await sleep(100);
    await t.command('toggle-edit'); await sleep(200);
    await t.page.fill('#scriptInput', SCRIPT.replace('welcome to', 'warmly welcome to'));
    await t.page.click('#btnEditorSave'); await sleep(300);
    const badges = await t.page.locator('#follow .sbadge').allInnerTexts();
    assert.equal(badges.length, 2, badges.join('|'));
    assert.match(badges[1], /Finale/);
  }],
  ['a script that cannot be stored keeps the editor and draft open', { script: SCRIPT }, async (t) => {
    await t.page.evaluate(() => { let n = 4 << 20; for (let i = 0; n > 8; i++) { try { localStorage.setItem('fill' + i, 'x'.repeat(n)); } catch { n >>= 1; } } });
    await t.command('toggle-edit'); await sleep(200);
    const draft = 'New words. '.repeat(3000);
    await t.page.fill('#scriptInput', draft);
    await t.page.click('#btnEditorSave'); await sleep(200);
    assert.equal(await t.page.evaluate(() => document.getElementById('editor').classList.contains('active')), true);
    assert.equal(await t.page.inputValue('#scriptInput'), draft);
    assert.match(await t.page.innerText('#status'), /Not saved/);
    await t.command('settings'); await sleep(200);
    await t.command('settings'); await sleep(200);
    assert.equal(await t.page.evaluate(() => document.getElementById('editor').classList.contains('active')), true, 'the editor is back after settings');
    assert.equal(await t.page.inputValue('#scriptInput'), draft, 'settings do not discard the draft');
  }],
  ['a script that fits only without its draft can still be saved', { script: SCRIPT }, async (t) => {
    await t.command('toggle-edit'); await sleep(200);
    const text = 'New words. '.repeat(20000);
    await t.page.evaluate((room) => { let n = 4 << 20; for (let i = 0; n > 8; i++) { try { localStorage.setItem('fill' + i, 'x'.repeat(n)); } catch { n >>= 1; } } localStorage.removeItem('fill0'); localStorage.setItem('fill0', 'x'.repeat((4 << 20) - room)); }, text.length * 1.5);
    await t.page.fill('#scriptInput', text);
    await until(() => t.page.evaluate(() => localStorage.getItem('draft')?.length > 1000), 'the draft');
    await t.page.click('#btnEditorSave'); await sleep(500);
    assert.deepEqual(await t.page.evaluate(() => [localStorage.getItem('script').length, localStorage.getItem('draft')]), [text.length, '']);
  }],
  ['a draft survives the sample script, a reload and quitting', { script: SCRIPT }, async (t) => {
    const text = () => t.page.inputValue('#scriptInput');
    await t.command('toggle-edit'); await sleep(200);
    await t.page.fill('#scriptInput', 'My unsaved draft.');
    await t.command('settings'); await sleep(200);
    await t.page.click('#tab-script'); await t.page.click('#btnBuiltin'); await sleep(300);
    assert.notEqual(await text(), 'My unsaved draft.');
    await t.page.keyboard.press('Control+Z'); await sleep(100);
    assert.equal(await text(), 'My unsaved draft.', 'undo brings the draft back');
    await until(() => t.page.evaluate(() => localStorage.getItem('draft') === 'My unsaved draft.'), 'the draft to be kept while typing, in case of a crash');
    await t.page.reload(); await t.page.waitForSelector('#editor.active');
    assert.equal(await text(), 'My unsaved draft.');
    await t.page.click('#btnEditorCancel'); await t.page.reload(); await sleep(500);
    assert.equal(await t.page.isVisible('#editor.active'), false, 'a cancelled draft is gone');
    await t.page.evaluate(() => localStorage.setItem('script', 'One line.\r\nTwo lines.')); await t.page.reload(); await sleep(400);
    await t.command('toggle-edit'); await sleep(200); await t.page.reload(); await sleep(500);
    assert.equal(await t.page.isVisible('#editor.active'), false, 'Windows line endings are not a change');
  }],
  ['the capture switch says On only when Windows confirms it', { script: SCRIPT }, async (t) => {
    await t.command('settings'); await sleep(400);
    const ui = () => t.page.evaluate(() => [document.getElementById('outCapture').textContent, document.getElementById('captureWarn').hidden]);
    assert.deepEqual(await ui(), ['On', true]);
    for (const [state, text] of [['unsupported', 'Not available'], ['failed', 'Not working'], ['unverified', 'Not confirmed']]) {
      await send(t, 'capture:status', { supported: state !== 'unsupported', enabled: true, state, affinity: null, message: 'Test message' });
      await sleep(60);
      assert.deepEqual(await ui(), [text, false], state);
    }
  }],
  ['profiles switched inside Settings keep their own window places', { script: SCRIPT }, async (t) => {
    const sit = { x: 100, y: 120, width: 700, height: 300 }, stand = { x: 300, y: 60, width: 500, height: 260 };
    const put = (b) => t.win((w, v) => w.setBounds(v), b);
    await put(sit); await sleep(150);
    await t.command('profile-toggle'); await sleep(400);
    await put(stand); await sleep(150);
    await t.command('profile-toggle'); await sleep(400);
    assert.deepEqual(await bounds(t), sit);
    await t.command('settings'); await sleep(300);
    await t.page.evaluate(() => document.getElementById('profStand').click()); await sleep(300);
    await t.command('settings'); await sleep(300);
    assert.deepEqual(await bounds(t), stand);
    await t.command('profile-toggle'); await sleep(400);
    assert.deepEqual(await bounds(t), sit);
    await t.command('profile-toggle'); await sleep(400);
    assert.deepEqual(await bounds(t), stand);
  }],
  ['Place under camera from Settings applies when Settings closes', { script: SCRIPT }, async (t) => {
    await t.win((w) => w.setBounds({ x: 200, y: 300, width: 600, height: 300 })); await sleep(150);
    await t.command('settings'); await sleep(300);
    const open = await bounds(t);
    await t.page.evaluate(() => document.getElementById('btnUnderCam').click()); await sleep(300);
    assert.deepEqual(await bounds(t), open, 'Settings keeps its size');
    await t.command('settings'); await sleep(300);
    const after = await bounds(t);
    assert.equal(after.y, 0);
    assert.notEqual(after.width, 600);
  }],
  ['answers to an older question are ignored', { script: SCRIPT }, async (t) => {
    await t.command('toggle-mode');
    await t.say('what is the plan', true);
    // Hold back the main process, then deliver both answers in the order a slow network would.
    await t.app.evaluate(({ ipcMain }) => ipcMain.removeAllListeners('claude:ask'));
    await t.command('ask'); await t.command('ask'); await sleep(100);
    for (const ev of [{ id: 1, type: 'start' }, { id: 1, type: 'delta', text: 'old answer' }, { id: 1, type: 'error', message: 'old error' },
      { id: 2, type: 'start' }, { id: 2, type: 'delta', text: 'new answer' }, { id: 2, type: 'done' }]) await send(t, 'claude:event', ev);
    await sleep(100);
    assert.equal(await t.page.innerText('#answer'), 'new answer');
  }],
  ['changing tab stops recording a shortcut; Escape returns focus from a list', { script: SCRIPT }, async (t) => {
    await t.command('settings'); await sleep(300);
    await t.page.click('#tab-keys');
    await t.page.locator('#bindList button', { hasText: 'Change' }).first().click(); await sleep(150);
    await t.page.click('#tab-appearance'); await sleep(200);
    const before = await t.page.evaluate(() => window.overlay.bindings.get());
    await t.page.keyboard.press('Control+Shift+F8'); await sleep(150);
    assert.deepEqual((await t.page.evaluate(() => window.overlay.bindings.get())).values, before.values);
    await t.page.focus('#setHighlight'); await t.page.keyboard.press('Enter'); await sleep(80);
    await t.page.keyboard.press('Escape'); await sleep(80);
    assert.equal(await t.page.evaluate(() => document.activeElement.id), 'setHighlight');
    assert.equal(await t.page.evaluate(() => document.getElementById('settings').classList.contains('active')), true);
  }],
  ['a shortcut for a slide this script lacks stays removable', { script: SCRIPT, settings: { bindings: { 'goto-slide:10': 'Ctrl+Alt+Shift+F11' } } }, async (t) => {
    await t.command('settings'); await sleep(300);
    await t.page.click('#tab-keys'); await sleep(100);
    const row = t.page.locator('#bindList .brow', { hasText: 'Slide 10 (not in this script)' });
    await row.locator('[aria-label^="Remove"]').click(); await sleep(150);
    assert.equal((await t.page.evaluate(() => window.overlay.bindings.get())).values['goto-slide:10'] ?? null, null);
  }],
  ['line highlight is right after changing it in Settings', { script: SCRIPT }, async (t) => {
    await t.win((w) => w.setSize(900, 700)); await sleep(150);
    await t.command('settings'); await sleep(300);
    await t.page.click('#setHighlight');
    await t.page.locator('#setHighlight-list [data-value="line"]').click(); await sleep(100);
    await t.command('settings'); await sleep(250);
    assert.ok(await t.page.locator('#follow .line-cur').count() > 1);
  }],
  ['a page that is being replaced cannot leave a speech connection behind', { script: SCRIPT, storage: { pacing: 'scroll' } }, async (t) => {
    await until(() => !t.listening(), 'silence');
    await t.page.evaluate(() => addEventListener('pagehide', () => { window.overlay.stt.start({ session: 99 }); }));
    await t.page.reload();
    await sleep(1000);
    assert.equal(t.listening(), false);
  }],
]);
