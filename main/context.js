const path = require('path');

const ROOT = path.join(__dirname, '..');

// Mutable state shared by the main-process modules.
const ctx = {
  win: null,
  ghost: false,
  settings: null,
  capturing: false,
};

function send(channel, ...args) {
  if (ctx.win && !ctx.win.isDestroyed()) ctx.win.webContents.send(channel, ...args);
}

module.exports = { ROOT, ctx, send };
