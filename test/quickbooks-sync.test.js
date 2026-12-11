// The QuickBooks sync against a stand-in database and a stand-in Intuit. It checks what the sync asks of each:
// that an invoice is locked and read again before a change from QuickBooks is applied, that the bill import
// pages through everything and remembers where it got to, that a failed file is tried again, and that the
// bookkeeper's note is never cut. The full run against MySQL is scripts/check-legal-quickbooks.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qbo-test-'));
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'k'.repeat(48);

// ---- stand-in database: every statement is logged; `answer` decides what each returns ----
const log = [];
let answer = () => [];
const run = (sql, params) => { const s = sql.replace(/\s+/g, ' ').trim(); log.push({ sql: s, params }); const r = answer(s, params || []); return r === undefined ? [] : r; };
const fakeDb = {
  q: async (sql, params) => run(sql, params),
  one: async (sql, params) => { const r = run(sql, params); return Array.isArray(r) ? r[0] || null : r; },
  tx: async (fn) => {
    log.push({ sql: 'BEGIN' });
    const out = await fn({ q: async (s, p) => run(s, p), one: async (s, p) => { const r = run(s, p); return Array.isArray(r) ? r[0] || null : r; } });
    log.push({ sql: 'COMMIT' });
    return out;
  },
  migrate: async () => [],
};
const dbPath = require.resolve('../server/db');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: fakeDb };
// eslint-disable-next-line no-underscore-dangle
const realLoad = Module._load;
Module._load = function load(req, parent, ...rest) {
  if (parent && /server/.test(parent.filename) && /(^|\/)db$/.test(req)) return fakeDb;
  return realLoad.call(this, req, parent, ...rest);
};

const qbo = require('../server/modules/quickbooks');
const T = qbo._test;
const a = { id: 7, name: 'Check HOA', timezone: 'America/New_York', settings: {}, enabled: ['invoices', 'quickbooks'] };
const conn = { realm_id: '9130', environment: 'sandbox', accessToken: 'tok', connected_at: '2026-12-10 12:00:00' };
const statements = () => log.map((x) => x.sql);
const reset = (fn) => { log.length = 0; answer = fn; };

// ---- stand-in Intuit ----
let intuit = () => ({ QueryResponse: {} });
const queries = [];
globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(url);
  if (u.host === 'files.example') return intuit({ file: u.pathname });
  const q = u.searchParams.get('query');
  if (q) queries.push(q);
  const body = intuit({ path: u.pathname, query: q, method: opts.method || 'GET', body: opts.body && JSON.parse(opts.body) });
  if (body instanceof Response) return body;
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
};

test('2. a change from QuickBooks locks the invoice and judges it as it is now, inside one transaction', async () => {
  // The invoice was pending when the sync listed it; by the time it is locked, the final approval has committed.
  reset((s) => {
    if (/FROM invoices WHERE id=\? AND association_id=\? FOR UPDATE/.test(s)) return [{ id: 31, vendor: 'Roof Co', status: 'approved', amount_cents: 245000, approved_amount_cents: 245000, qbo_balance_cents: 245000 }];
    if (/^SELECT DISTINCT user_id FROM memberships/.test(s)) return [{ user_id: 1 }];
    return { affectedRows: 1 };
  });
  await T.applyBill(a, 31, { Id: '103', TotalAmt: 2600, Balance: 2600 });
  const s = statements();
  const begin = s.indexOf('BEGIN');
  const lock = s.findIndex((x) => /FOR UPDATE/.test(x));
  const voided = s.findIndex((x) => /SET action='approve_void'/.test(x));
  const update = s.findIndex((x) => /^UPDATE invoices SET/.test(x));
  const commit = s.indexOf('COMMIT');
  assert.ok(begin < lock && lock < voided && voided < update && update < commit, 'lock, void, update, all before commit: ' + s.join(' | '));
  const up = log[update];
  assert.match(up.sql, /status=\?/);
  assert.ok(up.params.includes('pending') && up.params.includes(260000), 'back to pending at the new amount');
  assert.ok(log.some((x) => /INSERT INTO notifications/.test(x.sql) && /Approve again: Roof Co/.test(x.params[2])), 'board told to approve again');
});

