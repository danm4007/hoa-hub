// Core: sign-in, invitations, HOA context, members, units, settings, home feed.
const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('./db');
const config = require('./config');
const { permsFor, ROLES, ROLE_LABELS, canSeeVisibility } = require('./permissions');
const L = require('./lib');
const { fail, wrap, str } = L;

const ROLE_RANK = { board: 6, manager: 5, bookkeeper: 4, attorney: 3, owner: 2, tenant: 1, webmaster: 0 };

const DEFAULT_SETTINGS = () => ({
  invoiceRule: { thresholdCents: 100000, under: 1, over: 2 },
  parking: { guestMaxDays: 7, residentMonths: 12, lookupToken: L.token(12) },
  projects: { ownersSeeQuotes: false },
  meetings: { boardNoticeHours: 48, ownerNoticeDays: 14 },
  dues: { paymentUrl: '', paymentLabel: 'Pay HOA dues', reportEveryDays: 31 },
  insurance: { ownersRequired: false, requirement: '' },
  // In-app unanimous written consent for architectural decisions is off unless the board turns it on
  // (after its attorney confirms it fits the HOA's documents and state law). Decisions are otherwise made at meetings.
  arc: { reviewDays: 15, writtenConsent: false },
  // The same rule for lease and sale applications: decided at board meetings unless the board turns consent on.
  leasing: { writtenConsent: false },
  creatorAccess: true, // the app's creator can sign in to help set up and fix this HOA; the board can turn this off
});

function publicUser(u) {
  return u && { id: u.id, name: u.name, email: u.email, phone: u.phone, emailConsent: !!u.email_consent, isCreator: L.isCreator(u) };
}

async function membershipsFor(userId) {
  return db.q(
    `SELECT m.*, a.name AS association_name, u.label AS unit_label
       FROM memberships m JOIN associations a ON a.id=m.association_id LEFT JOIN units u ON u.id=m.unit_id
      WHERE m.user_id=? AND m.active=1 ORDER BY a.name`, [userId]);
}

async function createAssociation({ name, timezone, unitLabels }, modules) {
  const slugBase = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'hoa';
  let slug = slugBase, n = 1;
  while (await db.one('SELECT id FROM associations WHERE slug=?', [slug])) slug = `${slugBase}-${++n}`;
  const r = await db.q('INSERT INTO associations (name, slug, timezone, settings, enabled_modules) VALUES (?,?,?,?,?)', [
    name, slug, timezone || 'America/New_York', JSON.stringify(DEFAULT_SETTINGS()), JSON.stringify(modules.map((m) => m.key)),
  ]);
  const id = r.insertId;
  for (const label of unitLabels || []) {
    await db.q('INSERT IGNORE INTO units (association_id, label) VALUES (?,?)', [id, label]);
  }
  for (const m of modules) if (m.onAssociationCreated) await m.onAssociationCreated(id);
  return id;
}

function unitLabelsFrom(input) {
  if (/^\s*\d+\s*$/.test(String(input || ''))) {
    const n = Math.min(Number(input), 5000);
    return Array.from({ length: n }, (_, i) => `Unit ${i + 1}`);
  }
  return String(input || '').split(/\r?\n|,/).map((s) => s.trim()).filter(Boolean).slice(0, 5000);
}

function requireUser(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  next();
}

// Loads the HOA and the signed-in person's role in it for every /api/a/:aid route.
function associationContext(modules) {
  return wrap(async (req, res, next) => {
    if (!req.user) fail(401, 'Please sign in.');
    const aid = Number(req.params.aid);
    const a = await db.one('SELECT * FROM associations WHERE id=?', [aid]);
    if (!a) fail(404, 'HOA not found.');
    const saved = L.parseJson(a.settings, {});
    const def = DEFAULT_SETTINGS();
    a.settings = { ...def, ...saved, dues: { ...def.dues, ...(saved.dues || {}) }, insurance: { ...def.insurance, ...(saved.insurance || {}) }, arc: { ...def.arc, ...(saved.arc || {}) }, leasing: { ...def.leasing, ...(saved.leasing || {}) } };
    a.enabled = L.parseJson(a.enabled_modules, modules.map((m) => m.key));
    // The app's creator can work in any HOA that has not switched creator support access off.
    const creator = L.isCreator(req.user) && a.settings.creatorAccess !== false;
    let ms = await db.q('SELECT * FROM memberships WHERE association_id=? AND user_id=? AND active=1', [aid, req.user.id]);
    if (!ms.length) {
      if (!creator) fail(403, 'You do not have access to this HOA.');
      ms = [{ id: 0, role: 'board', title: 'Creator', unit_id: null, is_admin: 1 }];
    }
    ms.sort((x, y) => ROLE_RANK[y.role] - ROLE_RANK[x.role]);
    const primary = ms[0];
    const perms = {};
    for (const m of ms) for (const [k, v] of Object.entries(permsFor(m, a.settings.permissions))) perms[k] = perms[k] || v;
    const unitM = ms.find((m) => m.unit_id);
    const unit = unitM ? await db.one('SELECT id, label FROM units WHERE id=?', [unitM.unit_id]) : null;
    req.a = a;
    req.creator = creator;
    req.m = { id: primary.id, role: primary.role, roles: ms.map((m) => m.role), title: primary.title, isAdmin: ms.some((m) => m.is_admin), isCreator: creator, unit, perms };
    req.can = (p) => !!perms[p];
    req.need = (p) => { if (!perms[p]) fail(403, 'You do not have permission to do that.'); };
    req.needCreator = () => { if (!req.creator) fail(403, 'Only the app creator can delete permanently.'); };
    next();
  });
}

