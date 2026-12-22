import { api, store, state, doc, emit, on } from './state.mjs';
import { handleTranscript } from './follow.mjs';
import { onAssistTranscript } from './assistant.mjs';
import { refreshMics } from './settings.mjs';

let active;
let generation = 0;
let retryDelay = 1000;
let retryTimer;
let requested = false;

function report(status, message) {
  emit('audio', { status, message });
}

function keyterms() {
  const terms = new Set();
  const names = new Set();
  for (const { raw } of doc.words) {
    const word = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').replace(/['’]s$/, '');
    if (!word || word.length > 64) continue;
    if (/\p{Lu}.*\p{Lu}|\p{N}|\p{L}-\p{L}/u.test(word)) terms.add(word);
    else if (/^\p{Lu}\p{Ll}+/u.test(word)) names.add(word);
    if (terms.size >= 45) break;
  }
  return [...terms, ...names].slice(0, 45);
}

function release() {
  clearTimeout(retryTimer);
  const session = active;
  active = null;
  if (!session) return;
  const recorder = session.recorder;
  if (recorder && recorder.state !== 'inactive') {
    try { recorder.stop(); } catch { /* Tracks are stopped below. */ }
  }
  session.stream?.getTracks().forEach(track => track.stop());
  if (session.started) api.stt.stop().catch(() => {});
}

export function stopAudio() {
  requested = false;
  release();
  report('off');
}

export function restartAudioIfListening() {
  if (requested) return startAudio();
}

function finish(session, message, quiet = false) {
  if (active !== session) return;
  release();
  report(quiet ? 'off' : 'error', message);
}

async function acquire(session) {
  if (state.source !== 'mic') {
    const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
    display.getVideoTracks().forEach(track => track.stop());
    return new MediaStream(display.getAudioTracks());
  }
  const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  if (state.micId) audio.deviceId = { exact: state.micId };
  try {
    return await navigator.mediaDevices.getUserMedia({ audio });
  } catch (err) {
    if (active !== session || !audio.deviceId || !['OverconstrainedError', 'NotFoundError'].includes(err.name)) throw err;
    state.micId = '';
    store.set('micId', '');
    delete audio.deviceId;
    report('connecting', 'Switching to the default microphone.');
    return navigator.mediaDevices.getUserMedia({ audio });
  }
}

function record(session) {
  const recorder = session.recorder = new MediaRecorder(session.stream, { mimeType: 'audio/webm;codecs=opus' });
  const failed = () => finish(session, 'Could not record audio.');
  recorder.onerror = failed;
  recorder.onstop = failed;
  let pending = 0;
  let bytes = 0;
  let chain = Promise.resolve();
  recorder.ondataavailable = ({ data }) => {
    if (!data?.size || active !== session) return;
    bytes += data.size;
    if (++pending > 40 || bytes > 512 * 1024) return finish(session, 'Audio processing fell behind.');
    // The WebM header must reach the service before any later chunks.
    chain = chain.then(async () => {
      if (active !== session) return;
      const buffer = await data.arrayBuffer();
      if (active === session) api.stt.send(new Uint8Array(buffer));
      pending--;
      bytes -= data.size;
    }).catch(failed);
  };
  recorder.start(250);
}

function timed() {
  return state.pacing === 'timed' && state.mode === 'follow';
}

export async function startAudio() {
  requested = true;
  release();
  previousTimed = timed();
  if (previousTimed) return report('off');
  const session = active = { id: ++generation };
  report('connecting');
  try {
    const config = await api.getConfig();
    if (active !== session) return;
    if (config.sttProvider === 'deepgram' && config.keys.deepgram === 'none') {
      return finish(session, 'Add a Deepgram key for voice pacing.', true);
    }
    const stream = await acquire(session);
    if (active !== session) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    session.stream = stream;
    const tracks = stream.getAudioTracks();
    if (!tracks.length || tracks.some(track => track.readyState === 'ended')) {
      return finish(session, 'No audio input is available.', true);
    }
    for (const track of tracks) track.onended = () => finish(session, 'Audio input ended.', true);
    session.started = true;
    const result = await api.stt.start({ keyterms: keyterms(), session: session.id });
    if (active !== session) return;
    if (!result.ok) return finish(session, result.error);
    record(session);
    if (state.panel === 'settings') refreshMics();
  } catch (err) {
    if (active !== session) return;
    if (err.name === 'NotAllowedError') return finish(session, 'Audio permission was denied.', true);
    finish(session, session.started ? 'Could not start recording.' : 'No audio input is available.', !session.started);
  }
}

let previousTimed = timed();
function updatePacing() {
  const next = timed();
  if (previousTimed === next) return;
  previousTimed = next;
  restartAudioIfListening();
}

on('playback', updatePacing);
api.onCommand(name => {
  if (name === 'toggle-mode') setTimeout(updatePacing, 0);
});

api.stt.onEvent(ev => {
  if (ev.state === 'key-changed') return restartAudioIfListening();
  if (!active?.started || (ev.session != null && ev.session !== active.id)) return;
  if (ev.type === 'status') {
    if (ev.fatal) return finish(active, ev.message);
    if (ev.state === 'open') report('live');
    if (ev.state === 'error') report('error', ev.message);
    if (ev.state === 'closed') {
      release();
      retryTimer = setTimeout(startAudio, retryDelay);
      retryDelay = Math.min(15000, retryDelay * 2);
      report('connecting', 'Reconnecting to speech recognition.');
    }
    return;
  }
  if (ev.type !== 'transcript') return;
  retryDelay = 1000;
  emit('transcript', { text: ev.text, isFinal: ev.isFinal });
  if (!state.editing && !state.marking && state.mode === 'follow') handleTranscript(ev);
  onAssistTranscript(ev.text, ev.isFinal);
});
