// Meetings & notices: schedule meetings, send notices to every home, track the notice deadline,
// remind the board, and keep a locked proof-of-notice record.
const db = require('../../db');
const config = require('../../config');
const L = require('../../lib');
const records = require('../records');
const { fail, wrap, str } = L;

const KINDS = {
  board: { label: 'Board meeting', owner: false },
  committee: { label: 'Committee meeting', owner: false },
  annual: { label: 'Annual owners meeting', owner: true },
  budget: { label: 'Budget meeting', owner: true },
  special: { label: 'Special owners meeting', owner: true },
};
const MILESTONES = [
  { key: '7d', hours: 7 * 24, label: '7 days before the deadline' },
  { key: '3d', hours: 3 * 24, label: '3 days before the deadline' },
  { key: '1d', hours: 24, label: 'Day before the deadline' },
  { key: 'due', hours: 0, label: 'Deadline passed without a notice' },
];
const DELIVERY_LABELS = {
  sent: 'Emailed', failed: 'Email failed', logged: 'Recorded only (email not set up)', letter_needed: 'Letter needed', letter_mailed: 'Letter mailed', posted: 'Posted',
};

const noticeHoursFor = (kind, s) => (KINDS[kind] && KINDS[kind].owner ? s.meetings.ownerNoticeDays * 24 : s.meetings.boardNoticeHours);
const deadlineOf = (m) => new Date(L.fromSql(m.starts_at).getTime() - m.notice_hours * 3600 * 1000);

async function noticeFor(meetingId) {
  return db.one('SELECT * FROM notices WHERE meeting_id=? ORDER BY id DESC LIMIT 1', [meetingId]);
}
async function deliveryCounts(noticeId) {
  const rows = await db.q('SELECT channel, status, COUNT(*) AS n FROM notice_deliveries WHERE notice_id=? GROUP BY channel, status', [noticeId]);
  const c = { emailed: 0, failed: 0, logged: 0, lettersNeeded: 0, lettersMailed: 0, homes: 0 };
  for (const r of rows) {
    if (r.status === 'sent') c.emailed += r.n;
    if (r.status === 'failed') c.failed += r.n;
    if (r.status === 'logged') c.logged += r.n;
    if (r.status === 'letter_needed') c.lettersNeeded += r.n;
    if (r.status === 'letter_mailed') c.lettersMailed += r.n;
  }
  c.homes = (await db.one('SELECT COUNT(DISTINCT unit_id) AS n FROM notice_deliveries WHERE notice_id=? AND unit_id IS NOT NULL', [noticeId])).n;
  return c;
}

function meetingView(m, tz, notice) {
  const deadline = deadlineOf(m);
  return {
    id: m.id, kind: m.kind, kindLabel: (KINDS[m.kind] || {}).label || m.kind, title: m.title, startsAt: L.iso(m.starts_at), location: m.location,
    agenda: (m.agenda || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean), status: m.status, noticeHours: m.notice_hours,
    deadlineAt: deadline.toISOString(), minutesFileId: m.minutes_file_id,
    notice: notice ? { id: notice.id, sentAt: L.iso(notice.sent_at), onTime: !!notice.on_time } : null,
  };
}

function remindersFor(m, notice) {
  const deadline = deadlineOf(m).getTime();
  const now = Date.now();
  return MILESTONES.map((ms) => {
    const at = new Date(deadline - ms.hours * 3600 * 1000);
    let state;
    if (notice) state = ms.key === 'due' ? (notice.on_time ? 'Met' : 'Missed') : 'Not needed';
    else if (at.getTime() <= now) state = ms.key === 'due' ? 'Missed' : 'Sent';
    else state = 'Scheduled';
    return { key: ms.key, label: ms.key === 'due' ? 'Notice deadline' : ms.label, at: at.toISOString(), state };
  });
}

