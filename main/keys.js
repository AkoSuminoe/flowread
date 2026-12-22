const fs = require('fs');
const path = require('path');
const { app, safeStorage } = require('electron');
const { atomicWrite } = require('./settings-store');

const names = { deepgram: 'DEEPGRAM_API_KEY', anthropic: 'ANTHROPIC_API_KEY' };
const file = () => path.join(app.getPath('userData'), 'keys.json');

function available() {
  try { return safeStorage.isEncryptionAvailable(); } catch { return false; }
}

function read() {
  try { return JSON.parse(fs.readFileSync(file(), 'utf8')); }
  catch (err) {
    if (err.code === 'ENOENT') return {};
    throw err;
  }
}

function stored(name) {
  try {
    const value = read()[name];
    if (value && available()) return safeStorage.decryptString(Buffer.from(value, 'base64'));
  } catch { /* A key encrypted by another account cannot be used. */ }
}

function withKey(name, use) {
  if (!Object.hasOwn(names, name)) throw new Error('Unknown service.');
  return use(stored(name) || process.env[names[name]]?.trim());
}

function status() {
  const result = { encryptionAvailable: available() };
  for (const [name, env] of Object.entries(names)) {
    result[name] = stored(name) ? 'settings' : process.env[env]?.trim() ? 'env' : 'none';
  }
  return result;
}

function set(name, value) {
  const fail = error => ({ ...status(), ok: false, error });
  if (!Object.hasOwn(names, name) || typeof value !== 'string') return fail('Invalid key or service.');
  if (!available()) return fail('Secure key storage is unavailable.');
  try {
    const data = read();
    const next = {};
    for (const service of Object.keys(names)) {
      if (service !== name && data[service]) {
        safeStorage.decryptString(Buffer.from(data[service], 'base64'));
        next[service] = data[service];
      }
    }
    if (value.trim()) next[name] = safeStorage.encryptString(value.trim()).toString('base64');
    atomicWrite(file(), next);
    return { ...status(), ok: true };
  } catch { return fail('Could not save the key securely.'); }
}

module.exports = { status, set, withKey };
