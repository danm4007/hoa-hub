// Resident reports. An owner or tenant reports a problem or a complaint from their phone, with photos.
// It goes to the property manager and the board (just the board when the HOA has no manager), who reply,
// update the status and close it with a note the resident sees. Photos are filed in the records vault by year.
// Only the person who reported it and the board and manager can see a report: never the neighbor it is about.
const db = require('../../db');
const L = require('../../lib');
const config = require('../../config');
const records = require('../records');
const { fail, wrap, str } = L;

const CATEGORIES = [
  'Repair needed in a common area', 'Landscaping or irrigation', 'Pool or amenities', 'Lighting', 'Trash or recycling',
  'Parking', 'Noise', 'Pets', 'A neighbor breaking a rule', 'Safety or security', 'Other',
];
const STATUS = {
  submitted: { label: 'Received', level: 'warn' },
  in_progress: { label: 'Being handled', level: 'info' },
  resolved: { label: 'Resolved', level: 'ok' },
  closed: { label: 'Closed', level: 'mute' },
};
const OPEN = ['submitted', 'in_progress'];
const MAX_PHOTOS = 8;

const staff = (req) => req.can('requests.manage');
const mine = (req, x) => x.reported_by === req.user.id;
const canSee = (req, x) => staff(req) || mine(req, x);

async function load(req, id) {
  const x = await db.one('SELECT * FROM resident_requests WHERE id=? AND association_id=?', [id, req.a.id]);
  if (!x || !canSee(req, x)) fail(404, 'Report not found.');
  return x;
}
// Who a new report goes to: the manager and the board, or the board alone when there is no active manager.
async function hasManager(aid) {
  return !!(await db.one("SELECT id FROM memberships WHERE association_id=? AND role='manager' AND active=1 LIMIT 1", [aid]));
}
const sentToText = (withManager) => (withManager ? 'the property manager and the board' : 'the board');

