const assert = require('node:assert');
const { suite } = require('./suite.cjs');
const { sleep } = require('./harness.cjs');

const SCRIPT = `# 1 · Opening
Good morning. My project is called **lamplight**.
In short, I want to find out how a streetlight in winter behaves when we ask it to **save energy**, and where its **daylight information** comes from.
First I will explain **the problem** and what I found in **the archive**.
Then I will show what I want to **build**, how I will **test it**, and **my plan**.
Let me start with the problem.

# 2 · Details
${Array.from({ length: 30 }, (_, i) => `Paragraph number ${i} talks about measurement ${i * 7} and explains calmly why careful testing matters for every release.`).join('\n')}`;
const base = { script: SCRIPT };
const settle = (t) => t.until(async () => Math.abs(await t.lineError()) <= 3, 'line to settle on the reading line', 2500);

suite([
  ['original bug: re-sent words after an empty partial do not leap', base, async (t) => {
    await t.say('good morning my project is called lamplight', true);
    await t.say('in short i want');
    await t.say('in short i want to');
    assert.equal(await t.pointer(), 12);
    await t.say('');
    await t.say('in short i want to');
    assert.equal(await t.pointer(), 12);
    await t.say('in short i want to i want to');
    const p = await t.pointer();
    assert.ok(p >= 8 && p <= 13, `pointer ${p}`);
  }],
  ['reworded partial does not splice words into a leap', base, async (t) => {
    await t.say('good morning my project is called lamplight in short', true);
    await t.say('i want');
    await t.say('we need to');
    await t.say('we need to', true);
    assert.ok(await t.pointer() <= 13, `pointer ${await t.pointer()}`);
  }],
  ['current line sits on the reading line from the first word', base, async (t) => {
    await settle(t);
    await t.say('good morning my project is called lamplight in short i want to find out how a streetlight in winter behaves when we ask it to save energy', true);
    await settle(t);
  }],
  ['resize and font change keep the word on the reading line', base, async (t) => {
    await t.say('good morning my project is called lamplight in short i want to find out how a streetlight in winter behaves', true);
    const before = await t.pointer();
    await t.win((w) => w.setSize(520, 380)); await sleep(150); await settle(t);
    await t.command('font', 8); await sleep(150); await settle(t);
    await t.win((w) => w.setSize(1100, 600)); await sleep(150); await settle(t);
    assert.equal(await t.pointer(), before);
  }],
  ['pause ignores speech, resume continues', base, async (t) => {
    await t.say('good morning', true);
    const p = await t.pointer();
    await t.command('play-pause');
    await t.say('my project is called lamplight', true);
    assert.equal(await t.pointer(), p);
    await t.command('play-pause');
    await t.say('my project is called lamplight', true);
    assert.equal(await t.pointer(), 7);
  }],
  ['sentence navigation, nudge, restart', base, async (t) => {
    await t.say('good morning my project is called lamplight in short i want to find', true);
    await t.command('prev-sentence'); await sleep(60);
    assert.equal(await t.pointer(), 7);
    await t.command('prev-sentence'); await sleep(60);
    assert.equal(await t.pointer(), 2);
    await t.command('next-sentence'); await sleep(60);
    assert.equal(await t.pointer(), 7);
    await t.command('nudge', 5); await sleep(60);
    assert.equal(await t.pointer(), 12);
    await t.command('reset'); await sleep(60);
    assert.equal(await t.pointer(), 0);
  }],
  ['skipped sentence resyncs and can be undone', base, async (t) => {
    await t.say('good morning my project is called lamplight', true);
    const from = await t.pointer();
    const spoken = 'then i will show what i want to build how i will test it'.split(' ');
    for (let i = 2; i <= spoken.length; i += 2) await t.say(spoken.slice(0, i).join(' '));
    await t.say(spoken.join(' '), true);
    const p = await t.pointer();
    assert.ok(p >= 58 && p <= 64, `pointer after skip ${p}`);
    await t.command('undo-jump'); await sleep(60);
    // Undo returns to the word before the jump, at most one line past where the reader left off.
    const back = await t.pointer();
    assert.ok(back >= from && back <= from + 6, `undo went to ${back}, left off at ${from}`);
  }],
  ['manual scroll pauses following and speech re-engages it', base, async (t) => {
    await t.say('good morning my project is called lamplight', true);
    await settle(t);
    await t.page.mouse.move(400, 250);
    await t.page.mouse.wheel(0, 500);
    await sleep(400);
    assert.ok(Math.abs(await t.lineError()) > 100, 'scroll moved the text');
    await sleep(2400);
    await t.say('in short i want to find out how a streetlight', true);
    await settle(t);
  }],
  ['reading position survives a renderer restart', base, async (t) => {
    await t.say('good morning my project is called lamplight in short', true);
    const p = await t.pointer();
    await sleep(700);
    await t.page.reload();
    await t.page.waitForFunction(() => document.querySelector('#follow .w.cur'));
    await sleep(300);
    assert.equal(await t.pointer(), p);
  }],
]);
