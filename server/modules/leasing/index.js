// Lease and sale applications. Management (or a director) enters a new lease, a lease renewal or a home sale
// with the application and any papers, often photos taken on a phone. The board decides it the same way as an
// architectural request: at a board meeting, where the vote is recorded, or, if the HOA turns it on after its
// attorney confirms it fits, by unanimous written consent of every director in the app. Files go in the records
// vault under Rental & sale files, by year. Before an approved lease ends, the board and management get a reminder.
const db = require('../../db');
const L = require('../../lib');
const config = require('../../config');
const records = require('../records');
const { fail, wrap, str } = L;

const KINDS = { lease: 'New lease', renewal: 'Lease renewal', sale: 'Sale' };
const STATUS = {
  submitted: { label: 'Waiting for the board', level: 'warn' },
  approved: { label: 'Approved', level: 'ok' },
  denied: { label: 'Denied', level: 'bad' },
  withdrawn: { label: 'Withdrawn', level: 'mute' },
};
const REMIND_DAYS = 60; // days before an approved lease ends

const today = (tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'America/New_York' }).format(new Date());
const plusDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const ymdOf = (v) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const dateIn = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);

// ---- Board approval rule (the same as architectural requests) ----
const consentOn = (req) => !!(req.a.settings.leasing && req.a.settings.leasing.writtenConsent);
// A director who owns the home cannot vote on it, so that application goes to a board meeting.
const conflicted = (x, d) => !!x.unit_id && d.unit_id === x.unit_id;
async function directors(req) {
  const rows = await db.q(`SELECT m.user_id, m.unit_id, m.title, u.name FROM memberships m JOIN users u ON u.id=m.user_id
    WHERE m.association_id=? AND m.role='board' AND m.active=1 AND (m.ends_on IS NULL OR m.ends_on >= ?) ORDER BY m.id`, [req.a.id, today(req.a.timezone)]);
  const seen = new Set();
  return rows.filter((d) => (seen.has(d.user_id) ? false : seen.add(d.user_id)));
}
const consentAllowed = (req, x, dirs) => consentOn(req) && dirs.length > 0 && !dirs.some((d) => conflicted(x, d)) && !x.for_meeting;
const votesOf = (id) => db.q('SELECT * FROM lease_votes WHERE application_id=? ORDER BY id', [id]);
const tally = (dirs, votes) => {
  const by = new Map(votes.map((v) => [v.user_id, v]));
  const counted = dirs.map((d) => by.get(d.user_id)).filter(Boolean);
  return { approve: counted.filter((v) => v.vote === 'approve').length, deny: counted.filter((v) => v.vote === 'deny').length, total: dirs.length };
};

async function load(req, id) {
  const x = await db.one('SELECT * FROM lease_applications WHERE id=? AND association_id=?', [id, req.a.id]);
  if (!x) fail(404, 'Application not found.');
  return x;
}
async function addEvent(id, userId, body, kind = 'event') {
  await db.q('INSERT INTO lease_events (application_id, user_id, kind, body) VALUES (?,?,?,?)', [id, userId, kind, body]);
}
async function attach(req, x, files) {
  const folder = await records.folderBySlug(req.a.id, 'rentals');
  const year = L.yearIn(L.fromSql(x.created_at), req.a.timezone);
  for (const file of files) {
    const fid = await L.saveFile(req, file, { folderId: folder ? folder.id : null, module: 'leasing', visibility: 'staff', year });
    await db.q('INSERT INTO lease_files (application_id, file_id) VALUES (?,?)', [x.id, fid]);
  }
  if (folder && files.length) await records.ensureYear(folder.id, year, req.user.id);
}
const who = (x) => `${KINDS[x.kind]}: ${x.property_address}`;

function summary(x) {
  const st = STATUS[x.status] || STATUS.submitted;
  return {
    id: x.id, kind: x.kind, kindLabel: KINDS[x.kind], address: x.property_address, unitId: x.unit_id, owner: x.owner_names, applicant: x.applicant_names,
    startsOn: ymdOf(x.starts_on), endsOn: ymdOf(x.ends_on), status: x.status,
    statusLabel: x.status === 'submitted' && x.for_meeting ? 'For the next board meeting' : st.label, level: st.level, forMeeting: !!x.for_meeting,
    createdAt: L.iso(x.created_at), decidedAt: L.iso(x.decided_at),
  };
}

