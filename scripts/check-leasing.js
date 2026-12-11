// Checks lease, renewal and sale applications against a running server on an EMPTY database.
// Usage (same database settings as the server):
//   server:  CRON_SECRET=localtest node server/index.js
//   check:   BASE=http://localhost:3000 CRON_SECRET=localtest DB_PASSWORD=... node scripts/check-leasing.js
const BASE = process.env.BASE || 'http://localhost:3000';
let passed = 0;
const assert = (c, m) => { if (!c) throw new Error('FAILED: ' + m); passed++; };

function client() {
  let cookie = '';
  async function call(method, p, body, isForm) {
    const opts = { method, headers: { cookie }, redirect: 'manual' };
    if (body && !isForm) { opts.headers['content-type'] = 'application/json'; opts.body = JSON.stringify(body); }
    if (isForm) opts.body = body;
    const r = await fetch(BASE + p, opts);
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const ct = r.headers.get('content-type') || '';
    const data = ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer());
    return { status: r.status, data };
  }
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}), form: (p, f) => call('POST', p, f, true) };
}
const ymd = (d) => d.toISOString().slice(0, 10);
const addDays = (n) => ymd(new Date(Date.now() + n * 864e5));
function form(fields, files = []) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  for (const [name, type, text] of files) fd.append('files', new Blob([Buffer.from(text)], { type }), name);
  return fd;
}
const photo = ['IMG_2041.jpg', 'image/jpeg', '\xFF\xD8\xFF fake phone photo of a lease application'];
const pdf = ['lease.pdf', 'application/pdf', '%PDF-1.4 lease'];

