// Authenticator-app codes (TOTP, RFC 6238): the 6-digit codes from Google Authenticator, Microsoft
// Authenticator, 1Password and similar. Built on Node's crypto, so nothing extra is installed.
const crypto = require('crypto');

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}
function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, value = 0; const out = [];
  for (const ch of clean) {
    value = (value << 5) | ALPHABET.indexOf(ch); bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

function hotp(secretB32, counter) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', base32Decode(secretB32)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1e6).padStart(6, '0');
}

const step = (ms = Date.now()) => Math.floor(ms / 30000);

// Returns the matching time step (to refuse a code used twice), or null. Allows one step of clock drift.
function verify(secretB32, code, { now = Date.now(), lastStep = null } = {}) {
  const c = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const s = step(now);
  for (const t of [s, s - 1, s + 1]) {
    if (lastStep != null && t <= Number(lastStep)) continue;
    const want = hotp(secretB32, t);
    if (crypto.timingSafeEqual(Buffer.from(want), Buffer.from(c))) return t;
  }
  return null;
}

const newSecret = () => base32Encode(crypto.randomBytes(20));

function otpauthUri({ secret, account, issuer }) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

module.exports = { base32Encode, base32Decode, hotp, verify, newSecret, otpauthUri, step };
