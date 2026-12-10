// Community calendar: landscaping, sealcoating, pool, pest control, meetings and other schedules.
// An item is one day, a range of days, or a repeating schedule. Single dates can be cancelled or moved
// (a rain delay) without touching the rest. Items marked public also show on the community website.
const db = require('../../db');
const L = require('../../lib');
const config = require('../../config');
const D = require('./dates');
const { fail, wrap, str } = L;

const KINDS = {
  landscaping: 'Landscaping', sealcoating: 'Sealcoating & paving', pool: 'Pool & amenities', pest: 'Pest control',
  trash: 'Trash & recycling', meeting: 'Meeting', project: 'Project work', event: 'Community event', other: 'Other',
};
const AUDIENCES = { public: 'Public (also on the community website)', residents: 'Residents only', staff: 'Board & management only' };
const STAFF_ROLES = ['board', 'manager', 'webmaster'];

const audiencesFor = (req) => (STAFF_ROLES.includes(req.m.role) || req.can('calendar.manage') ? ['public', 'residents', 'staff'] : ['public', 'residents']);
const hhmm = (v) => { const s = String(v || '').trim(); if (!s) return null; if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) fail(400, 'Use a time like 07:30.'); return s; };
const sqlDate = (v) => (v ? String(v).slice(0, 10) : null);

async function load(req, id) {
  const e = await db.one('SELECT * FROM calendar_events WHERE id=? AND association_id=?', [id, req.a.id]);
  if (!e || !audiencesFor(req).includes(e.audience)) fail(404, 'Calendar item not found.');
  return e;
}
async function exceptionsFor(ids) {
  if (!ids.length) return new Map();
  const rows = await db.q('SELECT * FROM calendar_exceptions WHERE event_id IN (?)', [ids]);
  const m = new Map();
  for (const r of rows) { if (!m.has(r.event_id)) m.set(r.event_id, []); m.get(r.event_id).push(r); }
  return m;
}
function itemOut(e) {
  return {
    id: e.id, title: e.title, kind: e.kind, kindLabel: KINDS[e.kind] || 'Other', startsOn: sqlDate(e.starts_on), endsOn: sqlDate(e.ends_on),
    startTime: e.start_time, endTime: e.end_time, repeat: e.repeat_rule, repeatUntil: sqlDate(e.repeat_until), repeatText: D.describeRepeat(e),
    areas: e.areas, notes: e.notes, audience: e.audience, audienceLabel: AUDIENCES[e.audience], projectId: e.project_id, fileId: e.file_id,
    remindDayBefore: !!e.remind_day_before,
  };
}

// Every occurrence from `from` to `to` for the given audiences, soonest first. Used by the app and the website.
async function agenda(aid, audiences, from, to, { kind = null, limit = 500 } = {}) {
  const events = await db.q(`SELECT e.*, p.name AS project_name FROM calendar_events e LEFT JOIN projects p ON p.id=e.project_id
    WHERE e.association_id=? AND e.archived=0 AND e.audience IN (?) ${kind ? 'AND e.kind=?' : ''}
      AND e.starts_on <= ? AND (e.repeat_rule <> 'none' OR COALESCE(e.ends_on, e.starts_on) >= DATE_SUB(?, INTERVAL 60 DAY))
      AND (e.repeat_until IS NULL OR e.repeat_until >= DATE_SUB(?, INTERVAL 60 DAY))`,
  kind ? [aid, audiences, kind, to, from, from] : [aid, audiences, to, from, from]);
  const ex = await exceptionsFor(events.map((e) => e.id));
  const out = [];
  for (const e of events) {
    for (const o of D.occurrences(e, ex.get(e.id), from, to)) {
      out.push({ ...o, title: e.title, kind: e.kind, kindLabel: KINDS[e.kind] || 'Other', startTime: e.start_time, endTime: e.end_time,
        areas: e.areas, notes: e.notes, audience: e.audience, repeatText: D.describeRepeat(e), projectId: e.project_id || null, projectName: e.project_name || null, fileId: e.file_id });
    }
  }
  if (!kind || kind === 'meeting') out.push(...(await meetingsBetween(aid, from, to)));
  out.sort((a, b) => (a.date === b.date ? String(a.startTime || '').localeCompare(String(b.startTime || '')) : a.date < b.date ? -1 : 1));
  return out.slice(0, limit);
}