test('1. a bill paid before approval is brought in, flagged, and not announced as one to pay', async () => {
  let inserted = false;
  reset((s) => {
    if (/^INSERT IGNORE INTO qbo_sync_state/.test(s)) return { affectedRows: 0 };
    if (/^SELECT \* FROM qbo_sync_state/.test(s)) return [{ bills_since: '2026-12-10 12:00:00' }];
    if (/^INSERT IGNORE INTO invoices/.test(s)) { inserted = true; return { affectedRows: 1, insertId: 40 }; }
    if (/FOR UPDATE/.test(s)) return [{ id: 40, vendor: 'FPL', status: 'pending', amount_cents: 30000, approved_amount_cents: null, qbo_balance_cents: null }];
    if (/^SELECT DISTINCT user_id FROM memberships/.test(s)) return [{ user_id: 1 }];
    return { affectedRows: 1 };
  });
  intuit = ({ query }) => (/FROM Bill/.test(query || '') ? { QueryResponse: { Bill: [{ Id: '102', TotalAmt: 300, Balance: 0, VendorRef: { name: 'FPL' } }] } } : { QueryResponse: {} });
  const out = await T.importNewBills(a, conn);
  assert.strictEqual(out.imported, 1);
  assert.ok(inserted, 'paid bill brought in');
  const flag = log.find((x) => /^UPDATE invoices SET/.test(x.sql) && x.params.includes('paid_before_approval'));
  assert.ok(flag, 'flagged as paid before approval');
  const titles = log.filter((x) => /INSERT INTO notifications/.test(x.sql)).map((x) => x.params[2]);
  assert.ok(titles.some((t) => /^Paid before approval: FPL/.test(t)) && !titles.some((t) => /^Invoice to approve/.test(t)), titles.join(' | '));
});

test('3 and 6. the import pages through every bill and keeps its place, also after reconnecting', async () => {
  const since = '2026-11-01 00:00:00'; // saved before a disconnect; the new connection is from Dec 10
  let saved = null;
  reset((s, p) => {
    if (/^INSERT IGNORE INTO qbo_sync_state/.test(s)) return { affectedRows: 0 }; // already there for this company
    if (/^SELECT \* FROM qbo_sync_state/.test(s)) return [{ bills_since: saved || since }];
    if (/^UPDATE qbo_sync_state SET bills_since/.test(s)) { saved = p[0]; return { affectedRows: 1 }; }
    if (/^INSERT IGNORE INTO invoices/.test(s)) return { affectedRows: 0 }; // already brought in
    return { affectedRows: 0 };
  });
  queries.length = 0;
  const mk = (n, day) => Array.from({ length: n }, (_, i) => ({ Id: String(day * 10000 + i), TotalAmt: 10, Balance: 10, MetaData: { CreateTime: `2026-11-${String(day).padStart(2, '0')}T12:00:00-05:00` } }));
  intuit = ({ query }) => {
    const start = Number((query.match(/STARTPOSITION (\d+)/) || [])[1]);
    return { QueryResponse: { Bill: start === 1 ? mk(1000, 5) : start === 1001 ? mk(1000, 12) : start === 2001 ? mk(7, 20) : [] } };
  };
  await T.importNewBills(a, conn);
  const billQueries = queries.filter((q) => /FROM Bill/.test(q));
  assert.deepStrictEqual(billQueries.map((q) => q.match(/STARTPOSITION (\d+)/)[1]), ['1', '1001', '2001'], 'past 1,000 bills');
  assert.ok(billQueries.every((q) => q.includes("MetaData.CreateTime >= '2026-11-01T00:00:00+00:00'") && /ORDERBY MetaData.CreateTime/.test(q)), 'from the saved place, not the new connection date');
  assert.strictEqual(saved, '2026-11-20 16:50:00', 'next check starts just before the newest bill');
  queries.length = 0;
  await T.importNewBills(a, conn);
  assert.ok(queries.filter((q) => /FROM Bill/.test(q))[0].includes("'2026-11-20T16:50:00+00:00'"), 'the next check carries on from there');
});