// Signs someone in on a brand-new session, so a session id planted before sign-in is never reused.
function startSession(req, userId) {
  return new Promise((resolve, reject) => req.session.regenerate((err) => {
    if (err) return reject(err);
    req.session.userId = userId;
    resolve();
  }));
}

function moduleGate(key) {
  return (req, res, next) => (req.a.enabled.includes(key) ? next() : res.status(404).json({ error: 'This feature is turned off for your HOA.' }));
}

// Creates an invitation and emails it. Returns the link (shown to the inviter when email is not set up).
async function issueInvite({ assocId, assocName, inviterId, inviterName, email, name, role, title, company, unitId, isAdmin }) {
  const t = L.token();
  await db.q(`INSERT INTO invites (association_id, email, name, role, title, company, unit_id, is_admin, token, expires_at, created_by)
    VALUES (?,?,?,?,?,?,?,?,?, UTC_TIMESTAMP() + INTERVAL 14 DAY, ?)`,
    [assocId, email, name || null, role, title || null, company || null, unitId || null, isAdmin ? 1 : 0, t, inviterId]);
  const link = `${config.baseUrl}/invite/${t}`;
  const mail = await L.sendEmail(assocId, email, `You're invited to ${assocName} on ${config.appName}`,
    `Hello${name ? ' ' + name : ''},\n\n${inviterName} invited you to join ${assocName} on ${config.appName} as ${ROLE_LABELS[role]}.\n\nAccept within 14 days:\n${link}\n`);
  // The link goes back to the person who sent the invitation only when the email did not go out. Otherwise
  // only the invited person gets it, so nobody can accept an invitation for an email address they don't own.
  return { link: mail.status === 'sent' ? null : link, emailStatus: mail.status };
}