// Meetings scheduled in the Meetings feature show on the calendar (and the website) by themselves:
// owners are entitled to know when and where they are, so they count as public.
const MEETING_LABELS = { board: 'Board meeting', committee: 'Committee meeting', annual: 'Annual owners meeting', budget: 'Budget meeting', special: 'Special owners meeting' };
async function meetingsBetween(aid, from, to) {
  const a = await db.one('SELECT timezone, enabled_modules FROM associations WHERE id=?', [aid]);
  const mods = L.parseJson(a && a.enabled_modules, null);
  if (!a || (mods && !mods.includes('meetings'))) return [];
  const tz = a.timezone || 'America/New_York';
  const rows = await db.q(`SELECT id, kind, title, starts_at, location, status FROM meetings WHERE association_id=? AND status IN ('scheduled','held','cancelled')
    AND starts_at BETWEEN DATE_SUB(?, INTERVAL 1 DAY) AND DATE_ADD(?, INTERVAL 2 DAY)`, [aid, from, to]);
  const parts = (d) => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
  return rows.map((m) => {
    const p = parts(L.fromSql(m.starts_at));
    const date = `${p.year}-${p.month}-${p.day}`;
    return { eventId: null, meetingId: m.id, originalDate: date, date, endDate: null, status: m.status === 'cancelled' ? 'cancelled' : 'scheduled', note: null,
      title: m.title, kind: 'meeting', kindLabel: MEETING_LABELS[m.kind] || 'Meeting', startTime: `${p.hour}:${p.minute}`, endTime: null,
      areas: m.location, notes: null, audience: 'public', repeatText: null, projectName: null, fileId: null };
  }).filter((o) => o.date >= from && o.date <= to);
}

function parseBody(req, cur = {}) {
  const b = req.body;
  const title = str(b.title, 160, { required: true, label: 'Title' });
  const kind = KINDS[b.kind] ? b.kind : 'other';
  const startsOn = String(b.startsOn || '');
  if (!D.isDate(startsOn)) fail(400, 'Pick the date.');
  const endsOn = b.endsOn ? String(b.endsOn) : null;
  if (endsOn && (!D.isDate(endsOn) || endsOn < startsOn)) fail(400, 'The end date must be on or after the start date.');
  if (endsOn && D.parse(endsOn) - D.parse(startsOn) > 60 * 86400000) fail(400, 'A date range can be at most 60 days. Use a repeating schedule for longer.');
  const repeat = D.REPEATS[b.repeat] ? b.repeat : 'none';
  const repeatUntil = repeat !== 'none' && b.repeatUntil ? String(b.repeatUntil) : null;
  if (repeatUntil && (!D.isDate(repeatUntil) || repeatUntil < startsOn)) fail(400, 'The repeat end date must be after the first date.');
  if (repeat !== 'none' && endsOn) fail(400, 'A repeating item is one day at a time. Leave the end date empty.');
  const audience = AUDIENCES[b.audience] ? b.audience : (cur.audience || 'public');
  return {
    title, kind, starts_on: startsOn, ends_on: endsOn, start_time: hhmm(b.startTime), end_time: hhmm(b.endTime), repeat_rule: repeat, repeat_until: repeatUntil,
    areas: str(b.areas, 255) || null, notes: str(b.notes, 4000) || null, audience,
    project_id: b.projectId ? Number(b.projectId) || null : null, remind_day_before: b.remindDayBefore ? 1 : 0,
  };
}

const when = (o) => `${o.date}${o.endDate ? ` to ${o.endDate}` : ''}${o.startTime ? ` at ${o.startTime}` : ''}`;
// Tell residents about a new or changed item: in the app, and by email to those who chose email notices.
async function tellResidents(req, e, subject, line) {
  if (e.audience === 'staff') return 0;
  const people = await db.q(`SELECT DISTINCT u.id, u.email, u.email_consent FROM memberships m JOIN users u ON u.id=m.user_id
    WHERE m.association_id=? AND m.active=1 AND m.role IN ('owner','tenant') AND u.id<>?`, [req.a.id, req.user ? req.user.id : 0]);
  for (const p of people) {
    await L.notifyUser(req.a.id, p.id, subject, `/calendar/${e.id}`, line);
    if (p.email_consent && p.email) await L.sendEmail(req.a.id, p.email, `${req.a.name}: ${subject}`, `${line}\n\nSee the calendar: ${config.baseUrl}/a/${req.a.id}/calendar\n\n${req.a.name}`);
  }
  return people.length;
}

