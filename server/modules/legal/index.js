// Legal: a private place for the board and the association's attorney to talk about legal matters instead of
// email. Only current directors and the attorney get in. The app creator's support access does not reach it,
// and neither do custom permission settings: this rule is fixed in code.
//
// Everything is encrypted (titles, messages, file names and file bytes). Each visit needs a second step: a code
// from an authenticator app, or a 6-digit code sent by email, which unlocks Legal for 12 hours. Notifications and
// emails say only that there is something new. Every look and every post is logged, and every member can read
// the log. Nothing is deleted automatically.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const db = require('../../db');
const L = require('../../lib');
const config = require('../../config');
const box = require('../../secretbox');
const totp = require('../../totp');
const { fail, wrap, str } = L;

const UNLOCK_HOURS = 12;
const STATUS = { open: 'Open', waiting: 'Waiting', closed: 'Closed' };
const LEGAL_ROLES = ['board', 'attorney'];
// Shown in the browser; anything else is offered as a download so it can't run as a page on our address.
const INLINE_TYPES = /^(application\/pdf|image\/(png|jpeg|gif|webp)|text\/plain)$/;

// Files stay in memory until they are encrypted, so no readable copy is ever written to disk.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadMb * 1024 * 1024 } });

// Current directors and the attorney, through their own membership. Creator support access alone is not enough.
function inLegal(req) {
  return !!(req.m && req.m.id && req.m.roles.some((r) => LEGAL_ROLES.includes(r)));
}
function needLegal(req) {
  if (!inLegal(req)) fail(403, 'Legal is only for the board and the association\'s attorney.');
  if (!box.ready()) fail(503, box.NOT_READY);
}
function unlockedUntil(req) {
  const u = req.session.legalUnlock && req.session.legalUnlock[req.a.id];
  return u && u.userId === req.user.id && u.until > Date.now() ? u.until : null;
}
function needUnlocked(req) {
  needLegal(req);
  if (!unlockedUntil(req)) fail(423, 'Enter your code to open Legal.');
}
async function log(req, action, matterId, itemId) {
  await db.q('INSERT INTO legal_access_log (association_id, user_id, matter_id, action, item_id, ip) VALUES (?,?,?,?,?,?)',
    [req.a.id, req.user.id, matterId || null, action, itemId || null, String(req.ip || '').slice(0, 64)]);
}
const enc = (purpose, s) => box.seal(`legal:${purpose}`, s);
const dec = (purpose, s) => { try { return box.open(`legal:${purpose}`, s); } catch { return '(could not be read)'; } };

async function members(aid) {
  return db.q(`SELECT DISTINCT u.id, u.name, u.email FROM memberships m JOIN users u ON u.id=m.user_id
    WHERE m.association_id=? AND m.active=1 AND m.role IN (?)`, [aid, LEGAL_ROLES]);
}

async function secondStep(userId) {
  return db.one('SELECT * FROM user_second_step WHERE user_id=?', [userId]);
}

async function loadMatter(req, id) {
  const m = await db.one('SELECT * FROM legal_matters WHERE id=? AND association_id=?', [id, req.a.id]);
  if (!m) fail(404, 'Matter not found.');
  return m;
}
function matterView(m, extra) {
  return {
    id: m.id, title: dec('title', m.title_enc), status: m.status, statusLabel: STATUS[m.status] || m.status,
    nextDate: m.next_date, nextNote: m.next_note_enc ? dec('note', m.next_note_enc) : '', createdAt: L.iso(m.created_at),
    updatedAt: L.iso(m.updated_at), closedAt: L.iso(m.closed_at), ...extra,
  };
}

