import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { fakeClock } from './helpers/clock.mjs';

const clock = fakeClock();
const events = {};
const root = { classList: { contains: () => true }, clientHeight: 500, scrollTop: 0, contains: () => true };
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
const { scheduleScroll, manualScroll, isManual } = await import('../../renderer/scroll-controller.mjs');
const follow = await import('../../renderer/follow.mjs');
const { parseScript } = await import('../../renderer/script-parser.mjs');
hooks.deregister();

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
  follow.jumpTo(0);
  assert.equal(isManual(), false);
  clock.step(120);
  assert.ok(root.scrollTop > 0 && root.scrollTop < 100);
  clock.step(450);
  assert.equal(root.scrollTop, 0);
  manualScroll(10);
  follow.jumpTo(44);
  assert.equal(root.scrollTop, 10);
  clock.step(450);
  assert.equal(root.scrollTop, 748);
  manualScroll(20);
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
