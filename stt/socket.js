const LIMIT = 512 * 1024;

module.exports = function socketClient({ connect, retry, config, keepAlive, close, parse, name }, emit) {
  let socket, deadline, heartbeat;
  let queue = [], bytes = 0;

  function stop() {
    clearTimeout(deadline);
    clearInterval(heartbeat);
    queue = [];
    bytes = 0;
    const old = socket;
    socket = null;
    if (!old) return;
    if (old.readyState === 1) {
      try {
        old.send(JSON.stringify(close));
        old.close();
        return;
      } catch { /* Fall through to immediate shutdown. */ }
    }
    old.terminate();
  }

  function fail(message) {
    stop();
    emit({ type: 'status', state: 'error', fatal: true, message });
  }

  function send(buf) {
    if (!socket || !buf.length) return;
    if (socket.readyState === 0) {
      bytes += buf.length;
      if (bytes > LIMIT || queue.length >= 100) return fail('Too much audio is waiting to connect.');
      queue.push(buf);
    } else if (socket.readyState === 1) {
      if (socket.bufferedAmount + buf.length > LIMIT) return fail('The connection is too slow to send audio.');
      try { socket.send(buf); } catch { fail('Could not send audio.'); }
    }
  }

  function open() {
    const sock = socket = connect();
    sock.on('open', () => {
      if (socket !== sock) return;
      clearTimeout(deadline);
      if (config) send(JSON.stringify(config));
      for (const chunk of queue) send(chunk);
      queue = [];
      bytes = 0;
      if (socket !== sock) return;
      if (keepAlive) heartbeat = setInterval(() => send(JSON.stringify(keepAlive)), 8000);
      emit({ type: 'status', state: 'open' });
    });
    sock.on('message', (data, binary) => {
      if (socket !== sock || binary) return;
      let event;
      try { event = parse(JSON.parse(data.toString())); } catch { return; }
      if (event) emit(event);
    });
    sock.on('unexpected-response', (_request, res) => {
      if (socket !== sock) return;
      if (retry?.(res.statusCode)) {
        socket = null;
        sock.terminate();
        try { open(); } catch { fail('Could not reconnect to ' + name + '.'); }
        return;
      }
      fail(name + ' rejected the connection (HTTP ' + res.statusCode + '). Check your settings.');
    });
    sock.on('error', () => {
      if (socket === sock) emit({ type: 'status', state: 'error', message: 'Could not connect to ' + name + '.' });
    });
    sock.on('close', () => {
      if (socket !== sock) return;
      socket = null;
      stop();
      emit({ type: 'status', state: 'closed', message: name + ' disconnected.' });
    });
  }

  function start() {
    deadline = setTimeout(() => fail(name + ' took too long to connect.'), 10000);
    try { open(); } catch (error) { stop(); throw error; }
  }

  return { start, send, stop };
};
