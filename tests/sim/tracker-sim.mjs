// Simulated readings with imperfect speech recognition. usage: node tests/sim/tracker-sim.mjs [readings] [firstSeed]
// Fails if ordinary scripts show any false leap, or if repetitive ones exceed 2% of readings.
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseScript } from '../../renderer/script-parser.mjs';
import { createTracker } from '../../renderer/tracker.mjs';

// Probability per word or per phrase: sub(stituted), drop(ped), rep(eated phrase), stut(ter), empty / shrunk / reworded interim,
// skip(ped sentences), reread sentence, adlib.
const SCENARIOS = {
  perfect: {}, mixed: { sub: .05, drop: .02, rep: .015, empty: .01, shrink: .1 }, revise: { reword: .25, shrink: .15 },
  empties: { empty: .08 }, repeats: { rep: .05 }, stutter: { stut: .08 }, noisy: { sub: .12, drop: .05, shrink: .05 },
  skip: { sub: .05, drop: .02, rep: .015, empty: .01, shrink: .1, skip: .04 }, skip2: { sub: .05, skip: .04, skipN: 2 },
  adlib: { sub: .05, adlib: .12, shrink: .1 }, reread: { sub: .04, reread: .06 }, longutt: { sub: .05, shrink: .05, len: 60 },
  everything: { sub: .08, drop: .03, rep: .03, stut: .04, empty: .04, shrink: .15, reword: .1, skip: .03, reread: .03, adlib: .08 },
};
const REPETITIVE = new Set(['anaphora', 'sermon', 'pitch']);
const [readings = 40, firstSeed = 1, only] = process.argv.slice(2).map((v, i) => (i < 2 ? +v : v));

if (!only) {
  const rows = await Promise.all(Object.keys(SCENARIOS).map((name) => new Promise((resolve) => {
    execFile(process.execPath, [fileURLToPath(import.meta.url), readings, firstSeed, name], { timeout: 55000 }, (err, out) => resolve(err ? [{ name, script: '-', error: err.message }] : JSON.parse(out)));
  })));
  let failed = false;
  for (const r of rows.flat()) {
    const bad = r.error || r.leaps > (REPETITIVE.has(r.script) ? Math.max(1, readings * 0.1) : 0);
    failed ||= !!bad;
    console.log(r.error ? `FAIL ${r.name}: ${r.error}` : `${bad ? 'FAIL' : 'ok  '} ${r.name.padEnd(10)} ${r.script.padEnd(9)} false leaps ${String(r.leaps).padStart(3)}/${readings} readings | mean error ${r.err} words | worst ahead ${r.over} | finished ${r.done}`);
  }
  const rep = rows.flat().filter((r) => REPETITIVE.has(r.script));
  const rate = rep.reduce((a, r) => a + r.leaps, 0) / (rep.length * readings);
  console.log(`repetitive scripts: ${(100 * rate).toFixed(2)}% of readings had a false leap`);
  process.exit(failed || rate > 0.02 ? 1 : 0);
}

const random = (s) => () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const ADLIB = 'so um let me add a quick personal note here because somebody asked me yesterday about this and honestly it was a really good point'.split(' ');

function read(text, seed, o) {
  const r = random(seed * 7919 + 13);
  const { words, sentences } = parseScript(text);
  const total = words.length;
  const tracker = createTracker(words);
  const m = { leaps: 0, err: 0, n: 0, over: 0 };
  let at = 0;
  let prev = 0;
  const chance = (p) => r() < (p || 0);
  const wrongWord = () => words[Math.floor(r() * total)].raw;
  function hear(phrase, isFinal, truth) {
    tracker.update({ text: phrase.map((x) => x[0]).join(' '), isFinal });
    const ahead = tracker.pointer - truth;
    if (tracker.pointer - prev > 6 && ahead > 6) m.leaps++;
    m.over = Math.max(m.over, ahead);
    m.err += Math.abs(ahead);
    m.n++;
    prev = tracker.pointer;
  }
  while (at < total) {
    const end = Math.min(total, at + (o.len || 6) + Math.floor(r() * (o.len ? 20 : 12)));
    const said = []; // [heard word, script index]
    for (let k = at; k < end; k++) {
      if (chance(o.drop)) continue;
      if (chance(o.stut)) said.push([words[k].raw, k - 1]);
      said.push([chance(o.sub) ? wrongWord() : words[k].raw, k]);
      if (chance(o.rep) && said.length >= 3) said.push(...said.slice(-3).map((x) => [x[0], k]));
    }
    if (chance(o.adlib)) said.push(...ADLIB.slice(0, 6 + Math.floor(r() * 18)).map((x) => [x, end - 1]));
    let next = end;
    if (chance(o.skip)) next = Math.max(end, sentences[words[Math.min(end, total - 1)].s + (o.skipN || 1)] ?? total);
    if (chance(o.reread)) { const s = sentences[words[end - 1].s]; if (end - s >= 4) next = s; }
    for (let c = 0; c < said.length;) {
      c = Math.min(said.length, c + 1 + Math.floor(r() * 3));
      const truth = said[c - 1][1] + 1;
      if (chance(o.empty)) hear([], false, truth);
      if (chance(o.shrink) && c > 4) hear(said.slice(0, c - 1 - Math.floor(r() * 3)), false, truth);
      if (chance(o.reword) && c > 3) hear([...said.slice(0, c - 2), [wrongWord()], [wrongWord()]], false, truth);
      hear(said.slice(0, c), false, truth);
    }
    if (said.length) hear(said, true, said.at(-1)[1] + 1);
    at = next;
  }
  return { ...m, done: total - prev <= 8 };
}

const scripts = JSON.parse(fs.readFileSync(new URL('./scripts.json', import.meta.url), 'utf8'));
console.log(JSON.stringify(Object.entries(scripts).map(([script, text]) => {
  const all = Array.from({ length: readings }, (_, i) => read(text, firstSeed + i, SCENARIOS[only]));
  const sum = (k) => all.reduce((a, m) => a + m[k], 0);
  return { name: only, script, leaps: sum('leaps'), err: (sum('err') / sum('n')).toFixed(2), over: Math.max(...all.map((m) => m.over)), done: all.filter((m) => m.done).length };
})));
