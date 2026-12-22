import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { fakeClock } from './helpers/clock.mjs';

const clock = fakeClock();
const events = {};
const root = { classList: { contains: () => true }, clientHeight: 500, scrollHeight: 5000, scrollTop: 0, contains: () => true };
const data = new Map();
let reduced = false;
Object.assign(globalThis, {
  window: {
    addEventListener(name, fn) { events[name] = fn; },
    matchMedia: () => ({ matches: reduced }),
  },
  document: {
    getElementById: id => id === 'follow' ? root : null,
    documentElement: { dataset: {} },
  },
  localStorage: { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) },
  performance: clock, requestAnimationFrame: clock.request, cancelAnimationFrame: clock.cancel,
});

const hooks = registerHooks({
  load(url, context, next) {
    const source = url.endsWith('/reader-view.mjs')
      ? 'export function paint() {} export const wordBox = i => ({ top: 120 + Math.floor(i / 2) * 34, height: 20 });'
      : url.endsWith('/slides.mjs') ? 'export function updateSlideLabel() {}' : null;
    return source ? { format: 'module', shortCircuit: true, source } : next(url, context);
  },
});
const { state, doc } = await import('../../renderer/state.mjs');
const { glideBox, scheduleScroll, manualScroll, isManual } = await import('../../renderer/scroll-controller.mjs');
const follow = await import('../../renderer/follow.mjs');
const { parseScript } = await import('../../renderer/script-parser.mjs');
hooks.deregister();
const settle = () => { while (clock.count) clock.step(16); };

test('line changes share one frame, preserve velocity and respect manual scrolling', () => {
  doc.words = Array(20).fill({});
  scheduleScroll();
  doc.pointer = 1;
  scheduleScroll();
  assert.equal(clock.count, 0);
  doc.pointer = 2;
  scheduleScroll();
  clock.step(119);
  const a = root.scrollTop;
  clock.step(1);
  const b = root.scrollTop;
  assert.equal(b, 17);
  doc.pointer = 4;
  scheduleScroll();
  scheduleScroll();
  assert.equal(clock.count, 1);
  clock.step(1);
  assert.ok(Math.abs(root.scrollTop - b - (b - a)) < .01);
  clock.step(450);
  assert.equal(root.scrollTop, 68);
  assert.equal(clock.count, 0);
  manualScroll(12);
  settle();
  doc.pointer = 6;
  scheduleScroll();
  clock.step(2500);
  scheduleScroll();
  assert.equal(root.scrollTop, 80);
  doc.pointer = 7;
  scheduleScroll();
  assert.equal(clock.count, 1);
  events.wheel({ target: root });
  assert.equal(clock.count, 0);
  assert.ok(isManual());
  clock.step(2501);
  doc.pointer = 8;
  events.resize();
  assert.equal(root.scrollTop, 136);
  document.documentElement.dataset.motion = 'reduced';
  doc.pointer = 10;
  scheduleScroll();
  assert.equal(root.scrollTop, 170);
  reduced = true;
  delete document.documentElement.dataset.motion;
  doc.pointer = 12;
  scheduleScroll();
  assert.equal(root.scrollTop, 204);
  assert.equal(clock.count, 0);
});

test('follow gates speech, persists matching scripts and stops timed pacing at end', () => {
  state.script = 'First word. Last.';
  Object.assign(doc, parseScript(state.script));
  follow.scriptLoaded();
  for (const key of ['editing', 'marking']) {
    state[key] = true;
    follow.handleTranscript({ text: 'first', isFinal: true });
    assert.equal(doc.pointer, 0);
    state[key] = false;
  }
  follow.handleTranscript({ text: 'first', isFinal: true });
  events.pagehide();
  follow.jumpTo(0);
  follow.scriptLoaded({ restore: true });
  assert.equal(doc.pointer, 1);
  follow.setPacing('timed');
  follow.setWpm(120);
  state.countdown = 0;
  follow.togglePlay();
  for (let i = 0; i < 6; i++) clock.step(100);
  assert.equal(doc.pointer, 1);
  for (let i = 0; i < 8; i++) clock.step(100);
  assert.equal(doc.pointer, 3);
  assert.equal(clock.count, 0);
  events.pagehide();
  state.script = 'Different';
  Object.assign(doc, parseScript(state.script));
  follow.scriptLoaded({ restore: true });
  assert.equal(doc.pointer, 0);
  events.pagehide();
});

test('explicit jumps override manual scrolling and glide within one and a half screens', () => {
  reduced = false;
  state.script = 'A sentence. '.repeat(50);
  Object.assign(doc, parseScript(state.script));
  follow.scriptLoaded();
  manualScroll(100);
  settle();
  follow.jumpTo(0);
  assert.equal(isManual(), false);
  clock.step(120);
  assert.ok(root.scrollTop > 0 && root.scrollTop < 100);
  clock.step(450);
  assert.equal(root.scrollTop, 0);
  manualScroll(10);
  settle();
  follow.jumpTo(44);
  assert.equal(root.scrollTop, 10);
  clock.step(450);
  assert.equal(root.scrollTop, 748);
  manualScroll(20);
  settle();
  follow.restart();
  assert.equal(root.scrollTop, 0);
  assert.equal(clock.count, 0);
  events.pagehide();
});

test('timed play counts down only from ready and restart respects pacing', () => {
  follow.setPacing('timed');
  follow.restart();
  state.countdown = 3;
  follow.togglePlay();
  assert.equal(follow.getPlayback().countdown, 3);
  clock.step(3000);
  assert.equal(follow.getPlayback().status, 'running');
  follow.togglePlay();
  assert.equal(follow.getPlayback().status, 'paused');
  follow.togglePlay();
  assert.equal(follow.getPlayback().status, 'running');
  follow.restart();
  assert.equal(follow.getPlayback().status, 'ready');
  assert.equal(clock.count, 0);
  follow.setPacing('voice');
  follow.restart();
  assert.equal(follow.getPlayback().status, 'running');
  events.pagehide();
});

