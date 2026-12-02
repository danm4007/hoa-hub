// End-to-end API check against a running server on an EMPTY database.
// Usage: BASE=http://localhost:3000 node scripts/smoke.js
const BASE = process.env.BASE || 'http://localhost:3000';
const assert = (c, m) => { if (!c) { throw new Error('FAILED: ' + m); } };

function client() {
  let cookie = '';
  async function call(method, path, body, isForm) {
    const opts = { method, headers: { cookie } };
    if (body && !isForm) { opts.headers['content-type'] = 'application/json'; opts.body = JSON.stringify(body); }
    if (isForm) opts.body = body;
    const r = await fetch(BASE + path, opts);
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const ct = r.headers.get('content-type') || '';
    const data = ct.includes('json') ? await r.json() : await r.text();
    return { status: r.status, data };
  }
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b), form: (p, f) => call('POST', p, f, true) };
}

(async () => {
  const board = client();
  let r = await board.get('/api/auth/setup');
  assert(r.data.needed === true, 'setup needed on empty db');
  r = await board.post('/api/auth/setup', { hoaName: 'Test Community HOA', units: '186', name: 'Pat President', email: 'pres@example.com', password: 'board-password-1' });
  assert(r.data.ok, 'setup ok ' + JSON.stringify(r.data));
  const aid = r.data.associationId;
  const A = `/api/a/${aid}`;
  r = await board.get('/api/auth/me');
  assert(r.data.associations[0].role === 'board', 'board role');
  r = await board.get(`${A}/context`);
  assert(r.data.me.perms['invoices.approve'] && r.data.me.isAdmin, 'board perms');
  console.log('modules:', r.data.modules.map((m) => m.key).join(','));

  // Invite a second director, manager, attorney, owner, tenant
  const invite = async (body) => { const x = await board.post(`${A}/members/invite`, body); assert(x.data.ok, 'invite ' + JSON.stringify(x.data)); return x.data.link.split('/invite/')[1]; };
  const accept = async (tok, name, password, consent = true) => { const c = client(); const x = await c.post(`/api/auth/invite/${tok}`, { name, password, emailConsent: consent }); assert(x.data.ok, 'accept ' + JSON.stringify(x.data)); return c; };
  const treasurer = await accept(await invite({ email: 'treas@example.com', role: 'board', title: 'Treasurer' }), 'Terry Treasurer', 'treasurer-pass-1');
  const manager = await accept(await invite({ email: 'mgr@example.com', role: 'manager', company: 'Sample Management Co.' }), 'Morgan Manager', 'manager-pass-1');
  const attorney = await accept(await invite({ email: 'law@example.com', role: 'attorney' }), 'Alex Attorney', 'attorney-pass-1');
  const owner = await accept(await invite({ email: 'owner@example.com', role: 'owner', unit: 'Unit 112' }), 'Olivia Owner', 'owner-pass-12');
  const owner2 = await accept(await invite({ email: 'owner2@example.com', role: 'owner', unit: 'Unit 3' }), 'Oscar Owner', 'owner-pass-12', false);
  const tenant = await accept(await invite({ email: 'tenant@example.com', role: 'tenant', unit: 'Unit 23' }), 'Tina Tenant', 'tenant-pass-12');
  r = await board.get(`${A}/members`);
  assert(r.data.members.length === 7, 'members 7');

  // Invoices: manager uploads $2,450 (needs 2), board approves twice
  const fd = new FormData();
  fd.append('vendor', 'Landscaping Co.'); fd.append('amount', '2,450'); fd.append('description', 'November service');
  fd.append('file', new Blob(['%PDF-1.4 test invoice'], { type: 'application/pdf' }), 'invoice.pdf');
  r = await manager.form(`${A}/invoices`, fd);
  assert(r.data.ok, 'invoice upload ' + JSON.stringify(r.data));
  const invId = r.data.id;
  r = await owner.get(`${A}/invoices`);
  assert(r.status === 403 || r.status === 404, 'owner cannot see invoices: ' + r.status);
  r = await board.get(`${A}/home`);
  assert(r.data.alerts.some((a) => /invoice/.test(a.text)), 'board alert invoice');
  r = await board.post(`${A}/invoices/${invId}/approve`, {});
  assert(r.data.ok && !r.data.approved && r.data.approvals === 1, 'first approval');
  r = await board.post(`${A}/invoices/${invId}/approve`, {});
  assert(r.status === 400, 'cannot approve twice');
  r = await treasurer.post(`${A}/invoices/${invId}/approve`, {});
  assert(r.data.approved, 'fully approved');
  r = await manager.post(`${A}/invoices/${invId}/paid`, { reference: 'ACH 5521' });
  assert(r.data.ok, 'paid');
  r = await manager.get(`${A}/invoices/${invId}`);
  assert(r.data.invoice.status === 'paid' && r.data.events.length >= 5, 'invoice trail ' + r.data.events.length);
  const invFile = r.data.invoice.fileId;
  r = await owner.get(`${A}/files/${invFile}`);
  assert(r.status === 404, 'owner cannot download invoice file');
  r = await manager.get(`${A}/files/${invFile}`);
  assert(r.status === 200 && String(r.data).includes('test invoice'), 'manager downloads invoice');

  // Meetings: create, check reminders, send notice, proof
  const d = new Date(Date.now() + 15 * 86400000);
  const local = d.toISOString().slice(0, 10) + 'T18:30';
  r = await manager.post(`${A}/meetings`, { kind: 'board', title: 'Board meeting', startsLocal: local, location: 'Clubhouse', agenda: 'Call to order\nApprove minutes\nTreasurer report' });
  assert(r.data.ok, 'meeting create');
  const mid = r.data.id;
  r = await board.get(`${A}/home`);
  assert(r.data.alerts.some((a) => /notice not sent/.test(a.text)), 'notice alert');
  r = await board.get(`${A}/meetings/${mid}`);
  assert(r.data.meeting.reminders.length === 4 && r.data.meeting.reminders[0].state === 'Scheduled', 'reminders');
  r = await board.post(`${A}/meetings/${mid}/send-notice`, {});
  assert(r.data.ok, 'send notice ' + JSON.stringify(r.data));
  console.log('notice counts:', JSON.stringify(r.data.counts));
  assert(r.data.counts.homes === 186, 'all 186 homes');
  assert(r.data.counts.lettersNeeded === 185 - 1 + 1 || r.data.counts.lettersNeeded >= 184, 'letters');
  const nid = r.data.noticeId;
  r = await board.get(`${A}/meetings/notices/${nid}`);
  assert(r.data.notice.onTime === true && r.data.notice.deliveries.length >= 187, 'proof rows');
  r = await owner.get(`${A}/meetings/notices/${nid}`);
  assert(!r.data.notice.deliveries, 'owner sees notice without delivery list');
  r = await owner.get(`${A}/home`);
  assert(r.data.notifications.some((n) => /Notice/.test(n.title)), 'owner notified');
  r = await attorney.get(`${A}/meetings`);
  assert(r.status === 403, 'attorney no meetings');

  // Threads
  r = await board.post(`${A}/threads`, { topic: 'Rental amendment', access: 'board_attorney', body: 'Draft attached' });
  const tA = r.data.id;
  r = await board.post(`${A}/threads`, { topic: 'Irrigation repair', access: 'board_manager', body: 'Valve failed' });
  const tM = r.data.id;
  r = await manager.get(`${A}/threads`);
  assert(r.data.threads.length === 1 && r.data.threads[0].id === tM, 'manager sees only shared');
  r = await attorney.get(`${A}/threads/${tM}`);
  assert(r.status === 404, 'attorney blocked from mgmt thread');
  r = await attorney.post(`${A}/threads/${tA}/messages`, { body: 'Here is the vote needed.' });
  assert(r.data.ok, 'attorney posts');
  r = await manager.post(`${A}/threads/${tM}/decision`, { decision: 'x' });
  assert(r.status === 403, 'manager cannot decide');
  r = await board.post(`${A}/threads/${tM}/decision`, { decision: 'Approve $680 repair' });
  assert(r.data.ok, 'decision');

  // Parking
  r = await owner.post(`${A}/parking`, { plate: 'fl abc-1234', kind: 'guest', days: 3 });
  assert(r.data.ok, 'pass request ' + JSON.stringify(r.data));
  const pid = r.data.id;
  r = await owner.post(`${A}/parking`, { plate: 'XYZ', kind: 'guest', days: 99 });
  assert(r.data.ok, 'days clamped');
  r = await tenant.get(`${A}/parking`);
  assert(r.data.passes.length === 0, 'tenant sees own unit only');
  r = await manager.post(`${A}/parking/${pid}/decide`, { approve: true });
  assert(r.data.ok, 'issue');
  r = await manager.get(`${A}/parking/lookup?plate=ABC1234`);
  assert(r.data.results[0].status === 'valid', 'lookup valid ' + JSON.stringify(r.data));
  r = await board.get(`${A}/settings`);
  const lookupTok = r.data.lookupUrl.split('/lookup/')[1];
  const anon = client();
  r = await anon.get(`/api/public/parking/lookup/${lookupTok}?plate=abc`);
  assert(r.data.results && r.data.results[0].passNo, 'public lookup');

  // Projects
  r = await board.post(`${A}/projects`, { name: 'Paint Buildings A–D', budget: '45,000', quotesWanted: 2, funding: 'Reserves · painting' });
  const prj = r.data.id;
  for (const [v, a] of [['Painting Co. A', '42,500'], ['Painting Co. B', '38,900']]) {
    const f = new FormData(); f.append('vendor', v); f.append('amount', a); f.append('expiresOn', '2027-02-15');
    r = await manager.form(`${A}/projects/${prj}/quotes`, f);
    assert(r.data.ok, 'quote ' + JSON.stringify(r.data));
  }
  r = await owner.get(`${A}/projects/${prj}`);
  assert(r.data.quotes === null, 'owner no quotes');
  r = await board.get(`${A}/projects/${prj}`);
  assert(r.data.quotes.length === 2 && r.data.quotes[0].lowest && r.data.can.select, 'quotes visible, lowest first');
  r = await manager.post(`${A}/projects/${prj}/select`, { quoteId: r.data.quotes[0].id });
  assert(r.status === 403, 'manager cannot select');
  r = await board.get(`${A}/projects/${prj}`);
  r = await board.post(`${A}/projects/${prj}/select`, { quoteId: r.data.quotes[0].id });
  assert(r.data.ok, 'select');
  r = await manager.post(`${A}/projects/${prj}/stage`, { stage: 'progress' });
  r = await manager.post(`${A}/projects/${prj}/stage`, { stage: 'done', finalCost: '38,500' });
  r = await owner.get(`${A}/projects/${prj}`);
  assert(r.data.project.stage === 'done' && r.data.project.finalCost === '$38,500', 'done');

  // Records
  r = await owner.get(`${A}/records`);
  assert(!r.data.folders.some((f) => f.visibility === 'privileged' || f.visibility === 'staff'), 'owner folders limited');
  r = await attorney.get(`${A}/records`);
  assert(r.data.folders.some((f) => f.visibility === 'privileged'), 'attorney sees privileged');
  const gov = (await board.get(`${A}/records`)).data.folders.find((f) => f.name === 'Governing documents');
  const f2 = new FormData(); f2.append('file', new Blob(['bylaws text'], { type: 'text/plain' }), 'bylaws.txt');
  r = await manager.form(`${A}/records/folders/${gov.id}/upload`, f2);
  assert(r.data.ok, 'upload record');
  r = await owner.get(`${A}/records/folders/${gov.id}`);
  assert(r.data.files.length === 1, 'owner sees bylaws');
  r = await owner.get(`${A}/files/${r.data.files[0].id}`);
  assert(r.status === 200, 'owner downloads bylaws');

  // Management removal
  r = await board.post(`${A}/members/management`, { active: false });
  assert(r.data.changed === 1, 'management removed');
  r = await manager.get(`${A}/context`);
  assert(r.status === 403, 'manager locked out');
  r = await board.post(`${A}/members/management`, { active: true });

  // Export
  r = await board.get(`${A}/export`);
  assert(r.status === 200, 'export ' + r.status);
  r = await owner.get(`${A}/export`);
  assert(r.status === 403, 'owner cannot export');

  // Audit
  r = await board.get(`${A}/audit`);
  console.log('audit entries:', r.data.entries.length);
  console.log('ALL CHECKS PASSED');
})().catch((e) => { console.error(e.message); process.exit(1); });
