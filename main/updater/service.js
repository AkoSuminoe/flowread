const path = require('path');
const { createFeed, trust } = require('./feed');
const { openEnvelope, compareVersions } = require('./manifest');
const { fs, verify } = require('./files');
const { preferences, createState } = require('./state');
const { downloadInstalled } = require('./installed-download');
const { downloadPortable } = require('./portable-download');

const messages = {
  offline: 'Could not reach the update server. Try again later.',
  verification: 'The update could not be verified, so it was not installed.',
  signature: 'This release is not signed by FlowRead, so it was ignored.',
  space: 'There is not enough disk space to update.',
  blocked: 'This version failed before. Choose retry to try again.',
  prepare: 'Could not prepare the update.',
  failed: 'Could not complete the update.',
};

function createService({
  dir, currentVersion, supported, canInstall = false, portableExe, dataFallback = false,
  prefs, savePrefs, push = () => {}, result = null, consumeResult, prepare, revealFile, openPage,
  feed = createFeed(), identity = trust, download = portableExe ? downloadPortable : downloadInstalled,
  statfs = fs.promises.statfs, cacheDir = dir, installDir = cacheDir,
}) {
  const portable = !!portableExe;
  const store = createState(dir, currentVersion, result);
  const { data, save, log } = store;
  if (save() && result) consumeResult?.();
  const status = {
    supported, portable, canInstall: supported && !portable && canInstall, currentVersion, dataFallback,
    prefs: preferences(prefs), result, lastCheck: data.lastCheck || null,
    state: 'idle', error: null, progress: null, latestVersion: null, date: null, size: null, notes: '',
  };
  const able = () => portable ? !dataFallback : status.canInstall;
  const get = () => ({ ...status, prefs: { ...status.prefs } });
  let release, readyFile, active, timer, stopped = false, busy = false, deferred = false;
  const asset = m => portable ? m.files.portable : m.files.setup;

  function change(state, code) {
    if (state !== status.state || code) log(state + (code ? ' ' + code : ''));
    status.state = state;
    status.error = code ? { code, message: messages[code] } : null;
    if (state !== 'downloading') status.progress = null;
    push(get());
  }

  function select(candidate) {
    release = candidate;
    readyFile = null;
    deferred = false;
    const m = candidate?.manifest;
    status.latestVersion = m?.version || null;
    status.notes = m?.notes || '';
    status.date = m?.date || null;
    status.size = m ? asset(m).size : null;
  }

  async function run(task) {
    if (stopped || active || !supported || status.state === 'installing') return get();
    active = new AbortController();
    try { await task(active.signal); }
    catch (err) {
      if (active.signal.aborted) change(readyFile ? 'ready' : release ? 'available' : 'idle');
      else {
        const code = err.code === 'ENOSPC' ? 'space' : Object.hasOwn(messages, err.code) ? err.code : 'failed';
        if (code === 'verification' && release) {
          if (!data.failed.includes(status.latestVersion)) data.failed.push(status.latestVersion);
          delete data.cache;
          save();
        }
        change(readyFile ? 'ready' : code === 'offline' ? 'offline' : 'failed', code);
      }
    } finally { active = null; }
    return get();
  }

  async function fromCache(signal) {
    const cache = data.cache;
    if (!cache || cache.version !== status.latestVersion || !fs.existsSync(cache.file)) return false;
    if (portable && path.dirname(cache.file) !== path.dirname(portableExe)) return false;
    change('verifying');
    try { await verify(cache.file, asset(release.manifest), signal); }
    catch (err) {
      if (err.code !== 'verification') throw err;
      delete data.cache; // Damaged after it was checked: download it again.
      save();
      change('available');
      return false;
    }
    signal.throwIfAborted();
    readyFile = cache.file;
    change('ready');
    return true;
  }

  // The recovery copy and the installed app can be on different drives.
  async function roomFor(info) {
    for (const folder of portable ? [path.dirname(portableExe)] : new Set([cacheDir, installDir])) {
      const { bavail, bsize } = await statfs(folder);
      if (bavail * bsize < info.size + (portable ? 0 : 900 * 1024 ** 2)) return false;
    }
    return true;
  }

  async function transfer(signal, automatic = false) {
    if (!release || readyFile || !able()) return;
    if (data.failed.includes(status.latestVersion)) return change('failed', 'blocked');
    if (await fromCache(signal)) return;
    if (automatic && (!status.prefs.download || portable)) return;
    if (automatic && busy) { deferred = true; return; }
    const { manifest, base, envelope } = release;
    const info = asset(manifest);
    if (!await roomFor(info)) throw Object.assign(new Error(), { code: 'space' });
    signal.throwIfAborted();
    if (automatic && (busy || !status.prefs.download)) { deferred = busy; return; }
    change('downloading');
    const file = await download({
      url: base + info.name, info, manifest, exe: portableExe, signal,
      progress(transferred, total) {
        status.progress = { transferred, total, percent: Math.min(100, transferred * 100 / total) };
        push(get());
      },
      verifying: () => change('verifying'),
      downloading: () => change('downloading'),
    });
    signal.throwIfAborted();
    if (!portable) {
      change('verifying');
      await verify(file, info, signal);
    }
    signal.throwIfAborted();
    data.cache = { version: manifest.version, envelope, file };
    save();
    readyFile = file;
    change('ready');
  }

  async function discover(signal, retry = false) {
    change('checking');
    let candidate;
    try { candidate = await feed.check(status.prefs.channel, currentVersion, signal); }
    catch (err) {
      if (err.code === 'offline' || signal.aborted) throw err;
      select(null);
      change('failed', 'signature');
      return;
    } finally {
      if (!signal.aborted) {
        status.lastCheck = data.lastCheck = Date.now();
        save();
      }
    }
    signal.throwIfAborted();
    select(candidate);
    if (data.cache && data.cache.version !== status.latestVersion) { // Replaced or withdrawn.
      delete data.cache;
      save();
    }
    if (!candidate) return change('current');
    change('available');
    if (retry) clearFailure();
    await transfer(signal, true);
  }

  function clearFailure() {
    data.failed = data.failed.filter(v => v !== status.latestVersion);
    save();
  }

  function start() {
    if (!supported || stopped || timer) return;
    function tick() {
      if (stopped) return;
      timer = setTimeout(tick, 6 * 3600000);
      timer.unref?.();
      if (status.prefs.check) run(discover);
    }
    timer = setTimeout(tick, 10000);
    timer.unref?.();
    if (!data.cache || !able()) return;
    return run(async signal => {
      let manifest;
      try { manifest = openEnvelope(data.cache.envelope, identity); }
      catch { delete data.cache; save(); return; }
      if (compareVersions(manifest.version, currentVersion) <= 0 || data.failed.includes(manifest.version)
          || (status.prefs.channel === 'stable' && manifest.channel !== 'stable')) return;
      if (data.cache.version !== manifest.version || !fs.existsSync(data.cache.file)) return;
      select({ manifest, envelope: data.cache.envelope, base: feed.releases + '/download/v' + manifest.version + '/' });
      if (await fromCache(signal)) return;
      select(null);
      change('idle');
    });
  }

  function setPrefs(partial) {
    const next = preferences(partial, status.prefs);
    if (next.channel !== status.prefs.channel && status.state !== 'installing') {
      active?.abort();
      select(null);
      change('idle');
    }
    status.prefs = next;
    savePrefs?.(next);
    push(get());
    return get();
  }

  async function install(restart = true) {
    if (active || !status.canInstall || status.state !== 'ready') return { ok: false, error: 'No update is ready.' };
    change('installing');
    try {
      // The drive may have filled up since the download. A rollback needs room too.
      if (!await roomFor(asset(release.manifest))) {
        change('ready', 'space');
        return { ok: false, error: messages.space };
      }
      await prepare({ installer: readyFile, envelope: release.envelope, restart });
      return { ok: true };
    } catch {
      change('ready', 'prepare');
      return { ok: false, error: messages.prepare };
    }
  }

  return {
    get, start, install, setPrefs,
    setInstallable(value) {
      status.canInstall = supported && !portable && value;
      push(get());
      start();
    },
    stop() { stopped = true; clearTimeout(timer); active?.abort(); },
    check() { status.result = null; return run(discover); },
    cancel() { deferred = false; active?.abort(); return get(); },
    download() { status.result = null; return run(signal => transfer(signal)); },
    retry() {
      status.result = null;
      return run(signal => {
        if (!release) return discover(signal, true);
        clearFailure();
        return transfer(signal);
      });
    },
    setBusy(value) {
      busy = value === true;
      if (!busy && deferred) { deferred = false; return run(signal => transfer(signal, true)); }
    },
    reveal() { if (portable && readyFile) revealFile(readyFile); },
    openReleases: () => openPage(feed.releases),
    whatsNew: store.whatsNew, dismissWhatsNew: store.dismissWhatsNew, changelog: store.changelog,
  };
}

module.exports = { createService };