module.exports = {
  key: 'calendar',
  name: 'Calendar',
  hint: 'Landscaping, projects, events',
  nameFor: () => 'Calendar',
  hintFor: () => 'Landscaping, sealcoating, events',
  visible: (req) => req.can('calendar.view'),
  agenda, KINDS,

  async exportData(aid) {
    return {
      calendar_events: await db.q('SELECT * FROM calendar_events WHERE association_id=?', [aid]),
      calendar_exceptions: await db.q('SELECT x.* FROM calendar_exceptions x JOIN calendar_events e ON e.id=x.event_id WHERE e.association_id=?', [aid]),
    };
  },
  async canSeeFile(req, f) {
    const e = await db.one('SELECT audience FROM calendar_events WHERE file_id=? AND association_id=?', [f.id, req.a.id]);
    return !!e && audiencesFor(req).includes(e.audience);
  },

  // Owners see what's coming in the next 3 days on their home screen.
  async alerts(req) {
    if (!req.can('calendar.view')) return [];
    const t = D.today(req.a.timezone);
    const soon = (await agenda(req.a.id, audiencesFor(req), t, D.addDays(t, 2), { limit: 4 })).filter((o) => o.status !== 'cancelled' || o.date >= t);
    return soon.map((o) => ({
      tag: 'Calendar', level: o.status === 'cancelled' ? 'mute' : 'info',
      text: `${o.date === t ? 'Today' : o.date === D.addDays(t, 1) ? 'Tomorrow' : D.DAYS[D.weekday(o.date)]}: ${o.title}${o.status === 'cancelled' ? ' (cancelled)' : o.status === 'moved' ? ' (moved)' : ''}${o.areas ? ` · ${o.areas}` : ''}`,
      link: o.meetingId ? `/meetings/${o.meetingId}` : `/calendar/${o.eventId}`,
    }));
  },

  // Day-before reminders for items that ask for one.
  async tick() {
    const rows = await db.q("SELECT e.*, a.timezone, a.name AS assoc_name FROM calendar_events e JOIN associations a ON a.id=e.association_id WHERE e.archived=0 AND e.remind_day_before=1 AND e.audience <> 'staff'");
    for (const e of rows) {
      const tomorrow = D.addDays(D.today(e.timezone), 1);
      const ex = await db.q('SELECT * FROM calendar_exceptions WHERE event_id=?', [e.id]);
      for (const o of D.occurrences(e, ex, tomorrow, tomorrow)) {
        if (o.date !== tomorrow || o.status === 'cancelled') continue;
        const done = await db.q('INSERT IGNORE INTO calendar_reminders (event_id, on_date) VALUES (?,?)', [e.id, o.date]);
        if (!done.affectedRows) continue;
        const req = { a: { id: e.association_id, name: e.assoc_name, timezone: e.timezone }, user: null };
        await tellResidents(req, e, `Tomorrow: ${e.title}`, `Reminder: ${e.title} is tomorrow${o.startTime ? ` at ${o.startTime}` : ''}.${e.areas ? `\nWhere: ${e.areas}` : ''}${e.notes ? `\n\n${e.notes}` : ''}`);
      }
    }
  },

  routes(r) {
    r.get('/', wrap(async (req, res) => {
      req.need('calendar.view');
      const t = D.today(req.a.timezone);
      const from = D.isDate(req.query.from) ? req.query.from : t;
      const to = D.isDate(req.query.to) ? req.query.to : D.addDays(from, 90);
      const kind = KINDS[req.query.kind] ? req.query.kind : null;
      const canManage = req.can('calendar.manage');
      res.json({
        today: t, from, to, occurrences: await agenda(req.a.id, audiencesFor(req), from, to, { kind }),
        kinds: Object.entries(KINDS).map(([k, v]) => ({ key: k, label: v })), canManage,
        items: canManage ? (await db.q('SELECT * FROM calendar_events WHERE association_id=? AND archived=0 ORDER BY starts_on DESC LIMIT 200', [req.a.id])).map(itemOut) : undefined,
      });
    }));

    r.get('/form', wrap(async (req, res) => {
      req.need('calendar.manage');
      const projects = await db.q("SELECT id, name FROM projects WHERE association_id=? AND stage IN ('upcoming','progress') ORDER BY name", [req.a.id]).catch(() => []);
      res.json({ kinds: Object.entries(KINDS).map(([k, v]) => ({ key: k, label: v })), repeats: Object.entries(D.REPEATS).map(([k, v]) => ({ key: k, label: v })),
        audiences: Object.entries(AUDIENCES).map(([k, v]) => ({ key: k, label: v })), projects, today: D.today(req.a.timezone) });
    }));

    r.get('/:id(\\d+)', wrap(async (req, res) => {
      req.need('calendar.view');
      const e = await load(req, req.params.id);
      const t = D.today(req.a.timezone);
      const ex = await db.q('SELECT * FROM calendar_exceptions WHERE event_id=? ORDER BY on_date', [e.id]);
      const project = e.project_id ? await db.one('SELECT id, name, stage FROM projects WHERE id=? AND association_id=?', [e.project_id, req.a.id]) : null;
      const file = e.file_id ? await db.one('SELECT id, name FROM files WHERE id=? AND archived=0', [e.file_id]) : null;
      const by = await db.one('SELECT u.name FROM users u WHERE u.id=?', [e.updated_by || e.created_by || 0]);
      res.json({
        item: { ...itemOut(e), updatedBy: by && by.name, updatedAt: L.iso(e.updated_at) }, project, file,
        upcoming: D.occurrences(e, ex, e.repeat_rule === 'none' ? D.addDays(t, -400) : t, D.addDays(t, e.repeat_rule === 'none' ? 400 : 120)).slice(0, 26),
        canManage: req.can('calendar.manage'),
      });
    }));

    r.post('/', L.upload.single('file'), wrap(async (req, res) => {
      req.need('calendar.manage');
      const v = parseBody(req);
      if (v.project_id && !(await db.one('SELECT id FROM projects WHERE id=? AND association_id=?', [v.project_id, req.a.id]))) v.project_id = null;
      let fileId = null;
      if (req.file) fileId = await L.saveFile(req, req.file, { module: 'calendar', visibility: v.audience === 'staff' ? 'staff' : v.audience === 'public' ? 'public' : 'residents' });
      const id = (await db.q(`INSERT INTO calendar_events (association_id, title, kind, starts_on, ends_on, start_time, end_time, repeat_rule, repeat_until, areas, notes, audience, project_id, file_id, remind_day_before, created_by, updated_by)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [req.a.id, v.title, v.kind, v.starts_on, v.ends_on, v.start_time, v.end_time, v.repeat_rule, v.repeat_until, v.areas, v.notes, v.audience, v.project_id, fileId, v.remind_day_before, req.user.id, req.user.id])).insertId;
      await L.audit(req, 'calendar.create', 'calendar_event', id, { title: v.title, date: v.starts_on });
      let told = 0;
      if (req.body.notify) {
        const e = await db.one('SELECT * FROM calendar_events WHERE id=?', [id]);
        const first = D.occurrences(e, [], D.today(req.a.timezone), D.addDays(D.today(req.a.timezone), 400))[0];
        told = await tellResidents(req, e, `New on the calendar: ${v.title}`, `${v.title}: ${first ? when({ ...first, startTime: v.start_time }) : v.starts_on}${D.describeRepeat(e) ? ` (${D.describeRepeat(e)})` : ''}.${v.areas ? `\nWhere: ${v.areas}` : ''}${v.notes ? `\n\n${v.notes}` : ''}`);
      }
      res.json({ ok: true, id, told });
    }));

    r.post('/:id(\\d+)', L.upload.single('file'), wrap(async (req, res) => {
      req.need('calendar.manage');
      const e = await load(req, req.params.id);
      const v = parseBody(req, e);
      if (v.project_id && !(await db.one('SELECT id FROM projects WHERE id=? AND association_id=?', [v.project_id, req.a.id]))) v.project_id = null;
      let fileId = e.file_id;
      if (req.file) fileId = await L.saveFile(req, req.file, { module: 'calendar', visibility: v.audience === 'staff' ? 'staff' : v.audience === 'public' ? 'public' : 'residents' });
      else if (req.body.removeFile) fileId = null;
      if (fileId) await db.q('UPDATE files SET visibility=? WHERE id=?', [v.audience === 'staff' ? 'staff' : v.audience === 'public' ? 'public' : 'residents', fileId]);
      await db.q(`UPDATE calendar_events SET title=?, kind=?, starts_on=?, ends_on=?, start_time=?, end_time=?, repeat_rule=?, repeat_until=?, areas=?, notes=?, audience=?, project_id=?, file_id=?, remind_day_before=?, updated_by=? WHERE id=?`,
        [v.title, v.kind, v.starts_on, v.ends_on, v.start_time, v.end_time, v.repeat_rule, v.repeat_until, v.areas, v.notes, v.audience, v.project_id, fileId, v.remind_day_before, req.user.id, e.id]);
      await L.audit(req, 'calendar.update', 'calendar_event', e.id, { title: v.title });
      let told = 0;
      if (req.body.notify) told = await tellResidents(req, { ...e, ...v }, `Calendar change: ${v.title}`, `${v.title} was updated: ${v.starts_on}${v.ends_on ? ` to ${v.ends_on}` : ''}${v.start_time ? ` at ${v.start_time}` : ''}${D.describeRepeat(v) ? ` (${D.describeRepeat(v)})` : ''}.${v.areas ? `\nWhere: ${v.areas}` : ''}`);
      res.json({ ok: true, told });
    }));

    // One date: cancel it, move it (a rain delay), or put it back.
    r.post('/:id(\\d+)/date', wrap(async (req, res) => {
      req.need('calendar.manage');
      const e = await load(req, req.params.id);
      const on = String(req.body.date || '');
      if (!D.isDate(on)) fail(400, 'Pick the date.');
      const isStart = D.startDates(e, on, on).includes(on);
      if (!isStart) fail(400, 'That date is not on this schedule.');
      const action = req.body.action;
      const note = str(req.body.note, 255) || null;
      if (action === 'restore') await db.q('DELETE FROM calendar_exceptions WHERE event_id=? AND on_date=?', [e.id, on]);
      else if (action === 'cancel' || action === 'move') {
        const to = action === 'move' ? String(req.body.newDate || '') : null;
        if (action === 'move' && (!D.isDate(to) || to === on)) fail(400, 'Pick the new date.');
        await db.q(`INSERT INTO calendar_exceptions (event_id, on_date, action, new_date, note, created_by) VALUES (?,?,?,?,?,?)
          ON DUPLICATE KEY UPDATE action=VALUES(action), new_date=VALUES(new_date), note=VALUES(note), created_by=VALUES(created_by)`, [e.id, on, action, to, note, req.user.id]);
      } else fail(400, 'Choose cancel, move or restore.');
      await db.q('UPDATE calendar_events SET updated_by=? WHERE id=?', [req.user.id, e.id]);
      await L.audit(req, `calendar.date.${action}`, 'calendar_event', e.id, { title: e.title, date: on, to: req.body.newDate || null });
      let told = 0;
      if (req.body.notify && action !== 'restore') {
        told = await tellResidents(req, e, action === 'cancel' ? `Cancelled: ${e.title} on ${on}` : `Moved: ${e.title}`,
          action === 'cancel' ? `${e.title} on ${on} is cancelled.${note ? `\n${note}` : ''}` : `${e.title} moved from ${on} to ${req.body.newDate}.${note ? `\n${note}` : ''}`);
      }
      res.json({ ok: true, told });
    }));

    // Remove the whole item from the calendar. It is kept (hidden) in the records and the activity log.
    r.post('/:id(\\d+)/remove', wrap(async (req, res) => {
      req.need('calendar.manage');
      const e = await load(req, req.params.id);
      await db.q('UPDATE calendar_events SET archived=1, updated_by=? WHERE id=?', [req.user.id, e.id]);
      await L.audit(req, 'calendar.remove', 'calendar_event', e.id, { title: e.title });
      res.json({ ok: true });
    }));
  },
};
