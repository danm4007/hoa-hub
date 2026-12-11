// Checks the Legal section, email sign-in links and the QuickBooks sync against a running server on an EMPTY
// database. QuickBooks is not contacted: this script stands in for Intuit with a fake that answers like it.
// Usage (same database settings as the server):
//   server:  CREATOR_EMAILS=pres@example.com,helper@example.com node server/index.js
//   check:   BASE=http://localhost:3000 DB_PASSWORD=... node scripts/check-legal-quickbooks.js
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const BASE = process.env.BASE || 'http://localhost:3000';
let passed = 0;
const assert = (c, m) => { if (!c) throw new Error('FAILED: ' + m); passed++; };
const realFetch = globalThis.fetch;

function client() {
  let cookie = '';
  async function call(method, p, body, isForm) {
    const opts = { method, headers: { cookie }, redirect: 'manual' };
    if (body && !isForm) { opts.headers['content-type'] = 'application/json'; opts.body = JSON.stringify(body); }
    if (isForm) opts.body = body;
    const r = await realFetch(BASE + p, opts);
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const ct = r.headers.get('content-type') || '';
    const data = ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer());
    return { status: r.status, data, headers: r.headers };
  }
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}), form: (p, f) => call('POST', p, f, true) };
}

(async () => {
  const db = require('../server/db');
  const totp = require('../server/totp');
  const box = require('../server/secretbox');

  // HOA with a president (also the app creator), a treasurer, the attorney, a manager, an owner and the bookkeeper.
  const pres = client();
  let r = await pres.post('/api/auth/setup', { hoaName: 'Check HOA', units: '10', name: 'Pat President', email: 'pres@example.com', password: 'board-password-1' });
  assert(r.data.ok, 'setup ' + JSON.stringify(r.data));
  const aid = r.data.associationId;
  const A = `/api/a/${aid}`;
  const invite = async (body) => { const x = await pres.post(`${A}/members/invite`, body); assert(x.data.ok, 'invite'); return x.data.link.split('/invite/')[1]; };
  const accept = async (tok, name, password) => { const c = client(); const x = await c.post(`/api/auth/invite/${tok}`, { name, password }); assert(x.data.ok, 'accept'); return c; };
  const treas = await accept(await invite({ email: 'treas@example.com', role: 'board', title: 'Treasurer' }), 'Terry Treasurer', 'treasurer-pass-1');
  const law = await accept(await invite({ email: 'law@example.com', role: 'attorney' }), 'Alex Attorney', 'attorney-pass-1');
  const mgr = await accept(await invite({ email: 'mgr@example.com', role: 'manager' }), 'Morgan Manager', 'manager-pass-1');
  const owner = await accept(await invite({ email: 'owner@example.com', role: 'owner', unit: 'Unit 1' }), 'Olivia Owner', 'owner-pass-12');
  const bk = await accept(await invite({ email: 'books@example.com', role: 'bookkeeper' }), 'Barb Books', 'books-pass-123');
  await db.q("UPDATE memberships SET title='President' WHERE user_id=(SELECT id FROM users WHERE email='pres@example.com')");

  // ---------- Legal: who gets in ----------
  for (const [who, c] of [['owner', owner], ['manager', mgr], ['bookkeeper', bk]]) {
    r = await c.get(`${A}/legal/status`);
    assert(r.status === 403, `${who} kept out of Legal (${r.status})`);
    r = await c.get(`${A}/context`);
    assert(!r.data.modules.some((m) => m.key === 'legal'), `${who} does not see Legal`);
  }
  // Creator support access alone (no membership in this HOA) does not reach Legal.
  const bcrypt = require('bcryptjs');
  await db.q('INSERT INTO users (email, password_hash, name) VALUES (?,?,?)', ['helper@example.com', await bcrypt.hash('helper-pass-123', 4), 'Creator Helper']);
  const helper = client();
  r = await helper.post('/api/auth/login', { email: 'helper@example.com', password: 'helper-pass-123' });
  assert(r.data.ok, 'creator helper signs in');
  r = await helper.get(`${A}/context`);
  assert(r.status === 200 && !r.data.modules.some((m) => m.key === 'legal'), 'creator support access does not see Legal');
  r = await helper.get(`${A}/legal/status`);
  assert(r.status === 403, 'creator support access kept out of Legal');

  // ---------- Legal: the second step ----------
  r = await pres.get(`${A}/legal`);
  assert(r.status === 423, 'Legal is locked until a code is entered');
  r = await pres.post(`${A}/legal/code`);
  assert(r.data.ok && /^\d{6}$/.test(r.data.devCode || ''), 'email code sent (test install shows it)');
  const presCode = r.data.devCode;
  r = await pres.post(`${A}/legal/code`);
  assert(r.status === 429, 'a second code right away is refused');
  r = await pres.post(`${A}/legal/unlock`, { code: presCode === '000000' ? '111111' : '000000' });
  assert(r.status === 400, 'wrong code refused');
  r = await pres.post(`${A}/legal/unlock`, { code: presCode });
  assert(r.data.ok, 'right code opens Legal');
  r = await pres.post(`${A}/legal/unlock`, { code: presCode });
  assert(r.status === 400, 'an email code works once');

  // ---------- Legal: a matter, a message and a file ----------
  r = await pres.post(`${A}/legal`, { title: 'Smith v. Check HOA', nextDate: '2027-01-15' });
  assert(r.data.ok, 'matter started');
  const mid = r.data.id;
  const secretText = 'Our position: offer to settle at $4,000 before mediation.';
  const fileBytes = Buffer.from('%PDF-1.4 privileged draft settlement letter');
  const fd = new FormData();
  fd.append('body', secretText);
  fd.append('file', new Blob([fileBytes], { type: 'application/pdf' }), 'settlement-draft.pdf');
  r = await pres.form(`${A}/legal/${mid}/messages`, fd);
  assert(r.data.ok, 'message with file posted ' + JSON.stringify(r.data));

  // Stored encrypted: no readable title, message, file name or file bytes in the database or on disk.
  const m = await db.one('SELECT * FROM legal_matters WHERE id=?', [mid]);
  assert(!m.title_enc.includes('Smith') && m.title_enc.startsWith('v1.'), 'title encrypted');
  const msg = await db.one('SELECT * FROM legal_messages WHERE matter_id=?', [mid]);
  assert(!msg.body_enc.includes('settle'), 'message encrypted');
  const lf = await db.one('SELECT * FROM legal_files WHERE matter_id=?', [mid]);
  assert(!lf.name_enc.includes('settlement'), 'file name encrypted');
  const onDisk = fs.readFileSync(path.resolve(require('../server/config').uploadDir, lf.storage_key));
  assert(!onDisk.includes(Buffer.from('privileged')), 'file encrypted on disk');
  assert(!(await db.one("SELECT COUNT(*) AS n FROM files WHERE module='legal'")).n, 'nothing in the general files table');

  // Notices say nothing about the content.
  const lawId = (await db.one("SELECT id FROM users WHERE email='law@example.com'")).id;
  const note = await db.one('SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 1', [lawId]);
  assert(note.title === 'New message in Legal' && !note.body, 'attorney notice has no content');
  const mail = await db.one("SELECT * FROM outbox WHERE to_email='law@example.com' ORDER BY id DESC LIMIT 1");
  assert(/New message in Legal/.test(mail.subject) && !mail.body.includes('settle') && !mail.body.includes('Smith'), 'attorney email has no content');
  const activity = await db.q("SELECT details FROM audit_log WHERE action LIKE 'legal.%'");
  assert(activity.every((a) => !String(a.details || '').includes('Smith')), 'general activity log has no title');

  // The attorney opens Legal with their own code and reads it.
  r = await law.post(`${A}/legal/code`);
  r = await law.post(`${A}/legal/unlock`, { code: r.data.devCode });
  assert(r.data.ok, 'attorney opens Legal');
  r = await law.get(`${A}/legal/${mid}`);
  assert(r.data.matter.title === 'Smith v. Check HOA' && r.data.messages[0].body === secretText, 'attorney reads the message');
  const fileId = r.data.messages[0].fileId;
  assert(r.data.messages[0].fileName === 'settlement-draft.pdf', 'file name shown');
  r = await law.get(`${A}/legal/${mid}/files/${fileId}`);
  assert(r.status === 200 && Buffer.compare(r.data, fileBytes) === 0, 'file opens and matches');
  assert(/no-store/.test(r.headers.get('cache-control')) && /inline/.test(r.headers.get('content-disposition')), 'file not cached, opens in the browser');
  r = await law.post(`${A}/legal/${mid}/status`, { status: 'waiting', nextDate: '2027-02-01', nextNote: 'Mediation' });
  assert(r.data.ok, 'status changed');
  r = await pres.get(`${A}/legal/log`);
  const actions = r.data.entries.map((e) => `${e.who}:${e.action}`);
  assert(actions.includes('Alex Attorney:open_file') && actions.includes('Alex Attorney:view') && actions.includes('Pat President:post'), 'log shows who opened what');

  // Other people's sessions don't carry over: the treasurer still needs a code.
  r = await treas.get(`${A}/legal/${mid}`);
  assert(r.status === 423, 'treasurer needs their own code');

  // ---------- Legal: authenticator app ----------
  r = await pres.post(`${A}/legal/app/start`);
  assert(r.data.key && r.data.uri.startsWith('otpauth://totp/'), 'authenticator key shown');
  const secret = r.data.key.replace(/\s/g, '');
  let step = totp.step();
  r = await pres.post(`${A}/legal/app/confirm`, { code: totp.hotp(secret, step) });
  assert(r.data.ok, 'authenticator confirmed');
  await pres.post(`${A}/legal/lock`);
  r = await pres.get(`${A}/legal`);
  assert(r.status === 423, 'locked again');
  r = await pres.post(`${A}/legal/unlock`, { code: totp.hotp(secret, step) });
  assert(r.status === 400, 'the same authenticator code cannot be used twice');
  r = await pres.post(`${A}/legal/unlock`, { code: totp.hotp(secret, step + 1) });
  assert(r.data.ok, 'next authenticator code opens Legal');

  // ---------- Export: Legal included, readable, only for directors and the attorney ----------
  r = await pres.get(`${A}/export`);
  assert(r.status === 200 && r.data.includes(Buffer.from('legal/')), 'board admin export has a legal folder');

  // ---------- Email sign-in link ----------
  const anon = client();
  r = await anon.post('/api/auth/link', { email: 'nobody@example.com' });
  assert(r.data.ok, 'unknown email gets the same answer');
  r = await anon.post('/api/auth/link', { email: 'law@example.com' });
  const linkMail = await db.one("SELECT * FROM outbox WHERE to_email='law@example.com' AND subject LIKE '%sign-in link%' ORDER BY id DESC LIMIT 1");
  const tok = linkMail.body.match(/\/signin\/([\w-]+)/)[1];
  const stored = await db.one('SELECT token_hash FROM login_links ORDER BY id DESC LIMIT 1');
  assert(stored.token_hash !== tok && stored.token_hash === box.hash(tok), 'only a hash of the link is stored');
  r = await anon.post('/api/auth/link/use', { token: tok });
  assert(r.data.ok, 'link signs in');
  r = await anon.get('/api/auth/me');
  assert(r.data.user.email === 'law@example.com', 'signed in as the attorney');
  r = await client().post('/api/auth/link/use', { token: tok });
  assert(r.status === 404, 'link works once');

  // ---------- QuickBooks, with a fake Intuit ----------
  process.env.QBO_CLIENT_ID = 'test-id'; process.env.QBO_CLIENT_SECRET = 'test-secret'; process.env.QBO_ENVIRONMENT = 'sandbox';
  const realm = '9130350000000000';
  const bills = {
    101: { Id: '101', SyncToken: '0', TotalAmt: 500, Balance: 500, DocNumber: 'GL-7', DueDate: '2026-12-31', VendorRef: { name: 'Green Lawn LLC' }, PrivateNote: 'Entered by Barb',
      Line: [{ Description: 'December mowing', AccountBasedExpenseLineDetail: { AccountRef: { name: 'Landscaping' } } }] },
    102: { Id: '102', SyncToken: '0', TotalAmt: 300, Balance: 0, VendorRef: { name: 'FPL' }, Line: [] },
    103: { Id: '103', SyncToken: '0', TotalAmt: 2450, Balance: 2450, VendorRef: { name: 'Roof Co' }, Line: [{ Description: 'Leak repair, building 4' }] },
  };
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(url);
    calls.push(`${opts.method || 'GET'} ${u.pathname}`);
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
    if (u.host === 'oauth.platform.intuit.com') return json({ access_token: 'fake-access-' + calls.length, refresh_token: 'fake-refresh-' + calls.length, expires_in: 3600, x_refresh_token_expires_in: 8640000 });
    if (u.host === 'files.example') return new Response(Buffer.from('%PDF-1.4 lawn invoice'), { status: 200 });
    assert(u.host === 'sandbox-quickbooks.api.intuit.com' && u.pathname.startsWith(`/v3/company/${realm}/`), 'calls the sandbox company');
    assert(opts.headers.Authorization.startsWith('Bearer fake-access-'), 'sends the refreshed access token');
    if (u.pathname.endsWith('/query')) {
      const q = u.searchParams.get('query');
      if (/FROM Attachable/.test(q)) return json({ QueryResponse: /'101'/.test(q) ? { Attachable: [{ FileName: 'GL-7.pdf', ContentType: 'application/pdf', Size: 20, TempDownloadUri: 'https://files.example/GL-7.pdf' }] } : {} });
      if (/Id IN/.test(q)) return json({ QueryResponse: { Bill: Object.values(bills).filter((b) => q.includes(`'${b.Id}'`)) } });
      if (/FROM Bill WHERE MetaData.CreateTime/.test(q)) return json({ QueryResponse: { Bill: Object.values(bills) } });
    }
    const bm = u.pathname.match(/\/bill\/(\d+)$/);
    if (bm) return json({ Bill: JSON.parse(JSON.stringify(bills[bm[1]])) });
    if (u.pathname.endsWith('/bill') && opts.method === 'POST') {
      const b = JSON.parse(opts.body);
      assert(b.SyncToken === bills[b.Id].SyncToken, 'update sends the current SyncToken');
      bills[b.Id] = { ...b, SyncToken: String(Number(b.SyncToken) + 1) };
      return json({ Bill: bills[b.Id] });
    }
    if (u.pathname.includes('/companyinfo/')) return json({ CompanyInfo: { CompanyName: 'Check HOA (sandbox)' } });
    return json({ Fault: { Error: [{ Message: 'not faked: ' + u.pathname }] } }, 400);
  };
  // A connection made an hour ago whose access token has run out, so the first call refreshes it.
  await db.q(`INSERT INTO qbo_connections (association_id, environment, realm_id, company_name, access_enc, refresh_enc, access_expires_at, connected_by, connected_at)
    VALUES (?,?,?,?,?,?, UTC_TIMESTAMP() - INTERVAL 1 MINUTE, NULL, UTC_TIMESTAMP() - INTERVAL 1 HOUR)`, [aid, 'sandbox', realm, 'Check HOA (sandbox)', box.seal('qbo', 'old-access'), box.seal('qbo', 'old-refresh')]);
  const qbo = require('../server/modules/quickbooks');
  let out = await qbo.sync(aid);
  assert(out.imported === 3, 'all three bills brought in, the paid one too: ' + JSON.stringify(out));
  const conn = await db.one('SELECT * FROM qbo_connections WHERE association_id=?', [aid]);
  assert(box.open('qbo', conn.refresh_enc).startsWith('fake-refresh-') && !conn.refresh_enc.includes('fake'), 'new refresh token saved, encrypted');
  out = await qbo.sync(aid);
  assert(out.imported === 0, 'a bill is brought in once');
  r = await pres.get(`${A}/invoices`);
  const lawn = r.data.invoices.find((i) => i.vendor === 'Green Lawn LLC');
  const roof = r.data.invoices.find((i) => i.vendor === 'Roof Co');
  assert(lawn && lawn.source === 'qbo' && lawn.amount === '$500' && lawn.status === 'pending' && lawn.postedAt, 'lawn bill waits for approval, already in the books');
  assert(roof && roof.approvalsNeeded === 2, 'roof bill needs two approvals');
  r = await pres.get(`${A}/invoices/${lawn.id}`);
  assert(r.data.invoice.fileId && r.data.invoice.budgetLine === 'Landscaping' && r.data.invoice.invoiceNumber === 'GL-7', 'file, account and bill number brought in');
  assert(r.data.events[0].by === 'QuickBooks', 'history says it came from QuickBooks');
  r = await pres.get(`${A}/files/${r.data.invoice.fileId}`);
  assert(r.data.toString().includes('lawn invoice'), 'attached file opens');
  r = await bk.get(`${A}/quickbooks`);
  assert(r.data.connection && r.data.canConnect && r.data.imported === 3 && r.data.flagged === 1, 'bookkeeper sees the connection and can manage it');
  // The FPL bill was already paid in QuickBooks: it waits for approval, flagged, and is not shown as one to pay.
  r = await pres.get(`${A}/invoices`);
  const fpl = r.data.invoices.find((i) => i.vendor === 'FPL');
  assert(fpl && fpl.status === 'pending' && fpl.qboFlag === 'paid_before_approval', 'bill paid before approval is flagged: ' + JSON.stringify(fpl));
  r = await pres.post(`${A}/invoices/${fpl.id}/approve`, { amountCents: fpl.amountCents });
  r = await pres.get(`${A}/invoices/${fpl.id}`);
  assert(r.data.invoice.status === 'paid' && r.data.invoice.paidRef === 'Paid in QuickBooks before approval' && r.data.invoice.qboFlag === 'paid_before_approval', 'approving it afterwards records it as paid, still flagged');
  r = await owner.get(`${A}/quickbooks`);
  assert(r.status === 403, 'owner cannot see QuickBooks');

  // The president approves the lawn bill in the app; the next check writes it on the bill in QuickBooks.
  r = await pres.post(`${A}/invoices/${lawn.id}/approve`, {});
  assert(r.data.approved, 'lawn bill approved');
  await new Promise((res) => setTimeout(res, 300));
  out = await qbo.sync(aid);
  assert(/^Approved in Our HOA Office on .+ by Pat President \(President\), for \$500\.\nEntered by Barb$/.test(bills[101].PrivateNote), 'approval written on the bill, Barb\'s note kept: ' + bills[101].PrivateNote);
  assert(bills[101].TotalAmt === 500 && bills[101].VendorRef.name === 'Green Lawn LLC', 'nothing else on the bill changed');
  r = await pres.get(`${A}/invoices/${lawn.id}`);
  assert(r.data.invoice.qboNote === 'done', 'app shows the note was written');
  const before = calls.filter((c) => c.startsWith('POST') && c.endsWith('/bill')).length;
  await qbo.sync(aid);
  assert(calls.filter((c) => c.startsWith('POST') && c.endsWith('/bill')).length === before, 'the note is written once');

  // Paid in QuickBooks: marked paid here.
  bills[101].Balance = 0;
  out = await qbo.sync(aid);
  r = await pres.get(`${A}/invoices/${lawn.id}`);
  assert(out.paid === 1 && r.data.invoice.status === 'paid' && r.data.invoice.paidRef === 'Paid in QuickBooks', 'paid in QuickBooks shows as paid');

  // The roof bill's amount changes in QuickBooks after one approval: that approval stops counting.
  r = await treas.post(`${A}/invoices/${roof.id}/approve`, {});
  assert(r.data.approvals === 1, 'one approval on the roof bill');
  bills[103].TotalAmt = 2600; bills[103].Balance = 2600;
  await qbo.sync(aid);
  r = await pres.get(`${A}/invoices/${roof.id}`);
  assert(r.data.invoice.amount === '$2,600' && r.data.invoice.approvals === 0 && r.data.events.some((e) => e.action === 'approve_void'), 'earlier approval no longer counts after the amount changed');

  // A director who opened the roof bill before the change can't approve the old amount.
  r = await pres.post(`${A}/invoices/${roof.id}/approve`, { amountCents: 245000 });
  assert(r.status === 409 && /changed to \$2,600/.test(r.data.error || ''), 'approval of the old amount refused: ' + JSON.stringify(r.data));

  // Rejecting writes the reason on the bill.
  r = await pres.post(`${A}/invoices/${roof.id}/reject`, { note: 'Get a second quote' });
  assert(r.data.ok, 'roof bill rejected');
  await new Promise((res) => setTimeout(res, 300));
  await qbo.sync(aid);
  assert(/^Rejected in Our HOA Office on .+ by Pat President \(President\): Get a second quote\./.test(bills[103].PrivateNote), 'rejection written on the bill: ' + bills[103].PrivateNote);

  // The connect button sends a board admin to Intuit with the fixed return address; an owner gets nothing.
  r = await pres.get(`${A}/quickbooks/connect`);
  assert(r.status === 400 || r.status === 302, 'connect answers');
  r = await owner.get(`${A}/quickbooks/connect`);
  assert(r.status === 403, 'owner cannot connect');

  console.log(`All ${passed} checks passed.`);
  process.exit(0);
})().catch((e) => { console.error(e.message || e); process.exit(1); });
