const path = require('path');
const { fs, atomic, readJson } = require('./files');

function preferences(input, defaults = { check: true, download: true, installOnQuit: true, notify: true, channel: 'stable' }) {
  const prefs = { ...defaults };
  for (const key of ['check', 'download', 'installOnQuit', 'notify']) {
    if (typeof input?.[key] === 'boolean') prefs[key] = input[key];
  }
  if (['stable', 'beta'].includes(input?.channel)) prefs.channel = input.channel;
  return prefs;
}

function createState(dir, version, result) {
  const file = path.join(dir, 'update-state.json');
  const logFile = path.join(dir, 'logs', 'updates.log');
  function log(event) {
    // Only internal state names and error categories enter the log.
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      const line = new Date().toISOString() + ' ' + event + '\n';
      if ((fs.statSync(logFile, { throwIfNoEntry: false })?.size || 0) + line.length > 256 * 1024) {
        fs.renameSync(logFile, logFile + '.1');
      }
      fs.appendFileSync(logFile, line);
    } catch { /* Logging is optional. */ }
  }

  let data;
  try { data = readJson(file); } catch { log('state unreadable'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) data = {};
  if (!Array.isArray(data.failed)) data.failed = [];
  data.seen ||= version;
  if (result && !result.ok && !result.untouched && !data.failed.includes(result.to)) data.failed.push(result.to);
  function save() {
    try { atomic(file, data); return true; }
    catch { log('state write failed'); return false; }
  }
  function changelog() {
    for (const root of [path.join(__dirname, '../..'), process.resourcesPath]) {
      if (!root) continue;
      try { return require('fs').readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8').replace(/^[^]*?(?=^## \d)/m, ''); }
      catch { /* The changelog may be packaged outside app.asar. */ }
    }
    return '';
  }
  function whatsNew() {
    if (data.seen === version) return null;
    const sections = changelog().split(/^##[ \t]+/m).slice(1);
    const section = sections.find(s => s.split(/\s/)[0] === version);
    return { version, notes: section?.split('\n').slice(1).join('\n').trim() || '' };
  }
  return { data, log, save, changelog, whatsNew, dismissWhatsNew() { data.seen = version; save(); } };
}

module.exports = { createState, preferences };