// Records the board's decision on the application and tells the board and management.
async function finalize(req, x, approved, note, f) {
  const done = await db.q(`UPDATE lease_applications SET status=?, decision=?, decision_note=?, decided_by=?, decided_at=UTC_TIMESTAMP(),
      decided_via=?, meeting_id=?, meeting_date=?, votes_for=?, votes_against=?, votes_abstain=?, for_meeting=0 WHERE id=? AND status='submitted'`,
    [approved ? 'approved' : 'denied', approved ? 'approved' : 'denied', note || null, req.user.id, f.via, f.meetingId || null, f.meetingDate || null,
      f.votesFor, f.votesAgainst, f.votesAbstain || 0, x.id]);
  if (!done.affectedRows) fail(409, 'This application was already decided.');
  await addEvent(x.id, req.user.id, `${approved ? 'Approved' : 'Denied'} by the board. ${f.how}${note ? `\n${approved ? 'Conditions' : 'Reason'}: ${note}` : ''}`);
  await L.audit(req, approved ? 'leasing.approve' : 'leasing.deny', 'lease_application', x.id, { kind: x.kind, via: f.via, votesFor: f.votesFor, votesAgainst: f.votesAgainst });
  await L.notifyRoles(req.a.id, ['board', 'manager'], `${KINDS[x.kind]} ${approved ? 'approved' : 'denied'}: ${x.property_address}`, `/leasing/${x.id}`, f.how, req.user.id);
}

