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
  const label = x.status === 'submitted' && x.for_meeting ? 'For the next board meeting' : st.label;
  return { id: x.id, owner: x.owner_names, address: x.property_address, categories: L.parseJson(x.categories, []), other: x.other_text, status: x.status, statusLabel: label, level: overdue ? 'bad' : st.level,
    forMeeting: !!x.for_meeting, dueOn: x.due_on ? String(x.due_on).slice(0, 10) : null, overdue, createdAt: L.iso(x.created_at), decidedAt: L.iso(x.decided_at) };
}

// ---- Board approval rule ----
// An application is decided by the board at a board meeting, where the vote is recorded and a quorum is confirmed.
// If the HOA turns it on (settings.arc.writtenConsent, after its attorney confirms it applies), the board can also
// decide by unanimous written consent: every director votes the same way in the app. One different vote sends it to a meeting.
const ymdOf = (v) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const conflicted = (x, d) => d.user_id === x.requested_by || (x.unit_id && d.unit_id === x.unit_id);
// The current directors: active board members whose term has not ended.
async function directors(req) {
  const rows = await db.q(`SELECT m.user_id, m.unit_id, m.title, u.name FROM memberships m JOIN users u ON u.id=m.user_id
    WHERE m.association_id=? AND m.role='board' AND m.active=1 AND (m.ends_on IS NULL OR m.ends_on >= ?) ORDER BY m.id`, [req.a.id, today(req.a.timezone)]);
  const seen = new Set();
  return rows.filter((d) => (seen.has(d.user_id) ? false : seen.add(d.user_id)));
}
const votesOf = (id) => db.q('SELECT * FROM arc_votes WHERE request_id=? ORDER BY id', [id]);
// Unanimous consent needs every director to vote. A director applying for their own home cannot vote on it,
// so their application has to go to a board meeting.
const consentOn = (req) => !!(req.a.settings.arc && req.a.settings.arc.writtenConsent);
function consentAllowed(req, x, dirs) {
  return consentOn(req) && dirs.length > 0 && !dirs.some((d) => conflicted(x, d)) && !x.for_meeting;
}
const tally = (dirs, votes) => {
  const by = new Map(votes.map((v) => [v.user_id, v]));
  const counted = dirs.map((d) => by.get(d.user_id)).filter(Boolean);
  return { approve: counted.filter((v) => v.vote === 'approve').length, deny: counted.filter((v) => v.vote === 'deny').length, total: dirs.length };
};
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
function makeLetter(req, x, approved, note, how) {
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
    doc.font('Helvetica').text(`${approved ? 'Approved' : 'Disapproved'} by the Board of Directors    Date: ${L.fmtDate(new Date(), tz)}`);
    doc.text(how);
    doc.end();
    out.on('finish', () => resolve(p));
    out.on('error', reject);
  });
}