test('5. a file that failed to download is tried again, and a file added later is picked up', async () => {
  const rows = {};
  let fileId = 500;
  let invoiceFile = null;
  reset((s, p) => {
    if (/^SELECT \* FROM qbo_attachments/.test(s)) return Object.values(rows);
    if (/^INSERT INTO qbo_attachments/.test(s)) { rows[p[1]] = { attachable_id: p[1], file_id: p[2], status: p[3], attempts: p[4] }; return { affectedRows: 1 }; }
    if (/^INSERT INTO files/.test(s)) return { affectedRows: 1, insertId: ++fileId };
    if (/^UPDATE invoices SET file_id=\?/.test(s)) { if (invoiceFile) return { affectedRows: 0 }; invoiceFile = p[0]; return { affectedRows: 1 }; }
    return { affectedRows: 1 };
  });
  let attachables = [{ Id: 'A1', FileName: 'GL-7.pdf', ContentType: 'application/pdf', Size: 20, TempDownloadUri: 'https://files.example/a1' }];
  let fileUp = false;
  intuit = ({ file, query }) => {
    if (file) return fileUp ? new Response(Buffer.from('%PDF-1.4 invoice'), { status: 200 }) : new Response('busy', { status: 503 });
    return /FROM Attachable/.test(query) ? { QueryResponse: { Attachable: attachables } } : { QueryResponse: {} };
  };
  const inv = () => ({ id: 41, external_id: '9130:101', file_id: invoiceFile });
  await T.syncAttachments(a, conn, inv());
  assert.strictEqual(rows.A1.status, 'failed');
  assert.ok(log.some((x) => /could not be brought in yet \(the download failed \(503\)\)\. The app will try again/.test(x.params && x.params[3])), 'history says it will try again');
  fileUp = true;
  await T.syncAttachments(a, conn, inv());
  assert.strictEqual(rows.A1.status, 'saved');
  assert.strictEqual(invoiceFile, 501, 'the invoice now has its file');
  attachables = attachables.concat({ Id: 'A2', FileName: 'revised.pdf', ContentType: 'application/pdf', Size: 30, TempDownloadUri: 'https://files.example/a2' });
  await T.syncAttachments(a, conn, inv());
  assert.strictEqual(rows.A2.status, 'saved');
  assert.strictEqual(invoiceFile, 501, 'the first file stays the invoice file');
  assert.ok(log.some((x) => /Another file was attached to this bill in QuickBooks and brought in: "revised.pdf"/.test(x.params && x.params[3])));
  // Gives up after 5 tries and says so.
  attachables = [{ Id: 'A3', FileName: 'broken.pdf', ContentType: 'application/pdf', Size: 30, TempDownloadUri: 'https://files.example/a3' }];
  fileUp = false;
  for (let i = 0; i < 7; i++) await T.syncAttachments(a, conn, inv());
  assert.strictEqual(rows.A3.attempts, 5, 'stops trying after 5');
});

test('7. a full private note is left whole and the decision is recorded here instead', async () => {
  const posts = [];
  reset((s) => {
    if (/^SELECT \* FROM invoices WHERE id=\? AND association_id=\?$/.test(s)) return [{ id: 50, source: 'qbo', status: 'approved', external_id: '9130:101', amount_cents: 50000, approved_amount_cents: 50000 }];
    if (/^SELECT id, name, timezone, settings, enabled_modules FROM associations/.test(s)) return [{ id: 7, timezone: 'America/New_York', settings: '{}', enabled_modules: '["quickbooks"]' }];
    if (/FROM qbo_connections WHERE association_id=\? FOR UPDATE/.test(s)) return [{ ...conn, access_enc: require('../server/secretbox').seal('qbo', 'tok'), access_expires_at: '2099-01-01 00:00:00' }];
    if (/FROM invoice_events e LEFT JOIN users/.test(s)) return [{ name: 'Pat President', title: 'President', created_at: '2026-12-11 15:00:00' }];
    return { affectedRows: 1 };
  });
  const barb = 'B'.repeat(3990);
  intuit = ({ path: p, method, body }) => {
    if (method === 'POST') { posts.push(body); return { Bill: body }; }
    if (/\/bill\/101$/.test(p)) return { Bill: { Id: '101', SyncToken: '3', PrivateNote: barb } };
    return { QueryResponse: {} };
  };
  await T.writeNote(7, 50);
  assert.strictEqual(posts.length, 0, 'nothing written over the note');
  const mark = log.find((x) => /SET qbo_note='full'/.test(x.sql));
  assert.ok(mark && /is full \(4,000 characters\)/.test(mark.params[0]), 'invoice says why');
  // With room, the decision goes on top with the approved amount, and the old note follows untouched.
  intuit = ({ path: p, method, body }) => {
    if (method === 'POST') { posts.push(body); return { Bill: body }; }
    if (/\/bill\/101$/.test(p)) return { Bill: { Id: '101', SyncToken: '3', PrivateNote: 'Entered by Barb' } };
    return { QueryResponse: {} };
  };
  await T.writeNote(7, 50);
  assert.match(posts[0].PrivateNote, /^Approved in Our HOA Office on Dec 11, 2026 by Pat President \(President\), for \$500\.\nEntered by Barb$/);
});
