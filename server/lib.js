const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const nodemailer = require('nodemailer');
const db = require('./db');
const config = require('./config');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const token = (bytes = 24) => crypto.randomBytes(bytes).toString('base64url');

const parseJson = (s, fallback) => { if (!s) return fallback; try { return JSON.parse(s); } catch { return fallback; } };

// Money is stored as integer cents.
const toCents = (v) => {
  const n = Number(String(v ?? '').replace(/[$,\s]/g, ''));
  if (!Number.isFinite(n) || n < 0) fail(400, 'Enter a valid dollar amount.');
  return Math.round(n * 100);
};
const money = (cents) => '$' + (Number(cents || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

function str(v, max = 255, { required = false, label = 'This field' } = {}) {
  const s = (v ?? '').toString().trim();
  if (required && !s) fail(400, `${label} is required.`);
  return s.slice(0, max);
}

async function audit(req, action, entity, entityId, details) {
  await db.q('INSERT INTO audit_log (association_id, user_id, action, entity, entity_id, details, by_creator) VALUES (?,?,?,?,?,?,?)', [
    req.a ? req.a.id : (req.auditAssociationId || null), req.user ? req.user.id : null, action, entity || null, entityId || null, details ? JSON.stringify(details) : null,
    req.creator ? 1 : 0,
  ]);
}

// The app's creator: you, the person who runs the installation. Works across every HOA that has not
// switched creator support access off.
function isCreator(user) {
  if (!user) return false;
  if (config.creatorEmails.length) return config.creatorEmails.includes(String(user.email || '').toLowerCase());
  return !!user.is_creator;
}

// Notify everyone in an HOA who has one of the given roles (in-app).
async function notifyRoles(assocId, roles, title, link, body, excludeUserId) {
  const users = await db.q(
    `SELECT DISTINCT user_id FROM memberships WHERE association_id=? AND active=1 AND role IN (?) AND user_id<>?`, [assocId, roles, excludeUserId || 0]);
  for (const u of users) {
    await db.q('INSERT INTO notifications (association_id, user_id, title, body, link) VALUES (?,?,?,?,?)', [assocId, u.user_id, title, body || null, link || null]);
  }
  return users.length;
}
async function notifyUser(assocId, userId, title, link, body) {
  if (!userId) return;
  await db.q('INSERT INTO notifications (association_id, user_id, title, body, link) VALUES (?,?,?,?,?)', [assocId, userId, title, body || null, link || null]);
}

// Email. Without SMTP settings, messages are recorded in the outbox as "logged".
let transport = null;
function mailer() {
  if (!config.smtp.host) return null;
  if (!transport) {
    transport = nodemailer.createTransport({
      host: config.smtp.host, port: config.smtp.port, secure: config.smtp.port === 465,
      auth: { user: config.smtp.user, pass: config.smtp.pass },
    });
  }
  return transport;
}
async function sendEmail(assocId, to, subject, text, opts = {}) {
  const t = mailer();
  let status = 'logged', error = null;
  if (t) {
    try { await t.sendMail({ from: config.smtp.from.includes('<') ? config.smtp.from : `${config.appName} <${config.smtp.from}>`, to, subject, text, ...(opts.replyTo ? { replyTo: opts.replyTo } : {}) }); status = 'sent'; }
    catch (e) { status = 'failed'; error = e.message; }
  } else if (!config.isProd) {
    console.log(`[email logged] to=${to} subject=${subject}`);
  }
  const r = await db.q('INSERT INTO outbox (association_id, to_email, subject, body, status, error) VALUES (?,?,?,?,?,?)', [assocId, to, subject, text, status, error]);
  return { status, error, outboxId: r.insertId };
}

// File uploads: saved to UPLOAD_DIR/<association>/<random>, metadata in `files`.
fs.mkdirSync(config.uploadDir, { recursive: true });
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      const dir = path.join(config.uploadDir, String(req.a ? req.a.id : 'tmp'));
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (req, file, cb) => cb(null, token(18) + path.extname(file.originalname || '').slice(0, 10).toLowerCase()),
  }),
  limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 20 },
});
// The calendar year of a date in the HOA's time zone.
const yearIn = (date, tz) => Number(new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'America/New_York', year: 'numeric' }).format(date || new Date()));