async function sendNotice(req, { meeting, subject, body }) {
  const aid = req.a.id, tz = req.a.timezone;
  const now = new Date();
  const deadline = meeting ? deadlineOf(meeting) : null;
  const n = await db.q('INSERT INTO notices (association_id, meeting_id, subject, body, audience, sent_by, sent_at, deadline_at, on_time) VALUES (?,?,?,?,?,?,?,?,?)',
    [aid, meeting ? meeting.id : null, subject, body, 'owners', req.user.id, L.sqlDate(now), deadline ? L.sqlDate(deadline) : null, deadline ? (now <= deadline ? 1 : 0) : null]);
  const noticeId = n.insertId;
  const link = `${config.baseUrl}/a/${aid}/meetings${meeting ? '/' + meeting.id : ''}`;
  const text = `${body}\n\nView in ${config.appName}: ${link}\n\n${req.a.name}`;

  const units = await db.q('SELECT id, label FROM units WHERE association_id=? ORDER BY id', [aid]);
  const owners = await db.q(`SELECT m.unit_id, u.id AS user_id, u.email, u.email_consent FROM memberships m JOIN users u ON u.id=m.user_id
    WHERE m.association_id=? AND m.role='owner' AND m.active=1 AND m.unit_id IS NOT NULL`, [aid]);
  for (const unit of units) {
    const list = owners.filter((o) => o.unit_id === unit.id);
    if (!list.length) {
      await db.q('INSERT INTO notice_deliveries (notice_id, unit_id, channel, status, detail) VALUES (?,?,?,?,?)', [noticeId, unit.id, 'mail', 'letter_needed', 'No owner account on file']);
      continue;
    }
    for (const o of list) {
      if (o.email_consent) {
        const r = await L.sendEmail(aid, o.email, subject, text);
        await db.q('INSERT INTO notice_deliveries (notice_id, unit_id, user_id, channel, address, status, detail) VALUES (?,?,?,?,?,?,?)',
          [noticeId, unit.id, o.user_id, 'email', o.email, r.status, r.error ? r.error.slice(0, 255) : null]);
      } else {
        await db.q('INSERT INTO notice_deliveries (notice_id, unit_id, user_id, channel, status, detail) VALUES (?,?,?,?,?,?)',
          [noticeId, unit.id, o.user_id, 'mail', 'letter_needed', 'Owner has not agreed to electronic notice']);
      }
    }
  }
  // Posted in the app for everyone in the HOA.
  await db.q('INSERT INTO notice_deliveries (notice_id, channel, status, detail) VALUES (?,?,?,?)', [noticeId, 'portal', 'posted', 'Posted in the owner portal']);
  await L.notifyRoles(aid, ['owner', 'tenant', 'board', 'manager'], subject, meeting ? `/meetings/${meeting.id}` : '/meetings', null, req.user.id);
  await L.audit(req, 'notice.send', 'notice', noticeId, { meetingId: meeting ? meeting.id : null, subject });
  return noticeId;
}

