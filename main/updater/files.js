const fs = process.versions.electron ? require('original-fs') : require('fs');
const path = require('path');
const crypto = require('crypto');

function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (err) {
    if (err.code !== 'ENOENT' && !(err instanceof SyntaxError)) throw err;
    return fallback;
  }
}

function atomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + '.' + crypto.randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temp, JSON.stringify(value), { flag: 'wx', flush: true });
    fs.renameSync(temp, file);
  } finally { fs.rmSync(temp, { force: true }); }
}

let attributes;
function inspect(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return;
  if (process.platform === 'win32') {
    attributes ||= require('koffi').load('kernel32.dll').func('uint32_t __stdcall GetFileAttributesW(str16)');
    if (attributes(file) & 0x400) throw new Error('Cannot update through a linked folder.');
  }
  if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) throw new Error('Unexpected file type.');
  return stat;
}

function invalid() {
  return Object.assign(new Error('The downloaded file could not be verified.'), { code: 'verification' });
}

async function verify(file, info, signal) {
  const stat = inspect(file);
  if (!stat?.isFile() || stat.size !== info.size) throw invalid();
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file, { signal })) hash.update(chunk);
  if (hash.digest('hex') !== info.sha256) throw invalid();
}

module.exports = { fs, readJson, atomic, inspect, verify, invalid };
