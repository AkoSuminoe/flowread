import test from 'node:test';
import assert from 'node:assert/strict';
import { hash, parseScript } from '../../renderer/script-parser.mjs';

test('v1 indices and hash survive markup, punctuation and headings', () => {
  assert.equal(hash('FlowRead'), '16y4z15:8');
  const { words, heads, sentences, paras } = parseScript('# Opening\nDr. **Ada Lovelace** — spoke. Again!\n\n# Next\nDone.');
  assert.deepEqual(words.map(w => w.n), ['dr', 'ada', 'lovelace', 'spoke', 'again', 'done']);
  assert.deepEqual(words.map(w => w.key), [false, true, true, false, false, false]);
  assert.deepEqual(heads.map(h => h.w), [0, 5]);
  assert.deepEqual(sentences, [0, 4, 5]);
  assert.deepEqual(paras, [0, 5]);
});
