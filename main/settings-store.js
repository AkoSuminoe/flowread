const path = require('path');
const fs = require('fs');
const { app } = require('electron');
const { ctx } = require('./context');

const OPACITY_DEFAULT = 0.92;
const OPACITY_MIN = 0.2;
const OPACITY_STEP = 0.08;

let settingsFile = null;
ctx.settings = { displayId: null, bounds: null, opacity: OPACITY_DEFAULT, bindings: {} };

function loadSettings() {
  settingsFile = path.join(app.getPath('userData'), 'settings.json');
  try {
    const data = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    ctx.settings = { ...settings, ...data, bindings: { ...(data.bindings || {}) } };
  } catch { /* first run */ }
  if (typeof ctx.settings.opacity !== 'number') ctx.settings.opacity = OPACITY_DEFAULT;
}

let saveTimer = null;
function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { fs.writeFileSync(settingsFile, JSON.stringify(ctx.settings, null, 2)); } catch { /* ignore */ }
  }, 300);
}

module.exports = { OPACITY_DEFAULT, OPACITY_MIN, OPACITY_STEP, loadSettings, saveSettings };
