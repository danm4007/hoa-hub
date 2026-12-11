// QuickBooks Online: the bookkeeper keeps entering bills in QuickBooks as usual. Every 15 minutes the app brings
// in new bills (with their attached files) as invoices for the board to approve, carrying on from where the last
// check stopped. When the board approves or rejects one, the decision is written into that bill's private note in
// QuickBooks. Payment in QuickBooks is tracked apart from approval: a bill paid before the board approved it, or
// after it was rejected, is flagged. If the amount changes, the invoice shows the new amount, keeps the approved
// one, and an unpaid bill goes back to the board. Nothing is entered twice, and the app never pays anything.
//
// Setup: QBO_CLIENT_ID and QBO_CLIENT_SECRET from the Intuit developer app, QBO_ENVIRONMENT (sandbox or
// production), and ENCRYPTION_KEY (the tokens are encrypted). The redirect URI registered with Intuit is
// BASE_URL + /api/quickbooks/callback. Only a QuickBooks admin can approve the connection on Intuit's page.
const fs = require('fs');
const path = require('path');
const db = require('../../db');
const L = require('../../lib');
const config = require('../../config');
const box = require('../../secretbox');
const { permsFor } = require('../../permissions');
const plan = require('./plan');
const { fail, wrap } = L;

const URLS = {
  authorize: 'https://appcenter.intuit.com/connect/oauth2',
  token: 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer',
  revoke: 'https://developer.api.intuit.com/v2/oauth2/tokens/revoke',
  api: { sandbox: 'https://sandbox-quickbooks.api.intuit.com', production: 'https://quickbooks.api.intuit.com' },
};
const MINOR_VERSION = 75;
const environment = () => (process.env.QBO_ENVIRONMENT === 'production' ? 'production' : 'sandbox');
const configured = () => !!(process.env.QBO_CLIENT_ID && process.env.QBO_CLIENT_SECRET);
const redirectUri = () => `${config.baseUrl}/api/quickbooks/callback`;
const MAX_FILE = () => config.maxUploadMb * 1024 * 1024;

// Bills from different QuickBooks companies can share an Id, so the company is part of the key.
const extId = (realm, billId) => `${realm}:${billId}`;
const billIdOf = (ext) => String(ext || '').split(':')[1];

function intuitError(data, status) {
  const f = data && data.Fault && data.Fault.Error && data.Fault.Error[0];
  return (f && (f.Detail || f.Message)) || (data && (data.error_description || data.error)) || `QuickBooks answered ${status}`;
}

