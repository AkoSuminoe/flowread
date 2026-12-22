const pkg = require('../../package.json');
const { openEnvelope, compareVersions, parseVersion } = require('./manifest');

const trust = { keys: require('./keys.json'), app: pkg.name };
const limit = 1024 * 1024;

function urls({ owner, repo, url } = pkg.flowread.feed) {
  if (!url) return {
    releases: 'https://github.com/' + owner + '/' + repo + '/releases',
    api: 'https://api.github.com/repos/' + owner + '/' + repo + '/releases',
  };
  const base = new URL(url);
  if (base.protocol !== 'https:' && !(base.protocol === 'http:' && base.hostname === '127.0.0.1')) {
    throw new Error('Unsafe update address.');
  }
  const root = base.href.replace(/\/+$/, '');
  return { releases: root + '/releases', api: root + '/api/releases' };
}

function offline() {
  return Object.assign(new Error('Could not reach the update server.'), { code: 'offline' });
}

async function read(fetch, url, signal) {
  const timeout = AbortSignal.timeout(20000);
  try {
    const response = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout, cache: 'no-store' });
    if (response.status !== 200 || Number(response.headers.get('content-length')) > limit) {
      await response.body?.cancel();
      throw offline();
    }
    const chunks = [];
    let bytes = 0;
    for await (const chunk of response.body) {
      if ((bytes += chunk.length) > limit) throw offline();
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
  } catch {
    signal?.throwIfAborted();
    throw offline();
  }
}

function highest(list, current) {
  let best = current;
  for (const release of list) {
    if (release?.draft || typeof release?.tag_name !== 'string') continue;
    const version = release.tag_name.replace(/^v/, '');
    try {
      parseVersion(version);
      if (compareVersions(version, best) > 0) best = version;
    } catch { /* Other tags are not releases. */ }
  }
  return best === current ? null : best;
}

function createFeed({ config, fetch = (...args) => require('electron').net.fetch(...args), identity = trust } = {}) {
  const { releases, api } = urls(config);
  async function check(channel, current, signal) {
    let tag, listed = true;
    if (channel === 'beta') {
      try { tag = highest(JSON.parse(await read(fetch, api + '?per_page=30', signal)), current); }
      catch { signal?.throwIfAborted(); listed = false; }
    }
    const location = tag ? '/download/v' + tag : '/latest/download';
    const envelope = await read(fetch, releases + location + '/update.json', signal);
    let manifest;
    try { manifest = openEnvelope(envelope, identity); }
    catch (err) {
      if (err.code === 'ERR_NOT_MANIFEST') throw offline();
      throw err;
    }
    if (tag ? manifest.version !== tag : manifest.channel !== 'stable') return null;
    if (compareVersions(manifest.version, current) <= 0) {
      if (!listed) throw offline(); // A newer beta may exist.
      return null;
    }
    return { manifest, envelope, base: releases + '/download/v' + manifest.version + '/' };
  }
  return { check, releases };
}

module.exports = { createFeed, trust, offline };
