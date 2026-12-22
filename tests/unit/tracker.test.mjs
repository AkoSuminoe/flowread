import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseScript } from '../../renderer/script-parser.mjs';
import { createTracker } from '../../renderer/tracker.mjs';

const script = parseScript(readFileSync(new URL('../../scripts/wattscale.txt', import.meta.url), 'utf8'));
const say = (words, a, b) => words.slice(a, b).map(w => w.raw).join(' ');

test('empty and revised interims cannot replay I want to', () => {
  const t = createTracker(script.words);
  t.moveTo(7);
  for (const text of ['In short I want to', '', 'In short I want to', 'I want to', 'In short I want to'])
    assert.equal(t.update({ text }).pointer, 12);
  assert.equal(t.update({ text: 'In short I want to find out', isFinal: true }).pointer, 14);
});

test('manual move ignores open speech and undo restores the previous position', () => {
  const t = createTracker(script.words);
  const text = say(script.words, 0, 10);
  t.update({ text });
  t.moveTo(100);
  assert.equal(t.update({ text, isFinal: true }).pointer, 100);
  assert.equal(t.update({ text: say(script.words, 200, 206), isFinal: true }).pointer, 206);
  t.undo();
  assert.equal(t.pointer, 100);
});

function random(seed) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}
const large = parseScript(Array.from({ length: 10000 }, (_, i) => 'item' + i).join(' '));
const repeated = parseScript(Array(4).fill(say(script.words, 0, 350)).join('\n\n'));

function simulate({ words, sentences }, seed, skip, sub = .05) {
  const rng = random(seed);
  const t = createTracker(words);
  let heard = [], error = 0, lost = 0, ahead = 0, count = 0, elapsed = 0;
  function check(text, truth, isFinal = false) {
    const start = performance.now();
    const { pointer } = t.update({ text, isFinal });
    elapsed += performance.now() - start;
    const diff = pointer - truth;
    ahead = Math.max(ahead, diff);
    error += Math.abs(diff);
    if (Math.abs(diff) > 12) lost++;
    count++;
  }
  for (let i = 0; i < words.length; i++) {
    if (skip && sentences.includes(i) && i && rng() < .025) {
      i = sentences[sentences.indexOf(i) + 1 + Math.floor(rng() * 2)] ?? i;
    }
    if (rng() < .02) continue;
    if (rng() < .015 && heard.length) check([...heard, heard.at(-1)].join(' '), i);
    if (rng() < .01) check('', i);
    if (rng() < .1 && heard.length) check(heard.slice(0, -2).join(' '), i);
    heard.push(rng() < sub ? 'unrelated' : words[i].raw);
    const final = heard.length >= 42 || rng() < .055 || i === words.length - 1;
    check(heard.join(' '), i + 1, final);
    if (final) heard = [];
  }
  const metrics = { seed, count, ahead, mae: error / count, lost: lost / count, ms: elapsed / count };
  console.log(metrics);
  assert.ok(ahead <= 6);
  if (skip) assert.ok(metrics.lost <= .006);
  else assert.ok(metrics.mae <= .3);
  if (words.length === 10000) assert.ok(metrics.ms < 2);
  assert.ok(t.log.length <= 200);
}
test('mixed recognition noise', () => {
  for (const data of [script, large, repeated]) simulate(data, 42, false);
  simulate(script, 87, false, .08);
});
test('skipping sentences', () => simulate(script, 12, true));

test('ad-lib, return, rereading, and ambiguous resync', () => {
  const t = createTracker(script.words);
  t.moveTo(100);
  t.update({ text: 'totally unscripted aside with random filler words', isFinal: true });
  assert.equal(t.pointer, 100);
  assert.equal(t.update({ text: say(script.words, 100, 110), isFinal: true }).pointer, 110);
  const five = say(script.words, 7, 12);
  for (const text of [five, '', five]) assert.equal(t.update({ text }).pointer, 110);
  assert.equal(t.update({ text: say(script.words, 7, 13) }).pointer, 13);
  const r = createTracker(repeated.words);
  assert.equal(r.update({ text: say(script.words, 100, 106), isFinal: true }).pointer, 0);
});

test('one and two sentence skips recover by the sixth word at every large gap', () => {
  const t = createTracker(script.words);
  let cases = 0;
  for (const [i, from] of script.sentences.entries()) {
    for (const n of [1, 2]) {
      const start = script.sentences[i + n];
      if (!start || start - from < 12 || start + 6 > script.words.length) continue;
      t.reset();
      t.moveTo(from);
      for (let j = 1; j <= 6; j++) {
        const { pointer } = t.update({ text: say(script.words, start, start + j) });
        assert.ok(pointer <= start + j + 6);
        if (j < 6) assert.ok(pointer <= from + 6);
      }
      assert.equal(t.pointer, start + 6);
      cases++;
    }
  }
  assert.ok(cases > 100);
});

test('a revised long utterance realigns from the commit, including a stutter and deletions', () => {
  const t = createTracker(large.words);
  t.moveTo(500);
  const first = say(large.words, 500, 600);
  const revised = first.replace('item508', 'item507 item508').replace('item539', 'unknown').replace('item551', '');
  assert.equal(t.update({ text: first }).pointer, 600);
  assert.equal(t.update({ text: revised }).pointer, 600);
  assert.equal(t.update({ text: say(large.words, 800, 810) }).pointer, 600);
  assert.equal(t.update({ text: revised + ' item600', isFinal: true }).pointer, 601);
  assert.equal(t.update({ text: say(large.words, 546, 552), isFinal: true }).pointer, 601);
});

test('manual move survives shrunk and reworded pre-jump speech', () => {
  const t = createTracker(script.words);
  t.update({ text: 'good morning my project is called wattscale' });
  t.update({ text: 'good morning' });
  t.moveTo(12);
  assert.equal(t.update({ text: 'good morning now my project is called wattscale find out' }).pointer, 14);
});

test('a repeated interim cannot confirm a jump and a final can tolerate a substitution', () => {
  const t = createTracker(large.words);
  const text = 'item100 item101 other item103 item104 item105';
  for (const revision of [text, '', text, text]) assert.equal(t.update({ text: revision }).pointer, 0);
  assert.equal(t.update({ text, isFinal: true }).pointer, 106);
});
