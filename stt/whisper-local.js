const socketClient = require('./socket');

// The local service decodes consecutive binary chunks as one WebM stream.
module.exports = function createWhisperLocal({ url, lang, WebSocket = require('ws') }, emit) {
  return socketClient({
    name: 'Whisper',
    connect: () => new WebSocket(url),
    config: { type: 'config', language: lang, format: 'webm-opus' },
    close: { type: 'close' },
    parse(msg) {
      if (typeof msg.text !== 'string') return;
      return { type: 'transcript', text: msg.text, isFinal: !!msg.is_final, speechFinal: !!msg.is_final };
    },
  }, emit);
};
