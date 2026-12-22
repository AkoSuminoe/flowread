const path = require('path');
const fs = require('fs');
const { app } = require('electron');
const { ctx } = require('./context');
const { preferences } = require('./updater/state');
const { insist } = require('./updater/files');

const OPACITY_DEFAULT = 0.92;
const OPACITY_MIN = 0.2;
const OPACITY_STEP = 0.08;
const DEFAULT_PREFIX = 'CommandOrControl+Shift+Alt';
const SCROLL_KEYS = ['alt', 'ctrl+alt', 'ctrl+shift', 'off'];
let settingsFile, saveTimer;

function atomicWrite(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(data, null, 2), { flush: true });
  insist(() => fs.renameSync(temp, file));
}

function validBounds(b) {
  return b && ['x', 'y', 'width', 'height'].every(k => Number.isInteger(b[k]) && Math.abs(b[k]) < 1000000)
    && b.width >= 260 && b.height >= 140;
}

function validate(data, legacy) {
  const bindings = {};
  for (const [id, value] of Object.entries(data.bindings || {})) {
    if (/^([a-z]+(-[a-z]+)*|goto-slide:\d+)$/.test(id)
      && (value === null || (typeof value === 'string' && value.trim() && value.length <= 128))) bindings[id] = value;
  }
  const b = data.bounds;
  return {
    updates: preferences(data.updates),
    displayId: Number.isSafeInteger(data.displayId) ? data.displayId : null,
    bounds: validBounds(b) ? { x: b.x, y: b.y, width: b.width, height: b.height } : null,
    opacity: Number.isFinite(data.opacity) ? Math.max(OPACITY_MIN, Math.min(1, data.opacity)) : OPACITY_DEFAULT,
    bindings,
    hideFromCapture: data.hideFromCapture !== false,
    scrollKey: SCROLL_KEYS.includes(data.scrollKey) ? data.scrollKey : 'alt',
    hotkeyPrefix: typeof data.hotkeyPrefix === 'string' && /^(?:CommandOrControl|CmdOrCtrl|Ctrl|Control|Alt|Shift|Super)(?:\+(?:CommandOrControl|CmdOrCtrl|Ctrl|Control|Alt|Shift|Super))*$/i.test(data.hotkeyPrefix)
      ? data.hotkeyPrefix : legacy ? 'CommandOrControl+Alt' : DEFAULT_PREFIX,
  };
}

ctx.settings = validate({}, false);

function loadSettings() {
  clearTimeout(saveTimer);
  const dir = app.getPath('userData');
  const file = path.join(dir, 'settings.json');
  settingsFile = file;
  let data = {}, legacy = false;
  try {
    const raw = insist(() => fs.readFileSync(file, 'utf8'));
    try {
      const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
      data = parsed;
    } catch {
      fs.renameSync(file, file + '.corrupt-' + Date.now());
    }
    legacy = !Object.hasOwn(data, 'hotkeyPrefix') && !Object.hasOwn(data, 'hideFromCapture') && fs.existsSync(file);
    if (legacy) {
      const backup = path.join(dir, 'settings.v1.json');
      if (!fs.existsSync(backup)) fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL);
    }
  } catch (err) {
    if (err.code !== 'ENOENT') settingsFile = null;
  }
  ctx.settings = validate(data, legacy);
  if (legacy) flushSettings();
}

function flushSettings() {
  clearTimeout(saveTimer);
  if (!settingsFile) return;
  try { atomicWrite(settingsFile, ctx.settings); }
  catch { console.warn('Could not save settings.'); }
}

function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSettings, 300);
}

module.exports = { SCROLL_KEYS, OPACITY_DEFAULT, OPACITY_MIN, OPACITY_STEP, loadSettings, saveSettings, flushSettings, atomicWrite, validBounds };
