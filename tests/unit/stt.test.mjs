import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import deepgram from '../../stt/deepgram.js';
import whisper from '../../stt/whisper-local.js';

function fixture(factory, keyterms = []) {
  const events = [], sockets = [];
  class WebSocket extends EventEmitter {
    readyState = 0;
    bufferedAmount = 0;
    sent = [];
    constructor(url) { super(); this.url = url; sockets.push(this); }
    send(data) { this.sent.push(data); }
    open() { this.readyState = 1; this.emit('open'); }
    close() { this.emit('close'); }
    terminate() { this.close(); }
    reject(statusCode) { this.emit('unexpected-response', null, { statusCode }); }
  }
  const provider = factory({ WebSocket, keyterms, lang: 'en' }, ev => events.push(ev));
  provider.start();
  return { provider, sockets, events, socket: sockets[0] };
}

for (const factory of [deepgram, whisper]) {
  test(factory.name + ' bounds queued and buffered data and rejects handshakes', () => {
    for (const action of ['queue', 'buffer', 'reject']) {
      const { provider, socket, events } = fixture(factory);
      if (action === 'buffer') {
        socket.open();
        socket.bufferedAmount = 524288;
      }
      if (action === 'reject') socket.reject(401);
      else provider.send(Buffer.alloc(action === 'buffer' ? 1 : 524289));
      assert.equal(events.at(-1).fatal, true);
      assert.equal(events.at(-1).state, 'error');
      assert.ok(!events.some(e => e.state === 'closed'));
    }
  });
  test(factory.name + ' has a ten second deadline', t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { events } = fixture(factory);
    t.mock.timers.tick(9999);
    assert.equal(events.length, 0);
    t.mock.timers.tick(1);
    assert.equal(events[0].fatal, true);
  });
}

test('retry preserves WebM header and results include word timings', t => {
  const { socket, sockets, events, provider } = fixture(deepgram, ['FlowRead']);
  t.after(provider.stop);
  const header = Buffer.from('header');
  provider.send(header);
  socket.reject(400);
  assert.doesNotMatch(sockets[1].url, /keyterm/);
  sockets[1].open();
  assert.deepEqual(sockets[1].sent, [header]);
  const words = [{ word: 'hello', start: 1, end: 2, confidence: 0.9 }];
  sockets[1].emit('message', JSON.stringify({ type: 'Results', start: 1, duration: 2, is_final: true,
    channel: { alternatives: [{ transcript: 'Hello', words }] } }));
  assert.deepEqual(events.at(-1), { type: 'transcript', text: 'Hello', start: 1, duration: 2,
    isFinal: true, speechFinal: false, words });
});

test('audio sessions isolate stale starts, release on fatal errors and skip timed input', async t => {
  const { registerHooks } = await import('node:module');
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL?.endsWith('/audio-session.mjs') && specifier !== './state.mjs') {
        const source = 'export function handleTranscript(e){ globalThis.received = e } ' +
          'export function onAssistTranscript() {} export function refreshMics() {}';
        return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(source) };
      }
      return next(specifier, context);
    },
  });
  t.after(() => hooks.deregister());
  let event, recorder, inputCalls = 0, stops = 0;
  const first = Promise.withResolvers();
  const track = { stop() { stops++; } };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const config = { sttProvider: 'deepgram', keys: { deepgram: 'none' } };
  globalThis.window = { overlay: {
    onCommand() {},
    getConfig: async () => config,
    stt: {
      onEvent(fn) { event = fn; },
      start: async () => ({ ok: true }),
      stop: async () => {},
    },
  } };
  navigator.mediaDevices = { getUserMedia: () => ++inputCalls === 1 ? first.promise : stream };
  globalThis.MediaRecorder = class {
    constructor() { recorder = this; }
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; }
  };
  const { doc, state, on } = await import('../../renderer/state.mjs');
  const { startAudio } = await import('../../renderer/audio-session.mjs');
  const reports = [];
  on('audio', ev => reports.push(ev));
  doc.pointer = 19;
  state.pacing = 'timed';
  await startAudio();
  state.pacing = 'voice';
  await startAudio();
  assert.equal(inputCalls, 0);
  assert.equal(reports.at(-1).status, 'off');
  config.keys.deepgram = 'settings';
  const stale = startAudio();
  await new Promise(resolve => setImmediate(resolve));
  await startAudio();
  first.reject(new Error('Device lost'));
  await stale;
  assert.equal(recorder.state, 'recording');
  const result = { type: 'transcript', text: 'Hello', start: 1, isFinal: true };
  event(result);
  assert.equal(globalThis.received, result);
  event({ type: 'status', state: 'error', fatal: true, message: 'Rejected' });
  assert.equal(recorder.state, 'inactive');
  assert.equal(stops, 1);
  assert.equal(reports.at(-1).status, 'error');
  await startAudio();
  track.onended();
  assert.equal(recorder.state, 'inactive');
  await startAudio();
  recorder.onerror();
  assert.equal(stops, 3);
  assert.equal(doc.pointer, 19);
});
