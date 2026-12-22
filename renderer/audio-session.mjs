import { api, $, store, state, doc } from './state.mjs';
import { status } from './chrome.mjs';
import { followTranscript } from './tracker.mjs';
import { onAssistTranscript } from './assistant.mjs';
import { refreshMics } from './settings.mjs';

let mediaStream = null;
let displayStream = null;
let recorder = null;
let audioGen = 0;
let listening = false;
let retryDelay = 1000;
let retryTimer = null;
let sendChain = Promise.resolve();

function setDot(s) {
  const d = $('dot');
  d.classList.toggle('live', s === 'live');
  d.classList.toggle('connecting', s === 'connecting');
}

// Technical words from the script, sent to Deepgram as keyterms so the tracker
// doesn't lose its place on them (Kepler, k3s, gym-hpa, …).
const TECH = ['wattscale', 'Kubernetes', 'HPA', 'Kepler', 'k3s', 'PPO', 'DQN', 'gym-hpa', 'Stable-Baselines3',
  'Prometheus', 'SRE', 'SLA', 'SDGs', 'Q-learning', 'autoscaler', 'autoscaling', 'testbed', 'Azure'];
function keyterms() {
  const lower = state.script.toLowerCase();
  const out = new Set(TECH.filter((t) => lower.includes(t.toLowerCase())));
  for (const w of doc.words) {
    const t = w.raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').replace(/'s$/, '');
    if (!/\p{L}/u.test(t)) continue;
    if (/\p{Lu}.*\p{Lu}/u.test(t) || /\d/.test(t) || /\p{L}-\p{L}/u.test(t)) out.add(t);
    if (out.size >= 45) break;
  }
  return [...out];
}

function stopAudio() {
  audioGen++;
  clearTimeout(retryTimer);
  listening = false;
  if (recorder && recorder.state !== 'inactive') { try { recorder.stop(); } catch { /* ignore */ } }
  recorder = null;
  for (const s of [mediaStream, displayStream]) if (s) s.getTracks().forEach((t) => t.stop());
  mediaStream = displayStream = null;
  doc.consumed = 0;
  api.stt.stop();
  setDot('off');
}

export function restartAudioIfListening() {
  if (listening || mediaStream) startAudio();
}

export async function startAudio() {
  stopAudio();
  const gen = audioGen;
  setDot('connecting');
  try {
    let stream;
    if (state.source === 'mic') {
      const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
      if (state.micId) audio.deviceId = { exact: state.micId };
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio });
      } catch (err) {
        if (!state.micId || !['OverconstrainedError', 'NotFoundError'].includes(err && err.name)) throw err;
        state.micId = '';
        store.set('micId', '');
        status('Seçili mikrofon bulunamadı, varsayılan mikrofona geçildi', { ms: 5000 });
        delete audio.deviceId;
        stream = await navigator.mediaDevices.getUserMedia({ audio });
      }
    } else {
      const ds = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      displayStream = ds;
      ds.getVideoTracks().forEach((t) => t.stop());
      const audioTracks = ds.getAudioTracks();
      if (!audioTracks.length) throw new Error('Sistem sesi alınamadı');
      stream = new MediaStream(audioTracks);
    }
    if (gen !== audioGen) { stream.getTracks().forEach((t) => t.stop()); return; }
    mediaStream = stream;

    const res = await api.stt.start({ keyterms: keyterms() });
    if (gen !== audioGen) return;
    if (!res.ok) throw new Error(res.error);

    recorder = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus' });
    recorder.ondataavailable = (e) => {
      if (!e.data || !e.data.size || gen !== audioGen) return;
      const blob = e.data;
      // keep chunk order strict: the first chunk carries the WebM header
      sendChain = sendChain.then(async () => {
        const buf = new Uint8Array(await blob.arrayBuffer());
        if (gen === audioGen) api.stt.send(buf);
      }).catch(() => {});
    };
    recorder.start(250);
    listening = true;
    if (state.panel === 'settings') refreshMics();
  } catch (err) {
    setDot('off');
    const msg = err && err.name === 'NotAllowedError'
      ? (state.source === 'mic' ? 'Mikrofon izni reddedildi' : 'Sistem sesi izni reddedildi')
      : (err && err.message) || String(err);
    status(msg, { ms: 0 });
    stopAudio();
  }
}

function scheduleRestart(reason) {
  if (!listening) return;
  const gen = audioGen;
  status(`${reason} — ${Math.round(retryDelay / 1000)} sn içinde yeniden bağlanıyor`, { ms: retryDelay + 500 });
  setDot('connecting');
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => { if (gen === audioGen) startAudio(); }, retryDelay);
  retryDelay = Math.min(retryDelay * 2, 15000);
}

api.stt.onEvent((ev) => {
  if (ev.type === 'status') {
    if (ev.state === 'open') { setDot('live'); $('status').classList.remove('show'); }
    else if (ev.state === 'error') status(ev.message || 'Konuşma tanıma hatası', { ms: 6000 });
    else if (ev.state === 'closed') scheduleRestart(ev.message || 'Konuşma tanıma bağlantısı koptu');
    return;
  }
  if (ev.type !== 'transcript') return;
  retryDelay = 1000;
  if (!state.editing && !state.marking && state.mode === 'follow') followTranscript(ev.text, ev.isFinal);
  else if (ev.isFinal) doc.consumed = 0;
  onAssistTranscript(ev.text, ev.isFinal); // transcript is kept in both modes
});