async function tokenRequest(params) {
  const basic = Buffer.from(`${process.env.QBO_CLIENT_ID}:${process.env.QBO_CLIENT_SECRET}`).toString('base64');
  const res = await fetch(URLS.token, {
    method: 'POST',
    headers: { Authorization: `Basic ${basic}`, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.access_token) {
    const e = new Error(intuitError(data, res.status));
    e.code = data && data.error;
    throw e;
  }
  return data;
}

const inSeconds = (s) => L.sqlDate(new Date(Date.now() + Number(s || 0) * 1000));

// A working access token, refreshed when it has less than 5 minutes left. Each refresh gives a new refresh
// token, which is saved at once; the row lock stops two refreshes racing and losing one.
const EXPIRED = 'The QuickBooks connection has expired or was turned off. Connect it again.';
async function access(aid) {
  const out = await db.tx(async (t) => {
    const c = await t.one('SELECT * FROM qbo_connections WHERE association_id=? FOR UPDATE', [aid]);
    if (!c) fail(400, 'QuickBooks is not connected.');
    if (L.fromSql(c.access_expires_at) - Date.now() > 5 * 60 * 1000) return { ...c, accessToken: box.open('qbo', c.access_enc) };
    let tok;
    try {
      tok = await tokenRequest({ grant_type: 'refresh_token', refresh_token: box.open('qbo', c.refresh_enc) });
    } catch (e) {
      if (e.code === 'invalid_grant') return { expired: true };
      throw e;
    }
    await t.q('UPDATE qbo_connections SET access_enc=?, refresh_enc=?, access_expires_at=?, refresh_expires_at=? WHERE association_id=?', [
      box.seal('qbo', tok.access_token), box.seal('qbo', tok.refresh_token || box.open('qbo', c.refresh_enc)),
      inSeconds(tok.expires_in || 3600), tok.x_refresh_token_expires_in ? inSeconds(tok.x_refresh_token_expires_in) : c.refresh_expires_at, aid]);
    return { ...c, accessToken: tok.access_token };
  });
  if (out.expired) {
    await db.q('UPDATE qbo_connections SET last_error=? WHERE association_id=?', [EXPIRED, aid]);
    fail(400, EXPIRED);
  }
  return out;
}

async function api(conn, method, pathname, body) {
  const base = URLS.api[conn.environment] || URLS.api.sandbox;
  const url = `${base}/v3/company/${encodeURIComponent(conn.realm_id)}${pathname}${pathname.includes('?') ? '&' : '?'}minorversion=${MINOR_VERSION}`;
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${conn.accessToken}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || (data && data.Fault)) throw new Error(intuitError(data, res.status));
  return data;
}
const query = async (conn, sql) => ((await api(conn, 'GET', `/query?query=${encodeURIComponent(sql)}`)) || {}).QueryResponse || {};

async function associationSettings(aid) {
  const a = await db.one('SELECT id, name, timezone, settings, enabled_modules FROM associations WHERE id=?', [aid]);
  if (!a) return null;
  a.settings = L.parseJson(a.settings, {});
  a.enabled = L.parseJson(a.enabled_modules, []);
  return a;
}

// QuickBooks wants times as 2026-12-11T15:00:00+00:00.
const qboTime = (sql) => `${String(sql).replace(' ', 'T').slice(0, 19)}+00:00`;
const event = (invoiceId, note, action = 'comment') => db.q('INSERT INTO invoice_events (invoice_id, user_id, action, note) VALUES (?,?,?,?)', [invoiceId, null, action, String(note).slice(0, 500)]);
const digits = (s) => String(s || '').replace(/[^0-9]/g, '');

// Downloads one file attached to a bill and files it in Records > Invoices. Returns the new file's id.
async function saveQboFile(a, att, billId) {
  const res = await fetch(att.TempDownloadUri);
  if (!res.ok) throw new Error(`the download failed (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_FILE()) throw new Error('the file is too large');
  const ext = path.extname(att.FileName || '').slice(0, 10).toLowerCase();
  const dir = path.join(config.uploadDir, String(a.id));
  fs.mkdirSync(dir, { recursive: true });
  const name = L.token(18) + ext;
  fs.writeFileSync(path.join(dir, name), buf);
  const folder = await require('../records').folderBySlug(a.id, 'invoices');
  const r = await db.q(
    'INSERT INTO files (association_id, folder_id, module, name, mime, size_bytes, storage_key, visibility, uploaded_by, year) VALUES (?,?,?,?,?,?,?,?,?,?)',
    [a.id, folder ? folder.id : null, 'invoices', String(att.FileName || `bill-${billId}${ext}`).slice(0, 255), String(att.ContentType || 'application/octet-stream').slice(0, 120),
      buf.length, path.join(String(a.id), name), 'staff', null, L.yearIn(new Date(), a.timezone)]);
  return r.insertId;
}

// Brings in every file attached to the bill that isn't here yet. A failed download is tried again on later checks
// (up to MAX_TRIES times), and a file attached in QuickBooks after the bill came in is picked up too.
const MAX_TRIES = 5;
async function syncAttachments(a, conn, inv) {
  const billId = digits(billIdOf(inv.external_id));
  const found = await query(conn, `SELECT * FROM Attachable WHERE AttachableRef.EntityRef.Type = 'Bill' AND AttachableRef.EntityRef.value = '${billId}'`);
  const list = plan.orderAttachments(found.Attachable);
  const rows = await db.q('SELECT * FROM qbo_attachments WHERE invoice_id=?', [inv.id]);
  const known = Object.fromEntries(rows.map((r) => [r.attachable_id, r]));
  const record = (key, status, fileId, attempts, error) => db.q(`INSERT INTO qbo_attachments (invoice_id, attachable_id, file_id, status, attempts, last_error, updated_at)
    VALUES (?,?,?,?,?,?,UTC_TIMESTAMP()) ON DUPLICATE KEY UPDATE file_id=VALUES(file_id), status=VALUES(status), attempts=VALUES(attempts), last_error=VALUES(last_error), updated_at=VALUES(updated_at)`,
  [inv.id, key, fileId, status, attempts, error ? String(error).slice(0, 255) : null]);
  // Brought in before files were tracked one by one: the invoice's file is the first one, so it isn't fetched twice.
  if (!rows.length && inv.file_id && list.length) {
    const key = plan.attachmentKey(list[0]);
    await record(key, 'saved', inv.file_id, 1, null);
    known[key] = { status: 'saved' };
  }
  let fileId = inv.file_id;
  let added = 0;
  for (const att of list) {
    const key = plan.attachmentKey(att);
    const k = known[key];
    if (k && (k.status === 'saved' || k.status === 'skipped' || Number(k.attempts) >= MAX_TRIES)) continue;
    const label = String(att.FileName).slice(0, 120);
    if (att.Size && att.Size > MAX_FILE()) {
      await record(key, 'skipped', null, 0, 'too large');
      await event(inv.id, `The file "${label}" attached to this bill in QuickBooks is larger than ${config.maxUploadMb} MB, so it was not brought in. Open it in QuickBooks.`);
      continue;
    }
    if (!att.TempDownloadUri) continue; // QuickBooks gives no download address yet; checked again next time
    try {
      const id = await saveQboFile(a, att, billId);
      await record(key, 'saved', id, (k ? Number(k.attempts) : 0) + 1, null);
      if (!fileId) {
        const r = await db.q('UPDATE invoices SET file_id=? WHERE id=? AND file_id IS NULL', [id, inv.id]);
        if (r.affectedRows) fileId = id;
        if (k) await event(inv.id, `The file "${label}" from QuickBooks was brought in.`);
      } else {
        await event(inv.id, `Another file was attached to this bill in QuickBooks and brought in: "${label}".`);
      }
      added++;
    } catch (e) {
      const tries = (k ? Number(k.attempts) : 0) + 1;
      await record(key, 'failed', null, tries, e.message);
      if (tries === 1) await event(inv.id, `The file "${label}" attached to this bill in QuickBooks could not be brought in yet (${String(e.message).slice(0, 200)}). The app will try again.`);
      else if (tries === MAX_TRIES) await event(inv.id, `The file "${label}" still could not be brought in after ${MAX_TRIES} tries. Open it in QuickBooks.`);
    }
  }
  await db.q('UPDATE invoices SET qbo_files_checked_at=UTC_TIMESTAMP() WHERE id=?', [inv.id]);
  return added;
}

// Applies what QuickBooks says about a bill to its invoice. The invoice row is locked and read again inside the
// transaction, so a director approving at the same moment either goes first (and the change is judged against
// the approval) or waits and sees the new amount.
async function applyBill(a, invoiceId, bill) {
  const invoices = require('../invoices');
  const out = await db.tx(async (t) => {
    const inv = await t.one('SELECT * FROM invoices WHERE id=? AND association_id=? FOR UPDATE', [invoiceId, a.id]);
    if (!inv) return null;
    const p = plan.planBill(inv, bill, { needed: (c) => invoices.approvalsNeeded(a.settings, c), money: L.money, now: L.sqlDate(new Date()) });
    if (p.voidApprovals) await t.q("UPDATE invoice_events SET action='approve_void' WHERE invoice_id=? AND action='approve'", [inv.id]);
    const cols = Object.keys(p.set);
    if (cols.length) await t.q(`UPDATE invoices SET ${cols.map((c) => `${c}=?`).join(', ')} WHERE id=?`, [...cols.map((c) => p.set[c]), inv.id]);
    for (const e of p.events) await t.q('INSERT INTO invoice_events (invoice_id, user_id, action, note) VALUES (?,?,?,?)', [inv.id, null, e.action, String(e.note).slice(0, 500)]);
    return { inv, p };
  });
  if (!out) return { paid: false };
  for (const n of out.p.notify) await L.notifyRoles(a.id, n.roles, n.title, `/invoices/${invoiceId}`, null, 0);
  return { paid: out.p.paid };
}

async function importBill(a, conn, bill) {
  const invoices = require('../invoices');
  const cents = plan.toCents(bill.TotalAmt);
  const vendor = String((bill.VendorRef && bill.VendorRef.name) || 'Vendor').slice(0, 160);
  const lines = bill.Line || [];
  const desc = lines.map((l) => l.Description).find(Boolean) || bill.PrivateNote || null;
  const acct = lines.map((l) => l.AccountBasedExpenseLineDetail && l.AccountBasedExpenseLineDetail.AccountRef && l.AccountBasedExpenseLineDetail.AccountRef.name).find(Boolean) || null;
  const due = /^\d{4}-\d{2}-\d{2}$/.test(bill.DueDate || '') ? bill.DueDate : null;
  const r = await db.q(`INSERT IGNORE INTO invoices (association_id, kind, vendor, description, amount_cents, budget_line, invoice_number, due_on, approvals_needed,
      uploaded_by, source, external_id, posted_at) VALUES (?,?,?,?,?,?,?,?,?,NULL,'qbo',?,UTC_TIMESTAMP())`,
  [a.id, 'invoice', vendor, desc ? String(desc).slice(0, 255) : null, cents, acct ? String(acct).slice(0, 120) : null, bill.DocNumber ? String(bill.DocNumber).slice(0, 60) : null,
    due, invoices.approvalsNeeded(a.settings, cents), extId(conn.realm_id, bill.Id)]);
  if (!r.affectedRows) return false; // already brought in
  const id = r.insertId;
  await event(id, `Brought in from QuickBooks${bill.DocNumber ? ` (bill ${bill.DocNumber})` : ''}`, 'upload');
  try {
    await syncAttachments(a, conn, { id, external_id: extId(conn.realm_id, bill.Id), file_id: null });
  } catch (e) {
    await event(id, `The files attached to this bill in QuickBooks could not be checked yet (${String(e.message).slice(0, 200)}). The app will try again.`);
  }
  // A bill already paid (in full or in part) is still brought in, marked as paid before approval.
  await applyBill(a, id, bill);
  if (plan.toCents(bill.Balance) >= cents) await L.notifyRoles(a.id, ['board'], `Invoice to approve: ${vendor}, ${L.money(cents)} (from QuickBooks)`, `/invoices/${id}`, null, 0);
  return true;
}

// New bills since the last import. Pages through every result (1,000 at a time, oldest first) and remembers how
// far it got after each page, per QuickBooks company, so the next check starts there. The position survives a
// disconnect, so connecting the same company again brings in what was entered in between.
const PAGE = 1000;
const MAX_PAGES = 20; // per check; a bigger backlog carries on at the next check
async function importNewBills(a, conn) {
  await db.q('INSERT IGNORE INTO qbo_sync_state (association_id, realm_id, bills_since, updated_at) VALUES (?,?,?,UTC_TIMESTAMP())', [a.id, conn.realm_id, conn.connected_at]);
  const state = await db.one('SELECT * FROM qbo_sync_state WHERE association_id=? AND realm_id=?', [a.id, conn.realm_id]);
  let since = state.bills_since;
  let imported = 0;
  let more = false;
  for (let page = 0; ; page++) {
    if (page >= MAX_PAGES) { more = true; break; }
    const bills = (await query(conn, `SELECT * FROM Bill WHERE MetaData.CreateTime >= '${qboTime(state.bills_since)}' ORDERBY MetaData.CreateTime STARTPOSITION ${page * PAGE + 1} MAXRESULTS ${PAGE}`)).Bill || [];
    for (const b of bills) if (await importBill(a, conn, b)) imported++;
    since = plan.nextCheckpoint(since, bills);
    await db.q('UPDATE qbo_sync_state SET bills_since=?, updated_at=UTC_TIMESTAMP() WHERE association_id=? AND realm_id=?', [since, a.id, conn.realm_id]);
    if (bills.length < PAGE) break;
  }
  return { imported, more };
}

// Keeps invoices that came from QuickBooks in step with their bills: amount, payment and files. Paid and rejected
// ones are watched for a while too, so a payment after rejection or a change after payment is seen.
async function followUp(a, conn) {
  const open = await db.q(`SELECT id, external_id FROM invoices WHERE association_id=? AND source='qbo' AND external_id LIKE ?
      AND (status IN ('pending','approved')
        OR (status='rejected' AND created_at > UTC_TIMESTAMP() - INTERVAL 365 DAY)
        OR (status='paid' AND COALESCE(paid_at, created_at) > UTC_TIMESTAMP() - INTERVAL 90 DAY))`, [a.id, `${conn.realm_id}:%`]);
  let paid = 0;
  for (let i = 0; i < open.length; i += 30) {
    const batch = open.slice(i, i + 30);
    const ids = batch.map((x) => `'${digits(billIdOf(x.external_id))}'`).join(',');
    const bills = (await query(conn, `SELECT * FROM Bill WHERE Id IN (${ids}) MAXRESULTS 100`)).Bill || [];
    const byId = Object.fromEntries(bills.map((b) => [String(b.Id), b]));
    for (const inv of batch) {
      const b = byId[billIdOf(inv.external_id)];
      if (b && (await applyBill(a, inv.id, b)).paid) paid++;
    }
  }
  // Files: the open invoices checked longest ago first, a few per check.
  const files = await db.q(`SELECT id, external_id, file_id FROM invoices WHERE association_id=? AND source='qbo' AND external_id LIKE ? AND status IN ('pending','approved')
    ORDER BY qbo_files_checked_at IS NOT NULL, qbo_files_checked_at LIMIT 25`, [a.id, `${conn.realm_id}:%`]);
  for (const inv of files) {
    try { await syncAttachments(a, conn, inv); } catch (e) { console.error('qbo files', inv.id, e.message); }
  }
  return paid;
}

async function sync(aid) {
  const a = await associationSettings(aid);
  if (!a || !a.enabled.includes('quickbooks')) return { skipped: true };
  const conn = await access(aid);
  const { imported, more } = await importNewBills(a, conn);
  const paid = await followUp(a, conn);
  for (const x of await db.q("SELECT id FROM invoices WHERE association_id=? AND source='qbo' AND qbo_note IN ('due','failed') LIMIT 20", [aid])) await writeNote(aid, x.id);
  await db.q('UPDATE qbo_connections SET last_sync_at=UTC_TIMESTAMP(), last_error=NULL WHERE association_id=?', [aid]);
  return { imported, paid, more };
}

// Writes the board's decision at the top of the bill's private note in QuickBooks. The bookkeeper's note is kept
// whole: when there isn't room for both, the decision is not written there, and the invoice says so.
async function writeNote(aid, invoiceId) {
  const inv = await db.one('SELECT * FROM invoices WHERE id=? AND association_id=?', [invoiceId, aid]);
  if (!inv || inv.source !== 'qbo' || !['approved', 'rejected', 'paid'].includes(inv.status)) return;
  try {
    const a = await associationSettings(aid);
    const conn = await access(aid);
    if (!String(inv.external_id).startsWith(`${conn.realm_id}:`)) throw new Error('This bill belongs to a QuickBooks company that is no longer connected.');
    const rejected = inv.status === 'rejected';
    const evs = await db.q(`SELECT e.note, e.created_at, u.name,
        (SELECT m.title FROM memberships m WHERE m.user_id=e.user_id AND m.association_id=? AND m.role='board' ORDER BY m.active DESC LIMIT 1) AS title
      FROM invoice_events e LEFT JOIN users u ON u.id=e.user_id WHERE e.invoice_id=? AND e.action=? ORDER BY e.id`, [aid, inv.id, rejected ? 'reject' : 'approve']);
    const who = evs.map((e) => `${e.name || 'a director'}${e.title ? ` (${e.title})` : ''}`).join(', ');
    const when = L.fmtDate(evs.length ? evs[evs.length - 1].created_at : new Date(), a.timezone);
    const approvedCents = inv.approved_amount_cents == null ? inv.amount_cents : inv.approved_amount_cents;
    const text = rejected
      ? `Rejected in ${config.appName} on ${when} by ${who}${evs[0] && evs[0].note ? `: ${evs[0].note}` : ''}.`
      : `Approved in ${config.appName} on ${when} by ${who}, for ${L.money(approvedCents)}.`;
    const bill = (await api(conn, 'GET', `/bill/${encodeURIComponent(billIdOf(inv.external_id))}`)).Bill;
    const merged = plan.noteWithDecision(bill.PrivateNote, text);
    if (merged.full) {
      await db.q("UPDATE invoices SET qbo_note='full', qbo_note_error=? WHERE id=?", [`The bill's private note in QuickBooks is full (${plan.NOTE_MAX.toLocaleString('en-US')} characters), so the decision was not added there. It is recorded here.`, inv.id]);
      return;
    }
    if (merged.changed) {
      bill.PrivateNote = merged.note;
      await api(conn, 'POST', '/bill', bill); // the whole bill as read, with its SyncToken, so nothing else changes
    }
    await db.q("UPDATE invoices SET qbo_note='done', qbo_note_error=NULL WHERE id=?", [inv.id]);
  } catch (e) {
    await db.q("UPDATE invoices SET qbo_note='failed', qbo_note_error=? WHERE id=?", [String(e.message).slice(0, 255), inv.id]);
  }
}