(async () => {
  const db = require('../server/db');

  // HOA: president, treasurer, a third director who owns Unit 2, a manager, an owner (Unit 1) and a bookkeeper.
  const pres = client();
  let r = await pres.post('/api/auth/setup', { hoaName: 'Lease HOA', units: '10', name: 'Pat President', email: 'pres@example.com', password: 'board-password-1' });
  assert(r.data.ok, 'setup ' + JSON.stringify(r.data));
  const aid = r.data.associationId;
  const A = `/api/a/${aid}`;
  const invite = async (body) => { const x = await pres.post(`${A}/members/invite`, body); assert(x.data.ok, 'invite ' + JSON.stringify(x.data)); return x.data.link.split('/invite/')[1]; };
  const accept = async (tok, name, password) => { const c = client(); const x = await c.post(`/api/auth/invite/${tok}`, { name, password }); assert(x.data.ok, 'accept'); return c; };
  const treas = await accept(await invite({ email: 'treas@example.com', role: 'board', title: 'Treasurer' }), 'Terry Treasurer', 'treasurer-pass-1');
  const sec = await accept(await invite({ email: 'sec@example.com', role: 'board', title: 'Secretary' }), 'Sam Secretary', 'secretary-pass-1');
  const mgr = await accept(await invite({ email: 'mgr@example.com', role: 'manager' }), 'Adam Manager', 'manager-pass-1');
  const owner = await accept(await invite({ email: 'owner@example.com', role: 'owner', unit: 'Unit 1' }), 'Olivia Owner', 'owner-pass-12');
  const bk = await accept(await invite({ email: 'books@example.com', role: 'bookkeeper' }), 'Barb Books', 'books-pass-123');
  const units = await db.q('SELECT id, label FROM units WHERE association_id=? ORDER BY id', [aid]);
  const unit1 = units.find((u) => u.label === 'Unit 1'); const unit2 = units.find((u) => u.label === 'Unit 2');
  await db.q("UPDATE memberships SET unit_id=? WHERE user_id=(SELECT id FROM users WHERE email='sec@example.com') AND association_id=?", [unit2.id, aid]);

  // ---------- Who gets in ----------
  for (const [who, c] of [['owner', owner], ['bookkeeper', bk]]) {
    r = await c.get(`${A}/leasing`);
    assert(r.status === 403, `${who} kept out of Leasing (${r.status})`);
    r = await c.get(`${A}/context`);
    assert(!r.data.modules.some((m) => m.key === 'leasing'), `${who} has no Leasing tile`);
    r = await c.form(`${A}/leasing`, form({ kind: 'lease', address: '1 Main', applicant: 'X', startsOn: addDays(10), endsOn: addDays(375) }, [pdf]));
    assert(r.status === 403, `${who} cannot send an application`);
  }
  for (const [who, c] of [['manager', mgr], ['director', treas]]) {
    r = await c.get(`${A}/context`);
    assert(r.data.modules.some((m) => m.key === 'leasing'), `${who} has the Leasing tile`);
    r = await c.get(`${A}/leasing`);
    assert(r.status === 200 && r.data.canSubmit === true && r.data.writtenConsent === false, `${who} opens Leasing`);
  }

  // ---------- The form ----------
  r = await mgr.get(`${A}/leasing/form`);
  assert(r.data.units.length === 10 && r.data.units.find((u) => u.id === unit1.id).owners === 'Olivia Owner', 'form lists homes with owners');
  assert(r.data.kinds.sale === 'Sale' && r.data.kinds.renewal === 'Lease renewal', 'form offers lease, renewal and sale');

  // ---------- Checks on what is sent ----------
  const lease = { kind: 'lease', unitId: String(unit1.id), address: '101 Reserve Way', owner: 'Olivia Owner', applicant: 'Tina Tenant', email: 'tina@example.com', phone: '555-0100', startsOn: addDays(10), endsOn: addDays(375), notes: 'Background check done.' };
  r = await mgr.form(`${A}/leasing`, form(lease));
  assert(r.status === 400 && /Attach/.test(r.data.error), 'a file is required');
  r = await mgr.form(`${A}/leasing`, form({ ...lease, endsOn: '' }, [pdf]));
  assert(r.status === 400 && /start and end/.test(r.data.error), 'a lease needs both dates');
  r = await mgr.form(`${A}/leasing`, form({ ...lease, endsOn: lease.startsOn }, [pdf]));
  assert(r.status === 400 && /end after/.test(r.data.error), 'a lease must end after it starts');
  r = await mgr.form(`${A}/leasing`, form({ ...lease, applicant: '' }, [pdf]));
  assert(r.status === 400, 'tenant names are required');
  r = await mgr.form(`${A}/leasing`, form({ ...lease, email: 'not-an-email' }, [pdf]));
  assert(r.status === 400 && /email/.test(r.data.error), 'a bad email is refused');
  r = await mgr.form(`${A}/leasing`, form({ ...lease, kind: 'rent' }, [pdf]));
  assert(r.status === 400, 'an unknown kind is refused');
  r = await mgr.form(`${A}/leasing`, form({ ...lease, unitId: '999999' }, [pdf]));
  assert(r.status === 400, 'a home from another HOA is refused');

  // ---------- The manager sends a new lease with a phone photo and a PDF ----------
  r = await mgr.form(`${A}/leasing`, form(lease, [photo, pdf]));
  assert(r.data.ok, 'manager sends a lease ' + JSON.stringify(r.data));
  const L1 = r.data.id;
  const files = await db.q('SELECT f.* FROM lease_files lf JOIN files f ON f.id=lf.file_id WHERE lf.application_id=?', [L1]);
  const rentals = await db.one("SELECT id FROM record_folders WHERE association_id=? AND slug='rentals'", [aid]);
  assert(files.length === 2, 'both files saved');
  assert(files.every((f) => f.folder_id === rentals.id && f.visibility === 'staff' && f.module === 'leasing'), 'files filed in Rental & sale files, staff only');
  const presId = (await db.one("SELECT id FROM users WHERE email='pres@example.com'")).id;
  const notice = await db.one('SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 1', [presId]);
  assert(/New lease for approval: 101 Reserve Way/.test(notice.title), 'board notified in the app');
  r = await owner.get(`/api/a/${aid}/files/${files[0].id}`);
  assert(r.status === 403 || r.status === 404, `owner cannot open the papers (${r.status})`);
  r = await treas.get(`/api/a/${aid}/files/${files[0].id}`);
  assert(r.status === 200, `a director opens the papers (${r.status})`);
  r = await mgr.get(`${A}/leasing/${L1}`);
  assert(r.data.application.applicant === 'Tina Tenant' && r.data.application.status === 'submitted' && r.data.files.length === 2, 'detail shows the lease');
  assert(r.data.can.withdraw && r.data.can.addFiles && !r.data.can.decide && !r.data.can.vote, 'manager can add papers and withdraw, not decide');
  r = await owner.get(`${A}/leasing/${L1}`);
  assert(r.status === 403, 'owner cannot open the application');

  // ---------- A sale needs no end date ----------
  r = await mgr.form(`${A}/leasing`, form({ kind: 'sale', unitId: String(unit1.id), address: '101 Reserve Way', applicant: 'Bob Buyer', startsOn: addDays(30), endsOn: addDays(400) }, [pdf]));
  assert(r.data.ok, 'sale sent');
  const S1 = r.data.id;
  const sale = await db.one('SELECT * FROM lease_applications WHERE id=?', [S1]);
  assert(sale.kind === 'sale' && sale.ends_on === null && sale.starts_on, 'a sale keeps the closing date and no end date');
  r = await mgr.form(`${A}/leasing`, form({ kind: 'sale', address: '7 Elm', applicant: 'Bea Buyer' }, [photo]));
  assert(r.data.ok, 'a sale with no closing date yet is fine');
  const S2 = r.data.id;

  // ---------- Board decision at a meeting (consent is off by default) ----------
  r = await treas.post(`${A}/leasing/${L1}/vote`, { vote: 'approve' });
  assert(r.status === 400 && /turned off/.test(r.data.error), 'in-app voting is off by default');
  r = await mgr.post(`${A}/leasing/${L1}/decision`, { decision: 'approved', meetingDate: addDays(-1), votesFor: 3, votesAgainst: 0, quorumPresent: true });
  assert(r.status === 403, 'the manager cannot record a decision');
  const base = { decision: 'approved', meetingDate: addDays(-1), votesFor: 2, votesAgainst: 0, votesAbstain: 0, quorumPresent: true };
  r = await treas.post(`${A}/leasing/${L1}/decision`, { ...base, quorumPresent: false });
  assert(r.status === 400 && /quorum/.test(r.data.error), 'quorum must be confirmed');
  r = await treas.post(`${A}/leasing/${L1}/decision`, { ...base, meetingDate: addDays(5) });
  assert(r.status === 400 && /after the meeting/.test(r.data.error), 'a future meeting is refused');
  r = await treas.post(`${A}/leasing/${L1}/decision`, { ...base, votesFor: 3, votesAgainst: 1 });
  assert(r.status === 400 && /more than that/.test(r.data.error), 'more votes than directors is refused');
  r = await treas.post(`${A}/leasing/${L1}/decision`, { ...base, votesFor: 1, votesAgainst: 2 });
  assert(r.status === 400, 'approval needs more for than against');
  r = await treas.post(`${A}/leasing/${L1}/decision`, { ...base, decision: 'denied' });
  assert(r.status === 400, 'a denial needs a reason');
  const mres = await db.q("INSERT INTO meetings (association_id, kind, title, starts_at, created_by) VALUES (?, 'board', 'December board meeting', UTC_TIMESTAMP() - INTERVAL 2 DAY, ?)", [aid, presId]);
  r = await treas.get(`${A}/leasing/${L1}`);
  assert(r.data.board.meetings.some((m) => m.id === mres.insertId) && r.data.can.decide, 'a director sees the past board meeting to pick');
  r = await treas.post(`${A}/leasing/${L1}/decision`, { ...base, meetingId: mres.insertId, meetingDate: '', note: 'No more than 2 vehicles.' });
  assert(r.data.ok, 'director records the meeting approval ' + JSON.stringify(r.data));
  r = await mgr.get(`${A}/leasing/${L1}`);
  const a1 = r.data.application;
  assert(a1.status === 'approved' && a1.decidedVia === 'meeting' && a1.meetingTitle === 'December board meeting' && a1.votesFor === 2 && a1.decisionNote === 'No more than 2 vehicles.', 'approval recorded with the meeting and vote');
  assert(!r.data.can.withdraw && !r.data.can.comment, 'a decided application is closed');
  r = await mgr.post(`${A}/leasing/${L1}/withdraw`, {});
  assert(r.status === 400, 'a decided application cannot be withdrawn');
  const mgrId = (await db.one("SELECT id FROM users WHERE email='mgr@example.com'")).id;
  const mn = await db.one('SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 1', [mgrId]);
  assert(/New lease approved: 101 Reserve Way/.test(mn.title), 'management told of the decision');
  assert((await db.one("SELECT COUNT(*) AS n FROM audit_log WHERE action LIKE 'leasing.%'")).n >= 2, 'activity log kept');

  // ---------- Unanimous written consent, once the HOA turns it on ----------
  r = await mgr.post(`${A}/settings`, { leasing: { writtenConsent: true } });
  assert(r.status === 403, 'the manager cannot change the setting');
  r = await pres.post(`${A}/settings`, { leasing: { writtenConsent: true } });
  assert(r.data.ok, 'president turns on in-app voting');
  r = await pres.get(`${A}/settings`);
  assert(r.data.leasing && r.data.leasing.writtenConsent === true, 'setting saved');

  // The secretary owns Unit 2, so a Unit 2 application goes to a meeting and the secretary can't decide it.
  r = await mgr.form(`${A}/leasing`, form({ kind: 'renewal', unitId: String(unit2.id), address: '102 Reserve Way', applicant: 'Rita Renter', startsOn: addDays(20), endsOn: addDays(385) }, [pdf]));
  const C1 = r.data.id;
  r = await treas.post(`${A}/leasing/${C1}/vote`, { vote: 'approve' });
  assert(r.status === 400 && /owns this home/.test(r.data.error), 'no consent when a director owns the home');
  r = await sec.get(`${A}/leasing/${C1}`);
  assert(r.data.can.conflict && !r.data.can.decide && !r.data.can.vote && r.data.board.conflictDirector, 'the owning director is shown as conflicted');
  r = await sec.post(`${A}/leasing/${C1}/decision`, { ...base });
  assert(r.status === 403, 'the owning director cannot record the decision');

  // Split vote goes to a meeting.
  r = await treas.post(`${A}/leasing/${S1}/vote`, { vote: 'approve' });
  assert(r.data.result === 'waiting' && r.data.voted === 1 && r.data.total === 3, 'first vote waits for the others');
  r = await pres.post(`${A}/leasing/${S1}/vote`, { vote: 'deny' });
  assert(r.status === 400, 'a deny vote needs a reason');
  r = await pres.post(`${A}/leasing/${S1}/vote`, { vote: 'deny', note: 'Buyer papers incomplete.' });
  assert(r.data.result === 'meeting', 'a split vote goes to a board meeting');
  r = await sec.post(`${A}/leasing/${S1}/vote`, { vote: 'approve' });
  assert(r.status === 400, 'no more consent votes once it goes to a meeting');
  r = await mgr.get(`${A}/leasing`);
  assert(r.data.applications.find((x) => x.id === S1).statusLabel === 'For the next board meeting', 'list shows it is for the next meeting');

  // New papers clear the votes; then every director approves.
  r = await treas.post(`${A}/leasing/${S2}/vote`, { vote: 'approve' });
  r = await pres.post(`${A}/leasing/${S2}/vote`, { vote: 'approve' });
  assert(r.data.result === 'waiting', 'two of three voted');
  r = await owner.form(`${A}/leasing/${S2}/comments`, form({ body: 'hi' }, [pdf]));
  assert(r.status === 403, 'an owner cannot add papers');
  r = await mgr.form(`${A}/leasing/${S2}/comments`, form({ body: 'Closing date is Feb 2.' }, [photo]));
  assert(r.data.ok, 'manager adds a note and a photo');
  assert(!(await db.q('SELECT * FROM lease_votes WHERE application_id=?', [S2])).length, 'new papers clear the votes');
  r = await treas.form(`${A}/leasing/${S2}/comments`, form({ body: 'Thanks.' }));
  assert(r.data.ok, 'a director adds a note without clearing votes');
  for (const c of [treas, pres]) await c.post(`${A}/leasing/${S2}/vote`, { vote: 'approve' });
  r = await sec.post(`${A}/leasing/${S2}/vote`, { vote: 'approve', note: 'OK' });
  assert(r.data.result === 'approved', 'all three directors approving approves it');
  r = await mgr.get(`${A}/leasing/${S2}`);
  assert(r.data.application.status === 'approved' && r.data.application.decidedVia === 'consent' && r.data.files.length === 2, 'approved by unanimous consent, with both files');

  // ---------- Withdraw ----------
  r = await mgr.form(`${A}/leasing`, form({ kind: 'lease', address: '9 Oak', applicant: 'Wes Withdrawn', startsOn: addDays(5), endsOn: addDays(200) }, [pdf]));
  const W1 = r.data.id;
  r = await treas.post(`${A}/leasing/${W1}/withdraw`, { reason: 'x' });
  assert(r.data.ok, 'a director may withdraw');
  r = await mgr.form(`${A}/leasing`, form({ kind: 'lease', address: '10 Oak', applicant: 'Wes Two', startsOn: addDays(5), endsOn: addDays(200) }, [pdf]));
  const W2 = r.data.id;
  r = await owner.post(`${A}/leasing/${W2}/withdraw`, {});
  assert(r.status === 403, 'an owner cannot withdraw');
  r = await mgr.post(`${A}/leasing/${W2}/withdraw`, { reason: 'Tenant backed out.' });
  assert(r.data.ok, 'manager withdraws');
  r = await mgr.get(`${A}/leasing/${W2}`);
  assert(r.data.application.status === 'withdrawn' && r.data.events.some((e) => /Tenant backed out/.test(e.body)), 'withdrawn, with the reason');

  // ---------- Reminder before an approved lease ends ----------
  await db.q('UPDATE lease_applications SET ends_on=? WHERE id=?', [addDays(45), L1]);
  const tick = () => fetch(`${BASE}/api/cron/tick?key=${encodeURIComponent(process.env.CRON_SECRET || '')}`, { method: 'POST' });
  r = await tick();
  assert(r.status === 200, 'tick runs');
  let rem = await db.one('SELECT end_reminded_at FROM lease_applications WHERE id=?', [L1]);
  assert(rem.end_reminded_at, 'reminder claimed for the lease ending in 45 days');
  const mails = await db.q("SELECT * FROM outbox WHERE subject LIKE 'Lease at 101 Reserve Way ends%'");
  assert(mails.length === 4 && mails.some((m) => m.to_email === 'mgr@example.com') && !mails.some((m) => m.to_email === 'owner@example.com'), 'board and manager emailed, not the owner');
  await tick();
  assert((await db.q("SELECT * FROM outbox WHERE subject LIKE 'Lease at 101 Reserve Way ends%'")).length === 4, 'the reminder goes once');
  // A newer renewal for the same home means no reminder for the old lease.
  r = await mgr.form(`${A}/leasing`, form({ kind: 'lease', address: '55 Pine', applicant: 'Old Lease', startsOn: addDays(-300), endsOn: addDays(400) }, [pdf]));
  const O1 = r.data.id;
  await treas.post(`${A}/leasing/${O1}/decision`, { ...base });
  await db.q('UPDATE lease_applications SET ends_on=? WHERE id=?', [addDays(30), O1]);
  r = await mgr.form(`${A}/leasing`, form({ kind: 'renewal', address: '55 Pine', applicant: 'Old Lease', startsOn: addDays(31), endsOn: addDays(396) }, [pdf]));
  await tick();
  rem = await db.one('SELECT end_reminded_at FROM lease_applications WHERE id=?', [O1]);
  assert(!rem.end_reminded_at, 'no reminder when a renewal is already in');
  // Turned off for the HOA: no reminder.
  await db.q('UPDATE lease_applications SET end_reminded_at=NULL WHERE id=?', [L1]);
  const ctx = await pres.get(`${A}/settings`);
  const on = ctx.data.modules.filter((m) => m.enabled).map((m) => m.key);
  assert(on.includes('leasing'), 'Leasing is on for a new HOA');
  r = await pres.post(`${A}/settings`, { modules: on.filter((k) => k !== 'leasing') });
  assert(r.data.ok, 'Leasing turned off');
  r = await mgr.get(`${A}/context`);
  assert(!r.data.modules.some((m) => m.key === 'leasing'), 'no Leasing tile when turned off');
  await tick();
  rem = await db.one('SELECT end_reminded_at FROM lease_applications WHERE id=?', [L1]);
  assert(!rem.end_reminded_at, 'no reminder when Leasing is turned off');

  r = await pres.post(`${A}/settings`, { modules: on });
  r = await mgr.get(`${A}/leasing`);
  assert(r.status === 200 && r.data.applications.length >= 7, 'Leasing back on keeps every application');

  console.log(`All ${passed} checks passed.`);
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
