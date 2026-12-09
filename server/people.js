// Invitations and sign-in links: send waiting invitations again (with a fresh link at the app's current
// address) and email everyone who already has an account where to sign in. Mounted at /api/a/:aid/people.
const express = require('express');
const db = require('./db');
const config = require('./config');
const core = require('./core');
const L = require('./lib');
const { fail, wrap, str } = L;

// Invitations still waiting: the newest one for each email that has not been accepted, including expired ones
// (so they can be sent again), leaving out anyone who already has an account in this HOA.
async function pendingInvites(assocId) {
  const rows = await db.q(`SELECT i.*, un.label AS unit, (i.expires_at <= UTC_TIMESTAMP()) AS expired FROM invites i LEFT JOIN units un ON un.id=i.unit_id
    WHERE i.association_id=? AND i.id IN (SELECT MAX(id) FROM invites WHERE association_id=? GROUP BY email) AND i.accepted_at IS NULL
      AND i.created_at > UTC_TIMESTAMP() - INTERVAL 180 DAY
      AND NOT EXISTS (SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.association_id=i.association_id AND m.active=1 AND LOWER(u.email)=LOWER(i.email))
    ORDER BY i.id DESC`, [assocId, assocId]);
  return rows.map((i) => ({ id: i.id, email: i.email, name: i.name, role: i.role, title: i.title, company: i.company, unit_id: i.unit_id, is_admin: i.is_admin,
    unit: i.unit, created_at: i.created_at, expires_at: i.expires_at, expired: !!Number(i.expired) }));
}

module.exports = function buildPeopleRouter() {
  const r = express.Router({ mergeParams: true });

  r.get('/invites', wrap(async (req, res) => {
    req.need('members.view');
    const invites = await pendingInvites(req.a.id);
    const people = await db.one(`SELECT COUNT(DISTINCT m.user_id) AS n FROM memberships m WHERE m.association_id=? AND m.active=1 AND m.user_id<>?`, [req.a.id, req.user.id]);
    res.json({ invites, appUrl: config.baseUrl, otherPeople: people.n, canManage: req.can('members.manage') });
  }));

  // Send an invitation again: a fresh 14-day link at the app's current address. The old link stops working.
  async function reissue(req, inv) {
    await db.q('UPDATE invites SET expires_at=UTC_TIMESTAMP() WHERE association_id=? AND email=? AND accepted_at IS NULL', [req.a.id, inv.email]);
    const out = await core.issueInvite({ assocId: req.a.id, assocName: req.a.name, inviterId: req.user.id, inviterName: req.user.name, email: inv.email, name: inv.name, role: inv.role,
      title: inv.title, company: inv.company, unitId: inv.unit_id, isAdmin: !!inv.is_admin });
    await L.audit(req, 'member.reinvite', 'invite', inv.id, { email: inv.email, role: inv.role });
    return out;
  }
  r.post('/invites/:id(\\d+)/resend', wrap(async (req, res) => {
    req.need('members.manage');
    const inv = (await pendingInvites(req.a.id)).find((i) => i.id === Number(req.params.id));
    if (!inv) fail(404, 'That invitation was already accepted or is no longer waiting.');
    const out = await reissue(req, inv);
    res.json({ ok: true, link: out.link, emailStatus: out.emailStatus });
  }));
  r.post('/invites/resend-all', wrap(async (req, res) => {
    req.need('members.manage');
    const list = await pendingInvites(req.a.id);
    let emailed = 0;
    const notEmailed = [];
    for (const inv of list) {
      const out = await reissue(req, inv);
      if (out.emailStatus === 'sent') emailed++; else notEmailed.push({ email: inv.email, link: out.link });
    }
    res.json({ ok: true, total: list.length, emailed, notEmailed });
  }));

  // Email everyone who already has an account the sign-in address (for example after the app moves to a new address).
  r.post('/signin-reminder', wrap(async (req, res) => {
    req.need('members.manage');
    const people = await db.q(`SELECT DISTINCT u.id, u.name, u.email FROM memberships m JOIN users u ON u.id=m.user_id
      WHERE m.association_id=? AND m.active=1 AND u.id<>? AND u.email IS NOT NULL AND u.email<>''`, [req.a.id, req.user.id]);
    const note = str(req.body.note, 2000);
    let emailed = 0, failed = 0;
    for (const p of people) {
      const r2 = await L.sendEmail(req.a.id, p.email, `${req.a.name}: sign in at ${config.baseUrl.replace(/^https?:\/\//, '')}`,
        `Hello ${p.name || ''},\n\n${note ? note + '\n\n' : ''}${req.a.name} uses ${config.appName}. Sign in here with the same email and password as before:\n${config.baseUrl}/login\n\nForgot your password? Use "Forgot password?" on that page.\n\nTip: on your phone, open the link and choose "Add to Home Screen" so it opens like an app.\n\n${req.user.name}\n${req.a.name}`);
      if (r2.status === 'sent') emailed++; else failed++;
    }
    await L.audit(req, 'member.signin_reminder', 'association', req.a.id, { people: people.length, emailed });
    res.json({ ok: true, total: people.length, emailed, failed });
  }));

  return r;
};