// Files filed in a folder also carry a year, so folders can be organized by year.
async function saveFile(req, file, { folderId = null, module = null, visibility = 'staff', year = null, subfolderId = null } = {}) {
  if (!file) return null;
  const key = path.relative(config.uploadDir, file.path);
  const yr = Number(year) || yearIn(new Date(), req.a.timezone);
  const r = await db.q(
    'INSERT INTO files (association_id, folder_id, module, name, mime, size_bytes, storage_key, visibility, uploaded_by, year, subfolder_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    [req.a.id, folderId, module, file.originalname.slice(0, 255), file.mimetype, file.size, key, visibility, req.user.id, yr, subfolderId]);
  await audit(req, 'file.upload', 'file', r.insertId, { name: file.originalname, module, folderId, year: yr });
  return r.insertId;
}
// Only the creator may do this: removes the stored bytes as well as the row.
async function purgeFileBytes(row) {
  try { fs.unlinkSync(filePath(row)); } catch { /* already gone */ }
}
// Sends a stored file. Only types a browser shows safely (PDF, common pictures, plain text) open in the
// browser; anything else (HTML, SVG, scripts) downloads as plain bytes, so an uploaded file can never run
// as a page on the app's or the community website's address. The sandbox policy is a second lock.
const INLINE_TYPES = /^(application\/pdf|image\/(png|jpeg|gif|webp)|text\/plain)$/;
function sendStoredFile(res, f, p, { download = false } = {}) {
  const mime = String(f.mime || '').toLowerCase().split(';')[0].trim();
  const inline = !download && INLINE_TYPES.test(mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', 'sandbox');
  res.setHeader('Content-Type', inline ? mime : 'application/octet-stream');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name || 'file')}`);
  fs.createReadStream(p).pipe(res);
}

// Counts tries per key (for example a sign-in email or an IP address) in a sliding window, in memory.
// Returns true when the limit is passed. Used to slow down password and code guessing.
const tries = new Map();
function tooMany(key, max, windowMs) {
  const now = Date.now();
  const list = (tries.get(key) || []).filter((t) => now - t < windowMs);
  list.push(now); tries.set(key, list);
  if (tries.size > 20000) for (const [k, v] of tries) if (!v.some((t) => now - t < windowMs)) tries.delete(k);
  return list.length > max;
}
function limit(key, max, windowMs, message) {
  if (tooMany(key, max, windowMs)) fail(429, message || 'Too many tries. Wait a few minutes and try again.');
}

function filePath(row) {
  const p = path.resolve(config.uploadDir, row.storage_key);
  if (!p.startsWith(path.resolve(config.uploadDir))) fail(400, 'Bad file path.');
  return p;
}

// Time: the database stores UTC. The API sends ISO strings ending in Z.
const fromSql = (s) => (s ? new Date(String(s).replace(' ', 'T') + (String(s).length <= 10 ? 'T12:00:00Z' : 'Z')) : null);
const iso = (s) => (s ? fromSql(s).toISOString() : null);
const sqlDate = (date) => date.toISOString().slice(0, 19).replace('T', ' ');
function tzOffsetMs(date, tz) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(date).reduce((a, x) => ((a[x.type] = x.value), a), {});
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - date.getTime();
}
// 'YYYY-MM-DDTHH:MM' in the HOA's time zone -> Date (UTC)
function localToUtc(local, tz) {
  const m = String(local || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (!m) fail(400, 'Enter a valid date and time.');
  const base = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
  let guess = base;
  for (let i = 0; i < 2; i++) guess = base - tzOffsetMs(new Date(guess), tz);
  return new Date(guess);
}
const fmtDateTime = (d, tz) => (d ? (d instanceof Date ? d : fromSql(d)).toLocaleString('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
const fmtDate = (d, tz) => (d ? (d instanceof Date ? d : fromSql(d)).toLocaleDateString('en-US', { timeZone: tz, month: 'short', day: 'numeric', year: 'numeric' }) : '');

module.exports = { HttpError, fail, wrap, token, parseJson, toCents, money, str, audit, isCreator, notifyRoles, notifyUser, sendEmail, upload, saveFile, yearIn, purgeFileBytes, filePath, sendStoredFile, tooMany, limit, fromSql, iso, sqlDate, localToUtc, fmtDateTime, fmtDate };
