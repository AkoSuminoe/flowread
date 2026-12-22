const path = require('path');
const { fileURLToPath } = require('url');

const ROOT = path.join(__dirname, '..');

// Mutable state shared by the main-process modules.
const ctx = {
  win: null,
  ghost: false,
  settings: null,
  capturing: false,
  updates: null,
  startupCheck: false,
  shuttingDown: false,
};

function send(channel, ...args) {
  if (ctx.win && !ctx.win.isDestroyed()) ctx.win.webContents.send(channel, ...args);
}

const file = path.join(ROOT, 'index.html');
// Compare paths, not addresses: Node writes C:\Users\SOMEON~1 as %7E, Chromium keeps the ~.
function isPage(url) {
  try { return path.relative(file, fileURLToPath(url)) === ''; } catch { return false; }
}
function trusted(frame) {
  return !!frame && !!ctx.win && !ctx.win.isDestroyed()
    && frame === ctx.win.webContents.mainFrame && isPage(frame.url);
}

module.exports = { ROOT, ctx, send, trusted, isPage };