function buildAuthRouter(modules) {
  const r = express.Router();

  r.get('/setup', wrap(async (req, res) => {
    const c = await db.one('SELECT COUNT(*) AS n FROM users');
    res.json({ needed: c.n === 0 });
  }));

  // First run: creates the first HOA and its first board admin. Only works on an empty install.
  r.post('/setup', wrap(async (req, res) => {
    const c = await db.one('SELECT COUNT(*) AS n FROM users');
    if (c.n > 0) fail(403, 'Setup is already done.');
    const hoaName = str(req.body.hoaName, 160, { required: true, label: 'HOA name' });
    const name = str(req.body.name, 120, { required: true, label: 'Your name' });
    const email = str(req.body.email, 190, { required: true, label: 'Email' }).toLowerCase();
    const password = String(req.body.password || '');
    if (password.length < 10) fail(400, 'Use a password of at least 10 characters.');
    const aid = await createAssociation({ name: hoaName, timezone: req.body.timezone, unitLabels: unitLabelsFrom(req.body.units) }, modules);
    const u = await db.q('INSERT INTO users (email, password_hash, name, email_consent, is_creator) VALUES (?,?,?,1,1)', [email, await bcrypt.hash(password, 11), name]);
    await db.q('INSERT INTO memberships (association_id, user_id, role, title, is_admin) VALUES (?,?,?,?,1)', [aid, u.insertId, 'board', str(req.body.title, 80) || 'President']);
    await db.q('INSERT INTO audit_log (association_id, user_id, action) VALUES (?,?,?)', [aid, u.insertId, 'setup']);
    await startSession(req, u.insertId);
    res.json({ ok: true, associationId: aid });
  }));

  r.post('/login', wrap(async (req, res) => {
    const email = str(req.body.email, 190).toLowerCase();
    L.limit(`login:${email}`, 10, 15 * 60 * 1000, 'Too many sign-in tries for this email. Wait 15 minutes, or use "Forgot password".');
    L.limit(`login-ip:${req.ip}`, 50, 15 * 60 * 1000);
    const u = await db.one('SELECT * FROM users WHERE email=?', [email]);
    const ok = u && u.password_hash && (await bcrypt.compare(String(req.body.password || ''), u.password_hash));
    if (!ok) fail(401, 'That email and password do not match.');
    req.session.regenerate((err) => {
      if (err) return res.status(500).json({ error: 'Could not sign in.' });
      req.session.userId = u.id;
      db.q('UPDATE users SET last_login_at=UTC_TIMESTAMP() WHERE id=?', [u.id]).catch(() => {});
      res.json({ ok: true });
    });
  }));

  r.post('/logout', (req, res) => req.session.destroy(() => res.json({ ok: true })));

  r.get('/me', requireUser, wrap(async (req, res) => {
    const ms = await membershipsFor(req.user.id);
    const byAssoc = {};
    for (const m of ms) {
      const cur = byAssoc[m.association_id];
      if (!cur || ROLE_RANK[m.role] > ROLE_RANK[cur.role]) byAssoc[m.association_id] = { id: m.association_id, name: m.association_name, role: m.role, roleLabel: ROLE_LABELS[m.role], title: m.title, unit: m.unit_label };
    }
    if (L.isCreator(req.user)) {
      for (const x of await db.q('SELECT id, name, settings FROM associations ORDER BY name')) {
        if (byAssoc[x.id] || L.parseJson(x.settings, {}).creatorAccess === false) continue;
        byAssoc[x.id] = { id: x.id, name: x.name, role: 'board', roleLabel: 'Creator', title: 'Creator', unit: null };
      }
    }
    res.json({ user: publicUser(req.user), associations: Object.values(byAssoc), analyticsId: config.analyticsId || null });
  }));

  r.post('/me', requireUser, wrap(async (req, res) => {
    const name = str(req.body.name, 120, { required: true, label: 'Name' });
    await db.q('UPDATE users SET name=?, phone=?, email_consent=? WHERE id=?', [name, str(req.body.phone, 40) || null, req.body.emailConsent ? 1 : 0, req.user.id]);
    if (req.body.newPassword) {
      if (String(req.body.newPassword).length < 10) fail(400, 'Use a password of at least 10 characters.');
      if (!(await bcrypt.compare(String(req.body.currentPassword || ''), req.user.password_hash || ''))) fail(400, 'Your current password is not right.');
      await db.q('UPDATE users SET password_hash=? WHERE id=?', [await bcrypt.hash(String(req.body.newPassword), 11), req.user.id]);
    }
    res.json({ ok: true });
  }));

  r.get('/invite/:token', wrap(async (req, res) => {
    const inv = await db.one(`SELECT i.*, a.name AS association_name FROM invites i JOIN associations a ON a.id=i.association_id
      WHERE i.token=? AND i.accepted_at IS NULL AND i.expires_at > UTC_TIMESTAMP()`, [req.params.token]);
    if (!inv) fail(404, 'This invitation has expired or was already used. Ask your board for a new one.');
    const existing = await db.one('SELECT id FROM users WHERE email=?', [inv.email]);
    res.json({ email: inv.email, name: inv.name, role: ROLE_LABELS[inv.role], association: inv.association_name, existingUser: !!existing });
  }));

  r.post('/invite/:token', wrap(async (req, res) => {
    const inv = await db.one('SELECT * FROM invites WHERE token=? AND accepted_at IS NULL AND expires_at > UTC_TIMESTAMP()', [req.params.token]);
    if (!inv) fail(404, 'This invitation has expired or was already used.');
    let user = await db.one('SELECT * FROM users WHERE email=?', [inv.email]);
    const password = String(req.body.password || '');
    if (user) {
      if (!(user.password_hash && (await bcrypt.compare(password, user.password_hash)))) fail(401, 'Enter the password you already use for Our HOA Office to accept.');
    } else {
      if (password.length < 10) fail(400, 'Use a password of at least 10 characters.');
      const name = str(req.body.name || inv.name, 120, { required: true, label: 'Name' });
      const r2 = await db.q('INSERT INTO users (email, password_hash, name, phone, email_consent) VALUES (?,?,?,?,?)', [
        inv.email, await bcrypt.hash(password, 11), name, str(req.body.phone, 40) || null, req.body.emailConsent ? 1 : 0]);
      user = await db.one('SELECT * FROM users WHERE id=?', [r2.insertId]);
    }
    await db.q(`INSERT INTO memberships (association_id, user_id, role, title, company, unit_id, is_admin) VALUES (?,?,?,?,?,?,?)`,
      [inv.association_id, user.id, inv.role, inv.title, inv.company, inv.unit_id, inv.is_admin]);
    await db.q('UPDATE invites SET accepted_at=UTC_TIMESTAMP() WHERE id=?', [inv.id]);
    await db.q('INSERT INTO audit_log (association_id, user_id, action, entity, entity_id) VALUES (?,?,?,?,?)', [inv.association_id, user.id, 'invite.accept', 'invite', inv.id]);
    await startSession(req, user.id);
    res.json({ ok: true, associationId: inv.association_id });
  }));

  r.post('/forgot', wrap(async (req, res) => {
    const email = str(req.body.email, 190).toLowerCase();
    L.limit(`forgot:${email}`, 3, 15 * 60 * 1000, 'A reset email was just sent. Check your inbox, or try again in 15 minutes.');
    L.limit(`forgot-ip:${req.ip}`, 20, 15 * 60 * 1000);
    const u = await db.one('SELECT * FROM users WHERE email=?', [email]);
    if (u) {
      const t = L.token();
      await db.q('INSERT INTO password_resets (user_id, token, expires_at) VALUES (?,?, UTC_TIMESTAMP() + INTERVAL 2 HOUR)', [u.id, t]);
      await L.sendEmail(null, u.email, `Reset your ${config.appName} password`,
        `Hi ${u.name},\n\nUse this link within 2 hours to set a new password:\n${config.baseUrl}/reset/${t}\n\nIf you did not ask for this, ignore this email.`);
    }
    res.json({ ok: true });
  }));

  r.post('/reset/:token', wrap(async (req, res) => {
    const pr = await db.one('SELECT * FROM password_resets WHERE token=? AND used_at IS NULL AND expires_at > UTC_TIMESTAMP()', [req.params.token]);
    if (!pr) fail(404, 'This link has expired. Ask for a new one.');
    const password = String(req.body.password || '');
    if (password.length < 10) fail(400, 'Use a password of at least 10 characters.');
    await db.q('UPDATE users SET password_hash=? WHERE id=?', [await bcrypt.hash(password, 11), pr.user_id]);
    await db.q('UPDATE password_resets SET used_at=UTC_TIMESTAMP() WHERE id=?', [pr.id]);
    res.json({ ok: true });
  }));

  // Sign in with a link sent by email, for people who would rather not keep a password (such as the
  // HOA's attorney). The link opens a page with a Sign in button: mail filters at firms open links to
  // scan them, so opening the link alone must not use it up. Same answer whether or not the email exists.
  r.post('/link', wrap(async (req, res) => {
    const email = str(req.body.email, 190).toLowerCase();
    L.limit(`link-ip:${req.ip}`, 20, 15 * 60 * 1000);
    const u = email && await db.one(`SELECT u.* FROM users u WHERE u.email=? AND EXISTS (SELECT 1 FROM memberships m WHERE m.user_id=u.id AND m.active=1)`, [email]);
    if (u) {
      const recent = await db.one('SELECT COUNT(*) AS n FROM login_links WHERE user_id=? AND created_at > UTC_TIMESTAMP() - INTERVAL 15 MINUTE', [u.id]);
      if (recent.n < 3) {
        const t = L.token(32);
        await db.q('INSERT INTO login_links (user_id, token_hash, expires_at) VALUES (?,?, UTC_TIMESTAMP() + INTERVAL 15 MINUTE)', [u.id, require('./secretbox').hash(t)]);
        await L.sendEmail(null, u.email, `Your ${config.appName} sign-in link`,
          `Hi ${u.name},\n\nUse this link within 15 minutes to sign in. It works once:\n${config.baseUrl}/signin/${t}\n\nIf you did not ask for this, ignore this email. Nobody can sign in without the link.`);
      }
    }
    res.json({ ok: true });
  }));

  r.post('/link/use', wrap(async (req, res) => {
    const h = require('./secretbox').hash(String(req.body.token || ''));
    const link = await db.tx(async (t) => {
      const row = await t.one('SELECT * FROM login_links WHERE token_hash=? FOR UPDATE', [h]);
      if (!row || row.used_at || L.fromSql(row.expires_at) < new Date()) return null;
      await t.q('UPDATE login_links SET used_at=UTC_TIMESTAMP() WHERE id=?', [row.id]);
      return row;
    });
    if (!link) fail(404, 'This sign-in link has expired or was already used. Ask for a new one.');
    req.session.regenerate((err) => {
      if (err) return res.status(500).json({ error: 'Could not sign in.' });
      req.session.userId = link.user_id;
      db.q('UPDATE users SET last_login_at=UTC_TIMESTAMP() WHERE id=?', [link.user_id]).catch(() => {});
      res.json({ ok: true });
    });
  }));

  return r;
}