module.exports = {
  key: 'meetings',
  name: 'Meetings & notices',
  hint: 'Schedule, notify, prove it',
  hintFor: (req) => (['owner', 'tenant'].includes(req.m.role) ? 'Meetings, agendas, notices' : null),
  KINDS,
  visible: (req) => req.can('meetings.view'),

  async exportData(aid) {
    return {
      meetings: await db.q('SELECT * FROM meetings WHERE association_id=?', [aid]),
      notices: await db.q('SELECT * FROM notices WHERE association_id=?', [aid]),
      notice_deliveries: await db.q('SELECT d.* FROM notice_deliveries d JOIN notices n ON n.id=d.notice_id WHERE n.association_id=?', [aid]),
    };
  },

  async alerts(req) {
    const out = [];
    const tz = req.a.timezone;
    if (req.can('meetings.manage')) {
      const ms = await db.q(`SELECT m.* FROM meetings m WHERE m.association_id=? AND m.status='scheduled' AND m.starts_at > UTC_TIMESTAMP()
        AND NOT EXISTS (SELECT 1 FROM notices n WHERE n.meeting_id=m.id) ORDER BY m.starts_at`, [req.a.id]);
      for (const m of ms) {
        const d = deadlineOf(m);
        const hoursLeft = (d.getTime() - Date.now()) / 3600000;
        const level = hoursLeft < 0 ? 'bad' : hoursLeft <= 24 ? 'bad' : hoursLeft <= 72 ? 'warn' : 'warn';
        const when = hoursLeft < 0 ? 'deadline passed' : hoursLeft <= 24 ? 'due within 24 hours' : 'due ' + L.fmtDate(d, tz);
        out.push({ tag: hoursLeft <= 24 ? 'Urgent' : 'Notice', level, text: `${m.title}: notice not sent yet, ${when}`, link: `/meetings/${m.id}` });
      }
    }
    if (['owner', 'tenant'].includes(req.m.role)) {
      const ms = await db.q(`SELECT m.* FROM meetings m WHERE m.association_id=? AND m.status='scheduled' AND m.starts_at > UTC_TIMESTAMP()
        AND m.starts_at < UTC_TIMESTAMP() + INTERVAL 30 DAY AND EXISTS (SELECT 1 FROM notices n WHERE n.meeting_id=m.id) ORDER BY m.starts_at`, [req.a.id]);
      for (const m of ms) out.push({ tag: 'Meeting', level: 'info', text: `${m.title}: ${L.fmtDateTime(m.starts_at, tz)}`, link: `/meetings/${m.id}` });
    }
    return out;
  },

  // Reminders to the board and management before a notice deadline.
  async tick() {
    const ms = await db.q(`SELECT m.*, a.name AS association_name, a.timezone FROM meetings m JOIN associations a ON a.id=m.association_id
      WHERE m.status='scheduled' AND m.starts_at > UTC_TIMESTAMP() - INTERVAL 1 DAY AND NOT EXISTS (SELECT 1 FROM notices n WHERE n.meeting_id=m.id)`);
    for (const m of ms) {
      const deadline = deadlineOf(m).getTime();
      for (const ms2 of MILESTONES) {
        if (Date.now() < deadline - ms2.hours * 3600000) continue;
        const ins = await db.q('INSERT IGNORE INTO meeting_reminders (meeting_id, milestone) VALUES (?,?)', [m.id, ms2.key]);
        if (!ins.affectedRows) continue;
        // Only the latest milestone that is due gets a message, so a late-created meeting doesn't send a burst.
        const later = MILESTONES.filter((x) => x.hours < ms2.hours && Date.now() >= deadline - x.hours * 3600000);
        if (later.length) continue;
        const title = ms2.key === 'due' ? `Notice deadline passed: ${m.title}` : `Reminder: send the notice for ${m.title} by ${L.fmtDateTime(new Date(deadline), m.timezone)}`;
        await L.notifyRoles(m.association_id, ['board', 'manager'], title, `/meetings/${m.id}`);
        const staff = await db.q(`SELECT DISTINCT u.email FROM memberships mb JOIN users u ON u.id=mb.user_id WHERE mb.association_id=? AND mb.active=1 AND mb.role IN ('board','manager')`, [m.association_id]);
        for (const s of staff) await L.sendEmail(m.association_id, s.email, title, `${title}.\n\nOpen ${config.appName}: ${config.baseUrl}/a/${m.association_id}/meetings/${m.id}\n\n${m.association_name}`);
      }
    }
  },

  routes(r) {
    r.get('/', wrap(async (req, res) => {
      req.need('meetings.view');
      const rows = await db.q(`SELECT * FROM meetings WHERE association_id=? AND (starts_at > UTC_TIMESTAMP() - INTERVAL 1 DAY OR status='scheduled') ORDER BY starts_at LIMIT 50`, [req.a.id]);
      const past = await db.q(`SELECT * FROM meetings WHERE association_id=? AND starts_at <= UTC_TIMESTAMP() - INTERVAL 1 DAY ORDER BY starts_at DESC LIMIT 20`, [req.a.id]);
      const view = async (m) => meetingView(m, req.a.timezone, await noticeFor(m.id));
      const notices = await db.q('SELECT id, meeting_id, subject, sent_at FROM notices WHERE association_id=? AND meeting_id IS NULL ORDER BY sent_at DESC LIMIT 20', [req.a.id]);
      res.json({
        upcoming: await Promise.all(rows.filter((m) => m.status !== 'cancelled' || req.can('meetings.manage')).map(view)),
        past: await Promise.all(past.map(view)),
        announcements: notices.map((n) => ({ id: n.id, subject: n.subject, sentAt: L.iso(n.sent_at) })),
        kinds: Object.entries(KINDS).map(([k, v]) => ({ key: k, label: v.label, noticeHours: noticeHoursFor(k, req.a.settings) })),
        canManage: req.can('meetings.manage'),
      });
    }));

    r.post('/', wrap(async (req, res) => {
      req.need('meetings.manage');
      const kind = KINDS[req.body.kind] ? req.body.kind : 'board';
      const starts = L.localToUtc(req.body.startsLocal, req.a.timezone);
      if (starts.getTime() < Date.now()) fail(400, 'Pick a date and time in the future.');
      const title = str(req.body.title, 160) || KINDS[kind].label;
      const rr = await db.q('INSERT INTO meetings (association_id, kind, title, starts_at, location, agenda, notice_hours, created_by) VALUES (?,?,?,?,?,?,?,?)',
        [req.a.id, kind, title, L.sqlDate(starts), str(req.body.location, 200) || null, str(req.body.agenda, 5000) || null, noticeHoursFor(kind, req.a.settings), req.user.id]);
      await L.audit(req, 'meeting.create', 'meeting', rr.insertId, { kind, title, startsAt: starts.toISOString() });
      res.json({ ok: true, id: rr.insertId });
    }));

    r.get('/:id(\\d+)', wrap(async (req, res) => {
      req.need('meetings.view');
      const m = await db.one('SELECT * FROM meetings WHERE id=? AND association_id=?', [req.params.id, req.a.id]);
      if (!m) fail(404, 'Meeting not found.');
      const notice = await noticeFor(m.id);
      const out = meetingView(m, req.a.timezone, notice);
      if (req.can('meetings.manage')) {
        out.reminders = remindersFor(m, notice);
        if (notice) out.notice.counts = await deliveryCounts(notice.id);
        out.ownerCount = (await db.one(`SELECT COUNT(*) AS n FROM units WHERE association_id=?`, [req.a.id])).n;
      }
      res.json({ meeting: out, canManage: req.can('meetings.manage') });
    }));

    r.post('/:id(\\d+)', wrap(async (req, res) => {
      req.need('meetings.manage');
      const m = await db.one('SELECT * FROM meetings WHERE id=? AND association_id=?', [req.params.id, req.a.id]);
      if (!m) fail(404, 'Meeting not found.');
      if (req.body.status === 'cancelled' || req.body.status === 'held') {
        await db.q('UPDATE meetings SET status=?, updated_at=UTC_TIMESTAMP() WHERE id=?', [req.body.status, m.id]);
        await L.audit(req, `meeting.${req.body.status}`, 'meeting', m.id);
        return res.json({ ok: true });
      }
      const starts = req.body.startsLocal ? L.localToUtc(req.body.startsLocal, req.a.timezone) : L.fromSql(m.starts_at);
      await db.q('UPDATE meetings SET title=?, starts_at=?, location=?, agenda=?, updated_at=UTC_TIMESTAMP() WHERE id=?',
        [str(req.body.title, 160) || m.title, L.sqlDate(starts), req.body.location !== undefined ? str(req.body.location, 200) : m.location, req.body.agenda !== undefined ? str(req.body.agenda, 5000) : m.agenda, m.id]);
      await db.q('DELETE FROM meeting_reminders WHERE meeting_id=?', [m.id]);
      await L.audit(req, 'meeting.update', 'meeting', m.id, { noticeAlreadySent: !!(await noticeFor(m.id)) });
      res.json({ ok: true });
    }));

    r.post('/:id(\\d+)/send-notice', wrap(async (req, res) => {
      req.need('meetings.manage');
      const m = await db.one('SELECT * FROM meetings WHERE id=? AND association_id=?', [req.params.id, req.a.id]);
      if (!m) fail(404, 'Meeting not found.');
      if (m.status !== 'scheduled') fail(400, 'This meeting is not scheduled.');
      const when = L.fmtDateTime(m.starts_at, req.a.timezone);
      const agenda = (m.agenda || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const subject = `Notice: ${m.title}, ${when}`;
      const body = `${req.a.name}\nNOTICE OF ${((KINDS[m.kind] || {}).label || 'meeting').toUpperCase()}\n\n${m.title}\nWhen: ${when}\nWhere: ${m.location || 'See details in the app'}\n\nAgenda:\n${agenda.length ? agenda.map((a, i) => `${i + 1}. ${a}`).join('\n') : 'To be posted.'}${req.body.extra ? '\n\n' + str(req.body.extra, 3000) : ''}`;
      const id = await sendNotice(req, { meeting: m, subject, body });
      res.json({ ok: true, noticeId: id, counts: await deliveryCounts(id) });
    }));

    r.post('/:id(\\d+)/minutes', L.upload.single('file'), wrap(async (req, res) => {
      req.need('meetings.manage');
      const m = await db.one('SELECT * FROM meetings WHERE id=? AND association_id=?', [req.params.id, req.a.id]);
      if (!m) fail(404, 'Meeting not found.');
      if (!req.file) fail(400, 'Choose the minutes file.');
      const folder = await records.folderBySlug(req.a.id, 'meetings');
      const year = L.yearIn(L.fromSql(m.starts_at), req.a.timezone); // minutes are filed under the year of the meeting
      const month = Number(new Intl.DateTimeFormat('en-US', { timeZone: req.a.timezone || 'America/New_York', month: 'numeric' }).format(L.fromSql(m.starts_at)));
      const subfolderId = folder ? await records.subfolderPath(req.a.id, folder.id, year, [records.monthName(month)], req.user.id) : null;
      const fid = await L.saveFile(req, req.file, { folderId: folder ? folder.id : null, module: 'meetings', visibility: 'owners', year, subfolderId });
      if (folder) await records.ensureYear(folder.id, year, req.user.id);
      await db.q('UPDATE meetings SET minutes_file_id=? WHERE id=?', [fid, m.id]);
      res.json({ ok: true, fileId: fid });
    }));

    // General announcement to all owners (not tied to a meeting).
    r.post('/announcements', wrap(async (req, res) => {
      req.need('meetings.manage');
      const subject = str(req.body.subject, 200, { required: true, label: 'Subject' });
      const body = str(req.body.body, 8000, { required: true, label: 'Message' });
      const id = await sendNotice(req, { meeting: null, subject, body: `${req.a.name}\n\n${body}` });
      res.json({ ok: true, noticeId: id, counts: await deliveryCounts(id) });
    }));

    r.get('/notices/:id(\\d+)', wrap(async (req, res) => {
      req.need('meetings.view');
      const n = await db.one('SELECT n.*, u.name AS sent_by_name FROM notices n LEFT JOIN users u ON u.id=n.sent_by WHERE n.id=? AND n.association_id=?', [req.params.id, req.a.id]);
      if (!n) fail(404, 'Notice not found.');
      const out = { id: n.id, meetingId: n.meeting_id, subject: n.subject, body: n.body, sentAt: L.iso(n.sent_at), deadlineAt: L.iso(n.deadline_at), onTime: n.on_time === null ? null : !!n.on_time };
      if (req.can('meetings.manage')) {
        out.sentBy = n.sent_by_name;
        out.counts = await deliveryCounts(n.id);
        const rows = await db.q(`SELECT d.id, d.channel, d.address, d.status, d.detail, d.created_at, d.updated_at, un.label AS unit
          FROM notice_deliveries d LEFT JOIN units un ON un.id=d.unit_id WHERE d.notice_id=? ORDER BY d.unit_id IS NULL, LENGTH(un.label), un.label, d.id`, [n.id]);
        out.deliveries = rows.map((d) => ({ ...d, statusLabel: DELIVERY_LABELS[d.status] || d.status, created_at: L.iso(d.created_at), updated_at: L.iso(d.updated_at) }));
      }
      res.json({ notice: out });
    }));

    r.post('/deliveries/:id(\\d+)/mailed', wrap(async (req, res) => {
      req.need('meetings.manage');
      const d = await db.one(`SELECT d.* FROM notice_deliveries d JOIN notices n ON n.id=d.notice_id WHERE d.id=? AND n.association_id=?`, [req.params.id, req.a.id]);
      if (!d || d.status !== 'letter_needed') fail(400, 'Nothing to mark.');
      await db.q("UPDATE notice_deliveries SET status='letter_mailed', updated_at=UTC_TIMESTAMP(), detail=CONCAT(COALESCE(detail,''), ' · marked mailed') WHERE id=?", [d.id]);
      await L.audit(req, 'notice.letter_mailed', 'notice_delivery', d.id);
      res.json({ ok: true });
    }));

    r.post('/notices/:id(\\d+)/all-letters-mailed', wrap(async (req, res) => {
      req.need('meetings.manage');
      const n = await db.one('SELECT id FROM notices WHERE id=? AND association_id=?', [req.params.id, req.a.id]);
      if (!n) fail(404, 'Notice not found.');
      const rr = await db.q("UPDATE notice_deliveries SET status='letter_mailed', updated_at=UTC_TIMESTAMP() WHERE notice_id=? AND status='letter_needed'", [n.id]);
      await L.audit(req, 'notice.letters_mailed', 'notice', n.id, { count: rr.affectedRows });
      res.json({ ok: true, count: rr.affectedRows });
    }));
  },
};
