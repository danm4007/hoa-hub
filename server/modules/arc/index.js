// Architectural requests. An owner applies to change the outside of their home (the same questions as a paper
// ACC form), the manager and board review it, and the decision is filed as a letter in the records vault by year.
const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const db = require('../../db');
const L = require('../../lib');
const config = require('../../config');
const records = require('../records');
const { fail, wrap, str } = L;

const CATEGORIES = [
  'Awnings', 'Exterior Paint (as per approved colors)', 'Exterior Lighting/Solar Lights', 'Fence (as per approved criteria)',
  'Hurricane Panels/Accordion Shutters', 'Landscaping Additions/Modifications', 'Patio Furniture Visible Patio/Terrace',
  'Play Structure/Playgrounds', 'Decks', 'Driveway/Paver Extensions', 'Satellite Dish Location', 'Spa/Jacuzzi', 'Pavers', 'Other Exterior Modification',
];
const ATTACHMENTS = [
  'Color plan(s)', 'Drainage Surface Water Plan', 'Initial or Revised Plan(s) and/or Specification(s)', 'Material(s) Designation Plan/Sample(s)',
  'Property Survey, showing location of Modification(s)', 'Sample(s)/Picture(s)', 'Contractors License', "Contractors GL Insurance & Workmen's Comp. Ins.",
];
const AGREEMENTS = [
  "I am fully responsible, at my sole expense, for any damage to common areas or neighboring yards, including damage done by delivery trucks and vehicles. Access to construction areas is only through my property.",
  "If I install any new improvement or landscaping within the boundary of my lot, a drainage surface water plan prepared by a professional irrigation or engineering company certified to the Association is required with this application, certifying it will not adversely affect drainage and irrigation of the community or adjacent lots.",
  "I am responsible for obtaining any necessary permits from the appropriate Building and Zoning Department(s), and I will comply with the Declarations and Rules & Regulations of the Association in all respects.",
  "I release and discharge the Developer, the Management Company and the Association from all claims related to prior representations and to the construction of my requested improvements, including defects affecting marketability, ability to obtain a loan or insurability of my home, any encroachment, and the repair, reconstruction or removal of the improvements as required by any governmental or court action.",
  "I will defend, indemnify and hold harmless the Developer, the Management Company and the Association against all claims, costs (including reasonable attorney's fees and court costs at all levels), actions, liabilities and expenses related to the construction of my requested improvements, on the same grounds as above.",
  "I understand that failing to abide by the above is grounds for this request being DENIED, and that modifications cannot begin until I receive approval in writing.",
];
const STATUS = {
  submitted: { label: 'Submitted', level: 'warn' },
  info_needed: { label: 'More information needed', level: 'warn' },
  approved: { label: 'Approved', level: 'ok' },
  denied: { label: 'Denied', level: 'bad' },
  withdrawn: { label: 'Withdrawn', level: 'mute' },
};
const OPEN = ['submitted', 'info_needed'];

const today = (tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'America/New_York' }).format(new Date());
// Review time is counted in business days, as on the paper form (7 to 15 business days).
function addBusinessDays(ymd, n) {
  const d = new Date(ymd + 'T12:00:00Z');
  let left = n;
  while (left > 0) { d.setUTCDate(d.getUTCDate() + 1); if (![0, 6].includes(d.getUTCDay())) left--; }
  return d.toISOString().slice(0, 10);
}

const staffView = (req) => req.can('arc.view_all');
const canSee = (req, x) => staffView(req) || (req.can('arc.submit') && (x.requested_by === req.user.id || (req.m.unit && x.unit_id === req.m.unit.id)));