// Routes inside one HOA: /api/a/:aid/...
function buildCoreRouter(modules) {
  const r = express.Router({ mergeParams: true });

  r.get('/context', wrap(async (req, res) => {
    const a = req.a;
    const mods = modules.filter((m) => a.enabled.includes(m.key) && (!m.visible || m.visible(req)))
      .map((m) => ({ key: m.key, name: m.name, nameFor: m.nameFor ? m.nameFor(req) : m.name, hint: (m.hintFor && m.hintFor(req)) || m.hint || '' }));
    const s = a.settings;
    res.json({
      association: { id: a.id, name: a.name, timezone: a.timezone, invoiceRule: s.invoiceRule, parking: { guestMaxDays: s.parking.guestMaxDays, residentMonths: s.parking.residentMonths }, meetings: s.meetings,
        duesPayment: s.dues.paymentUrl && req.m.roles.includes('owner') ? { url: s.dues.paymentUrl, label: s.dues.paymentLabel || 'Pay HOA dues' } : null },
      me: { userId: req.user.id, name: req.user.name, role: req.m.role, roleLabel: req.m.title === 'Creator' && !req.m.id ? 'Creator' : ROLE_LABELS[req.m.role], title: req.m.title, isAdmin: req.m.isAdmin, isCreator: req.creator, unit: req.m.unit, perms: req.m.perms },
      modules: mods,
    });
  }));

  // Home feed: each module adds its own "needs attention" items.
  r.get('/home', wrap(async (req, res) => {
    const alerts = [];
    for (const m of modules) {
      if (!req.a.enabled.includes(m.key) || !m.alerts || (m.visible && !m.visible(req))) continue;
      try { alerts.push(...(await m.alerts(req))); } catch (e) { console.error('alerts', m.key, e.message); }
    }
    const notes = await db.q('SELECT id, title, body, link, created_at FROM notifications WHERE association_id=? AND user_id=? AND read_at IS NULL ORDER BY id DESC LIMIT 30', [req.a.id, req.user.id]);
    res.json({ alerts, notifications: notes.map((n) => ({ ...n, created_at: L.iso(n.created_at) })) });
  }));

  r.post('/notifications/read', wrap(async (req, res) => {
    const ids = Array.isArray(req.body.ids) ? req.body.ids.map(Number).filter(Boolean) : null;
    if (ids && ids.length) await db.q('UPDATE notifications SET read_at=UTC_TIMESTAMP() WHERE user_id=? AND id IN (?)', [req.user.id, ids]);
    else await db.q('UPDATE notifications SET read_at=UTC_TIMESTAMP() WHERE user_id=? AND association_id=? AND read_at IS NULL', [req.user.id, req.a.id]);
    res.json({ ok: true });
  }));

  // Units
  r.get('/units', wrap(async (req, res) => {
    if (!req.can('members.view') && !req.can('parking.manage') && !req.can('meetings.manage')) fail(403, 'Not allowed.');
    res.json({ units: await db.q('SELECT id, label, building, mailing_address FROM units WHERE association_id=? ORDER BY LENGTH(label), label', [req.a.id]) });
  }));
  r.post('/units', wrap(async (req, res) => {
    req.need('settings.manage');
    const labels = unitLabelsFrom(req.body.labels);
    let added = 0;
    for (const l of labels) added += (await db.q('INSERT IGNORE INTO units (association_id, label) VALUES (?,?)', [req.a.id, l.slice(0, 60)])).affectedRows;
    await L.audit(req, 'units.add', 'unit', null, { added });
    res.json({ ok: true, added });
  }));

  // Members and invitations
  r.get('/members', wrap(async (req, res) => {
    req.need('members.view');
    const members = await db.q(`SELECT m.id, m.role, m.title, m.company, m.is_admin, m.active, m.ends_on, m.created_at, u.name, u.email, u.phone, u.email_consent, u.last_login_at, un.label AS unit
      FROM memberships m JOIN users u ON u.id=m.user_id LEFT JOIN units un ON un.id=m.unit_id
      WHERE m.association_id=? ORDER BY m.active DESC, FIELD(m.role,'board','manager','bookkeeper','attorney','webmaster','owner','tenant'), u.name`, [req.a.id]);
    const invites = await db.q(`SELECT i.id, i.email, i.name, i.role, i.title, i.created_at, i.expires_at, un.label AS unit FROM invites i LEFT JOIN units un ON un.id=i.unit_id
      WHERE i.association_id=? AND i.accepted_at IS NULL AND i.expires_at > UTC_TIMESTAMP() ORDER BY i.id DESC`, [req.a.id]);
    res.json({ members, invites, roles: ROLES.map((k) => ({ key: k, label: ROLE_LABELS[k] })), managementActive: members.some((m) => m.role === 'manager' && m.active) });
  }));

  r.post('/members/invite', wrap(async (req, res) => {
    req.need('members.manage');
    const email = str(req.body.email, 190, { required: true, label: 'Email' }).toLowerCase();
    const role = String(req.body.role || '');
    if (!ROLES.includes(role)) fail(400, 'Pick a role.');
    let unitId = null;
    if (req.body.unit) {
      const u = await db.one('SELECT id FROM units WHERE association_id=? AND (id=? OR label=?)', [req.a.id, Number(req.body.unit) || 0, String(req.body.unit)]);
      if (!u) fail(400, 'That unit is not in this HOA.');
      unitId = u.id;
    }
    if ((role === 'owner' || role === 'tenant') && !unitId) fail(400, 'Pick the unit for an owner or tenant.');
    // A creator address that has no account yet can't be invited from an HOA: that account would open every HOA.
    if (config.creatorEmails.includes(email) && !(await db.one('SELECT id FROM users WHERE email=?', [email]))) fail(400, 'That address can\'t be invited here.');
    const out = await issueInvite({ assocId: req.a.id, assocName: req.a.name, inviterId: req.user.id, inviterName: req.user.name, email, name: str(req.body.name, 120), role,
      title: str(req.body.title, 80), company: str(req.body.company, 120), unitId, isAdmin: role === 'board' && req.body.isAdmin });
    await L.audit(req, 'member.invite', 'invite', null, { email, role });
    res.json({ ok: true, link: out.link, emailStatus: out.emailStatus });
  }));

  r.post('/members/:id(\\d+)', wrap(async (req, res) => {
    req.need('members.manage');
    const m = await db.one('SELECT * FROM memberships WHERE id=? AND association_id=?', [req.params.id, req.a.id]);
    if (!m) fail(404, 'Member not found.');
    const active = req.body.active === undefined ? m.active : (req.body.active ? 1 : 0);
    const isAdmin = req.body.isAdmin === undefined ? m.is_admin : (req.body.isAdmin && m.role === 'board' ? 1 : 0);
    if (m.is_admin && (!active || !isAdmin)) {
      const admins = await db.one('SELECT COUNT(*) AS n FROM memberships WHERE association_id=? AND is_admin=1 AND active=1', [req.a.id]);
      if (admins.n <= 1) fail(400, 'Keep at least one board admin.');
    }
    await db.q('UPDATE memberships SET title=?, active=?, is_admin=? WHERE id=?', [req.body.title !== undefined ? str(req.body.title, 80) : m.title, active, isAdmin, m.id]);
    await L.audit(req, 'member.update', 'membership', m.id, { active, isAdmin });
    res.json({ ok: true });
  }));

  // One switch for the whole management company: removes or restores every manager login.
  r.post('/members/management', wrap(async (req, res) => {
    req.need('members.manage');
    const on = req.body.active ? 1 : 0;
    const r2 = await db.q("UPDATE memberships SET active=? WHERE association_id=? AND role='manager'", [on, req.a.id]);
    await L.audit(req, on ? 'management.restore' : 'management.remove', 'membership', null, { count: r2.affectedRows });
    res.json({ ok: true, changed: r2.affectedRows });
  }));

  // File download. A module can supply its own rule (canSeeFile); otherwise the file's visibility decides.
  r.get('/files/:id', wrap(async (req, res) => {
    const f = await db.one('SELECT * FROM files WHERE id=? AND association_id=?', [req.params.id, req.a.id]);
    if (!f) fail(404, 'File not found.');
    const owner = modules.find((m) => m.key === f.module && m.canSeeFile);
    const ok = owner ? await owner.canSeeFile(req, f) : canSeeVisibility(req.m.role, f.visibility);
    if (!ok || (f.archived && !req.can('records.archive'))) fail(404, 'File not found.');
    const fs = require('fs');
    const p = L.filePath(f);
    if (!fs.existsSync(p)) fail(404, 'The file is missing from storage.');
    L.sendStoredFile(res, f, p, { download: !!req.query.download });
  }));

  // Full export: every record and every file, as a zip the HOA keeps. Every file is checked against storage
  // first, and the zip says plainly whether it is complete: a manifest lists what was expected, included and
  // missing, so a board relying on it as a handover copy knows exactly what it holds.
  r.get('/export', wrap(async (req, res) => {
    req.need('records.export');
    const { ZipArchive } = require('archiver');
    const fs = require('fs');
    const aid = req.a.id;
    const data = {
      exported_at: new Date().toISOString(),
      association: { ...req.a, settings: undefined, enabled_modules: undefined },
      association_settings: req.a.settings,
      enabled_modules: req.a.enabled,
      units: await db.q('SELECT * FROM units WHERE association_id=?', [aid]),
      members: await db.q(`SELECT m.*, u.name, u.email, u.phone FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.association_id=?`, [aid]),
      files: await db.q('SELECT * FROM files WHERE association_id=?', [aid]),
      audit_log: await db.q('SELECT * FROM audit_log WHERE association_id=? ORDER BY id', [aid]),
    };
    for (const m of modules) if (m.exportData) Object.assign(data, await m.exportData(aid, req));
    const safe = (n) => String(n || 'file').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_');
    const included = [], missing = [];
    for (const f of data.files) {
      let p = null;
      try { p = L.filePath(f); } catch { p = null; }
      const entry = { id: f.id, name: f.name, zipPath: `files/${f.id}-${safe(f.name)}`, module: f.module, folderId: f.folder_id, year: f.year, bytes: f.size_bytes };
      if (p && fs.existsSync(p)) included.push({ ...entry, path: p }); else missing.push(entry);
    }
    const complete = missing.length === 0;
    const stamp = new Date().toISOString().slice(0, 10);
    const manifest = {
      association: req.a.name, exported_at: data.exported_at, complete,
      files: { expected: data.files.length, included: included.length, missing: missing.length },
      missing_files: missing.map(({ id, name, module, folderId, year }) => ({ id, name, module, folderId, year })),
      records: Object.fromEntries(Object.entries(data).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.length])),
      kind: 'records export',
    };
    await L.audit(req, 'export', 'association', aid, { complete, filesExpected: data.files.length, filesMissing: missing.length });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${req.a.slug}-export-${stamp}${complete ? '' : '-INCOMPLETE'}.zip"`);
    res.setHeader('X-Export-Complete', complete ? 'yes' : 'no');
    res.setHeader('X-Export-Files', `${included.length}/${data.files.length}`);
    const zip = new ZipArchive({ zlib: { level: 6 } });
    zip.on('error', (e) => { console.error(e); res.end(); });
    zip.pipe(res);
    zip.append(JSON.stringify(data, null, 2), { name: 'data.json' });
    zip.append(JSON.stringify(manifest, null, 2), { name: 'manifest.json' });
    const readme = [
      `Records export of ${req.a.name} from ${config.appName}, ${stamp}.`,
      '',
      complete
        ? `COMPLETE: all ${data.files.length} uploaded documents are included.`
        : `INCOMPLETE: ${missing.length} of ${data.files.length} uploaded documents could not be found in storage and are NOT included. They are listed in MISSING-FILES.txt and manifest.json.`,
      '',
      'data.json holds every record, the association settings and the enabled modules.',
      'files/ holds every included document, named <id>-<original name>.',
      'manifest.json lists how many records and files were expected, included and missing.',
      'legal/ (when present) holds attorney-client privileged documents. Keep them with the board; they are not open to owner inspection.',
      '',
      'This is a records export for the association to keep and hand over. It is not a backup that restores',
      'the app automatically: sign-in passwords are not included, and moving to a new installation needs setup.',
    ].join('\n');
    zip.append(readme + '\n', { name: 'README.txt' });
    if (!complete) {
      zip.append(['These documents are listed in the records but their files were not found in storage:', '',
        ...missing.map((m) => `#${m.id}  ${m.name}${m.year ? `  (${m.year})` : ''}${m.module ? `  [${m.module}]` : ''}`)].join('\n') + '\n', { name: 'MISSING-FILES.txt' });
    }
    for (const f of included) zip.file(f.path, { name: f.zipPath });
    // Modules that keep their files encrypted (Legal) add readable copies themselves, only for people allowed to see them.
    for (const m of modules) if (m.exportBlobs) for (const blob of await m.exportBlobs(aid, req)) zip.append(blob.data, { name: blob.name });
    await zip.finalize();
  }));

  r.get('/audit', wrap(async (req, res) => {
    req.need('audit.view');
    const rows = await db.q(`SELECT l.id, l.action, l.entity, l.entity_id, l.details, l.created_at, l.by_creator, u.name AS user_name
      FROM audit_log l LEFT JOIN users u ON u.id=l.user_id WHERE l.association_id=? ORDER BY l.id DESC LIMIT 300`, [req.a.id]);
    res.json({ entries: rows.map((x) => ({ ...x, created_at: L.iso(x.created_at), details: L.parseJson(x.details, null), byCreator: !!x.by_creator })) });
  }));

  // Settings
  r.get('/settings', wrap(async (req, res) => {
    req.need('settings.manage');
    const s = req.a.settings;
    res.json({
      name: req.a.name, timezone: req.a.timezone, invoiceRule: s.invoiceRule, parking: s.parking, projects: s.projects, meetings: s.meetings, dues: s.dues, insurance: s.insurance,
      creatorAccess: s.creatorAccess !== false, isCreator: req.creator, arc: s.arc, leasing: s.leasing,
      lookupUrl: `${config.baseUrl}/lookup/${s.parking.lookupToken}`,
      modules: modules.map((m) => ({ key: m.key, name: m.name, enabled: req.a.enabled.includes(m.key) })),
      email: { configured: !!config.smtp.host, from: config.smtp.from.replace(/^.*<|>$/g, '') || null },
    });
  }));
  r.post('/settings/test-email', wrap(async (req, res) => {
    req.need('settings.manage');
    const out = await L.sendEmail(req.a.id, req.user.email, `${config.appName} test email`,
      `Hi ${req.user.name},\n\nThis is a test from ${req.a.name} on ${config.appName}. If you can read this, email notices and invitations are working.\n\n${config.baseUrl}`);
    await L.audit(req, 'email.test', 'association', req.a.id, { status: out.status });
    res.json({ status: out.status, error: out.error, to: req.user.email });
  }));
  r.post('/settings', wrap(async (req, res) => {
    req.need('settings.manage');
    const s = req.a.settings;
    const b = req.body;
    if (b.invoiceRule) {
      s.invoiceRule = {
        thresholdCents: L.toCents(b.invoiceRule.threshold ?? s.invoiceRule.thresholdCents / 100),
        under: Math.max(1, Math.min(9, Number(b.invoiceRule.under) || 1)),
        over: Math.max(1, Math.min(9, Number(b.invoiceRule.over) || 2)),
      };
    }
    if (b.parking) {
      s.parking.guestMaxDays = Math.max(1, Math.min(90, Number(b.parking.guestMaxDays) || 7));
      s.parking.residentMonths = Math.max(1, Math.min(36, Number(b.parking.residentMonths) || 12));
      if (b.parking.newLookupLink) s.parking.lookupToken = L.token(12);
    }
    if (b.projects) s.projects.ownersSeeQuotes = !!b.projects.ownersSeeQuotes;
    if (b.dues) {
      const url = str(b.dues.paymentUrl, 500);
      if (url && !/^https:\/\/[^\s]+$/i.test(url)) fail(400, 'The dues payment link must start with https://');
      s.dues = { ...s.dues, paymentUrl: url, paymentLabel: str(b.dues.paymentLabel, 60) || 'Pay HOA dues' };
    }
    if (b.insurance) s.insurance = { ...s.insurance, ownersRequired: !!b.insurance.ownersRequired, requirement: str(b.insurance.requirement, 1000) };
    if (b.arc) s.arc = { ...s.arc, reviewDays: Math.max(1, Math.min(60, Math.round(Number(b.arc.reviewDays) || 15))), ...(typeof b.arc.writtenConsent === 'boolean' ? { writtenConsent: b.arc.writtenConsent } : {}) };
    if (b.leasing && typeof b.leasing.writtenConsent === 'boolean') s.leasing = { ...s.leasing, writtenConsent: b.leasing.writtenConsent };
    if (b.creatorAccess !== undefined && !!b.creatorAccess !== (s.creatorAccess !== false)) {
      s.creatorAccess = !!b.creatorAccess;
      await L.audit(req, s.creatorAccess ? 'creator.access.on' : 'creator.access.off', 'association', req.a.id);
    }
    let enabled = req.a.enabled;
    if (Array.isArray(b.modules)) enabled = modules.map((m) => m.key).filter((k) => b.modules.includes(k));
    const name = b.name ? str(b.name, 160) : req.a.name;
    const tz = b.timezone ? str(b.timezone, 64) : req.a.timezone;
    try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch { fail(400, 'Unknown time zone.'); }
    await db.q('UPDATE associations SET name=?, timezone=?, settings=?, enabled_modules=? WHERE id=?', [name, tz, JSON.stringify(s), JSON.stringify(enabled), req.a.id]);
    await L.audit(req, 'settings.update', 'association', req.a.id, { modules: enabled });
    res.json({ ok: true });
  }));

  return r;
}

