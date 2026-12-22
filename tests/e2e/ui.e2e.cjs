const assert = require('node:assert');
const { suite } = require('./suite.cjs');
const { sleep, until } = require('./harness.cjs');

const SCRIPT = '# Intro\nHello and welcome to this **important** talk about focus. We begin now with a second sentence.\n\n# Next\nAnother slide begins here with more words to read aloud today.';
const overflow = (t) => t.page.evaluate(() => {
  const wide = [...document.querySelectorAll('body *')].filter((e) => {
    const r = e.getBoundingClientRect();
    if (!r.width || !r.height || getComputedStyle(e).visibility === 'hidden') return false;
    for (let p = e.parentElement; p; p = p.parentElement) if (/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowX) && p !== document.body && p.id !== 'panel') return p.scrollWidth > p.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(p).overflowX);
    return r.right > innerWidth + 1 || r.left < -1;
  });
  return [...new Set(wide.map((e) => e.id || e.className || e.tagName))].slice(0, 6);
});

suite([
  ['no native popups, no Turkish text, every control labelled', { script: SCRIPT }, async (t) => {
    await t.command('settings'); await sleep(400);
    const r = await t.page.evaluate(() => ({
      selects: document.querySelectorAll('select, datalist').length,
      titles: [...document.querySelectorAll('[title]')].map((e) => e.id || e.className),
      turkish: (document.body.innerText + document.body.innerHTML).match(/[ğĞşŞıİ]\w*/g),
      unlabelled: [...document.querySelectorAll('button, input, textarea')].filter((e) => !(e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || e.labels?.length || e.textContent.trim())).map((e) => e.id || e.outerHTML.slice(0, 60)),
    }));
    assert.deepEqual(r, { selects: 0, titles: [], turkish: null, unlabelled: [] });
  }],
  ['settings fit at 260x140 and 440 wide on every tab', { script: SCRIPT }, async (t) => {
    await t.command('settings'); await sleep(300);
    for (const [w, h] of [[260, 140], [440, 300]]) {
      await t.win((win, s) => win.setSize(s[0], s[1]), [w, h]); await sleep(250);
      for (const tab of await t.page.$$('[role=tab]')) {
        await tab.evaluate((e) => e.click()); await sleep(80);
        // The tab strip itself scrolls sideways; the selected tab must be in view.
        assert.deepEqual((await overflow(t)).filter((n) => !/^tab(s|-|$)/.test(n)), [], `${await tab.innerText()} at ${w}px`);
        const box = await tab.evaluate((e) => { const r = e.getBoundingClientRect(); return [r.left, r.right, innerWidth]; });
        assert.ok(box[0] >= -1 && box[1] <= box[2] + 1, `selected tab in view at ${w}px: ${box}`);
      }
    }
  }],
  ['hover controls and messages never move the text', { script: SCRIPT }, async (t) => {
    const top = () => t.page.evaluate(() => Math.round(document.querySelector('#follow .w').getBoundingClientRect().top));
    await sleep(300);
    const before = await top();
    await t.page.mouse.move(300, 10); await sleep(300);
    assert.equal(await top(), before, 'controls');
    await t.command('speed', 10); await sleep(300);
    assert.equal(await top(), before, 'message');
  }],
  ['click a word, edit and save, Escape order', { script: SCRIPT }, async (t) => {
    await t.word(5).click(); await sleep(100);
    assert.equal(await t.pointer(), 5);
    await t.command('toggle-edit'); await sleep(300);
    await t.page.fill('#scriptInput', '# New\nFresh words for the saved script here.');
    await t.page.keyboard.press('Escape'); await sleep(300);
    assert.equal(await t.page.evaluate(() => document.querySelectorAll('#follow .w').length), 7);
    assert.equal(await t.pointer(), 0);
    await t.command('settings'); await sleep(200);
    await t.page.keyboard.press('Escape'); await sleep(200);
    assert.equal(await t.page.evaluate(() => document.getElementById('settings').classList.contains('active')), false);
  }],
  ['Space pauses, arrows move by sentence when the window has focus', { script: SCRIPT }, async (t) => {
    await t.win((w) => w.focus()); await sleep(100);
    await t.page.keyboard.press('ArrowRight'); await sleep(100);
    assert.equal(await t.pointer(), 9);
    await t.page.keyboard.press('ArrowLeft'); await sleep(100);
    assert.equal(await t.pointer(), 0);
    await t.page.keyboard.press('Space');
    await t.say('hello and welcome', true);
    assert.equal(await t.pointer(), 0);
  }],
  ['slide marks: add, jump, and text does not shift inside the line', { script: 'One two three four five six seven eight.\n\nNine ten eleven twelve thirteen.', storage: { slides: 'null' } }, async (t) => {
    await t.page.keyboard.press('Escape'); await sleep(100);
    const left = () => t.word(8).evaluate((e) => e.getBoundingClientRect().left);
    const before = await left();
    await t.command('mark-mode'); await sleep(200);
    await t.word(8).click(); await sleep(100);
    await t.page.keyboard.press('Escape'); await sleep(200);
    assert.ok(Math.abs(await left() - before) < 1, 'word did not move sideways');
    await t.command('goto-slide', 1); await sleep(100);
    assert.equal(await t.pointer(), 8);
  }],
  ['the slide question closes once a saved script has headings', { script: 'One two three four.', storage: { slides: 'null' } }, async (t) => {
    const asking = () => t.page.locator('#choiceTitle').isVisible();
    await t.until(asking, 'the slide question');
    await t.command('toggle-edit'); await t.page.waitForSelector('#editor.active');
    await t.page.fill('#scriptInput', '# Opening\nOne two three four.\n\n# Ending\nFive six seven eight.');
    await t.page.click('#btnEditorSave'); await sleep(200);
    assert.equal(await t.page.locator('#follow .w').count(), 8, 'script saved');
    assert.equal(await asking(), false);
  }],
  ['profile switching keeps each look', { script: SCRIPT }, async (t) => {
    const size = () => t.page.evaluate(() => getComputedStyle(document.querySelector('#follow .w')).fontSize);
    const sit = await size();
    await t.command('profile-toggle'); await sleep(500);
    assert.notEqual(await size(), sit);
    await t.command('profile-toggle'); await t.command('profile-toggle'); await t.command('profile-toggle'); await sleep(900);
    assert.equal(await size(), sit);
  }],
  ['10,000 words render and follow quickly', { script: Array.from({ length: 1000 }, (_, i) => `Sentence ${i} has exactly ten words in it right here.`).join('\n') }, async (t) => {
    const ms = await t.page.evaluate(async () => { const { renderScript } = await import('./renderer/reader-view.mjs'); const a = performance.now(); renderScript(); document.body.offsetHeight; return performance.now() - a; });
    t.note(`render + layout: ${ms.toFixed(0)} ms`);
    assert.ok(ms < 600, `${ms} ms`);
    await t.say('sentence 0 has exactly ten words', true);
    assert.ok(await t.pointer() >= 5);
  }],
  ['the light tells whether the app listens, also in Assist without voice pacing', { script: SCRIPT, storage: { pacing: 'scroll' } }, async (t) => {
    const light = () => t.page.evaluate(() => document.getElementById('dot').dataset.state);
    await until(async () => await light() === 'off' && !t.listening(), 'the app to stop listening');
    await t.command('toggle-mode');
    await t.connected();
    await until(async () => await light() === 'live', 'the light in Assist');
    await t.command('toggle-mode');
    await until(async () => await light() === 'off', 'the light to go out');
    await t.page.evaluate(async () => (await import('./renderer/follow.mjs')).setPacing('voice'));
    await t.connected();
    await t.command('play-pause');
    await until(async () => await light() === 'paused', 'the light of a paused reader');
    await t.command('toggle-mode');
    await until(async () => await light() === 'live', 'the light in Assist while the reader is paused');
  }],
  ['the global wheel scrolls whatever is open', { script: Array.from({ length: 80 }, (_, i) => `Line ${i} of a long script.`).join('\n') }, async (t) => {
    const top = (sel) => t.page.evaluate((s) => document.querySelector(s).scrollTop, sel);
    const moves = async (sel, what) => { const before = await top(sel); await t.command('wheel', 2); await until(async () => await top(sel) > before + 60, what); };
    await moves('#follow', 'the script');
    await t.command('toggle-edit'); await until(() => t.page.evaluate(() => document.activeElement.id === 'scriptInput'), 'the open editor');
    assert.equal(await top('#scriptInput'), 0, 'the editor opens at the start');
    await moves('#scriptInput', 'the text in the editor');
    await t.page.click('#btnEditorCancel');
    await t.command('toggle-mode');
    await t.page.evaluate(() => { document.getElementById('transcript').innerHTML = '<p>line</p>'.repeat(80); });
    await moves('#transcript', 'the transcript');
    await t.command('settings'); await t.page.evaluate(() => document.getElementById('tab-keys').click()); await sleep(200);
    await moves('#settings .pane:not([hidden])', 'settings');
  }],
]);
