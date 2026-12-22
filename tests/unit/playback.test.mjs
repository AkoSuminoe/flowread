import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeClock } from './helpers/clock.mjs';
import { createPlayback } from '../../renderer/playback.mjs';

test('countdown can be replaced or cancelled without leaking frames', () => {
  const clock = fakeClock();
  const p = createPlayback({ clock });
  assert.equal(p.snapshot().status, 'running');
  p.startCountdown(3);
  p.startCountdown(2);
  assert.equal(clock.count, 1);
  clock.step(1020);
  assert.equal(p.snapshot().countdown, 1);
  p.toggle();
  assert.equal(clock.count, 0);
  p.setPacing('timed');
  assert.equal(p.snapshot().status, 'ready');
  p.startCountdown(1);
  clock.step(1000);
  assert.equal(p.snapshot().status, 'running');
  p.setPacing('voice');
  assert.equal(clock.count, 0);
});

test('timed credit carries across frames and pauses, clamping dropped frames', () => {
  const clock = fakeClock();
  let words = 0;
  const p = createPlayback({ clock, pacing: 'timed', wpm: 137, advance: () => ++words < 138 });
  p.toggle();
  clock.step(5000);
  assert.equal(words, 0);
  p.toggle();
  clock.step(3000);
  p.toggle();
  for (let i = 0; i < 599; i++) clock.step(100);
  assert.equal(words, 137);
  for (let i = 0; i < 5; i++) clock.step(100);
  assert.equal(p.snapshot().status, 'paused');
  assert.equal(clock.count, 0);
});