module.exports = {
  key: 'leasing',
  name: 'Lease and sale applications',
  hint: 'Board approval for leases, renewals and sales',
  visible: (req) => req.can('leasing.view'),
  KINDS,

  async canSeeFile(req) { return req.can('leasing.view'); },

  async exportData(aid) {
    return {
      lease_applications: await db.q('SELECT * FROM lease_applications WHERE association_id=?', [aid]),
      lease_files: await db.q('SELECT f.* FROM lease_files f JOIN lease_applications x ON x.id=f.application_id WHERE x.association_id=?', [aid]),
      lease_events: await db.q('SELECT e.* FROM lease_events e JOIN lease_applications x ON x.id=e.application_id WHERE x.association_id=?', [aid]),
      lease_votes: await db.q('SELECT v.* FROM lease_votes v JOIN lease_applications x ON x.id=v.application_id WHERE x.association_id=?', [aid]),
    };
  },

  async alerts(req) {
    if (!req.can('leasing.view')) return [];
    const out = [];
    const waiting = await db.q("SELECT * FROM lease_applications WHERE association_id=? AND status='submitted'", [req.a.id]);
    const meeting = waiting.filter((x) => x.for_meeting || !consentOn(req));
    const consent = waiting.filter((x) => !x.for_meeting && consentOn(req));
    if (consent.length && req.can('leasing.decide')) {
      const dirs = await directors(req);
      if (dirs.some((d) => d.user_id === req.user.id)) {
        const voted = new Set((await db.q(`SELECT application_id FROM lease_votes WHERE user_id=? AND application_id IN (${consent.map(() => '?').join(',')})`, [req.user.id, ...consent.map((x) => x.id)])).map((v) => v.application_id));
        const mine = consent.filter((x) => !voted.has(x.id) && consentAllowed(req, x, dirs) && !dirs.some((d) => d.user_id === req.user.id && conflicted(x, d)));
        if (mine.length) out.push({ tag: 'Leasing', level: 'warn', text: `${mine.length} lease or sale application${mine.length > 1 ? 's need' : ' needs'} your vote`, link: '/leasing' });
        // Consent is impossible when a director owns the home: those go to a meeting.
        meeting.push(...consent.filter((x) => !consentAllowed(req, x, dirs)));
      }
    } else if (consent.length) {
      out.push({ tag: 'Leasing', level: 'warn', text: `${consent.length} lease or sale application${consent.length > 1 ? 's are' : ' is'} waiting for the board`, link: '/leasing' });
    }
    if (meeting.length) out.push({ tag: 'Leasing', level: 'warn', text: `${meeting.length} lease or sale application${meeting.length > 1 ? 's' : ''} to decide at the next board meeting`, link: '/leasing' });
    return out;
  },

  // Daily: remind the board and management before an approved lease or renewal ends.
  async tick() {
    const assocs = await db.q('SELECT id, name, timezone, enabled_modules FROM associations');
    for (const a of assocs) {
      const on = L.parseJson(a.enabled_modules, null);
      if (on && !on.includes('leasing')) continue;
      const t = today(a.timezone);
      // Only the newest approved lease for a home counts: an approved renewal replaces the lease before it.
      const rows = await db.q(`SELECT x.* FROM lease_applications x WHERE x.association_id=? AND x.kind IN ('lease','renewal') AND x.status='approved'
          AND x.ends_on IS NOT NULL AND x.ends_on BETWEEN ? AND ? AND x.end_reminded_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM lease_applications y WHERE y.association_id=x.association_id AND y.property_address=x.property_address
            AND y.kind IN ('lease','renewal') AND y.status IN ('submitted','approved') AND y.id > x.id)`, [a.id, t, plusDays(t, REMIND_DAYS)]);
      for (const x of rows) {
        const claimed = await db.q('UPDATE lease_applications SET end_reminded_at=UTC_TIMESTAMP() WHERE id=? AND end_reminded_at IS NULL', [x.id]);
        if (!claimed.affectedRows) continue;
        const title = `Lease at ${x.property_address} ends ${L.fmtDate(x.ends_on, 'UTC')}`;
        await L.notifyRoles(a.id, ['board', 'manager'], title, `/leasing/${x.id}`, `Tenant: ${x.applicant_names}. If it is being renewed, send the renewal for approval.`);
        const staff = await db.q(`SELECT DISTINCT u.email FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.association_id=? AND m.active=1 AND m.role IN ('board','manager')`, [a.id]);
        for (const s of staff) await L.sendEmail(a.id, s.email, title, `${title}.\n\nIf the lease is being renewed, send the renewal to the board for approval in ${config.appName}: ${config.baseUrl}/a/${a.id}/leasing\n\n${a.name}`);
      }
    }
  },

  routes(r) {
    r.get('/', wrap(async (req, res) => {
      req.need('leasing.view');
      const rows = await db.q(`SELECT * FROM lease_applications WHERE association_id=?
        ORDER BY FIELD(status,'submitted','approved','denied','withdrawn'), created_at DESC LIMIT 300`, [req.a.id]);
      res.json({ applications: rows.map(summary), canSubmit: req.can('leasing.submit'), writtenConsent: consentOn(req), kinds: KINDS });
    }));

    // What the new-application form needs: the HOA's homes and who owns each.
    r.get('/form', wrap(async (req, res) => {
      req.need('leasing.submit');
      const units = await db.q(`SELECT u.id, u.label, u.mailing_address,
          (SELECT GROUP_CONCAT(us.name ORDER BY us.name SEPARATOR ', ') FROM memberships m JOIN users us ON us.id=m.user_id
            WHERE m.association_id=u.association_id AND m.unit_id=u.id AND m.role='owner' AND m.active=1) AS owners
        FROM units u WHERE u.association_id=? ORDER BY u.label`, [req.a.id]);
      res.json({ units: units.map((u) => ({ id: u.id, label: u.label, address: u.mailing_address, owners: u.owners || '' })), kinds: KINDS });
    }));

    r.post('/', L.upload.array('files', 12), wrap(async (req, res) => {
      req.need('leasing.submit');
      const kind = Object.keys(KINDS).includes(req.body.kind) ? req.body.kind : null;
      if (!kind) fail(400, 'Choose new lease, lease renewal or sale.');
      let unit = null;
      if (req.body.unitId) {
        unit = await db.one('SELECT * FROM units WHERE id=? AND association_id=?', [Number(req.body.unitId), req.a.id]);
        if (!unit) fail(400, 'Choose a home from the list.');
      }
      const address = str(req.body.address, 160) || (unit && unit.label);
      if (!address) fail(400, 'Choose the home, or type its address.');
      const sale = kind === 'sale';
      const applicant = str(req.body.applicant, 255, { required: true, label: sale ? "The buyers' names" : "The tenants' names" });
      const startsOn = dateIn(req.body.startsOn);
      const endsOn = sale ? null : dateIn(req.body.endsOn);
      if (!sale && (!startsOn || !endsOn)) fail(400, 'Enter the lease start and end dates.');
      if (!sale && endsOn <= startsOn) fail(400, 'The lease must end after it starts.');
      const email = str(req.body.email, 160);
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Check the email address.');
      if (!(req.files || []).length) fail(400, sale ? 'Attach the sale application (a PDF or a photo).' : 'Attach the lease application or lease (a PDF or a photo).');
      const rr = await db.q(`INSERT INTO lease_applications (association_id, kind, unit_id, property_address, owner_names, applicant_names, applicant_email, applicant_phone,
          starts_on, ends_on, notes, submitted_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        [req.a.id, kind, unit ? unit.id : null, address, str(req.body.owner, 255) || null, applicant, email || null, str(req.body.phone, 40) || null,
          startsOn, endsOn, str(req.body.notes, 4000) || null, req.user.id]);
      const x = await load(req, rr.insertId);
      await attach(req, x, req.files);
      await addEvent(x.id, req.user.id, `Sent to the board by ${req.user.name}${req.m.role === 'manager' ? ' (management)' : ''} with ${req.files.length} file${req.files.length > 1 ? 's' : ''}.`);
      await L.audit(req, 'leasing.submit', 'lease_application', x.id, { kind, address });
      await L.notifyRoles(req.a.id, ['board', 'manager'], `${KINDS[kind]} for approval: ${address}`, `/leasing/${x.id}`, applicant, req.user.id);
      res.json({ ok: true, id: x.id });
    }));

    r.get('/:id(\\d+)', wrap(async (req, res) => {
      req.need('leasing.view');
      const x = await load(req, req.params.id);
      const files = await db.q('SELECT f.id, f.name, f.size_bytes FROM lease_files lf JOIN files f ON f.id=lf.file_id WHERE lf.application_id=? AND f.archived=0 ORDER BY lf.id', [x.id]);
      const events = await db.q('SELECT e.*, u.name FROM lease_events e LEFT JOIN users u ON u.id=e.user_id WHERE e.application_id=? ORDER BY e.id', [x.id]);
      const decider = x.decided_by ? await db.one('SELECT name FROM users WHERE id=?', [x.decided_by]) : null;
      const open = x.status === 'submitted';
      const dirs = await directors(req);
      const votes = await votesOf(x.id);
      const by = new Map(votes.map((v) => [v.user_id, v]));
      const t = tally(dirs, votes);
      const meDir = dirs.find((d) => d.user_id === req.user.id);
      const director = req.can('leasing.decide');
      const ownHome = !!(x.unit_id && req.m.unit && req.m.unit.id === x.unit_id);
      const meetings = director && open ? await db.q(`SELECT id, title, starts_at FROM meetings WHERE association_id=? AND kind='board' AND starts_at <= UTC_TIMESTAMP() + INTERVAL 1 DAY
          ORDER BY starts_at DESC LIMIT 12`, [req.a.id]) : [];
      const meetingRow = x.meeting_id ? await db.one('SELECT title FROM meetings WHERE id=? AND association_id=?', [x.meeting_id, req.a.id]) : null;
      res.json({
        application: { ...summary(x), email: x.applicant_email, phone: x.applicant_phone, notes: x.notes,
          decision: x.decision, decisionNote: x.decision_note, decidedBy: decider && decider.name, decidedVia: x.decided_via,
          meetingDate: ymdOf(x.meeting_date), meetingTitle: meetingRow && meetingRow.title, votesFor: x.votes_for, votesAgainst: x.votes_against, votesAbstain: x.votes_abstain },
        files: files.map((f) => ({ id: f.id, name: f.name, size: f.size_bytes })),
        events: events.map((e) => ({ id: e.id, kind: e.kind, by: e.name || 'Someone', body: e.body, at: L.iso(e.created_at) })),
        board: {
          writtenConsent: consentOn(req),
          consentAllowed: open && consentAllowed(req, x, dirs),
          conflictDirector: dirs.some((d) => conflicted(x, d)),
          directors: dirs.map((d) => { const v = by.get(d.user_id); return { name: d.name, title: d.title, me: d.user_id === req.user.id, conflict: conflicted(x, d), vote: v ? v.vote : null }; }),
          approve: t.approve, deny: t.deny, total: t.total,
          meetings: meetings.map((m) => ({ id: m.id, title: m.title, date: L.iso(m.starts_at) })),
        },
        can: {
          comment: open,
          addFiles: open && req.can('leasing.submit'),
          decide: director && open && !ownHome,
          vote: director && open && !!meDir && !conflicted(x, meDir) && consentAllowed(req, x, dirs),
          conflict: director && open && ownHome,
          withdraw: open && req.can('leasing.submit'),
        },
      });
    }));

    // A note or more papers (for example a missing page, or the background check).
    r.post('/:id(\\d+)/comments', L.upload.array('files', 8), wrap(async (req, res) => {
      req.need('leasing.view');
      const x = await load(req, req.params.id);
      if (x.status !== 'submitted') fail(400, 'This application is closed.');
      const body = str(req.body.body, 4000);
      const files = req.files || [];
      if (files.length && !req.can('leasing.submit')) fail(403, 'Only management and the board add papers.');
      if (!body && !files.length) fail(400, 'Write a note or attach a file.');
      if (files.length) await attach(req, x, files);
      await addEvent(x.id, req.user.id, body || `Added ${files.length} file${files.length > 1 ? 's' : ''}.`, body ? 'comment' : 'event');
      if (body && files.length) await addEvent(x.id, req.user.id, `Added ${files.length} file${files.length > 1 ? 's' : ''}.`);
      // New papers mean the directors look again: consent votes already cast are cleared.
      if (files.length) {
        const cleared = await db.q('DELETE FROM lease_votes WHERE application_id=?', [x.id]);
        if (cleared.affectedRows) await addEvent(x.id, req.user.id, 'New papers were added, so the directors\' votes were cleared. Each director votes again.');
      }
      await L.notifyRoles(req.a.id, ['board', 'manager'], `${files.length ? 'New papers' : 'A note'} on ${who(x)}`, `/leasing/${x.id}`, body ? body.slice(0, 200) : null, req.user.id);
      res.json({ ok: true });
    }));

    // A decision made at a board meeting: a director records the meeting and the vote.
    r.post('/:id(\\d+)/decision', wrap(async (req, res) => {
      req.need('leasing.decide');
      const x = await load(req, req.params.id);
      if (x.status !== 'submitted') fail(400, 'This application has already been decided or closed.');
      if (x.unit_id && req.m.unit && req.m.unit.id === x.unit_id) fail(403, 'You cannot record the decision for your own home. Another director must.');
      const approved = req.body.decision === 'approved';
      if (!approved && req.body.decision !== 'denied') fail(400, 'Choose approved or denied.');
      const note = str(req.body.note, 4000, { required: !approved, label: 'The reason for denying' });
      let meeting = null;
      if (req.body.meetingId) {
        meeting = await db.one("SELECT * FROM meetings WHERE id=? AND association_id=? AND kind='board'", [Number(req.body.meetingId), req.a.id]);
        if (!meeting) fail(400, 'Choose a board meeting from the list.');
      }
      const meetingDate = meeting ? new Intl.DateTimeFormat('en-CA', { timeZone: req.a.timezone || 'America/New_York' }).format(L.fromSql(meeting.starts_at)) : String(req.body.meetingDate || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(meetingDate)) fail(400, 'Choose the board meeting, or enter the date it was held.');
      if (!(req.body.quorumPresent === true || req.body.quorumPresent === 'true')) fail(400, 'Confirm that a quorum of the board was present at the meeting.');
      if (meetingDate > today(req.a.timezone)) fail(400, 'Record the decision after the meeting is held.');
      const n = (v) => (v === undefined || v === null || v === '' ? NaN : Number(v));
      const votesFor = n(req.body.votesFor); const votesAgainst = n(req.body.votesAgainst);
      const votesAbstain = req.body.votesAbstain === undefined || req.body.votesAbstain === '' ? 0 : n(req.body.votesAbstain);
      if (![votesFor, votesAgainst, votesAbstain].every((v) => Number.isInteger(v) && v >= 0)) fail(400, 'Enter the number of directors who voted for, against, and abstained.');
      const dirs = await directors(req);
      if (votesFor + votesAgainst + votesAbstain > dirs.length) fail(400, `The board has ${dirs.length} director${dirs.length === 1 ? '' : 's'}. The votes add up to more than that.`);
      if (votesFor + votesAgainst < 1) fail(400, 'Record how the directors voted. At least one director must have voted for or against.');
      if (approved && votesFor <= votesAgainst) fail(400, 'An approval needs more directors voting for it than against it.');
      if (!approved && votesFor > votesAgainst) fail(400, 'More directors voted for it than against it, so the motion passed. Record it as approved.');
      const when = L.fmtDate(new Date(meetingDate + 'T12:00:00Z'), 'UTC');
      const how = `Decided at the board meeting held ${when}${meeting ? ` (${meeting.title})` : ''}. A quorum was present. Vote: ${votesFor} for, ${votesAgainst} against${votesAbstain ? `, ${votesAbstain} abstaining` : ''}.`;
      await finalize(req, x, approved, note, { via: 'meeting', meetingId: meeting && meeting.id, meetingDate, votesFor, votesAgainst, votesAbstain, how });
      res.json({ ok: true });
    }));

    // Unanimous written consent, only where the HOA turned it on: all approving approves, all denying denies,
    // any split sends it to the next board meeting.
    r.post('/:id(\\d+)/vote', wrap(async (req, res) => {
      req.need('leasing.decide');
      const x = await load(req, req.params.id);
      if (x.status !== 'submitted') fail(400, 'This application has already been decided or closed.');
      if (!consentOn(req)) fail(400, 'In-app voting on lease and sale applications is turned off for this HOA. Decide it at a board meeting and record the vote.');
      const dirs = await directors(req);
      if (!dirs.some((d) => d.user_id === req.user.id)) fail(403, 'Only current directors vote.');
      if (dirs.some((d) => conflicted(x, d))) fail(400, 'A director owns this home, so this application must be decided at a board meeting.');
      if (x.for_meeting) fail(400, 'The directors did not all agree, so this application goes to the next board meeting.');
      const vote = req.body.vote === 'approve' ? 'approve' : req.body.vote === 'deny' ? 'deny' : null;
      if (!vote) fail(400, 'Vote to approve or to deny.');
      const note = str(req.body.note, 4000, { required: vote === 'deny', label: 'The reason for denying' });
      await db.q(`INSERT INTO lease_votes (application_id, user_id, vote, note) VALUES (?,?,?,?)
        ON DUPLICATE KEY UPDATE vote=VALUES(vote), note=VALUES(note), updated_at=UTC_TIMESTAMP()`, [x.id, req.user.id, vote, note || null]);
      await addEvent(x.id, req.user.id, `${req.user.name} voted to ${vote}${note ? ': ' + note : ''}`);
      await L.audit(req, 'leasing.vote', 'lease_application', x.id, { vote });
      const votes = await votesOf(x.id);
      const t = tally(dirs, votes);
      if (t.approve && t.deny) {
        await db.q('UPDATE lease_applications SET for_meeting=1 WHERE id=?', [x.id]);
        await addEvent(x.id, req.user.id, 'The directors did not all vote the same way, so there is no unanimous consent. The board will decide this at its next board meeting.');
        await L.notifyRoles(req.a.id, ['board', 'manager'], `Needs a board meeting: ${who(x)}`, `/leasing/${x.id}`, 'Not unanimous. Put it on the next board meeting agenda.', null);
        return res.json({ ok: true, result: 'meeting' });
      }
      if (t.approve === t.total || t.deny === t.total) {
        const approved = t.approve === t.total;
        const how = `Decided by unanimous written consent of all ${t.total} director${t.total === 1 ? '' : 's'} (${dirs.map((d) => d.name).join(', ')}), recorded in ${config.appName}.`;
        const reasons = votes.map((v) => v.note).filter(Boolean).join('\n');
        await finalize(req, x, approved, reasons, { via: 'consent', votesFor: approved ? t.total : 0, votesAgainst: approved ? 0 : t.total, votesAbstain: 0, how });
        return res.json({ ok: true, result: approved ? 'approved' : 'denied' });
      }
      await L.notifyRoles(req.a.id, ['board'], `${who(x)}: ${t.approve + t.deny} of ${t.total} directors have voted`, `/leasing/${x.id}`, null, req.user.id);
      res.json({ ok: true, result: 'waiting', voted: t.approve + t.deny, total: t.total });
    }));

    r.post('/:id(\\d+)/withdraw', wrap(async (req, res) => {
      req.need('leasing.submit');
      const x = await load(req, req.params.id);
      if (x.status !== 'submitted') fail(400, 'This application is already closed.');
      const reason = str(req.body.reason, 500);
      await db.q("UPDATE lease_applications SET status='withdrawn' WHERE id=?", [x.id]);
      await addEvent(x.id, req.user.id, `Withdrawn by ${req.user.name}${reason ? ': ' + reason : '.'}`);
      await L.audit(req, 'leasing.withdraw', 'lease_application', x.id);
      await L.notifyRoles(req.a.id, ['board', 'manager'], `Withdrawn: ${who(x)}`, `/leasing/${x.id}`, reason || null, req.user.id);
      res.json({ ok: true });
    }));
  },
};
