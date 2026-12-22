const WebSocket = require('ws');

// Client for a local faster-whisper service (e.g. large-v3-turbo on CUDA + Silero VAD).
//
// Wire protocol the Python service must implement:
//   1. On connect the client sends one text frame: {"type":"config","language":"en","format":"webm-opus"}
//   2. Then binary frames: consecutive audio/webm;codecs=opus chunks (250 ms each).
//      The first chunk contains the WebM header, so decode the concatenated stream
//      (e.g. PyAV / ffmpeg pipe -> 16 kHz mono PCM), run Silero VAD, transcribe.
//   3. Server sends text frames: {"text":"...", "is_final":false}  (interim, full segment so far)
//                                {"text":"...", "is_final":true}   (segment finalized; next segment starts fresh)
//   4. Client sends {"type":"close"} before closing.
module.exports = function createWhisperLocal({ url, lang }, emit) {
  let ws = null;
  let queue = [];
  let stopping = false;

  function start() {
    ws = new WebSocket(url);

    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'config', language: lang, format: 'webm-opus' }));
      for (const buf of queue) ws.send(buf);
      queue = [];
      emit({ type: 'status', state: 'open' });
    });

    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      let msg;
      try { msg = JSON.parse(data.toString()); } catch { return; }
      if (typeof msg.text !== 'string') return;
      const isFinal = !!msg.is_final;
      emit({ type: 'transcript', text: msg.text, isFinal, speechFinal: isFinal });
    });

    ws.on('error', (err) => !stopping && emit({ type: 'status', state: 'error', message: `Whisper service: ${err.message}` }));

    ws.on('close', (code) => {
      if (!stopping) emit({ type: 'status', state: 'closed', message: `Whisper service closed (${code})` });
      ws = null;
    });
  }

  function send(buf) {
    if (!ws) return;
    if (ws.readyState === WebSocket.OPEN) ws.send(buf);
    else if (ws.readyState === WebSocket.CONNECTING) queue.push(buf);
  }

  function stop() {
    stopping = true;
    queue = [];
    if (!ws) return;
    try {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'close' }));
      ws.close();
    } catch { /* ignore */ }
    ws = null;
  }

  return { start, send, stop };
};