// Called by the invoices module after a final approval or a rejection.
async function queueNote(aid, invoiceId) {
  const r = await db.q("UPDATE invoices SET qbo_note='due' WHERE id=? AND association_id=? AND source='qbo'", [invoiceId, aid]);
  if (r.affectedRows) setImmediate(() => writeNote(aid, invoiceId).catch((e) => console.error('qbo note', e.message)));
}

let running = false;

module.exports = {
  key: 'quickbooks',
  name: 'QuickBooks Online',
  hint: 'Bring bills in from QuickBooks for approval',
  visible: (req) => req.can('invoices.view'),
  queueNote,
  sync,
  _test: { applyBill, importNewBills, followUp, syncAttachments, writeNote },

  async exportData(aid) {
    const c = await db.one('SELECT association_id, environment, realm_id, company_name, connected_by, connected_at, last_sync_at, last_error FROM qbo_connections WHERE association_id=?', [aid]);
    return { quickbooks_connection: c ? [c] : [] }; // never the tokens
  },

  async alerts(req) {
    if (!req.can('quickbooks.connect')) return [];
    const c = await db.one('SELECT last_error FROM qbo_connections WHERE association_id=?', [req.a.id]);
    return c && c.last_error ? [{ tag: 'QuickBooks', level: 'bad', text: 'The QuickBooks connection needs attention', link: '/quickbooks' }] : [];
  },

  async tick() {
    if (running || !configured() || !box.ready()) return;
    running = true;
    try {
      for (const c of await db.q('SELECT association_id FROM qbo_connections')) {
        try { await sync(c.association_id); } catch (e) {
          await db.q('UPDATE qbo_connections SET last_error=? WHERE association_id=?', [String(e.message).slice(0, 500), c.association_id]);
        }
      }
    } finally { running = false; }
  },

  routes(r) {
    r.get('/', wrap(async (req, res) => {
      req.need('invoices.view');
      const c = await db.one('SELECT * FROM qbo_connections WHERE association_id=?', [req.a.id]);
      const counts = await db.one(`SELECT COUNT(*) AS n, SUM(status='pending') AS waiting, SUM(qbo_note='failed') AS notesFailed, SUM(qbo_note='full') AS notesFull,
          SUM(qbo_flag IS NOT NULL) AS flagged
        FROM invoices WHERE association_id=? AND source='qbo'`, [req.a.id]);
      res.json({
        configured: configured(), encryptionReady: box.ready(), environment: environment(), redirectUri: redirectUri(),
        canConnect: req.can('quickbooks.connect'), canSync: req.can('quickbooks.connect') || req.can('invoices.approve'),
        connection: c && {
          company: c.company_name, environment: c.environment, connectedAt: L.iso(c.connected_at), lastSyncAt: L.iso(c.last_sync_at), lastError: c.last_error,
          sandbox: c.environment !== 'production',
        },
        imported: Number(counts.n || 0), waiting: Number(counts.waiting || 0), notesFailed: Number(counts.notesFailed || 0),
        notesFull: Number(counts.notesFull || 0), flagged: Number(counts.flagged || 0),
      });
    }));

    // Sends the person to Intuit to approve the connection. Intuit sends them back to /api/quickbooks/callback.
    r.get('/connect', wrap(async (req, res) => {
      req.need('quickbooks.connect');
      if (!configured()) fail(400, 'QuickBooks is not set up on the server yet (QBO_CLIENT_ID and QBO_CLIENT_SECRET).');
      if (!box.ready()) fail(503, box.NOT_READY);
      const state = L.token(24);
      req.session.qbo = { state, aid: req.a.id, userId: req.user.id, at: Date.now() };
      const u = new URL(URLS.authorize);
      u.search = new URLSearchParams({ client_id: process.env.QBO_CLIENT_ID, response_type: 'code', scope: 'com.intuit.quickbooks.accounting', redirect_uri: redirectUri(), state }).toString();
      req.session.save(() => res.redirect(u.toString()));
    }));

    r.post('/sync', wrap(async (req, res) => {
      if (!(req.can('quickbooks.connect') || req.can('invoices.approve'))) fail(403, 'You do not have permission to do that.');
      try {
        const out = await sync(req.a.id);
        res.json({ ok: true, ...out });
      } catch (e) {
        await db.q('UPDATE qbo_connections SET last_error=? WHERE association_id=?', [String(e.message).slice(0, 500), req.a.id]);
        fail(e.status || 502, e.status ? e.message : `QuickBooks did not answer as expected: ${e.message}`);
      }
    }));

    r.post('/disconnect', wrap(async (req, res) => {
      req.need('quickbooks.connect');
      const c = await db.one('SELECT * FROM qbo_connections WHERE association_id=?', [req.a.id]);
      if (c) {
        try {
          const basic = Buffer.from(`${process.env.QBO_CLIENT_ID}:${process.env.QBO_CLIENT_SECRET}`).toString('base64');
          await fetch(URLS.revoke, { method: 'POST', headers: { Authorization: `Basic ${basic}`, Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ token: box.open('qbo', c.refresh_enc) }) });
        } catch { /* removed here either way */ }
        await db.q('DELETE FROM qbo_connections WHERE association_id=?', [req.a.id]);
        await L.audit(req, 'quickbooks.disconnect', 'association', req.a.id, { company: c.company_name });
      }
      res.json({ ok: true });
    }));
  },

  // Routes outside one HOA's address, mounted at /api/quickbooks (Intuit needs one fixed return address).
  sessionRoutes(r) {
    r.get('/callback', wrap(async (req, res) => {
      const s = req.session.qbo;
      delete req.session.qbo;
      const back = (aid, q) => res.redirect(aid ? `/a/${aid}/quickbooks?${q}` : `/?${q}`);
      if (!req.user || !s || s.userId !== req.user.id || !req.query.state || req.query.state !== s.state || Date.now() - s.at > 15 * 60 * 1000) {
        return back(s && s.aid, 'error=' + encodeURIComponent('The QuickBooks sign-in expired or did not match. Please try Connect again.'));
      }
      if (req.query.error) return back(s.aid, 'error=' + encodeURIComponent(`QuickBooks was not connected (${String(req.query.error).slice(0, 60)}).`));
      // Check again that this person may connect QuickBooks for this HOA.
      const a = await associationSettings(s.aid);
      const ms = await db.q('SELECT * FROM memberships WHERE association_id=? AND user_id=? AND active=1', [s.aid, req.user.id]);
      const may = a && a.enabled.includes('quickbooks') && ms.some((m) => permsFor(m, a.settings.permissions)['quickbooks.connect']);
      if (!may) return back(s.aid, 'error=' + encodeURIComponent('You do not have permission to connect QuickBooks for this HOA.'));
      const realm = String(req.query.realmId || '').replace(/[^0-9]/g, '');
      if (!realm || !req.query.code) return back(s.aid, 'error=' + encodeURIComponent('QuickBooks did not send back a company.'));
      try {
        const tok = await tokenRequest({ grant_type: 'authorization_code', code: String(req.query.code), redirect_uri: redirectUri() });
        await db.q(`REPLACE INTO qbo_connections (association_id, environment, realm_id, company_name, access_enc, refresh_enc, access_expires_at, refresh_expires_at, connected_by, connected_at)
          VALUES (?,?,?,?,?,?,?,?,?,UTC_TIMESTAMP())`, [s.aid, environment(), realm, null, box.seal('qbo', tok.access_token), box.seal('qbo', tok.refresh_token),
          inSeconds(tok.expires_in || 3600), tok.x_refresh_token_expires_in ? inSeconds(tok.x_refresh_token_expires_in) : null, req.user.id]);
        try {
          const conn = await access(s.aid);
          const info = (await api(conn, 'GET', `/companyinfo/${realm}`)).CompanyInfo;
          await db.q('UPDATE qbo_connections SET company_name=? WHERE association_id=?', [String((info && (info.CompanyName || info.LegalName)) || '').slice(0, 200) || null, s.aid]);
        } catch { /* the name is only for display */ }
        req.auditAssociationId = s.aid;
        await L.audit(req, 'quickbooks.connect', 'association', s.aid, { realm, environment: environment() });
        return back(s.aid, 'connected=1');
      } catch (e) {
        return back(s.aid, 'error=' + encodeURIComponent(`QuickBooks was not connected: ${String(e.message).slice(0, 200)}`));
      }
    }));
  },
};
