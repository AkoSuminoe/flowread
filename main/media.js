const { session, desktopCapturer, screen } = require('electron');
const { ctx, trusted, isPage } = require('./context');

function setupMediaHandlers() {
  const ses = session.defaultSession;
  function allowed(wc, permission, details, audio) {
    return wc === ctx.win?.webContents && trusted(wc?.mainFrame) && details?.isMainFrame !== false
      && (!details?.requestingUrl || isPage(details.requestingUrl))
      && (permission === 'display-capture' || (permission === 'media' && audio));
  }
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    const types = details?.mediaTypes;
    callback(allowed(wc, permission, details, types?.length === 1 && types[0] === 'audio'));
  });
  ses.setPermissionCheckHandler((wc, permission, origin, details) =>
    (origin === 'file://' || origin === 'file:///' || isPage(origin))
    && allowed(wc, permission, details, details?.mediaType === 'audio'));

  ses.setDisplayMediaRequestHandler(({ frame }, callback) => {
    if (!trusted(frame)) return callback({});
    desktopCapturer.getSources({ types: ['screen'] }).then(sources => {
      const video = sources.find(s => s.display_id === String(screen.getPrimaryDisplay().id)) || sources[0];
      callback(video && trusted(frame) ? { video, audio: 'loopback' } : {});
    }, () => callback({}));
  });
}

module.exports = { setupMediaHandlers };