function legalDir(aid) {
  const dir = path.join(config.uploadDir, String(aid), 'legal');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
async function saveEncryptedFile(req, matterId, file) {
  const name = path.join(String(req.a.id), 'legal', `${L.token(18)}.bin`);
  legalDir(req.a.id);
  fs.writeFileSync(path.join(config.uploadDir, name), box.sealBuffer('legal:file', file.buffer));
  const r = await db.q('INSERT INTO legal_files (association_id, matter_id, name_enc, mime, size_bytes, storage_key, uploaded_by) VALUES (?,?,?,?,?,?,?)',
    [req.a.id, matterId, enc('filename', (file.originalname || 'file').slice(0, 255)), String(file.mimetype || '').slice(0, 120), file.size, name, req.user.id]);
  return r.insertId;
}
function readEncryptedFile(row) {
  const p = L.filePath(row);
  if (!fs.existsSync(p)) fail(404, 'The file is missing from storage.');
  return box.openBuffer('legal:file', fs.readFileSync(p));
}

// Tell everyone else in Legal that something changed, without saying what.
async function announce(req, matterId) {
  const link = `/legal/${matterId}`;
  for (const u of await members(req.a.id)) {
    if (u.id === req.user.id) continue;
    await L.notifyUser(req.a.id, u.id, 'New message in Legal', link, null);
    await L.sendEmail(req.a.id, u.email, `New message in Legal (${req.a.name})`,
      `Hi ${u.name},\n\nThere is a new message in the Legal section for ${req.a.name} on ${config.appName}.\n\nSign in to read it:\n${config.baseUrl}/a/${req.a.id}${link}\n\nThe message itself stays in the app and is not included in this email.`);
  }
}

const hashCode = (userId, code) => box.hash(`legal-code:${userId}:${code}`);

module.exports = {
  key: 'legal',
  name: 'Legal (board and attorney)',
  hint: 'Private, encrypted messages with the association\'s attorney',
  visible: (req) => inLegal(req),
  inLegal,

  async exportData(aid, req) {
    if (!req || !inLegal(req)) return { legal_note: 'Legal records are left out: only directors and the attorney can export them.' };
    if (!box.ready()) return { legal_note: box.NOT_READY };
    const matters = await db.q('SELECT * FROM legal_matters WHERE association_id=? ORDER BY id', [aid]);
    const msgs = await db.q('SELECT * FROM legal_messages WHERE association_id=? ORDER BY id', [aid]);
    const files = await db.q('SELECT * FROM legal_files WHERE association_id=? ORDER BY id', [aid]);
    return {
      legal_matters: matters.map((m) => ({ id: m.id, title: dec('title', m.title_enc), status: m.status, next_date: m.next_date, next_note: m.next_note_enc ? dec('note', m.next_note_enc) : null, created_by: m.created_by, created_at: m.created_at, closed_at: m.closed_at })),
      legal_messages: msgs.map((x) => ({ id: x.id, matter_id: x.matter_id, user_id: x.user_id, body: x.body_enc ? dec('message', x.body_enc) : null, file_id: x.file_id, created_at: x.created_at })),
      legal_files: files.map((f) => ({ id: f.id, matter_id: f.matter_id, name: dec('filename', f.name_enc), mime: f.mime, size_bytes: f.size_bytes, uploaded_by: f.uploaded_by, created_at: f.created_at, zip_path: `legal/${f.id}-${dec('filename', f.name_enc).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')}` })),
      legal_access_log: await db.q('SELECT * FROM legal_access_log WHERE association_id=? ORDER BY id', [aid]),
    };
  },

  async exportBlobs(aid, req) {
    if (!req || !inLegal(req) || !box.ready()) return [];
    const out = [];
    for (const f of await db.q('SELECT * FROM legal_files WHERE association_id=? ORDER BY id', [aid])) {
      try { out.push({ name: `legal/${f.id}-${dec('filename', f.name_enc).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')}`, data: readEncryptedFile(f) }); }
      catch { out.push({ name: `legal/${f.id}-MISSING.txt`, data: Buffer.from('This file could not be read from storage.\n') }); }
    }
    if (out.length) await log(req, 'export', null, null);
    return out;
  },

  routes(r) {
    // Where the person stands: in Legal or not, unlocked or not, and which second step they use.
    r.get('/status', wrap(async (req, res) => {
      needLegal(req);
      const s = await secondStep(req.user.id);
      res.json({ unlocked: !!unlockedUntil(req), until: unlockedUntil(req) ? new Date(unlockedUntil(req)).toISOString() : null, hasApp: !!(s && s.totp_confirmed_at), email: req.user.email });
    }));

    // A 6-digit code by email, good for 10 minutes and 5 tries.
    r.post('/code', wrap(async (req, res) => {
      needLegal(req);
      const s = await secondStep(req.user.id);
      if (s && s.email_code_expires_at && L.fromSql(s.email_code_expires_at) - Date.now() > 9 * 60 * 1000) fail(429, 'A code was just sent. Check your email, or try again in a minute.');
      const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
      await db.q(`INSERT INTO user_second_step (user_id, email_code_hash, email_code_expires_at, email_code_tries) VALUES (?,?, UTC_TIMESTAMP() + INTERVAL 10 MINUTE, 0)
        ON DUPLICATE KEY UPDATE email_code_hash=VALUES(email_code_hash), email_code_expires_at=VALUES(email_code_expires_at), email_code_tries=0`, [req.user.id, hashCode(req.user.id, code)]);
      const mail = await L.sendEmail(req.a.id, req.user.email, `Your code to open Legal: ${code}`,
        `Hi ${req.user.name},\n\nYour code to open the Legal section for ${req.a.name} is:\n\n${code}\n\nIt works for 10 minutes. If you did not ask for it, ignore this email.`);
      await log(req, 'code_sent');
      res.json({ ok: true, emailStatus: mail.status, devCode: !config.isProd && mail.status === 'logged' ? code : undefined });
    }));

    r.post('/unlock', wrap(async (req, res) => {
      needLegal(req);
      L.limit(`legal-unlock:${req.user.id}`, 10, 15 * 60 * 1000, 'Too many tries. Wait 15 minutes, then try again.');
      const code = String(req.body.code || '').replace(/\s/g, '');
      const s = await secondStep(req.user.id);
      let ok = false;
      if (s && s.totp_confirmed_at && s.totp_secret_enc) {
        const stepUsed = totp.verify(box.open('totp', s.totp_secret_enc), code, { lastStep: s.totp_last_step });
        if (stepUsed != null) { ok = true; await db.q('UPDATE user_second_step SET totp_last_step=? WHERE user_id=?', [stepUsed, req.user.id]); }
      }
      if (!ok && s && s.email_code_hash && L.fromSql(s.email_code_expires_at) > new Date()) {
        // Count the try first, in one statement, so tries sent at the same moment can't get past the limit of 5.
        const counted = await db.q('UPDATE user_second_step SET email_code_tries=email_code_tries+1 WHERE user_id=? AND email_code_tries<5', [req.user.id]);
        if (!counted.affectedRows) fail(429, 'Too many tries. Ask for a new code.');
        if (crypto.timingSafeEqual(Buffer.from(s.email_code_hash), Buffer.from(hashCode(req.user.id, code)))) {
          ok = true;
          await db.q('UPDATE user_second_step SET email_code_hash=NULL, email_code_expires_at=NULL, email_code_tries=0 WHERE user_id=?', [req.user.id]);
        }
      }
      if (!ok) { await log(req, 'unlock_failed'); fail(400, 'That code is not right or has expired.'); }
      req.session.legalUnlock = { ...(req.session.legalUnlock || {}), [req.a.id]: { userId: req.user.id, until: Date.now() + UNLOCK_HOURS * 3600 * 1000 } };
      await log(req, 'unlock');
      res.json({ ok: true });
    }));

    r.post('/lock', wrap(async (req, res) => {
      if (req.session.legalUnlock) delete req.session.legalUnlock[req.a.id];
      res.json({ ok: true });
    }));

    // Authenticator app: start (shows the key), confirm with a first code, or remove. Needs Legal open first.
    r.post('/app/start', wrap(async (req, res) => {
      needUnlocked(req);
      const secret = totp.newSecret();
      await db.q(`INSERT INTO user_second_step (user_id, totp_secret_enc, totp_confirmed_at, totp_last_step) VALUES (?,?,NULL,NULL)
        ON DUPLICATE KEY UPDATE totp_secret_enc=VALUES(totp_secret_enc), totp_confirmed_at=NULL, totp_last_step=NULL`, [req.user.id, box.seal('totp', secret)]);
      res.json({ key: secret.match(/.{1,4}/g).join(' '), uri: totp.otpauthUri({ secret, account: req.user.email, issuer: config.appName }) });
    }));
    r.post('/app/confirm', wrap(async (req, res) => {
      needUnlocked(req);
      const s = await secondStep(req.user.id);
      if (!s || !s.totp_secret_enc) fail(400, 'Start the authenticator setup first.');
      const stepUsed = totp.verify(box.open('totp', s.totp_secret_enc), req.body.code);
      if (stepUsed == null) fail(400, 'That code is not right. Check the time on your phone and try the newest code.');
      await db.q('UPDATE user_second_step SET totp_confirmed_at=UTC_TIMESTAMP(), totp_last_step=? WHERE user_id=?', [stepUsed, req.user.id]);
      await log(req, 'app_added');
      res.json({ ok: true });
    }));
    r.post('/app/remove', wrap(async (req, res) => {
      needUnlocked(req);
      await db.q('UPDATE user_second_step SET totp_secret_enc=NULL, totp_confirmed_at=NULL, totp_last_step=NULL WHERE user_id=?', [req.user.id]);
      await log(req, 'app_removed');
      res.json({ ok: true });
    }));

    // Matters
    r.get('/', wrap(async (req, res) => {
      needUnlocked(req);
      const rows = await db.q(`SELECT m.*, (SELECT COUNT(*) FROM legal_messages x WHERE x.matter_id=m.id) AS messages,
          (SELECT MAX(x.created_at) FROM legal_messages x WHERE x.matter_id=m.id) AS last_at
        FROM legal_matters m WHERE m.association_id=?`, [req.a.id]);
      const rank = { open: 0, waiting: 1, closed: 2 };
      rows.sort((x, y) => (rank[x.status] ?? 3) - (rank[y.status] ?? 3) || String(y.last_at || y.created_at).localeCompare(String(x.last_at || x.created_at)));
      await log(req, 'list');
      res.json({
        matters: rows.map((m) => matterView(m, { messages: m.messages, lastAt: L.iso(m.last_at) })),
        people: (await members(req.a.id)).map((u) => u.name),
        until: new Date(unlockedUntil(req)).toISOString(),
      });
    }));

    r.post('/', wrap(async (req, res) => {
      needUnlocked(req);
      const title = str(req.body.title, 200, { required: true, label: 'A name for the matter' });
      const next = /^\d{4}-\d{2}-\d{2}$/.test(req.body.nextDate || '') ? req.body.nextDate : null;
      const rr = await db.q('INSERT INTO legal_matters (association_id, title_enc, next_date, created_by) VALUES (?,?,?,?)', [req.a.id, enc('title', title), next, req.user.id]);
      await log(req, 'create', rr.insertId);
      await L.audit(req, 'legal.create', 'legal_matter', rr.insertId); // no title in the general activity log
      res.json({ ok: true, id: rr.insertId });
    }));

    r.get('/log', wrap(async (req, res) => {
      needUnlocked(req);
      const rows = await db.q(`SELECT l.*, u.name FROM legal_access_log l LEFT JOIN users u ON u.id=l.user_id
        WHERE l.association_id=? ORDER BY l.id DESC LIMIT 300`, [req.a.id]);
      res.json({ entries: rows.map((x) => ({ id: x.id, who: x.name || 'Someone', action: x.action, matterId: x.matter_id, itemId: x.item_id, at: L.iso(x.created_at) })) });
    }));

    r.get('/:id(\\d+)', wrap(async (req, res) => {
      needUnlocked(req);
      const m = await loadMatter(req, req.params.id);
      const msgs = await db.q(`SELECT x.*, u.name,
          (SELECT GROUP_CONCAT(DISTINCT ms.role) FROM memberships ms WHERE ms.user_id=x.user_id AND ms.association_id=? AND ms.role IN ('board','attorney')) AS roles,
          (SELECT ms.title FROM memberships ms WHERE ms.user_id=x.user_id AND ms.association_id=? AND ms.role IN ('board','attorney') ORDER BY ms.active DESC LIMIT 1) AS title
        FROM legal_messages x LEFT JOIN users u ON u.id=x.user_id WHERE x.matter_id=? ORDER BY x.id`, [req.a.id, req.a.id, m.id]);
      const files = await db.q('SELECT * FROM legal_files WHERE matter_id=?', [m.id]);
      const fileName = Object.fromEntries(files.map((f) => [f.id, dec('filename', f.name_enc)]));
      await log(req, 'view', m.id);
      res.json({
        matter: matterView(m),
        messages: msgs.map((x) => ({
          id: x.id, by: x.name || 'Someone', title: x.title || (String(x.roles || '').includes('attorney') ? 'Attorney' : ''), mine: x.user_id === req.user.id,
          body: x.body_enc ? dec('message', x.body_enc) : '', fileId: x.file_id, fileName: x.file_id ? fileName[x.file_id] : null, at: L.iso(x.created_at),
        })),
        statuses: Object.entries(STATUS).map(([key, label]) => ({ key, label })),
      });
    }));

    r.post('/:id(\\d+)/messages', upload.single('file'), wrap(async (req, res) => {
      needUnlocked(req);
      const m = await loadMatter(req, req.params.id);
      const body = str(req.body.body, 20000);
      if (!body && !req.file) fail(400, 'Write a message or attach a file.');
      const fileId = req.file ? await saveEncryptedFile(req, m.id, req.file) : null;
      const rr = await db.q('INSERT INTO legal_messages (association_id, matter_id, user_id, body_enc, file_id) VALUES (?,?,?,?,?)',
        [req.a.id, m.id, req.user.id, body ? enc('message', body) : null, fileId]);
      await db.q("UPDATE legal_matters SET updated_at=UTC_TIMESTAMP(), status=IF(status='closed','open',status), closed_at=IF(status='closed',NULL,closed_at) WHERE id=?", [m.id]);
      await log(req, 'post', m.id, rr.insertId);
      await announce(req, m.id);
      res.json({ ok: true, id: rr.insertId });
    }));

    r.post('/:id(\\d+)/status', wrap(async (req, res) => {
      needUnlocked(req);
      const m = await loadMatter(req, req.params.id);
      const status = STATUS[req.body.status] ? req.body.status : m.status;
      const next = req.body.nextDate === '' ? null : /^\d{4}-\d{2}-\d{2}$/.test(req.body.nextDate || '') ? req.body.nextDate : m.next_date;
      const note = req.body.nextNote === undefined ? m.next_note_enc : (str(req.body.nextNote, 500) ? enc('note', str(req.body.nextNote, 500)) : null);
      await db.q(`UPDATE legal_matters SET status=?, next_date=?, next_note_enc=?, updated_at=UTC_TIMESTAMP(),
        closed_at=IF(?='closed', COALESCE(closed_at, UTC_TIMESTAMP()), NULL) WHERE id=?`, [status, next, note, status, m.id]);
      await log(req, 'status', m.id);
      res.json({ ok: true });
    }));

    // Opens in the browser. Nothing is cached, and only safe types display inline.
    r.get('/:id(\\d+)/files/:fid(\\d+)', wrap(async (req, res) => {
      needUnlocked(req);
      const m = await loadMatter(req, req.params.id);
      const f = await db.one('SELECT * FROM legal_files WHERE id=? AND matter_id=? AND association_id=?', [req.params.fid, m.id, req.a.id]);
      if (!f) fail(404, 'File not found.');
      const data = readEncryptedFile(f);
      await log(req, 'open_file', m.id, f.id);
      const inline = INLINE_TYPES.test(f.mime || '');
      res.setHeader('Cache-Control', 'no-store, private');
      res.setHeader('Content-Security-Policy', 'sandbox');
      res.setHeader('Content-Type', inline ? f.mime : 'application/octet-stream');
      res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(dec('filename', f.name_enc))}`);
      res.send(data);
    }));
  },
};