// The creator's console: every HOA on this installation, and setting up a new one for a buyer.
function buildCreatorRouter(modules) {
  const r = express.Router();
  r.use((req, res, next) => (L.isCreator(req.user) ? next() : res.status(403).json({ error: 'Only the app creator can open this.' })));

  r.get('/associations', wrap(async (req, res) => {
    const rows = await db.q(`SELECT a.id, a.name, a.slug, a.created_at, a.settings,
        (SELECT COUNT(*) FROM units u WHERE u.association_id=a.id) AS homes,
        (SELECT COUNT(*) FROM memberships m WHERE m.association_id=a.id AND m.active=1) AS people,
        (SELECT COUNT(*) FROM memberships m WHERE m.association_id=a.id AND m.user_id=? AND m.active=1) AS mine
      FROM associations a ORDER BY a.name`, [req.user.id]);
    res.json({ associations: rows.map((a) => ({ id: a.id, name: a.name, createdAt: L.iso(a.created_at), homes: a.homes, people: a.people, member: !!a.mine, creatorAccess: L.parseJson(a.settings, {}).creatorAccess !== false })) });
  }));

  // Set up a new HOA for a buyer: creates the HOA with its folders and homes, and invites their first board admin.
  r.post('/associations', wrap(async (req, res) => {
    const name = str(req.body.hoaName, 160, { required: true, label: 'HOA name' });
    const email = str(req.body.adminEmail, 190, { required: true, label: "The first board admin's email" }).toLowerCase();
    const aid = await createAssociation({ name, timezone: req.body.timezone, unitLabels: unitLabelsFrom(req.body.units) }, modules);
    req.auditAssociationId = aid;
    const out = await issueInvite({ assocId: aid, assocName: name, inviterId: req.user.id, inviterName: req.user.name, email, name: str(req.body.adminName, 120),
      role: 'board', title: str(req.body.adminTitle, 80) || 'President', isAdmin: true });
    await L.audit(req, 'creator.hoa.create', 'association', aid, { name, adminEmail: email });
    res.json({ ok: true, associationId: aid, link: out.link, emailStatus: out.emailStatus });
  }));
  return r;
}

module.exports = { buildCreatorRouter, issueInvite, buildAuthRouter, buildCoreRouter, associationContext, moduleGate, requireUser, createAssociation, unitLabelsFrom, DEFAULT_SETTINGS };
