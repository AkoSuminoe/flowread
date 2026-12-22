const providers = {
  deepgram: require('./deepgram'),
  whisper: require('./whisper-local'),
};

function createProvider(emit, opts = {}) {
  const name = (process.env.STT_PROVIDER || 'deepgram').toLowerCase();
  const factory = providers[name];
  if (!Object.hasOwn(providers, name)) throw new Error(`Unknown STT_PROVIDER "${name}"`);

  if (name === 'deepgram') {
    const keyterms = Array.isArray(opts.keyterms) ? opts.keyterms.map(String).filter(Boolean).slice(0, 50) : [];
    return require('../main/keys').withKey('deepgram', apiKey => {
      if (!apiKey) throw new Error('Add a Deepgram key in settings.');
      return factory({ apiKey, lang: process.env.DEEPGRAM_LANG || 'en', keyterms }, emit);
    });
  }
  return factory({ url: process.env.STT_WS_URL || 'ws://127.0.0.1:8765', lang: process.env.DEEPGRAM_LANG || 'en' }, emit);
}

function providerName() {
  return (process.env.STT_PROVIDER || 'deepgram').toLowerCase();
}

module.exports = { createProvider, providerName };
