const { invalid } = require('./files');
const { offline } = require('./feed');

async function downloadInstalled({ url, info, manifest, signal, progress }, Updater = require('electron-updater').NsisUpdater) {
  const asset = { url, size: info.size, sha512: info.sha512 };
  class SignedProvider {
    setRequestHeaders() {}
    getLatestVersion() {
      return { version: manifest.version, releaseDate: manifest.date, files: [asset], path: url, sha512: info.sha512 };
    }
    resolveFiles() { return [{ url: new URL(url), info: asset }]; }
  }
  const updater = new Updater({ provider: 'custom', updateProvider: SignedProvider });
  updater.logger = null;
  updater.channel = manifest.channel;
  updater.allowDowngrade = false;
  updater.allowPrerelease = manifest.channel === 'beta';
  updater.autoDownload = updater.autoInstallOnAppQuit = updater.autoRunAppAfterInstall = false;
  updater.disableDifferentialDownload = updater.disableWebInstaller = true;
  // Local builds may ship without app-update.yml. Keep publisher verification when present.
  const config = updater.configOnDisk.value.catch(err => {
    if (err.code !== 'ENOENT') throw err;
    return { updaterCacheDirName: 'flowread-updater' };
  });
  updater.configOnDisk = { value: config };
  await config;
  updater.on('download-progress', p => progress(p.transferred, info.size));
  const check = await updater.checkForUpdates();
  signal.throwIfAborted();
  if (!check?.isUpdateAvailable) throw new Error('Update unavailable.');
  const cancel = () => check.cancellationToken.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const [file] = await updater.downloadUpdate(check.cancellationToken);
    return file;
  } catch (err) {
    if (['ERR_CHECKSUM_MISMATCH', 'ERR_UPDATER_INVALID_SIGNATURE'].includes(err.code)) throw invalid();
    if (['ENOSPC', 'EPERM', 'EACCES', 'EBUSY'].includes(err.code)) throw err;
    throw offline();
  } finally { signal.removeEventListener('abort', cancel); }
}

module.exports = { downloadInstalled };
