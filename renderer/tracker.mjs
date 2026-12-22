import { doc } from './state.mjs';
import { norm } from './script-parser.mjs';
import { setPointer } from './reader-view.mjs';

// Levenshtein distance with early exit once every cell in a row exceeds max.
function lev(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

function similar(heard, scriptWord) {
  if (heard === scriptWord) return true;
  const len = scriptWord.length;
  const tol = len >= 8 ? 2 : len >= 4 ? 1 : 0;
  if (!tol) return false;
  return lev(heard, scriptWord, tol) <= tol;
}

// Common words appear everywhere, so they may only match the very next word(s);
// otherwise "the"/"and"/"energy" heard now would jump to a later line.
const STOP = new Set(('a an the and or but so to of in on at by for from with as is are was were be been it its this that these those '
  + 'i me my we you he she they them their our your not no do does did have has had will would can could should '
  + 'what which who how when where if then than there here also only very just one two all some more most into out up about '
  + 'energy cpu rl kepler simulator testbed agent signal').split(/\s+/));
let pending = null;  // a far match waiting for the next heard word to confirm it: { next, left }
const recent = [];   // last heard tokens, for re-finding the place after a bigger skip

function matchToken(t) {
  recent.push(t);
  if (recent.length > 4) recent.shift();

  // 1) confirm a pending far match: the next heard word must follow it in the script
  if (pending && pending.next >= doc.pointer) {
    for (let k = 0; k < 2; k++) {
      const i = pending.next + k;
      if (i < doc.words.length && similar(t, doc.words[i].n)) { pending = null; setPointer(i + 1); return; }
    }
    if (--pending.left <= 0) pending = null;
  } else pending = null;

  // 2) normal tracking: next word, or one skipped word
  const common = STOP.has(t) || t.length <= 3;
  const end = Math.min(doc.words.length, doc.pointer + (common ? 2 : 9));
  for (let i = doc.pointer; i < end; i++) {
    if (!similar(t, doc.words[i].n)) continue;
    const skip = i - doc.pointer;
    if (skip <= 1 || (skip <= 3 && t.length >= 7)) { setPointer(i + 1); return; }
    if (!pending) pending = { next: i + 1, left: 2 }; // farther: wait for confirmation
    return;
  }

  // 3) lost after skipping a sentence: re-find the last 3 heard words in a row, up to ~45 words ahead
  if (recent.length >= 3) {
    const [a, b, c] = recent.slice(-3);
    if ([a, b, c].every((x) => STOP.has(x))) return;
    const far = Math.min(doc.words.length, doc.pointer + 45);
    for (let j = doc.pointer + 2; j < far; j++) {
      if (similar(c, doc.words[j].n) && similar(b, doc.words[j - 1].n) && similar(a, doc.words[j - 2].n)) {
        pending = null;
        setPointer(j + 1);
        return;
      }
    }
  }
  // no match: ASR error, filler word or ad-lib — ignore
}

export function followTranscript(text, isFinal) {
  const tokens = text.split(/\s+/).map(norm).filter(Boolean);
  if (tokens.length < doc.consumed) doc.consumed = tokens.length; // interim got revised shorter
  for (let i = doc.consumed; i < tokens.length; i++) matchToken(tokens[i]);
  doc.consumed = isFinal ? 0 : tokens.length;
}

export function resetTracker() {
  pending = null;
  recent.length = 0;
}
