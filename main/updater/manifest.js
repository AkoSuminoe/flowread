// The signed description of a release. No dependencies: the release scripts use this file too.
const crypto = require('crypto');

const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-beta\.(0|[1-9]\d*))?$/;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.exe$/;
const HEX256 = /^[0-9a-f]{64}$/;
const BASE64_512 = /^[A-Za-z0-9+/]{86}==$/;
const MAX_SIZE = 1024 ** 3;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function parseVersion(text) {
  const m = VERSION.exec(text);
  if (!m) throw fail('ERR_VERSION', `Not a valid version: ${String(text).slice(0, 40)}`);
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? Infinity : Number(m[4])];
}

// Negative when a is older than b. 1.2.0-beta.1 is older than 1.2.0.
function compareVersions(a, b) {
  const x = parseVersion(a), y = parseVersion(b);
  for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

const channelOf = (version) => (parseVersion(version)[3] === Infinity ? 'stable' : 'beta');

function checkManifest(m, app) {
  if (!m || m.schema !== 1 || m.app !== app) throw fail('ERR_MANIFEST', 'The release description is not for this app.');
  if (m.channel !== channelOf(m.version)) throw fail('ERR_MANIFEST', 'The release channel does not match its version.');
  if (typeof m.notes !== 'string' || m.notes.length > 100000 || Number.isNaN(Date.parse(m.date))) throw fail('ERR_MANIFEST', 'The release description is incomplete.');
  for (const kind of ['setup', 'portable']) {
    const f = m.files?.[kind];
    if (!f || !FILE_NAME.test(f.name) || !HEX256.test(f.sha256) || !BASE64_512.test(f.sha512)
      || !Number.isSafeInteger(f.size) || f.size <= 0 || f.size > MAX_SIZE) throw fail('ERR_MANIFEST', `The ${kind} file description is not valid.`);
  }
  return m;
}

// keys: [{ id, publicKey }], publicKey = base64 SPKI. Nothing in the text is used before its signature is checked.
function openEnvelope(text, { keys, app }) {
  let envelope;
  try { envelope = JSON.parse(text); } catch { throw fail('ERR_NOT_MANIFEST', 'The server did not return a release description.'); }
  if (typeof envelope?.manifest !== 'string' || typeof envelope.signature !== 'string') throw fail('ERR_NOT_MANIFEST', 'The server did not return a release description.');
  const signature = Buffer.from(envelope.signature, 'base64');
  const data = Buffer.from(envelope.manifest, 'utf8');
  const good = keys.some(({ publicKey }) => crypto.verify(null, data, crypto.createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' }), signature));
  if (!good) throw fail('ERR_SIGNATURE', 'The release is not signed by FlowRead.');
  return checkManifest(JSON.parse(envelope.manifest), app);
}

function sealManifest(manifest, privateKeyPem) {
  const text = JSON.stringify(checkManifest(manifest, manifest.app), null, 2);
  const key = crypto.createPrivateKey(privateKeyPem);
  if (key.asymmetricKeyType !== 'ed25519') throw fail('ERR_KEY', 'The signing key must be an Ed25519 key.');
  return JSON.stringify({ manifest: text, signature: crypto.sign(null, Buffer.from(text, 'utf8'), key).toString('base64') }, null, 2) + '\n';
}

module.exports = { parseVersion, compareVersions, channelOf, openEnvelope, sealManifest };
