const path = require('path');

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

const page = require('url').pathToFileURL(path.join(ROOT, 'index.html')).href;
function trusted(frame) {
  return !!frame && !!ctx.win && !ctx.win.isDestroyed()
    && frame === ctx.win.webContents.mainFrame && frame.url === page;
}

module.exports = { ROOT, ctx, send, trusted, page };
