const path = require('path');
const { fs, inspect, insist, verify, invalid } = require('./files');
const { offline } = require('./feed');

async function downloadPortable({ exe, url, info, signal, progress, verifying, downloading = () => {}, stall = 60000, fetch = (...args) => require('electron').net.fetch(...args) }) {
  const file = path.join(path.dirname(exe), info.name);
  const part = file + '.part';
  const tagFile = part + '.etag';
  if (path.resolve(file).toLowerCase() === path.resolve(exe).toLowerCase()) throw new Error('The file is in use.');
  for (const name of [file, part, tagFile]) {
    const stat = inspect(name);
    if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new Error('Cannot replace a linked file.');
  }
  if (fs.existsSync(file)) {
    verifying();
    try { await verify(file, info, signal); return file; }
    catch (err) { if (err.code !== 'verification') throw err; } // Usually an unfinished copy. Kept under another name below.
    downloading();
  }

  let offset = inspect(part)?.size || 0;
  const tag = fs.existsSync(tagFile) ? fs.readFileSync(tagFile, 'utf8') : '';
  if (offset > info.size || !tag || tag.startsWith('W/')) offset = 0;
  while (offset < info.size) {
    const headers = offset ? { Range: 'bytes=' + offset + '-', 'If-Range': tag } : {};
    const silent = new AbortController(); // ends a connection that stopped sending
    const timer = setTimeout(() => silent.abort(), stall);
    try {
      const either = signal ? AbortSignal.any([signal, silent.signal]) : silent.signal;
      const response = await fetch(url, { signal: either, headers, cache: 'no-store' }).catch(() => { throw offline(); });
      const etag = response.headers.get('etag') || '';
      if (response.status === 200) offset = 0;
      else if (response.status === 206 && offset) {
        if (etag && etag !== tag) {
          await response.body.cancel();
          offset = 0;
          continue;
        }
        const range = 'bytes ' + offset + '-' + (info.size - 1) + '/' + info.size;
        if (response.headers.get('content-range') !== range) {
          await response.body.cancel();
          throw offline();
        }
      } else {
        await response.body?.cancel();
        throw offline();
      }

      const handle = await fs.promises.open(part, offset ? 'a' : 'w');
      try {
        if (!offset) fs.writeFileSync(tagFile, etag);
        for await (const chunk of response.body) {
          signal?.throwIfAborted();
          timer.refresh();
          if ((offset += chunk.length) > info.size) throw invalid();
          await handle.writeFile(chunk);
          progress(offset, info.size);
        }
        await handle.sync();
      } catch (err) {
        signal?.throwIfAborted();
        if (silent.signal.aborted || err instanceof TypeError || err.code === 'ECONNRESET') throw offline();
        throw err;
      } finally { await handle.close(); }
    } finally { clearTimeout(timer); }
    if (offset !== info.size) throw offline();
  }
  verifying();
  try { await verify(part, info, signal); }
  catch (err) {
    if (err.code === 'verification') fs.unlinkSync(part);
    throw err;
  }
  signal?.throwIfAborted();
  if (inspect(file)) insist(() => fs.renameSync(file, file + '.old-' + Date.now()));
  insist(() => fs.renameSync(part, file));
  fs.rmSync(tagFile, { force: true });
  return file;
}

module.exports = { downloadPortable };
