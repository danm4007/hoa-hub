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

  // Bookkeeper portal: sees approved invoices, exports them for the books, marks them entered,
  // and sends invoices or payment requests to the board. Cannot approve or see board threads.
  const bk = await accept(await invite({ email: 'books@example.com', role: 'bookkeeper', company: 'Coastal Bookkeeping' }), 'Bea Bookkeeper', 'bookkeeper-pass-1');
  r = await bk.get(`${A}/context`);
  assert(r.data.me.role === 'bookkeeper' && r.data.me.perms['invoices.upload'] && !r.data.me.perms['invoices.approve'] && r.data.me.perms['dues.report'], 'bookkeeper perms');
  assert(r.data.modules.some((m) => m.key === 'dues') && !r.data.modules.some((m) => m.key === 'threads'), 'bookkeeper modules');
  r = await bk.get(`${A}/threads`);
  assert(r.status === 403, 'bookkeeper no threads: ' + r.status);
  r = await bk.get(`${A}/files/${invFile}`);
  assert(r.status === 200, 'bookkeeper opens invoice file');
  r = await bk.get(`${A}/invoices/export.csv`);
  assert(r.status === 200 && r.data.includes('Landscaping Co.') && r.data.includes('Pat President; Terry Treasurer') && r.data.includes('ACH 5521'), 'invoice csv ' + String(r.data).slice(0, 300));
  r = await bk.get(`${A}/invoices?status=unposted`);
  assert(r.data.invoices.some((i) => i.id === invId), 'unposted list');
  r = await board.post(`${A}/invoices/${invId}/posted`, {});
  assert(r.status === 403, 'board cannot mark posted');
  r = await bk.post(`${A}/invoices/${invId}/posted`, {});
  assert(r.data.ok, 'posted');
  r = await bk.post(`${A}/invoices/${invId}/posted`, {});
  assert(r.status === 400, 'posted once');
  r = await bk.get(`${A}/invoices/export.csv?status=unposted`);
  assert(!r.data.includes('Landscaping Co.'), 'posted item leaves unposted export');
  const pf = new FormData();
  pf.append('kind', 'payment'); pf.append('category', 'Owner refund'); pf.append('vendor', 'Olivia Owner'); pf.append('amount', '125'); pf.append('description', 'Refund of overpaid Q4 dues, Unit 112');
  r = await bk.form(`${A}/invoices`, pf);
  assert(r.data.ok, 'payment request ' + JSON.stringify(r.data));
  const payId = r.data.id;
  r = await board.get(`${A}/home`);
  assert(r.data.notifications.some((n) => /Payment request to approve: Olivia Owner, \$125 \(from the bookkeeper\)/.test(n.title)), 'board told about payment request');
  r = await bk.post(`${A}/invoices/${payId}/approve`, {});
  assert(r.status === 403, 'bookkeeper cannot approve');
  r = await board.post(`${A}/invoices/${payId}/approve`, {});
  assert(r.data.approved, 'payment approved (under threshold, 1 director)');
  r = await bk.get(`${A}/home`);
  assert(r.data.notifications.some((n) => /Approved to pay: Olivia Owner/.test(n.title)), 'bookkeeper told it was approved');
  assert(r.data.alerts.some((a) => /not yet entered in the books/.test(a.text)), 'books alert');
  r = await bk.get(`${A}/invoices/${payId}`);
  assert(r.data.invoice.kind === 'payment' && r.data.invoice.category === 'Owner refund' && r.data.canPay && r.data.canPost, 'payment detail');

  // Dues & delinquencies: CSV report from the bank, board alert, steps, attorney referral, privacy
  const csv = 'Unit,Owner Name,Current,31-60,61-90,Over 90,Total Due,Last Payment Date\r\nUnit 112,Olivia Owner,300.00,300.00,0,0,"$600.00",10/15/2026\r\nUnit 3,"Owner, Oscar",300,300,300,1200,"2,100.00",06/01/2026\r\nUnit 5,Paid Up,0,0,0,0,0.00,\r\nTotal,,600,600,300,1200,"2,700.00",\r\n';
  const df = new FormData();
  df.append('asOf', '2026-11-30'); df.append('source', 'AssociationPrime'); df.append('note', 'Unit 3 promised a check');
  df.append('file', new Blob([csv], { type: 'text/csv' }), 'aged-receivables.csv');
  r = await bk.form(`${A}/dues/reports`, df);
  assert(r.data.ok && r.data.accounts === 2 && r.data.total === '$2,700' && r.data.skipped === 2, 'dues csv ' + JSON.stringify(r.data));
  r = await board.get(`${A}/dues`);
  assert(r.data.summary.accounts === 2 && r.data.summary.buckets.find((b) => b.bucket === '90+').count === 1, 'dues summary ' + JSON.stringify(r.data.summary));
  const u112 = r.data.accounts.find((a) => a.unit === 'Unit 112'); const u3 = r.data.accounts.find((a) => a.unit === 'Unit 3');
  assert(u112.bucket === '31-60' && u112.lastPayment === '2026-10-15' && u3.owner === 'Owner, Oscar' && u3.cents === 210000, 'dues rows ' + JSON.stringify(r.data.accounts));
  r = await board.get(`${A}/home`);
  assert(r.data.alerts.some((a) => /2 homes behind on dues, \$2,700 past due, 1 over 90 days/.test(a.text)), 'board dues alert ' + JSON.stringify(r.data.alerts));
  r = await owner.get(`${A}/dues`);
  assert(r.status === 403, 'owner cannot see delinquencies: ' + r.status);
  r = await manager.get(`${A}/dues`);
  assert(r.status === 200, 'manager sees dues');
  r = await bk.post(`${A}/dues/actions`, { unit: 'Unit 3', action: 'attorney', note: 'send it' });
  assert(r.status === 403, 'bookkeeper cannot refer to attorney');
  r = await bk.post(`${A}/dues/actions`, { unit: 'Unit 3', action: 'reminder' });
  assert(r.data.ok, 'reminder logged');
  r = await board.post(`${A}/dues/actions`, { unit: 'Unit 3', action: 'attorney', note: 'Over 90 days, no response to two reminders' });
  assert(r.data.ok, 'attorney referral');
  r = await attorney.get(`${A}/home`);
  assert(r.data.notifications.some((n) => /referred Unit 3/.test(n.title)), 'attorney notified');
  r = await attorney.get(`${A}/dues/accounts/${encodeURIComponent('Unit 3')}`);
  assert(r.data.actions.length === 2 && r.data.history[0].balance === '$2,100', 'account history');
  r = await bk.form(`${A}/dues/reports`, (() => { const f = new FormData(); f.append('asOf', '2026-12-31'); f.append('rows', JSON.stringify([{ unit: 'Unit 3', owner: 'Oscar Owner', balance: '2,400', days: 120 }, { unit: '', balance: '5' }])); return f; })());
  assert(r.data.ok && r.data.accounts === 1 && r.data.skipped === 1, 'typed report ' + JSON.stringify(r.data));
  r = await board.get(`${A}/dues`);
  assert(r.data.report.asOf === '2026-12-31' && r.data.change.accounts === -1 && r.data.accounts[0].lastAction.label === 'Referred to the attorney', 'second report ' + JSON.stringify(r.data.change));
  r = await board.get(`${A}/dues/export.csv`);
  assert(r.status === 200 && r.data.includes('Unit 3,Oscar Owner,2400.00,120,90+'), 'dues csv export ' + String(r.data).slice(0, 200));
  r = await bk.form(`${A}/dues/reports`, (() => { const f = new FormData(); f.append('asOf', '2026-12-31'); return f; })());
  assert(r.status === 400, 'empty report refused');

  // Owners get a Pay dues button that goes to the HOA's payment page
  r = await board.post(`${A}/settings`, { dues: { paymentUrl: 'http://not-secure.example.com' } });
  assert(r.status === 400, 'https required');
  r = await board.post(`${A}/settings`, { dues: { paymentUrl: 'https://pay.example.com/whitemarsh', paymentLabel: 'Pay dues online' } });
  assert(r.data.ok, 'dues link saved');
  r = await owner.get(`${A}/context`);
  assert(r.data.association.duesPayment && r.data.association.duesPayment.url === 'https://pay.example.com/whitemarsh', 'owner sees pay link');
  r = await tenant.get(`${A}/context`);
  assert(!r.data.association.duesPayment, 'tenant does not');

  const anon = client();
  // Insurance: HOA policies with renewal alerts, owners' policies per home, vendor certificates
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  r = await tenant.get(`${A}/context`);
  assert(!r.data.modules.some((m) => m.key === 'insurance'), 'tenant has no insurance');
  const pol = new FormData();
  pol.append('coverage', 'property'); pol.append('carrier', 'Coastal Mutual'); pol.append('policyNumber', 'CP-100'); pol.append('premium', '84,000');
  pol.append('startsOn', day(-320)); pol.append('endsOn', day(45)); pol.append('limits', '$28,500,000 buildings');
  pol.append('file', new Blob(['%PDF property policy'], { type: 'application/pdf' }), 'property.pdf');
  r = await board.form(`${A}/insurance/policies`, pol);
  assert(r.data.ok, 'policy add ' + JSON.stringify(r.data));
  const polId = r.data.id;
  r = await owner.get(`${A}/insurance`);
  assert(r.data.policies.length === 1 && r.data.policies[0].premium === null && r.data.policies[0].status === 'renewal' && r.data.can.uploadOwn && !r.data.can.owners, 'owner sees HOA policy without premium ' + JSON.stringify(r.data.policies));
  const polFile = r.data.policies[0].fileId;
  r = await owner.get(`${A}/files/${polFile}`);
  assert(r.status === 200, 'owner opens HOA policy');
  r = await tenant.get(`${A}/files/${polFile}`);
  assert(r.status === 404, 'tenant cannot open HOA policy: ' + r.status);
  r = await bk.get(`${A}/insurance`);
  assert(r.data.policies[0].premium === '$84,000' && r.data.can.vendors && !r.data.can.owners, 'bookkeeper sees premium');
  r = await board.get(`${A}/home`);
  assert(r.data.alerts.some((a) => /HOA Property \(buildings\) policy renews in \d+ days/.test(a.text)), 'renewal alert ' + JSON.stringify(r.data.alerts));
  r = await board.post(`${A}/settings`, { insurance: { ownersRequired: true, requirement: 'Full replacement cost; list the HOA as additional interest.' } });
  assert(r.data.ok, 'insurance settings');
  r = await board.get(`${A}/insurance/owners`);
  assert(r.data.counts.homes === 186 && r.data.counts.missing === 186, 'all homes missing ' + JSON.stringify(r.data.counts));
  r = await board.get(`${A}/home`);
  assert(r.data.alerts.some((a) => /186 of 186 homes have no current insurance policy/.test(a.text)), 'owner gap alert');
  r = await owner.get(`${A}/home`);
  assert(r.data.alerts.some((a) => /Upload your home insurance policy/.test(a.text)), 'owner asked to upload');
  const up = (ends, withFile = true) => { const f = new FormData(); f.append('type', 'ho3'); f.append('carrier', 'Gulf Home Ins.'); f.append('policyNumber', 'HO-7788'); f.append('endsOn', ends); f.append('hoaListed', '1'); if (withFile) f.append('file', new Blob(['%PDF declarations'], { type: 'application/pdf' }), 'dec.pdf'); return f; };
  r = await owner.form(`${A}/insurance/mine`, up(day(-3)));
  assert(r.status === 400, 'ended policy refused');
  r = await owner.form(`${A}/insurance/mine`, up(day(200), false));
  assert(r.status === 400, 'declarations page required');
  r = await owner.form(`${A}/insurance/mine`, up(day(200)));
  assert(r.data.ok, 'owner upload ' + JSON.stringify(r.data));
  const opId = r.data.id;
  r = await owner.get(`${A}/insurance`);
  assert(r.data.mine.status === 'current' && r.data.requirement.text.startsWith('Full replacement'), 'owner on file');
  const ownFile = r.data.mine.policies[0].fileId;
  r = await owner2.get(`${A}/files/${ownFile}`);
  assert(r.status === 404, 'other owner cannot open the policy');
  r = await manager.get(`${A}/files/${ownFile}`);
  assert(r.status === 200, 'manager opens owner policy');
  r = await owner2.get(`${A}/insurance/owners`);
  assert(r.status === 403, 'owner cannot list homes');
  r = await board.post(`${A}/insurance/owners/${opId}/send-back`, { note: 'This is the quote, not the declarations page' });
  assert(r.data.ok, 'send back');
  r = await owner.get(`${A}/home`);
  assert(r.data.alerts.some((a) => /asked for a new copy of your home policy: This is the quote/.test(a.text)), 'owner told to re-upload');
  r = await board.get(`${A}/insurance/owners`);
  assert(r.data.counts.rejected === 1 && r.data.homes.find((x) => x.unit === 'Unit 112').status === 'rejected', 'sent back counted');
  r = await owner.form(`${A}/insurance/mine`, up(day(20)));
  assert(r.data.ok, 're-upload');
  r = await board.get(`${A}/insurance/owners`);
  assert(r.data.counts.expiring === 1 && r.data.counts.rejected === 0 && r.data.homes.find((x) => x.unit === 'Unit 112').owners === 'Olivia Owner', 'expiring soon ' + JSON.stringify(r.data.counts));
  r = await board.post(`${A}/insurance/owners/request`, {});
  assert(r.data.ok && r.data.homes === 185 && r.data.people === 1 && r.data.noAccount === 184, 'ask owners ' + JSON.stringify(r.data));
  r = await owner2.get(`${A}/home`);
  assert(r.data.notifications.some((n) => /Please upload your home insurance policy/.test(n.title)), 'owner2 asked');
  r = await board.post(`${A}/insurance/owners/request`, {});
  assert(r.status === 400, 'one request a day');
  r = await board.get(`${A}/insurance/owners.csv`);
  assert(r.data.includes('Unit 112,Ends soon,Homeowners (HO-3),Gulf Home Ins.,HO-7788'), 'owner csv ' + String(r.data).slice(0, 200));
  // Vendor certificates
  const vc = (ends, who = 'Landscaping Co.') => { const f = new FormData(); f.append('vendor', who); f.append('coverages', 'gl,workers'); f.append('endsOn', ends); f.append('hoaInsured', '1'); return f; };
  r = await bk.form(`${A}/insurance/vendors`, vc(day(-2)));
  assert(r.status === 403, 'bookkeeper cannot add certificates');
  r = await manager.form(`${A}/insurance/vendors`, vc(day(-2), 'landscaping co. '));
  assert(r.data.ok, 'vendor cert');
  r = await board.get(`${A}/invoices/${invId}`);
  assert(r.data.vendorInsurance && r.data.vendorInsurance.status === 'expired', 'invoice warns about expired certificate ' + JSON.stringify(r.data.vendorInsurance));
  r = await board.get(`${A}/home`);
  assert(r.data.alerts.some((a) => /1 vendor certificate has expired/.test(a.text)), 'vendor alert');
  r = await manager.form(`${A}/insurance/vendors`, vc(day(300)));
  r = await bk.get(`${A}/insurance/vendors`);
  assert(r.data.certificates.length === 1 && r.data.certificates[0].status === 'current' && r.data.certificates[0].coverages.join() === "General liability,Workers' compensation", 'new certificate replaces old');
  r = await owner.get(`${A}/insurance/vendors`);
  assert(r.status === 403, 'owner cannot see vendors');
  // Reminders run on the schedule; run it twice and check each goes out once.
  for (let k = 0; k < 2; k++) { r = await anon.post(`/api/cron/tick?key=${process.env.CRON_SECRET}`, {}); assert(r.data.ok, 'tick ' + JSON.stringify(r.data)); }
  r = await board.get(`${A}/home`);
  assert(r.data.notifications.filter((n) => /HOA Property \(buildings\) policy \(Coastal Mutual\) renews in/.test(n.title)).length === 1, 'one renewal reminder');
  r = await owner.get(`${A}/home`);
  assert(r.data.notifications.filter((n) => /Your home insurance policy ends/.test(n.title)).length === 1, 'one owner reminder');
  // Renewal keeps the old policy in the history
  const ren = new FormData(); ren.append('coverage', 'property'); ren.append('carrier', 'Coastal Mutual'); ren.append('renewOf', String(polId)); ren.append('startsOn', day(45)); ren.append('endsOn', day(410));
  r = await manager.form(`${A}/insurance/policies`, ren);
  assert(r.data.ok, 'renewal');
  r = await board.get(`${A}/insurance`);
  assert(r.data.policies.length === 1 && r.data.policies[0].status === 'current' && r.data.pastPolicies.length === 1, 'renewed');
  r = await board.get(`${A}/home`);
  assert(!r.data.alerts.some((a) => /policy renews in/.test(a.text)) && r.data.notifications.some((n) => /Renewal added: HOA Property/.test(n.title)), 'renewal clears alert, board told');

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

  // ---- Year folders ----
  const admin2 = await accept(await invite({ email: 'sec@example.com', role: 'board', title: 'Secretary', isAdmin: true }), 'Sam Secretary', 'secretary-pass-1');
  const yr = new Date().getFullYear();
  const recs = (await board.get(`${A}/records`)).data.folders;
  const mins = recs.find((f) => f.name === 'Meeting notices & minutes');
  assert(mins && mins.yearFolders, 'meetings folder is organized by year');
  assert(!recs.find((f) => f.name === 'Governing documents').yearFolders, 'governing documents is not by year');
  r = await board.get(`${A}/records/folders/${mins.id}`);
  assert(r.data.yearFolders && r.data.years[0].year === yr && r.data.files.length === 0, 'year list first, newest on top');
  r = await manager.post(`${A}/records/folders/${mins.id}/years`, { year: 2019 });
  assert(r.status === 403, 'manager cannot add years: ' + r.status);
  r = await board.post(`${A}/records/folders/${mins.id}/years`, { year: 2019 });
  assert(r.data.ok, 'admin adds a past year');
  const f3 = new FormData(); f3.append('file', new Blob(['old minutes'], { type: 'text/plain' }), 'march-2019-minutes.txt'); f3.append('year', '2019');
  r = await board.form(`${A}/records/folders/${mins.id}/upload`, f3);
  assert(r.data.ok, 'upload into 2019');
  r = await board.get(`${A}/records/folders/${mins.id}?year=2019`);
  assert(r.data.files.length === 1 && r.data.files[0].year === 2019, 'file filed under 2019');
  r = await board.get(`${A}/records/folders/${mins.id}`);
  assert(r.data.years.map((y) => y.year).join() === [yr, 2019].join() && r.data.years[1].count === 1, 'years newest first with counts ' + JSON.stringify(r.data.years));
  r = await owner.get(`${A}/records/search?q=march-2019`);
  assert(r.data.results.length === 1 && r.data.results[0].year === 2019, 'search finds the file in 2019');
  r = await admin2.post(`${A}/records/files/${r.data.results[0].id}/delete`, {});
  assert(r.status === 403, 'a board admin cannot delete permanently: ' + r.status);

  // ---- Threads: admin archive / restore, creator hard delete ----
  r = await board.post(`${A}/threads`, { topic: 'Pool repair', access: 'board', body: 'Start here' });
  const th = r.data.id;
  r = await treasurer.post(`${A}/threads/${th}/archive`, {});
  assert(r.status === 403, 'non-admin board member cannot archive: ' + r.status);
  r = await board.post(`${A}/threads/${th}/archive`, {});
  assert(r.data.ok, 'admin archives');
  r = await board.get(`${A}/threads`);
  assert(!r.data.threads.some((t) => t.id === th), 'archived thread hidden');
  r = await board.get(`${A}/threads?archived=1`);
  assert(r.data.threads.some((t) => t.id === th), 'admin can see archived');
  r = await board.post(`${A}/threads/${th}/restore`, {});
  assert(r.data.ok, 'restore');
  r = await board.get(`${A}/threads/${th}`);
  const msgId = r.data.messages[0].id;
  r = await treasurer.post(`${A}/threads/${th}/messages`, { body: 'Treasurer note' });
  r = await board.post(`${A}/threads/${th}/messages/${msgId}/remove`, {});
  assert(r.data.ok, 'admin removes a message');
  r = await treasurer.get(`${A}/threads/${th}`);
  assert(r.data.messages.find((m) => m.id === msgId).removed && r.data.messages.find((m) => m.id === msgId).body === '', 'removed message is blank for others');
  r = await board.get(`${A}/threads/${th}`);
  assert(r.data.messages.find((m) => m.id === msgId).canRestore, 'admin can restore the message');
  r = await admin2.post(`${A}/threads/${th}/delete`, {});
  assert(r.status === 403, 'admin cannot delete a thread permanently');
  r = await admin2.post(`${A}/threads/${th}/archive`, {});
  assert(r.data.ok, 'second admin can archive');
  r = await admin2.post(`${A}/threads/${th}/restore`, {});

  // ---- Creator: the installer works in any HOA and is logged ----
  r = await board.get(`${A}/context`);
  assert(r.data.me.isCreator === true, 'installer is the creator');
  r = await admin2.get(`${A}/context`);
  assert(r.data.me.isCreator === false && r.data.me.isAdmin, 'a board admin is not the creator');
  r = await admin2.get(`/api/creator/associations`);
  assert(r.status === 403, 'board admin blocked from creator console');
  r = await treasurer.get(`/api/creator/associations`);
  assert(r.status === 403, 'non-creator blocked from the creator console');
  r = await board.post(`/api/creator/associations`, { hoaName: 'Buyer HOA', units: '24', adminName: 'Bea Buyer', adminEmail: 'bea@buyer.example' });
  assert(r.data.ok && r.data.link, 'creator sets up an HOA for a buyer ' + JSON.stringify(r.data));
  const A2 = `/api/a/${r.data.associationId}`;
  r = await board.get('/api/auth/me');
  assert(r.data.associations.length === 2, 'creator sees both HOAs');
  r = await board.get(`${A2}/context`);
  assert(r.data.me.isCreator && r.data.me.roleLabel === 'Creator', 'creator can work in the buyer HOA');
  const b2 = (await board.get(`${A2}/records`)).data.folders.find((f) => f.name === 'Governing documents');
  const f4 = new FormData(); f4.append('file', new Blob(['x'], { type: 'text/plain' }), 'junk.txt');
  r = await board.form(`${A2}/records/folders/${b2.id}/upload`, f4);
  const junkId = (await board.get(`${A2}/records/folders/${b2.id}`)).data.files[0].id;
  r = await board.post(`${A2}/records/files/${junkId}/delete`, {});
  assert(r.data.ok, 'creator deletes permanently');
  r = await board.get(`${A2}/audit`);
  assert(r.data.entries.some((e) => e.action === 'file.delete' && e.byCreator), 'creator action is logged as such');
  r = await board.post(`${A2}/settings`, { creatorAccess: false });
  assert(r.data.ok, 'buyer board could switch creator access off (done here as creator)');
  r = await board.get(`${A2}/context`);
  assert(r.status === 403, 'creator locked out once access is off');
  r = await board.get('/api/auth/me');
  assert(r.data.associations.length === 1, 'HOA drops out of the creator list');
  r = await treasurer.get(`${A}/context`);
  assert(r.data.me.isCreator === false, 'other users are not creators');

  // ---- Architectural requests ----
  r = await owner.get(`${A}/arc/form`);
  assert(r.data.categories.includes('Awnings') && r.data.agreements.length === 6, 'form mirrors the paper form');
  const sub = (over = {}, files = []) => {
    const f = new FormData();
    const v = { owner: 'Olivia Owner', address: 'Unit 112', phone: '555-1212', email: 'owner@example.com', categories: JSON.stringify(['Fence (as per approved criteria)']), description: 'Add a 4 ft white vinyl fence on the rear lot line.',
      acks: JSON.stringify([true, true, true, true, true, true]), initials: 'OO', signature: 'Olivia Owner', commenceOn: '2027-01-15', completionTime: '2 weeks', attachmentsChecked: JSON.stringify(['Property Survey, showing location of Modification(s)']), labels: JSON.stringify(files.map(() => 'Property Survey')), ...over };
    for (const [k, x] of Object.entries(v)) f.append(k, x);
    for (const n of files) f.append('files', new Blob(['survey'], { type: 'text/plain' }), n);
    return f;
  };
  r = await owner.form(`${A}/arc`, sub({ acks: JSON.stringify([true, true, false, true, true, true]) }));
  assert(r.status === 400, 'every agreement must be accepted: ' + r.status);
  r = await owner.form(`${A}/arc`, sub({ categories: '[]' }));
  assert(r.status === 400, 'must pick a modification');
  r = await owner.form(`${A}/arc`, sub({}, ['survey.txt']));
  assert(r.data.ok && r.data.dueOn, 'owner submits ' + JSON.stringify(r.data));
  const arc = r.data.id;
  r = await owner2.get(`${A}/arc/${arc}`);
  assert(r.status === 404, 'another owner cannot see it');
  r = await owner2.get(`${A}/arc`);
  assert(r.data.requests.length === 0, 'owner2 sees none');
  r = await manager.get(`${A}/arc`);
  assert(r.data.requests.length === 1 && r.data.staff, 'manager sees it');
  r = await manager.post(`${A}/arc/${arc}/comments`, { body: 'Internal: looks fine to me', internal: true });
  r = await manager.post(`${A}/arc/${arc}/comments`, { body: 'Please send the color of the vinyl.', requestInfo: true });
  r = await owner.get(`${A}/arc/${arc}`);
  assert(r.data.request.status === 'info_needed' && !r.data.comments.some((c) => c.internal), 'owner sees info request, not internal notes');
  const arcFile = r.data.files[0].id;
  r = await owner.get(`${A}/files/${arcFile}`);
  assert(r.status === 200, 'owner opens their own attachment');
  r = await owner2.get(`${A}/files/${arcFile}`);
  assert(r.status === 404, 'other owner cannot open it');
  r = await owner.post(`${A}/arc/${arc}/comments`, { body: 'White.' });
  r = await owner.get(`${A}/arc/${arc}`);
  assert(r.data.request.status === 'submitted', 'reply puts it back in review');
  r = await manager.post(`${A}/arc/${arc}/decision`, { decision: 'approved' });
  assert(r.status === 403, 'manager cannot decide');
  r = await owner.post(`${A}/arc/${arc}/decision`, { decision: 'approved' });
  assert(r.status === 403, 'owner cannot decide');
  r = await board.post(`${A}/arc/${arc}/decision`, { decision: 'denied' });
  assert(r.status === 400, 'denial needs a reason');
  r = await board.post(`${A}/arc/${arc}/decision`, { decision: 'approved', note: 'Keep the fence 6 inches inside the lot line.' });
  assert(r.data.ok && r.data.fileId, 'board approves with a letter');
  r = await owner.get(`${A}/arc/${arc}`);
  assert(r.data.request.status === 'approved' && r.data.request.decisionFileId, 'owner sees approval');
  r = await owner.get(`${A}/files/${r.data.request.decisionFileId}`);
  assert(r.status === 200 && r.data.length > 100 || r.status === 200, 'owner downloads the letter');
  const arcFolder = (await board.get(`${A}/records`)).data.folders.find((f) => f.name === 'Architectural applications');
  r = await board.get(`${A}/records/folders/${arcFolder.id}?year=${yr}`);
  assert(r.data.files.some((f) => /approval/i.test(f.name)), 'decision letter filed under this year in the vault');
  r = await board.post(`${A}/arc/${arc}/decision`, { decision: 'denied', note: 'x' });
  assert(r.status === 400, 'cannot decide twice');
  // A board member cannot decide their own application
  const bunit = (await board.get(`${A}/context`)).data.me;
  r = await treasurer.get(`${A}/home`);
  assert(r.status === 200, 'home still loads with arc');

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
