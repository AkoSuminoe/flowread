const assert = require('node:assert');
const { suite } = require('./suite.cjs');
const { sleep } = require('./harness.cjs');

const SCRIPT = Array.from({ length: 60 }, (_, i) => `Line ${i} carries several ordinary words so the pace is easy to measure here.`).join('\n');
const NO_SPEECH = { STT_PROVIDER: 'deepgram', DEEPGRAM_API_KEY: '' };

suite([
  ['timed mode advances at the chosen pace without speech recognition', { script: SCRIPT, storage: { pacing: 'timed', wpm: '240', countdown: '0' }, env: NO_SPEECH }, async (t) => {
    await sleep(500);
    assert.equal(await t.pointer(), 0, 'waits until started');
    await t.command('play-pause');
    await sleep(300);
    const a = await t.pointer(), t0 = Date.now();
    await sleep(9000);
    const wpm = ((await t.pointer()) - a) / ((Date.now() - t0) / 60000);
    assert.ok(wpm > 190 && wpm < 255, `measured ${wpm.toFixed(0)} wpm for 240`);
    await t.command('play-pause'); await sleep(80);
    const p = await t.pointer(); await sleep(800);
    assert.equal(await t.pointer(), p, 'paused');
  }],
  ['countdown runs before timed reading starts', { script: SCRIPT, storage: { pacing: 'timed', wpm: '200', countdown: '2' }, env: NO_SPEECH }, async (t) => {
    await t.command('play-pause'); await sleep(1300);
    assert.equal(await t.pointer(), 0, 'still counting');
    await sleep(2600);
    assert.ok(await t.pointer() > 2, 'started after the countdown');
  }],
  ['a CPU spike does not cause a leap', { script: SCRIPT, storage: { pacing: 'timed', wpm: '240', countdown: '0' }, env: NO_SPEECH }, async (t) => {
    await t.command('play-pause'); await sleep(600);
    const a = await t.pointer();
    await t.page.evaluate(() => { const e = performance.now() + 2500; while (performance.now() < e); });
    await sleep(100);
    const d = (await t.pointer()) - a;
    assert.ok(d <= 3, `moved ${d} words across a 2.5 s stall`);
  }],
  ['switching pacing keeps the position', { script: SCRIPT }, async (t) => {
    await t.say('line 0 carries several ordinary words', true);
    const p = await t.pointer();
    assert.ok(p > 3);
    await t.command('toggle-pacing'); await sleep(300);
    assert.equal(await t.pointer(), p);
    await t.command('toggle-pacing'); await sleep(300);
    assert.equal(await t.pointer(), p);
  }],
]);
