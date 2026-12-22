const socketClient = require('./socket');

module.exports = function createDeepgram({ apiKey, lang, keyterms = [], WebSocket = require('ws') }, emit) {
  return socketClient({
    name: 'Deepgram',
    connect() {
      const params = new URLSearchParams({
        model: 'nova-3', language: lang, punctuate: 'true', smart_format: 'true',
        interim_results: 'true', endpointing: '700',
      });
      for (const term of keyterms) params.append('keyterm', term);
      return new WebSocket('wss://api.deepgram.com/v1/listen?' + params, {
        headers: { Authorization: 'Token ' + apiKey },
      });
    },
    retry(code) {
      if (code !== 400 || !keyterms.length) return false;
      keyterms = [];
      return true;
    },
    keepAlive: { type: 'KeepAlive' },
    close: { type: 'CloseStream' },
    parse(msg) {
      if (msg.type !== 'Results') return;
      const alt = msg.channel?.alternatives?.[0];
      const words = (alt?.words || []).map(({ word, start, end, confidence }) => ({ word, start, end, confidence }));
      return {
        type: 'transcript', text: alt?.transcript || '', isFinal: !!msg.is_final,
        speechFinal: !!msg.speech_final, start: msg.start, duration: msg.duration, words,
      };
    },
  }, emit);
};
