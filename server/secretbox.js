// Encryption for data the HOA keeps private even from someone who copies the database or the upload folder:
// Legal messages and files, and the QuickBooks connection tokens. AES-256-GCM with a key made from the
// ENCRYPTION_KEY environment variable. Changing or losing ENCRYPTION_KEY makes that data unreadable, so it is
// set once in hPanel and kept somewhere safe.
const crypto = require('crypto');
const config = require('./config');
const { fail } = require('./lib');

const keys = new Map();

function master() {
  const k = String(process.env.ENCRYPTION_KEY || '');
  if (k.length >= 32) return k;
  // Development only: a key made from the session secret, so the app runs without extra setup.
  if (!config.isProd && !k) return `dev-only:${config.sessionSecret}`;
  return null;
}

// True when encryption can be used. Features that need it show a clear message when it is not.
const ready = () => !!master();
const NOT_READY = 'This feature needs ENCRYPTION_KEY (at least 32 characters) set in the hosting settings.';

function key(purpose) {
  if (!keys.has(purpose)) {
    const m = master();
    if (!m) fail(503, NOT_READY);
    keys.set(purpose, crypto.scryptSync(m, `ourhoaoffice:${purpose}`, 32));
  }
  return keys.get(purpose);
}

// Buffer in, buffer out: 12-byte IV, 16-byte tag, then the encrypted bytes.
function sealBuffer(purpose, buf) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(purpose), iv);
  c.setAAD(Buffer.from(purpose));
  const ct = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
}
function openBuffer(purpose, buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 28) throw new Error('Encrypted data is damaged.');
  const d = crypto.createDecipheriv('aes-256-gcm', key(purpose), buf.subarray(0, 12));
  d.setAAD(Buffer.from(purpose));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]);
}

// Text in, text out (stored in a TEXT column as 'v1.' + base64url).
function seal(purpose, text) {
  if (text == null) return null;
  return 'v1.' + sealBuffer(purpose, Buffer.from(String(text), 'utf8')).toString('base64url');
}
function open(purpose, stored) {
  if (stored == null) return null;
  const s = String(stored);
  if (!s.startsWith('v1.')) throw new Error('Unknown encryption format.');
  return openBuffer(purpose, Buffer.from(s.slice(3), 'base64url')).toString('utf8');
}

// One-way fingerprints for tokens and codes we only need to compare.
const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

module.exports = { ready, NOT_READY, seal, open, sealBuffer, openBuffer, hash };