function summary(x) {
  const st = STATUS[x.status] || STATUS.submitted;
  return { id: x.id, category: x.category, location: x.location, status: x.status, statusLabel: st.label, level: st.level,
    excerpt: String(x.description || '').slice(0, 140), createdAt: L.iso(x.created_at), resolvedAt: L.iso(x.resolved_at), updatedAt: L.iso(x.updated_at) };
}
async function addEvent(requestId, userId, body, { kind = 'event', internal = 0 } = {}) {
  const r = await db.q('INSERT INTO resident_request_comments (request_id, user_id, kind, internal, body) VALUES (?,?,?,?,?)', [requestId, userId, kind, internal, body]);
  return r.insertId;
}
// Only pictures and PDFs: these come from phones, and a stray file type is more likely a mistake.
const okFile = (f) => (/^image\//.test(f.mimetype || '') && !/svg/i.test(f.mimetype || '') && !/\.svgz?$/i.test(f.originalname || '')) || f.mimetype === 'application/pdf';
async function attach(req, x, files, internal) {
  const bad = files.find((f) => !okFile(f));
  if (bad) fail(400, `"${bad.originalname}" isn't a photo. Attach photos (or a PDF).`);
  const folder = await records.folderBySlug(req.a.id, 'requests');
  const year = L.yearIn(L.fromSql(x.created_at), req.a.timezone);
  for (const f of files) {
    const fid = await L.saveFile(req, f, { folderId: folder ? folder.id : null, module: 'requests', visibility: 'staff', year });
    await db.q('INSERT INTO resident_request_files (request_id, file_id, internal) VALUES (?,?,?)', [x.id, fid, internal ? 1 : 0]);
  }
  if (folder && files.length) await records.ensureYear(folder.id, year, req.user.id);
}
const link = (aid, id) => `${config.baseUrl}/a/${aid}/requests/${id}`;
// Email as well as the in-app notice, so a report is not missed by someone who rarely opens the app.
async function emailStaff(req, subject, text) {
  const rows = await db.q(`SELECT DISTINCT u.email FROM memberships m JOIN users u ON u.id=m.user_id
    WHERE m.association_id=? AND m.active=1 AND m.role IN ('board','manager') AND m.user_id<>? AND u.email IS NOT NULL AND u.email<>''`, [req.a.id, req.user.id]);
  for (const r of rows) await L.sendEmail(req.a.id, r.email, subject, text);
}
async function emailReporter(req, x, subject, text) {
  if (!x.reported_by || x.reported_by === req.user.id) return;
  const u = await db.one('SELECT email, name FROM users WHERE id=?', [x.reported_by]);
  if (u && u.email) await L.sendEmail(req.a.id, u.email, subject, `Hi ${u.name || ''},\n\n${text}\n\nSee your report: ${link(req.a.id, x.id)}\n\n${req.a.name}`);
}

module.exports = {
  key: 'requests',
  name: 'Resident reports',
  hint: 'Report a problem, with photos',
  nameFor: (req) => (staff(req) ? 'Resident reports' : 'Report a problem'),
  hintFor: (req) => (staff(req) ? 'Problems and complaints from residents' : 'Send the board a problem, with photos'),
  visible: (req) => req.can('requests.submit') || req.can('requests.manage'),
  CATEGORIES,

  // Runs after the records module has made its folders: adds the folder that holds report photos.
  async onAssociationCreated(aid) {
    await db.q(`INSERT INTO record_folders (association_id, slug, name, description, visibility, retention, sort, year_folders)
      SELECT ?, 'requests', 'Resident reports', 'Problems and complaints residents reported, with their photos', 'staff', '7 years', 37, 1
      FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM record_folders WHERE association_id=? AND slug='requests')`, [aid, aid]);
  },

  async canSeeFile(req, f) {
    const j = await db.one(`SELECT x.*, rf.internal AS file_internal FROM resident_request_files rf JOIN resident_requests x ON x.id=rf.request_id
      WHERE rf.file_id=? AND x.association_id=?`, [f.id, req.a.id]);
    if (!j) return false;
    return staff(req) || (mine(req, j) && !j.file_internal);
  },

  async exportData(aid) {
    return {
      resident_requests: await db.q('SELECT * FROM resident_requests WHERE association_id=?', [aid]),
      resident_request_comments: await db.q('SELECT c.* FROM resident_request_comments c JOIN resident_requests x ON x.id=c.request_id WHERE x.association_id=?', [aid]),
      resident_request_files: await db.q('SELECT f.* FROM resident_request_files f JOIN resident_requests x ON x.id=f.request_id WHERE x.association_id=?', [aid]),
    };
  },

  async alerts(req) {
    const out = [];
    if (staff(req)) {
      const rows = await db.q("SELECT status, created_at FROM resident_requests WHERE association_id=? AND status IN ('submitted','in_progress')", [req.a.id]);
      const fresh = rows.filter((x) => x.status === 'submitted');
      const old = fresh.filter((x) => Date.now() - L.fromSql(x.created_at).getTime() > 3 * 86400000);
      if (fresh.length) out.push({ tag: 'Report', level: old.length ? 'bad' : 'warn', text: `${fresh.length} new resident report${fresh.length > 1 ? 's' : ''} to answer${old.length ? `, ${old.length} waiting over 3 days` : ''}`, link: '/requests' });
      const working = rows.length - fresh.length;
      if (working) out.push({ tag: 'Report', level: 'info', text: `${working} resident report${working > 1 ? 's' : ''} being handled`, link: '/requests' });
    } else if (req.can('requests.submit')) {
      const rows = await db.q(`SELECT * FROM resident_requests WHERE association_id=? AND reported_by=? AND (status IN ('submitted','in_progress')
        OR (status IN ('resolved','closed') AND resolved_at > UTC_TIMESTAMP() - INTERVAL 14 DAY)) ORDER BY id DESC LIMIT 5`, [req.a.id, req.user.id]);
      for (const x of rows) out.push({ tag: 'Report', level: STATUS[x.status].level, text: `Your report (${x.category.toLowerCase()}): ${STATUS[x.status].label.toLowerCase()}`, link: `/requests/${x.id}` });
    }
    return out;
  },

  routes(r) {
    r.get('/', wrap(async (req, res) => {
      if (!req.can('requests.submit') && !staff(req)) fail(403, 'Not allowed.');
      const isStaff = staff(req);
      const rows = await db.q(`SELECT x.*, u.name AS reporter, un.label AS unit_label,
          (SELECT COUNT(*) FROM resident_request_files f WHERE f.request_id=x.id AND f.internal=0) AS photos
        FROM resident_requests x LEFT JOIN users u ON u.id=x.reported_by LEFT JOIN units un ON un.id=x.unit_id
        WHERE x.association_id=? ${isStaff ? '' : 'AND x.reported_by=?'}
        ORDER BY FIELD(x.status,'submitted','in_progress','resolved','closed'), x.created_at DESC LIMIT 300`, isStaff ? [req.a.id] : [req.a.id, req.user.id]);
      res.json({
        requests: rows.map((x) => ({ ...summary(x), photos: x.photos, ...(isStaff ? { reporter: x.reporter, unit: x.unit_label } : {}) })),
        staff: isStaff, canSubmit: req.can('requests.submit'), sentTo: sentToText(await hasManager(req.a.id)),
      });
    }));

    r.get('/form', wrap(async (req, res) => {
      req.need('requests.submit');
      res.json({ categories: CATEGORIES, maxPhotos: MAX_PHOTOS, sentTo: sentToText(await hasManager(req.a.id)), unit: req.m.unit ? req.m.unit.label : null });
    }));

    r.post('/', L.upload.array('files', MAX_PHOTOS), wrap(async (req, res) => {
      req.need('requests.submit');
      const b = req.body;
      const category = CATEGORIES.includes(b.category) ? b.category : null;
      if (!category) fail(400, 'Choose what kind of problem it is.');
      const description = str(b.description, 8000, { required: true, label: 'What happened' });
      const location = str(b.location, 255) || null;
      const files = req.files || [];
      if (files.some((f) => !okFile(f))) fail(400, 'Attach photos (or a PDF) only.');
      const rr = await db.q('INSERT INTO resident_requests (association_id, unit_id, reported_by, category, location, description) VALUES (?,?,?,?,?,?)',
        [req.a.id, req.m.unit ? req.m.unit.id : null, req.user.id, category, location, description]);
      const x = await db.one('SELECT * FROM resident_requests WHERE id=?', [rr.insertId]);
      await attach(req, x, files, false);
      const withManager = await hasManager(req.a.id);
      await addEvent(x.id, req.user.id, `Report sent to ${sentToText(withManager)}${files.length ? ` with ${files.length} photo${files.length > 1 ? 's' : ''}` : ''}.`);
      await L.audit(req, 'requests.submit', 'resident_request', x.id, { category, photos: files.length });
      const who = `${req.user.name}${req.m.unit ? `, ${req.m.unit.label}` : ''}`;
      const title = `New resident report: ${category}`;
      await L.notifyRoles(req.a.id, ['board', 'manager'], title, `/requests/${x.id}`, `${who}${location ? ` · ${location}` : ''}`, req.user.id);
      await emailStaff(req, `${req.a.name}: ${title}`, `${who} reported a problem${files.length ? ` with ${files.length} photo${files.length > 1 ? 's' : ''}` : ''}.\n\n${category}${location ? ` · ${location}` : ''}\n\n${description.slice(0, 1500)}\n\nOpen it in ${config.appName}: ${link(req.a.id, x.id)}\n\n${req.a.name}`);
      res.json({ ok: true, id: x.id, sentTo: sentToText(withManager) });
    }));

    r.get('/:id(\\d+)', wrap(async (req, res) => {
      const x = await load(req, req.params.id);
      const isStaff = staff(req);
      const comments = await db.q(`SELECT c.*, u.name FROM resident_request_comments c LEFT JOIN users u ON u.id=c.user_id
        WHERE c.request_id=? ${isStaff ? '' : 'AND c.internal=0'} ORDER BY c.id`, [x.id]);
      const files = await db.q(`SELECT rf.internal, f.id, f.name, f.mime, f.size_bytes FROM resident_request_files rf JOIN files f ON f.id=rf.file_id
        WHERE rf.request_id=? AND f.archived=0 ${isStaff ? '' : 'AND rf.internal=0'} ORDER BY rf.id`, [x.id]);
      const reporter = x.reported_by ? await db.one('SELECT name, email, phone FROM users WHERE id=?', [x.reported_by]) : null;
      const unit = x.unit_id ? await db.one('SELECT label FROM units WHERE id=?', [x.unit_id]) : null;
      const resolver = x.resolved_by ? await db.one('SELECT name FROM users WHERE id=?', [x.resolved_by]) : null;
      const open = OPEN.includes(x.status);
      res.json({
        request: { ...summary(x), description: x.description, resolution: x.resolution, resolvedBy: resolver && resolver.name,
          ...(isStaff ? { reporter: reporter && reporter.name, reporterEmail: reporter && reporter.email, reporterPhone: reporter && reporter.phone, unit: unit && unit.label } : {}) },
        files: files.map((f) => ({ id: f.id, name: f.name, image: /^image\//.test(f.mime || ''), size: f.size_bytes, internal: !!f.internal })),
        comments: comments.map((c) => ({ id: c.id, by: c.name || 'Someone', kind: c.kind, internal: !!c.internal, body: c.body, at: L.iso(c.created_at), mine: c.user_id === req.user.id })),
        sentTo: sentToText(await hasManager(req.a.id)),
        staff: isStaff,
        can: { manage: isStaff && open, reopen: isStaff && !open, reply: mine(req, x) && open, withdraw: mine(req, x) && x.status === 'submitted' },
      });
    }));

    // A note from the resident or the staff, with optional photos. Staff notes can be internal (the resident never sees them).
    r.post('/:id(\\d+)/comments', L.upload.array('files', MAX_PHOTOS), wrap(async (req, res) => {
      const x = await load(req, req.params.id);
      if (!OPEN.includes(x.status)) fail(400, 'This report is closed. Send a new report if the problem is back.');
      const isStaff = staff(req);
      const body = str(req.body.body, 4000);
      const files = req.files || [];
      if (!body && !files.length) fail(400, 'Write a note or add a photo.');
      const internal = isStaff && !!req.body.internal;
      if (files.length) await attach(req, x, files, internal);
      await addEvent(x.id, req.user.id, body || `Added ${files.length} photo${files.length > 1 ? 's' : ''}.`, { kind: 'comment', internal: internal ? 1 : 0 });
      if (isStaff) {
        // A first reply from staff means someone is on it.
        if (x.status === 'submitted' && !internal) await db.q("UPDATE resident_requests SET status='in_progress' WHERE id=?", [x.id]);
        if (!internal) {
          await L.notifyUser(req.a.id, x.reported_by, `Reply on your report: ${x.category}`, `/requests/${x.id}`, body ? body.slice(0, 200) : null);
          await emailReporter(req, x, `${req.a.name}: a reply on your report`, `${req.user.name} replied on your report (${x.category}):\n\n${body || 'Photos were added.'}`);
        }
      } else {
        await L.notifyRoles(req.a.id, ['board', 'manager'], `Resident added to a report: ${x.category}`, `/requests/${x.id}`, body ? body.slice(0, 200) : 'Added photos', req.user.id);
      }
      await L.audit(req, 'requests.comment', 'resident_request', x.id, { internal, photos: files.length });
      res.json({ ok: true });
    }));

    // Staff move the report along. Resolving or closing needs a note to the resident saying what was done.
    r.post('/:id(\\d+)/status', wrap(async (req, res) => {
      req.need('requests.manage');
      const x = await load(req, req.params.id);
      const to = req.body.status;
      if (!STATUS[to]) fail(400, 'Choose a status.');
      if (to === x.status) fail(400, 'The report already has that status.');
      const note = str(req.body.note, 4000, { required: ['resolved', 'closed'].includes(to), label: 'A note to the resident saying what was done' });
      const done = ['resolved', 'closed'].includes(to);
      await db.q(`UPDATE resident_requests SET status=?, resolution=?, resolved_by=?, resolved_at=${done ? 'UTC_TIMESTAMP()' : 'NULL'} WHERE id=?`,
        [to, done ? note : null, done ? req.user.id : null, x.id]);
      const label = STATUS[to].label;
      await addEvent(x.id, req.user.id, `${req.user.name} marked this ${label.toLowerCase()}.${note ? `\n${note}` : ''}`);
      await L.audit(req, 'requests.status', 'resident_request', x.id, { from: x.status, to });
      await L.notifyUser(req.a.id, x.reported_by, `Your report is ${label.toLowerCase()}: ${x.category}`, `/requests/${x.id}`, note ? note.slice(0, 200) : null);
      await emailReporter(req, x, `${req.a.name}: your report is ${label.toLowerCase()}`, `Your report (${x.category}) is now: ${label}.${note ? `\n\n${note}` : ''}`);
      res.json({ ok: true });
    }));

    // The resident can take back a report nobody has started on yet.
    r.post('/:id(\\d+)/withdraw', wrap(async (req, res) => {
      const x = await load(req, req.params.id);
      if (!mine(req, x)) fail(403, 'Only the person who sent this report can withdraw it.');
      if (x.status !== 'submitted') fail(400, 'Someone is already handling this report. Add a note instead.');
      await db.q("UPDATE resident_requests SET status='closed', resolution='Withdrawn by the resident.', resolved_by=?, resolved_at=UTC_TIMESTAMP() WHERE id=?", [req.user.id, x.id]);
      await addEvent(x.id, req.user.id, 'Withdrawn by the resident.');
      await L.audit(req, 'requests.withdraw', 'resident_request', x.id);
      await L.notifyRoles(req.a.id, ['board', 'manager'], `Resident withdrew a report: ${x.category}`, `/requests/${x.id}`, null, req.user.id);
      res.json({ ok: true });
    }));
  },
};