async function load(req, id) {
  const x = await db.one('SELECT * FROM arc_requests WHERE id=? AND association_id=?', [id, req.a.id]);
  if (!x || !canSee(req, x)) fail(404, 'Request not found.');
  return x;
}
function summary(x, tz) {
  const st = STATUS[x.status] || STATUS.submitted;
  const overdue = OPEN.includes(x.status) && x.due_on && String(x.due_on).slice(0, 10) < today(tz);
  return { id: x.id, owner: x.owner_names, address: x.property_address, categories: L.parseJson(x.categories, []), other: x.other_text, status: x.status, statusLabel: st.label, level: overdue ? 'bad' : st.level,
    dueOn: x.due_on ? String(x.due_on).slice(0, 10) : null, overdue, createdAt: L.iso(x.created_at), decidedAt: L.iso(x.decided_at) };
}
async function addEvent(requestId, userId, body, { kind = 'event', internal = 0 } = {}) {
  await db.q('INSERT INTO arc_comments (request_id, user_id, kind, internal, body) VALUES (?,?,?,?,?)', [requestId, userId, kind, internal, body]);
}
async function attach(req, x, files, labels) {
  const folder = await records.folderBySlug(req.a.id, 'arc');
  for (let i = 0; i < files.length; i++) {
    const year = L.yearIn(L.fromSql(x.created_at), req.a.timezone);
    const fid = await L.saveFile(req, files[i], { folderId: folder ? folder.id : null, module: 'arc', visibility: 'staff', year });
    await db.q('INSERT INTO arc_files (request_id, file_id, label) VALUES (?,?,?)', [x.id, fid, str(labels[i], 80) || null]);
  }
  if (folder && files.length) await records.ensureYear(folder.id, L.yearIn(L.fromSql(x.created_at), req.a.timezone), req.user.id);
}

// The decision letter, filed in the vault under the year it was decided.
function makeLetter(req, x, approved, note, deciderName, deciderTitle) {
  return new Promise((resolve, reject) => {
    const dir = path.join(config.uploadDir, String(req.a.id));
    fs.mkdirSync(dir, { recursive: true });
    const p = path.join(dir, `arc-${x.id}-${L.token().slice(0, 10)}.pdf`);
    const doc = new PDFDocument({ margin: 60 });
    const out = fs.createWriteStream(p);
    doc.pipe(out);
    const tz = req.a.timezone;
    doc.fontSize(16).font('Helvetica-Bold').text(req.a.name, { align: 'center' });
    doc.fontSize(11).font('Helvetica').text('Architectural Review Decision', { align: 'center' }).moveDown(1.5);
    doc.fontSize(11).text(L.fmtDate(new Date(), tz)).moveDown();
    doc.text(`To: ${x.owner_names}`).text(x.property_address).moveDown();
    doc.font('Helvetica-Bold').fontSize(13).text(approved ? 'Application APPROVED' : 'Application DISAPPROVED').font('Helvetica').fontSize(11).moveDown(0.5);
    doc.text(`Application #${x.id}, submitted ${L.fmtDate(L.fromSql(x.created_at), tz)}`).moveDown(0.5);
    const cats = L.parseJson(x.categories, []).concat(x.other_text ? [`Other: ${x.other_text}`] : []);
    doc.font('Helvetica-Bold').text('Proposed modification(s)').font('Helvetica').text(cats.join(', ') || 'Not specified').moveDown(0.5);
    doc.font('Helvetica-Bold').text('Description').font('Helvetica').text(x.description).moveDown();
    if (note) doc.font('Helvetica-Bold').text(approved ? 'Conditions' : 'Reason').font('Helvetica').text(note).moveDown();
    if (approved) doc.text('Work may begin only as described and under any conditions above. You remain responsible for any permits required by the building and zoning departments and for compliance with the Declarations and Rules & Regulations.').moveDown();
    else doc.text('You may submit a revised application that addresses the reasons above.').moveDown();
    doc.moveDown().font('Helvetica-Bold').text('For Architectural Control Committee / Property Management office use');
    doc.font('Helvetica').text(`${approved ? 'Approved' : 'Disapproved'}    Date: ${L.fmtDate(new Date(), tz)}    Signed: ${deciderName}${deciderTitle ? ', ' + deciderTitle : ''}`);
    doc.end();
    out.on('finish', () => resolve(p));
    out.on('error', reject);
  });
}