// Records the board's decision: the letter goes in the vault by year and the owner is notified.
async function finalize(req, x, approved, note, f) {
  const letterPath = await makeLetter(req, x, approved, note, f.how);
  const folder = await records.folderBySlug(req.a.id, 'arc');
  const year = L.yearIn(new Date(), req.a.timezone);
  const stat = fs.statSync(letterPath);
  const fid = await L.saveFile(req, { originalname: `Architectural ${approved ? 'approval' : 'denial'} - ${x.property_address} - #${x.id}.pdf`.replace(/[\\/:*?"<>|]/g, ''), mimetype: 'application/pdf', size: stat.size, path: letterPath },
    { folderId: folder ? folder.id : null, module: 'arc', visibility: 'staff', year });
  if (folder) await records.ensureYear(folder.id, year, req.user.id);
  await db.q(`UPDATE arc_requests SET status=?, decision=?, decision_note=?, decided_by=?, decided_at=UTC_TIMESTAMP(), decision_file_id=?,
      decided_via=?, meeting_id=?, meeting_date=?, votes_for=?, votes_against=?, votes_abstain=?, for_meeting=0 WHERE id=?`,
    [approved ? 'approved' : 'denied', approved ? 'approved' : 'denied', note || null, req.user.id, fid,
      f.via, f.meetingId || null, f.meetingDate || null, f.votesFor, f.votesAgainst, f.votesAbstain || 0, x.id]);
  await addEvent(x.id, req.user.id, `${approved ? 'Approved' : 'Denied'} by the board. ${f.how}${note ? `\n${approved ? 'Conditions' : 'Reason'}: ${note}` : ''}`);
  await L.audit(req, approved ? 'arc.approve' : 'arc.deny', 'arc_request', x.id, { address: x.property_address, note, via: f.via, votesFor: f.votesFor, votesAgainst: f.votesAgainst });
  if (x.requested_by) await L.notifyUser(req.a.id, x.requested_by, `Your architectural request was ${approved ? 'approved' : 'denied'}`, `/arc/${x.id}`, note ? note.slice(0, 200) : null);
  await L.notifyRoles(req.a.id, ['board', 'manager'], `Architectural request ${approved ? 'approved' : 'denied'}: ${x.property_address}`, `/arc/${x.id}`, f.how, req.user.id);
  return fid;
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
      arc_votes: await db.q('SELECT v.* FROM arc_votes v JOIN arc_requests x ON x.id=v.request_id WHERE x.association_id=?', [aid]),
    };
  },

  async alerts(req) {
    const out = [];
    if (staffView(req)) {
      const rows = await db.q("SELECT * FROM arc_requests WHERE association_id=? AND status IN ('submitted','info_needed')", [req.a.id]);
      const waiting = rows.filter((x) => x.status === 'submitted');
      const late = rows.filter((x) => x.due_on && String(x.due_on).slice(0, 10) < today(req.a.timezone));
      const meeting = waiting.filter((x) => x.for_meeting);
      const review = consentOn(req) ? waiting.filter((x) => !x.for_meeting) : [];
      if (!consentOn(req)) meeting.push(...waiting.filter((x) => !x.for_meeting));
      if (req.can('arc.decide') && review.length) {
        // Directors: the requests still waiting for this director's consent vote.
        const dirs = await directors(req);
        const voted = new Set((await db.q(`SELECT request_id FROM arc_votes WHERE user_id=? AND request_id IN (${review.map(() => '?').join(',')})`, [req.user.id, ...review.map((x) => x.id)])).map((v) => v.request_id));
        const mine = review.filter((x) => !voted.has(x.id) && consentAllowed(req, x, dirs) && dirs.some((d) => d.user_id === req.user.id));
        if (mine.length) out.push({ tag: 'Architectural', level: late.length ? 'bad' : 'warn', text: `${mine.length} architectural request${mine.length > 1 ? 's need' : ' needs'} your vote${late.length ? `, ${late.length} past the review date` : ''}`, link: '/arc' });
      } else if (review.length) {
        out.push({ tag: 'Architectural', level: late.length ? 'bad' : 'warn', text: `${review.length} architectural request${review.length > 1 ? 's' : ''} to review${late.length ? `, ${late.length} past the review date` : ''}`, link: '/arc' });
      }
      if (meeting.length) out.push({ tag: 'Architectural', level: 'warn', text: `${meeting.length} architectural request${meeting.length > 1 ? 's' : ''} to decide at the next board meeting`, link: '/arc' });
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
      const open = OPEN.includes(x.status);
      const director = req.can('arc.decide') && !mine;
      // Staff see each director's consent vote; owners see only the outcome and how it was decided.
      let board = null;
      if (staff) {
        const dirs = await directors(req);
        const votes = await votesOf(x.id);
        const by = new Map(votes.map((v) => [v.user_id, v]));
        const t = tally(dirs, votes);
        const meetings = director && open ? await db.q(`SELECT id, title, starts_at FROM meetings WHERE association_id=? AND kind='board' AND starts_at <= UTC_TIMESTAMP() + INTERVAL 1 DAY
            ORDER BY starts_at DESC LIMIT 12`, [req.a.id]) : [];
        board = {
          consentAllowed: open && consentAllowed(req, x, dirs),
          writtenConsent: consentOn(req),
          conflictDirector: dirs.some((d) => conflicted(x, d)),
          directors: dirs.map((d) => { const v = by.get(d.user_id); return { name: d.name, title: d.title, me: d.user_id === req.user.id, conflict: conflicted(x, d), vote: v ? v.vote : null, note: v ? v.note : null, at: v ? L.iso(v.updated_at || v.created_at) : null }; }),
          approve: t.approve, deny: t.deny, total: t.total,
          meetings: meetings.map((m) => ({ id: m.id, title: m.title, date: L.iso(m.starts_at) })),
        };
      }
      const myVote = board && board.directors.find((d) => d.me);
      const meetingRow = x.meeting_id ? await db.one('SELECT title FROM meetings WHERE id=? AND association_id=?', [x.meeting_id, req.a.id]) : null;
      res.json({
        request: { ...summary(x, req.a.timezone), phone: x.phone, email: x.email, other: x.other_text, description: x.description, attachmentsChecked: L.parseJson(x.attachments_checked, []),
          commenceOn: x.commence_on, completionTime: x.completion_time, signature: x.signature, signedAt: L.iso(x.signed_at), initials: x.initials,
          decision: x.decision, decisionNote: x.decision_note, decidedBy: decider && decider.name, decisionFileId: x.decision_file_id,
          decidedVia: x.decided_via, meetingDate: ymdOf(x.meeting_date), meetingTitle: meetingRow && meetingRow.title,
          votesFor: x.votes_for, votesAgainst: x.votes_against, votesAbstain: x.votes_abstain },
        board,
        files: files.map((f) => ({ id: f.id, name: f.name, label: f.label, size: f.size_bytes })),
        comments: comments.map((c) => ({ id: c.id, by: c.name || 'Someone', kind: c.kind, internal: !!c.internal, body: c.body, at: L.iso(c.created_at), mine: c.user_id === req.user.id })),
        agreements: AGREEMENTS,
        can: {
          review: req.can('arc.review') && OPEN.includes(x.status),
          decide: director && open,
          vote: director && open && !!board && board.consentAllowed && !!myVote,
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
      // Files on a request are shown to the owner, so an internal note can't carry one.
      if (internal && (req.files || []).length) fail(400, 'The owner would see files attached here. Post the note as internal without the file, and keep the file in Records.');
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
        // New information means the directors look again: any consent votes already cast are cleared.
        const cleared = await db.q('DELETE FROM arc_votes WHERE request_id=?', [x.id]);
        if (cleared.affectedRows) await addEvent(x.id, req.user.id, 'The owner added information, so the directors\' consent votes were cleared. Each director votes again.');
        await L.notifyRoles(req.a.id, ['board', 'manager'], `Owner replied: ${x.property_address}`, `/arc/${x.id}`, body.slice(0, 200), req.user.id);
      } else if (!internal && x.requested_by) {
        await L.notifyUser(req.a.id, x.requested_by, 'A note on your architectural request', `/arc/${x.id}`, body.slice(0, 200));
      }
      res.json({ ok: true });
    }));

    // A decision made at a board meeting: a director records the meeting and the vote.
    r.post('/:id(\\d+)/decision', wrap(async (req, res) => {
      req.need('arc.decide');
      const x = await load(req, req.params.id);
      if (!OPEN.includes(x.status)) fail(400, 'This request has already been decided or closed.');
      if (x.requested_by === req.user.id || (req.m.unit && x.unit_id === req.m.unit.id)) fail(403, 'You cannot record the decision on an application for your own home. Another director must.');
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
      const votesFor = n(req.body.votesFor); const votesAgainst = n(req.body.votesAgainst); const votesAbstain = req.body.votesAbstain === undefined || req.body.votesAbstain === '' ? 0 : n(req.body.votesAbstain);
      if (![votesFor, votesAgainst, votesAbstain].every((v) => Number.isInteger(v) && v >= 0)) fail(400, 'Enter the number of directors who voted for, against, and abstained.');
      const dirs = await directors(req);
      if (votesFor + votesAgainst + votesAbstain > dirs.length) fail(400, `The board has ${dirs.length} director${dirs.length === 1 ? '' : 's'}. The votes add up to more than that.`);
      if (votesFor + votesAgainst < 1) fail(400, 'Record how the directors voted. At least one director must have voted for or against.');
      if (approved && votesFor <= votesAgainst) fail(400, 'An approval needs more directors voting for it than against it.');
      if (!approved && votesFor > votesAgainst) fail(400, 'More directors voted for it than against it, so the motion passed. Record it as approved.');
      const when = L.fmtDate(new Date(meetingDate + 'T12:00:00Z'), 'UTC');
      const how = `Decided at the board meeting held ${when}${meeting ? ` (${meeting.title})` : ''}. A quorum was present. Vote: ${votesFor} for, ${votesAgainst} against${votesAbstain ? `, ${votesAbstain} abstaining` : ''}.`;
      const fid = await finalize(req, x, approved, note, { via: 'meeting', meetingId: meeting && meeting.id, meetingDate, votesFor, votesAgainst, votesAbstain, how });
      res.json({ ok: true, fileId: fid });
    }));

    // Unanimous written consent: each director votes in the app. All directors approving approves it;
    // all denying denies it; any split sends it to the next board meeting.
    r.post('/:id(\\d+)/vote', wrap(async (req, res) => {
      req.need('arc.decide');
      const x = await load(req, req.params.id);
      if (!OPEN.includes(x.status)) fail(400, 'This request has already been decided or closed.');
      if (!consentOn(req)) fail(400, 'In-app voting on architectural requests is turned off for this HOA. Decide it at a board meeting and record the vote.');
      const dirs = await directors(req);
      if (!dirs.some((d) => d.user_id === req.user.id)) fail(403, 'Only current directors vote on architectural requests.');
      if (dirs.some((d) => conflicted(x, d))) fail(400, 'A director applied for their own home, so this request must be decided at a board meeting.');
      if (x.for_meeting) fail(400, 'The directors did not all agree, so this request goes to the next board meeting.');
      const vote = req.body.vote === 'approve' ? 'approve' : req.body.vote === 'deny' ? 'deny' : null;
      if (!vote) fail(400, 'Vote to approve or to deny.');
      const note = str(req.body.note, 4000, { required: vote === 'deny', label: 'The reason for denying' });
      await db.q(`INSERT INTO arc_votes (request_id, user_id, vote, note) VALUES (?,?,?,?)
        ON DUPLICATE KEY UPDATE vote=VALUES(vote), note=VALUES(note), updated_at=UTC_TIMESTAMP()`, [x.id, req.user.id, vote, note || null]);
      await addEvent(x.id, req.user.id, `${req.user.name} voted to ${vote}${note ? ': ' + note : ''}`, { internal: 1 });
      await L.audit(req, 'arc.vote', 'arc_request', x.id, { vote });
      const votes = await votesOf(x.id);
      const t = tally(dirs, votes);
      if (t.approve && t.deny) {
        await db.q('UPDATE arc_requests SET for_meeting=1 WHERE id=?', [x.id]);
        await addEvent(x.id, req.user.id, 'The directors did not all vote the same way, so there is no unanimous consent. The board will decide this request at its next board meeting.');
        await L.notifyRoles(req.a.id, ['board', 'manager'], `Architectural request needs a board meeting: ${x.property_address}`, `/arc/${x.id}`, 'Not unanimous. Put it on the next board meeting agenda.', null);
        return res.json({ ok: true, result: 'meeting' });
      }
      if (t.approve === t.total || t.deny === t.total) {
        const approved = t.approve === t.total;
        const names = dirs.map((d) => d.name).join(', ');
        const reasons = votes.map((v) => v.note).filter(Boolean).join('\n');
        const how = `Decided by unanimous written consent of all ${t.total} director${t.total === 1 ? '' : 's'} (${names}), recorded in Our HOA Office.`;
        const fid = await finalize(req, x, approved, reasons, { via: 'consent', votesFor: approved ? t.total : 0, votesAgainst: approved ? 0 : t.total, votesAbstain: 0, how });
        return res.json({ ok: true, result: approved ? 'approved' : 'denied', fileId: fid });
      }
      await L.notifyRoles(req.a.id, ['board'], `Architectural request: ${t.approve + t.deny} of ${t.total} directors have voted`, `/arc/${x.id}`, x.property_address, req.user.id);
      res.json({ ok: true, result: 'waiting', voted: t.approve + t.deny, total: t.total });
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
