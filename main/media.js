const { session, desktopCapturer } = require('electron');

function setupMediaHandlers() {
  const ses = session.defaultSession;

  ses.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === 'media' || permission === 'display-capture');
  });
  ses.setPermissionCheckHandler((_wc, permission) => permission === 'media' || permission === 'display-capture');

  // getDisplayMedia() in the renderer lands here. We hand back the primary screen
  // plus loopback (system) audio; the renderer immediately drops the video track.
  ses.setDisplayMediaRequestHandler((_request, callback) => {
    desktopCapturer.getSources({ types: ['screen'] })
      .then((sources) => {
        if (!sources.length) return callback({});
        callback({ video: sources[0], audio: 'loopback' });
      })
      .catch(() => callback({}));
  });
}

module.exports = { setupMediaHandlers };