module.exports = {
  key: 'arc',
  name: 'Architectural requests',
  hint: 'Apply to change your home’s exterior',
  hintFor: (req) => (staffView(req) ? 'Review owner applications' : 'Apply, track your request'),
  visible: (req) => req.can('arc.submit') || req.can('arc.view_all'),
  CATEGORIES, ATTACHMENTS, AGREEMENTS,

  async canSeeFile(req, f) {
    const j = await db.one('SELECT x.* FROM arc_files af JOIN arc_requests x ON x.id=af.request_id WHERE af.file_id=? AND x.association_id=?', [f.id, req.a.id])
      || await db.one('SELECT * FROM arc_requests WHERE decision_file_id=? AND association_id=?', [f.id, req.a.id]);
    return !!j && canSee(req, j);
  },

  async exportData(aid) {
    return {
      arc_requests: await db.q('SELECT * FROM arc_requests WHERE association_id=?', [aid]),
      arc_comments: await db.q('SELECT c.* FROM arc_comments c JOIN arc_requests x ON x.id=c.request_id WHERE x.association_id=?', [aid]),
      arc_files: await db.q('SELECT f.* FROM arc_files f JOIN arc_requests x ON x.id=f.request_id WHERE x.association_id=?', [aid]),
    };
  },

  async alerts(req) {
    const out = [];
    if (staffView(req)) {
      const rows = await db.q("SELECT * FROM arc_requests WHERE association_id=? AND status IN ('submitted','info_needed')", [req.a.id]);
      const waiting = rows.filter((x) => x.status === 'submitted');
      const late = rows.filter((x) => x.due_on && String(x.due_on).slice(0, 10) < today(req.a.timezone));
      if (waiting.length) out.push({ tag: 'Architectural', level: late.length ? 'bad' : 'warn', text: `${waiting.length} architectural request${waiting.length > 1 ? 's' : ''} to review${late.length ? `, ${late.length} past the review date` : ''}`, link: '/arc' });
    } else if (req.can('arc.submit') && req.m.unit) {
      const rows = await db.q(`SELECT * FROM arc_requests WHERE association_id=? AND unit_id=? AND (status IN ('submitted','info_needed') OR (status IN ('approved','denied') AND decided_at > UTC_TIMESTAMP() - INTERVAL 14 DAY)) ORDER BY id DESC LIMIT 5`, [req.a.id, req.m.unit.id]);
      for (const x of rows) out.push({ tag: 'Architectural', level: STATUS[x.status].level, text: `Your request (${L.parseJson(x.categories, [])[0] || 'exterior change'}): ${STATUS[x.status].label.toLowerCase()}`, link: `/arc/${x.id}` });
    }
    return out;
  },

  routes(r) {
    r.get('/', wrap(async (req, res) => {
      if (!req.can('arc.submit') && !staffView(req)) fail(403, 'Not allowed.');
      const staff = staffView(req);
      if (!staff && !req.m.unit) return res.json({ requests: [], staff, noUnit: true, canSubmit: false });
      const rows = await db.q(`SELECT * FROM arc_requests WHERE association_id=? ${staff ? '' : 'AND unit_id=?'}
        ORDER BY FIELD(status,'submitted','info_needed','approved','denied','withdrawn'), created_at DESC LIMIT 300`, staff ? [req.a.id] : [req.a.id, req.m.unit.id]);
      res.json({ requests: rows.map((x) => summary(x, req.a.timezone)), staff, canSubmit: req.can('arc.submit') && !!req.m.unit, reviewDays: req.a.settings.arc.reviewDays });
    }));

    // The blank application: same questions as the paper form.
    r.get('/form', wrap(async (req, res) => {
      req.need('arc.submit');
      if (!req.m.unit) fail(400, 'Your account is not linked to a home yet. Ask the board.');
      const me = await db.one('SELECT name, email, phone FROM users WHERE id=?', [req.user.id]);
      res.json({ categories: CATEGORIES, attachments: ATTACHMENTS, agreements: AGREEMENTS, reviewDays: req.a.settings.arc.reviewDays,
        defaults: { owner: me.name, address: req.m.unit.label, phone: me.phone || '', email: me.email }, association: req.a.name });
    }));

    r.post('/', L.upload.array('files', 12), wrap(async (req, res) => {
      req.need('arc.submit');
      if (!req.m.unit) fail(400, 'Your account is not linked to a home yet. Ask the board.');
      const b = req.body;
      const owner = str(b.owner, 255, { required: true, label: 'Name of owner(s)' });
      const address = str(b.address, 255, { required: true, label: 'Property address' });
      const categories = L.parseJson(b.categories, []).filter((c) => CATEGORIES.includes(c));
      const other = str(b.other, 255);
      if (!categories.length && !other) fail(400, 'Check at least one kind of modification, or describe it under Other.');
      const description = str(b.description, 8000, { required: true, label: 'Description of improvements' });
      const acks = L.parseJson(b.acks, []);
      if (acks.length !== AGREEMENTS.length || !acks.every(Boolean)) fail(400, 'Please agree to every statement. The application cannot be reviewed without them.');
      const initials = str(b.initials, 10, { required: true, label: 'Your initials' });
      const signature = str(b.signature, 160, { required: true, label: 'Your signature (type your full name)' });
      const checked = L.parseJson(b.attachmentsChecked, []).filter((c) => ATTACHMENTS.includes(c));
      const due = addBusinessDays(today(req.a.timezone), req.a.settings.arc.reviewDays || 15);
      const rr = await db.q(`INSERT INTO arc_requests (association_id, unit_id, requested_by, owner_names, property_address, phone, email, categories, other_text, description,
          attachments_checked, commence_on, completion_time, initials, signature, signed_at, signed_ip, due_on) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,UTC_TIMESTAMP(),?,?)`,
        [req.a.id, req.m.unit.id, req.user.id, owner, address, str(b.phone, 40) || null, str(b.email, 190) || null, JSON.stringify(categories), other || null, description,
          JSON.stringify(checked), str(b.commenceOn, 60) || null, str(b.completionTime, 120) || null, initials, signature, String(req.ip || '').slice(0, 64), due]);
      const x = await db.one('SELECT * FROM arc_requests WHERE id=?', [rr.insertId]);
      await attach(req, x, req.files || [], L.parseJson(b.labels, []));
      await addEvent(x.id, req.user.id, 'Application submitted and signed.');
      await L.audit(req, 'arc.submit', 'arc_request', x.id, { categories, address });
      await L.notifyRoles(req.a.id, ['board', 'manager'], `New architectural request: ${address}`, `/arc/${x.id}`, categories.join(', ') || other, req.user.id);
      res.json({ ok: true, id: x.id, dueOn: due });
    }));

    r.get('/:id(\\d+)', wrap(async (req, res) => {
      const x = await load(req, req.params.id);
      const staff = staffView(req);
      const comments = await db.q(`SELECT c.*, u.name FROM arc_comments c LEFT JOIN users u ON u.id=c.user_id WHERE c.request_id=? ${staff ? '' : 'AND c.internal=0'} ORDER BY c.id`, [x.id]);
      const files = await db.q('SELECT af.label, f.id, f.name, f.size_bytes FROM arc_files af JOIN files f ON f.id=af.file_id WHERE af.request_id=? AND f.archived=0 ORDER BY af.id', [x.id]);
      const decider = x.decided_by ? await db.one('SELECT name FROM users WHERE id=?', [x.decided_by]) : null;
      const mine = x.requested_by === req.user.id || (req.m.unit && x.unit_id === req.m.unit.id);
      res.json({
        request: { ...summary(x, req.a.timezone), phone: x.phone, email: x.email, other: x.other_text, description: x.description, attachmentsChecked: L.parseJson(x.attachments_checked, []),
          commenceOn: x.commence_on, completionTime: x.completion_time, signature: x.signature, signedAt: L.iso(x.signed_at), initials: x.initials,
          decision: x.decision, decisionNote: x.decision_note, decidedBy: decider && decider.name, decisionFileId: x.decision_file_id },
        files: files.map((f) => ({ id: f.id, name: f.name, label: f.label, size: f.size_bytes })),
        comments: comments.map((c) => ({ id: c.id, by: c.name || 'Someone', kind: c.kind, internal: !!c.internal, body: c.body, at: L.iso(c.created_at), mine: c.user_id === req.user.id })),
        agreements: AGREEMENTS,
        can: {
          review: req.can('arc.review') && OPEN.includes(x.status),
          decide: req.can('arc.decide') && OPEN.includes(x.status) && x.requested_by !== req.user.id && !(req.m.unit && x.unit_id === req.m.unit.id),
          conflict: req.can('arc.decide') && OPEN.includes(x.status) && (x.requested_by === req.user.id || (req.m.unit && x.unit_id === req.m.unit.id)),
          reply: mine && OPEN.includes(x.status), withdraw: mine && OPEN.includes(x.status),
        },
      });
    }));

    // Anyone involved can add a note. Staff can mark a note internal (owners do not see it) or ask the owner for more information.
    r.post('/:id(\\d+)/comments', L.upload.array('files', 8), wrap(async (req, res) => {
      const x = await load(req, req.params.id);
      if (!OPEN.includes(x.status)) fail(400, 'This request is closed.');
      const body = str(req.body.body, 4000);
      const staff = staffView(req);
      const ask = staff && req.can('arc.review') && !!req.body.requestInfo;
      const internal = staff && !!req.body.internal && !ask;
      if (!body && !(req.files || []).length) fail(400, 'Write a note or attach a file.');
      if (req.files && req.files.length) await attach(req, x, req.files, []);
      if (body) await addEvent(x.id, req.user.id, body, { kind: ask ? 'info_request' : 'comment', internal: internal ? 1 : 0 });
      if (ask) {
        await db.q("UPDATE arc_requests SET status='info_needed' WHERE id=?", [x.id]);
        await L.audit(req, 'arc.info_request', 'arc_request', x.id);
        if (x.requested_by) await L.notifyUser(req.a.id, x.requested_by, 'More information needed for your architectural request', `/arc/${x.id}`, body.slice(0, 200));
      } else if (!staff) {
        // The owner answered: the request goes back to review and the review clock restarts.
        const due = addBusinessDays(today(req.a.timezone), req.a.settings.arc.reviewDays || 15);
        await db.q("UPDATE arc_requests SET status='submitted', due_on=? WHERE id=?", [due, x.id]);
        await L.notifyRoles(req.a.id, ['board', 'manager'], `Owner replied: ${x.property_address}`, `/arc/${x.id}`, body.slice(0, 200), req.user.id);
      } else if (!internal && x.requested_by) {
        await L.notifyUser(req.a.id, x.requested_by, 'A note on your architectural request', `/arc/${x.id}`, body.slice(0, 200));
      }
      res.json({ ok: true });
    }));

    r.post('/:id(\\d+)/decision', wrap(async (req, res) => {
      req.need('arc.decide');
      const x = await load(req, req.params.id);
      if (!OPEN.includes(x.status)) fail(400, 'This request has already been decided or closed.');
      if (x.requested_by === req.user.id || (req.m.unit && x.unit_id === req.m.unit.id)) fail(403, 'You cannot decide an application for your own home. Another board member must.');
      const approved = req.body.decision === 'approved';
      if (!approved && req.body.decision !== 'denied') fail(400, 'Choose approve or deny.');
      const note = str(req.body.note, 4000, { required: !approved, label: 'The reason for denying' });
      const letterPath = await makeLetter(req, x, approved, note, req.user.name, req.m.title === 'Creator' ? '' : req.m.title);
      const folder = await records.folderBySlug(req.a.id, 'arc');
      const year = L.yearIn(new Date(), req.a.timezone);
      const stat = fs.statSync(letterPath);
      const fid = await L.saveFile(req, { originalname: `Architectural ${approved ? 'approval' : 'denial'} - ${x.property_address} - #${x.id}.pdf`.replace(/[\\/:*?"<>|]/g, ''), mimetype: 'application/pdf', size: stat.size, path: letterPath },
        { folderId: folder ? folder.id : null, module: 'arc', visibility: 'staff', year });
      if (folder) await records.ensureYear(folder.id, year, req.user.id);
      await db.q('UPDATE arc_requests SET status=?, decision=?, decision_note=?, decided_by=?, decided_at=UTC_TIMESTAMP(), decision_file_id=? WHERE id=?',
        [approved ? 'approved' : 'denied', approved ? 'approved' : 'denied', note || null, req.user.id, fid, x.id]);
      await addEvent(x.id, req.user.id, `${approved ? 'Approved' : 'Denied'}${note ? ': ' + note : ''}`);
      await L.audit(req, approved ? 'arc.approve' : 'arc.deny', 'arc_request', x.id, { address: x.property_address, note });
      if (x.requested_by) await L.notifyUser(req.a.id, x.requested_by, `Your architectural request was ${approved ? 'approved' : 'denied'}`, `/arc/${x.id}`, note ? note.slice(0, 200) : null);
      res.json({ ok: true, fileId: fid });
    }));

    r.post('/:id(\\d+)/withdraw', wrap(async (req, res) => {
      const x = await load(req, req.params.id);
      const mine = x.requested_by === req.user.id || (req.m.unit && x.unit_id === req.m.unit.id);
      if (!mine) fail(403, 'Only the owner can withdraw an application.');
      if (!OPEN.includes(x.status)) fail(400, 'This request is already closed.');
      await db.q("UPDATE arc_requests SET status='withdrawn' WHERE id=?", [x.id]);
      await addEvent(x.id, req.user.id, 'Withdrawn by the owner.');
      await L.audit(req, 'arc.withdraw', 'arc_request', x.id);
      await L.notifyRoles(req.a.id, ['board', 'manager'], `Request withdrawn: ${x.property_address}`, `/arc/${x.id}`, null, req.user.id);
      res.json({ ok: true });
    }));
  },
};
