// STT provider registry. Every provider has the same shape:
//   const p = factory(config, emit)
//   p.start(), p.send(Buffer /* audio/webm;codecs=opus chunk */), p.stop()
// and calls emit() with:
//   { type: 'transcript', text, isFinal, speechFinal }
//   { type: 'status', state: 'open' | 'closed' | 'error', message? }
// The renderer only ever sees these events, so swapping providers never touches UI code.

const providers = {
  deepgram: require('./deepgram'),
  whisper: require('./whisper-local'),
};

function createProvider(emit, opts = {}) {
  const name = (process.env.STT_PROVIDER || 'deepgram').toLowerCase();
  const factory = providers[name];
  if (!factory) throw new Error(`Unknown STT_PROVIDER "${name}"`);

  if (name === 'deepgram') {
    if (!process.env.DEEPGRAM_API_KEY) throw new Error('DEEPGRAM_API_KEY missing in .env');
    const keyterms = Array.isArray(opts.keyterms) ? opts.keyterms.map(String).filter(Boolean).slice(0, 50) : [];
    return factory({ apiKey: process.env.DEEPGRAM_API_KEY, lang: process.env.DEEPGRAM_LANG || 'en', keyterms }, emit);
  }
  return factory({ url: process.env.STT_WS_URL || 'ws://127.0.0.1:8765', lang: process.env.DEEPGRAM_LANG || 'en' }, emit);
}

function providerName() {
  return (process.env.STT_PROVIDER || 'deepgram').toLowerCase();
}

module.exports = { createProvider, providerName };