test('the wheel glides, adds up quick turns and stops at the ends', () => {
  reduced = false;
  follow.setPacing('voice');
  root.scrollTop = 1000;
  manualScroll(100);
  assert.equal(root.scrollTop, 1000);
  const steps = [];
  for (let i = 0; i < 12; i++) { const before = root.scrollTop; clock.step(16); steps.push(root.scrollTop - before); }
  assert.ok(steps.every((s, i) => s > 0 && (!i || s <= steps[i - 1])), 'moves at once and slows down gently');
  assert.ok(root.scrollTop > 1085, 'most of the way within a fifth of a second');
  manualScroll(100);
  manualScroll(100);
  settle();
  assert.equal(root.scrollTop, 1300);
  manualScroll(-9999);
  settle();
  assert.equal(root.scrollTop, 0);
  manualScroll(9999);
  settle();
  assert.equal(root.scrollTop, 4500);
  reduced = true;
  manualScroll(-100);
  assert.equal(root.scrollTop, 4400);
  assert.equal(clock.count, 0);
  reduced = false;
});

test('a jump wins over a wheel that is still gliding', () => {
  follow.setPacing('voice');
  follow.jumpTo(0);
  settle();
  manualScroll(300);
  clock.step(16);
  follow.jumpTo(10);
  settle();
  assert.equal(root.scrollTop, 120 + 5 * 34 + 10 - 500 * 0.26);
});

test('other boxes glide too, without touching the script', () => {
  const box = { scrollTop: 0, scrollHeight: 900, clientHeight: 300 }, before = root.scrollTop;
  assert.equal(glideBox(box, 100), 100);
  clock.step(16);
  assert.ok(box.scrollTop > 0 && box.scrollTop < 100);
  assert.equal(glideBox(box, 9999), 600);
  settle();
  assert.deepEqual([box.scrollTop, root.scrollTop], [600, before]);
});

test('scroll pacing keeps the place at the reading line and has nothing to play', () => {
  state.script = 'A sentence. '.repeat(50);
  Object.assign(doc, parseScript(state.script));
  follow.scriptLoaded();
  follow.setPacing('scroll');
  events.scroll({ target: root });
  assert.equal(doc.pointer, 0, 'only your own scrolling counts');
  root.scrollTop = 340;
  events.wheel({ target: root });
  events.scroll({ target: root });
  assert.equal(root.scrollTop, 340, 'reading the place does not move the text');
  assert.equal(doc.pointer, 20);
  follow.togglePlay();
  follow.startCountdown();
  assert.equal(follow.getPlayback().status, 'ready');
  follow.jumpTo(44);
  assert.equal(doc.pointer, 44);
  settle();
  follow.setPacing('voice');
  events.wheel({ target: root });
  events.scroll({ target: root });
  assert.equal(doc.pointer, 44, 'voice pacing keeps its own place');
  assert.deepEqual([follow.nextPacing(), (follow.setPacing('timed'), follow.nextPacing()), (follow.setPacing('scroll'), follow.nextPacing())], ['timed', 'scroll', 'voice']);
  events.pagehide();
});

test('a fast wheel moves as smoothly as a slow one', () => {
  follow.setPacing('voice');
  const box = { scrollTop: 0, scrollHeight: 9000, clientHeight: 300 };
  const moved = every => {
    settle();
    root.scrollTop = box.scrollTop = 0;
    for (let ms = 0; ms < 160; ms += every) {
      manualScroll(2.5 * every);
      glideBox(box, 2.5 * every);
      clock.step(every);
    }
    return [root.scrollTop, box.scrollTop];
  };
  const [slow, often] = [moved(16), moved(1)];
  for (const i of [0, 1]) assert.ok(often[i] > 0.8 * slow[i], `${often} compared with ${slow}`);
  settle();
});

test('normal scrolling ends a glide in another box', () => {
  const box = { scrollTop: 0, scrollHeight: 900, clientHeight: 300, contains: target => target === box };
  glideBox(box, 200);
  clock.step(16);
  events.wheel({ target: box });
  box.scrollTop = 150;
  settle();
  assert.equal(box.scrollTop, 150);
});

test('in scroll pacing a new layout brings the place back to the reading line, at any time', () => {
  state.script = 'A sentence. '.repeat(50);
  Object.assign(doc, parseScript(state.script));
  follow.scriptLoaded();
  follow.setPacing('scroll');
  for (const wait of [0, 5000]) {
    root.scrollTop = 340;
    events.wheel({ target: root });
    events.scroll({ target: root });
    const top = 120 + Math.floor(doc.pointer / 2) * 34 + 10 - 500 * 0.26;
    clock.step(wait);
    root.scrollTop = 900; // as if larger text had moved everything
    events.resize();
    assert.deepEqual([root.scrollTop, doc.pointer], [top, 20]);
  }
  root.scrollTop = 340;
  events.wheel({ target: root });
  events.scroll({ target: root });
  manualScroll(400);
  clock.step(16);
  events.resize();
  settle();
  assert.equal(root.scrollTop, 120 + 10 * 34 + 10 - 500 * 0.26, 'a glide does not go on to its old place');
  root.scrollTop = 4500;
  events.wheel({ target: root });
  events.scroll({ target: root });
  assert.equal(doc.pointer, 98, 'below the end: the first word of the last line');
  follow.setPacing('voice');
  events.pagehide();
});
