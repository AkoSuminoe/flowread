const WebSocket = require('ws');

// Deepgram streaming client. Receives webm/opus chunks from MediaRecorder.
// No internal reconnect: a webm stream can't be resumed without its header chunk,
// so on an unexpected close the renderer restarts the whole recorder + session.
module.exports = function createDeepgram({ apiKey, lang, keyterms = [] }, emit) {
  let ws = null;
  let keepAlive = null;
  let queue = [];
  let stopping = false;

  function start() {
    const params = new URLSearchParams({
      model: 'nova-3',
      language: lang,
      punctuate: 'true',
      smart_format: 'true',
      interim_results: 'true',
      endpointing: '700',
    });
    // Keyterm prompting (nova-3): boosts recognition of technical words from the script.
    for (const t of keyterms) params.append('keyterm', t);
    const sock = new WebSocket(`wss://api.deepgram.com/v1/listen?${params}`, {
      headers: { Authorization: `Token ${apiKey}` },
    });
    ws = sock;
    let retried = false;

    sock.on('open', () => {
      emit({ type: 'status', state: 'open' });
      for (const buf of queue) sock.send(buf);
      queue = [];
      keepAlive = setInterval(() => {
        if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ type: 'KeepAlive' }));
      }, 8000);
    });

    sock.on('message', (data) => {
      let msg;
      try { msg = JSON.parse(data.toString()); } catch { return; }
      if (msg.type !== 'Results') return;
      const text = msg.channel?.alternatives?.[0]?.transcript || '';
      emit({ type: 'transcript', text, isFinal: !!msg.is_final, speechFinal: !!msg.speech_final });
    });

    sock.on('unexpected-response', (_req, res) => {
      // A 400 with keyterms set most likely means the keyterm list was refused:
      // retry once without it (queued audio is kept, the socket never opened).
      if (res.statusCode === 400 && keyterms.length && !stopping) {
        keyterms = [];
        retried = true;
        try { sock.terminate(); } catch { /* ignore */ }
        start();
        return;
      }
      // Handshake rejected (bad key, bad params): fatal, don't trigger reconnect loop.
      emit({ type: 'status', state: 'error', message: `Deepgram rejected the connection (HTTP ${res.statusCode}) — check DEEPGRAM_API_KEY` });
      stopping = true;
      try { sock.terminate(); } catch { /* ignore */ }
    });

    sock.on('error', (err) => {
      if (!stopping && !retried && ws === sock) emit({ type: 'status', state: 'error', message: `Deepgram: ${err.message}` });
    });

    sock.on('close', (code) => {
      if (ws !== sock) return; // replaced by a retry
      clearInterval(keepAlive);
      keepAlive = null;
      if (!stopping) emit({ type: 'status', state: 'closed', message: `Deepgram closed (${code})` });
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
    clearInterval(keepAlive);
    queue = [];
    if (!ws) return;
    try {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'CloseStream' }));
      ws.close();
    } catch { /* ignore */ }
    ws = null;
  }

  return { start, send, stop };
};
