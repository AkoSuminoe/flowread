import test from 'node:test';
import assert from 'node:assert/strict';
import { tokenize } from '../../renderer/text-normalize.mjs';
import { createTracker } from '../../renderer/tracker.mjs';
import { parseScript } from '../../renderer/script-parser.mjs';

test('speech and script use the same comparisons in both directions', () => {
  for (const [a, b] of [
    ['30%', 'thirty percent'], ['30 percent', '30%'], ['three', '3'],
    ['twenty five', '25'], ['we’re', 'we are'], ["don't", 'do not'],
    ['Q-learning gym-hpa Stable-Baselines3', 'Q learning gym hpa stable baselines three'],
    ['İIıi', 'iiii'],
  ]) {
    assert.deepEqual(tokenize(a), tokenize(b));
    for (const [script, text] of [[a,b], [b,a]]) {
      const { words } = parseScript(script);
      assert.equal(createTracker(words).update({ text, isFinal: true }).pointer, words.length);
    }
  }
});

test('partial words span finals', () => {
  const t = createTracker(parseScript("We're at 25%").words);
  for (const [text, pointer] of [['we', 0], ['are at twenty', 2], ['five percent', 3]])
    assert.equal(t.update({ text, isFinal: true }).pointer, pointer);
});
