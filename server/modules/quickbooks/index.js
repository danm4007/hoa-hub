// QuickBooks Online: the bookkeeper keeps entering bills in QuickBooks as usual. Every 15 minutes the app brings
// in new unpaid bills (with their attached file) as invoices for the board to approve. When the board approves or
// rejects one, the decision is written into that bill's private note in QuickBooks. When the bill is paid in
// QuickBooks, the invoice is marked paid here. Nothing is entered twice, and the app never pays anything.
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

async function saveAttachment(a, inv, conn, billId) {
  const found = await query(conn, `SELECT * FROM Attachable WHERE AttachableRef.EntityRef.Type = 'Bill' AND AttachableRef.EntityRef.value = '${billId}'`);
  const list = (found.Attachable || []).filter((x) => x.TempDownloadUri && (!x.Size || x.Size <= MAX_FILE()));
  if (!list.length) return null;
  const att = list.find((x) => /pdf|image/i.test(x.ContentType || '')) || list[0];
  const res = await fetch(att.TempDownloadUri);
  if (!res.ok) throw new Error(`The attached file did not download (${res.status}).`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_FILE()) throw new Error('The attached file is too large.');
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
  await db.q('UPDATE invoices SET file_id=? WHERE id=?', [r.insertId, inv]);
  return { extra: list.length - 1 };
}

async function importBill(a, conn, bill) {
  const invoices = require('../invoices');
  const cents = Math.round(Number(bill.TotalAmt || 0) * 100);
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
  await db.q('INSERT INTO invoice_events (invoice_id, user_id, action, note) VALUES (?,?,?,?)', [id, null, 'upload', `Brought in from QuickBooks${bill.DocNumber ? ` (bill ${bill.DocNumber})` : ''}`]);
  try {
    const att = await saveAttachment(a, id, conn, bill.Id);
    if (att && att.extra) await db.q('INSERT INTO invoice_events (invoice_id, user_id, action, note) VALUES (?,?,?,?)', [id, null, 'comment', `The bill has ${att.extra} more attached file${att.extra > 1 ? 's' : ''} in QuickBooks.`]);
  } catch (e) {
    await db.q('INSERT INTO invoice_events (invoice_id, user_id, action, note) VALUES (?,?,?,?)', [id, null, 'comment', `The file attached to this bill in QuickBooks could not be brought in: ${String(e.message).slice(0, 300)}`]);
  }
  await L.notifyRoles(a.id, ['board'], `Invoice to approve: ${vendor}, ${L.money(cents)} (from QuickBooks)`, `/invoices/${id}`, null, 0);
  return true;
}

// Keeps invoices that came from QuickBooks in step with their bills.
async function followUp(a, conn) {
  const open = await db.q("SELECT * FROM invoices WHERE association_id=? AND source='qbo' AND external_id LIKE ? AND status IN ('pending','approved')", [a.id, `${conn.realm_id}:%`]);
  let paid = 0;
  for (let i = 0; i < open.length; i += 30) {
    const batch = open.slice(i, i + 30);
    const ids = batch.map((x) => `'${billIdOf(x.external_id).replace(/[^0-9]/g, '')}'`).join(',');
    const bills = (await query(conn, `SELECT * FROM Bill WHERE Id IN (${ids})`)).Bill || [];
    const byId = Object.fromEntries(bills.map((b) => [String(b.Id), b]));
    for (const inv of batch) {
      const b = byId[billIdOf(inv.external_id)];
      if (!b) continue;
      const cents = Math.round(Number(b.TotalAmt || 0) * 100);
      if (cents !== Number(inv.amount_cents)) {
        if (inv.status === 'pending') {
          // Approvals given for the old amount no longer count; they stay in the history, marked as such.
          await db.tx(async (t) => {
            await t.q("UPDATE invoice_events SET action='approve_void' WHERE invoice_id=? AND action='approve'", [inv.id]);
            await t.q('UPDATE invoices SET amount_cents=?, approvals_needed=? WHERE id=?', [cents, require('../invoices').approvalsNeeded(a.settings, cents), inv.id]);
            await t.q('INSERT INTO invoice_events (invoice_id, user_id, action, note) VALUES (?,?,?,?)', [inv.id, null, 'comment',
              `The amount was changed in QuickBooks from ${L.money(inv.amount_cents)} to ${L.money(cents)}. Approvals given before the change no longer count.`]);
          });
          await L.notifyRoles(a.id, ['board'], `Amount changed in QuickBooks: ${inv.vendor}, now ${L.money(cents)}`, `/invoices/${inv.id}`, null, 0);
        } else {
          const said = await db.one("SELECT id FROM invoice_events WHERE invoice_id=? AND action='comment' AND note LIKE ?", [inv.id, `%changed in QuickBooks after approval to ${L.money(cents)}%`]);
          if (!said) {
            await db.q('INSERT INTO invoice_events (invoice_id, user_id, action, note) VALUES (?,?,?,?)', [inv.id, null, 'comment',
              `Warning: the amount was changed in QuickBooks after approval to ${L.money(cents)} (approved: ${L.money(inv.amount_cents)}).`]);
            await L.notifyRoles(a.id, ['board', 'bookkeeper'], `Check this bill: ${inv.vendor} changed in QuickBooks after approval`, `/invoices/${inv.id}`, null, 0);
          }
        }
        continue;
      }
      if (inv.status === 'approved' && Number(b.Balance) === 0) {
        const r = await db.q("UPDATE invoices SET status='paid', paid_ref='Paid in QuickBooks', paid_at=UTC_TIMESTAMP() WHERE id=? AND status='approved'", [inv.id]);
        if (r.affectedRows) {
          await db.q('INSERT INTO invoice_events (invoice_id, user_id, action, note) VALUES (?,?,?,?)', [inv.id, null, 'paid', 'Paid in QuickBooks']);
          paid++;
        }
      }
    }
  }
  return paid;
}

async function sync(aid) {
  const a = await associationSettings(aid);
  if (!a || !a.enabled.includes('quickbooks')) return { skipped: true };
  const conn = await access(aid);
  const bills = [];
  for (let start = 1; start <= 901; start += 100) {
    const page = (await query(conn, `SELECT * FROM Bill WHERE MetaData.CreateTime >= '${qboTime(conn.connected_at)}' STARTPOSITION ${start} MAXRESULTS 100`)).Bill || [];
    bills.push(...page);
    if (page.length < 100) break;
  }
  let imported = 0;
  for (const b of bills) if (Number(b.Balance) > 0 && await importBill(a, conn, b)) imported++;
  const paid = await followUp(a, conn);
  for (const x of await db.q("SELECT id FROM invoices WHERE association_id=? AND source='qbo' AND qbo_note IN ('due','failed') LIMIT 20", [aid])) await writeNote(aid, x.id);
  await db.q('UPDATE qbo_connections SET last_sync_at=UTC_TIMESTAMP(), last_error=NULL WHERE association_id=?', [aid]);
  return { imported, paid };
}

// Writes the board's decision at the top of the bill's private note in QuickBooks.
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
    const text = rejected
      ? `Rejected in ${config.appName} on ${when} by ${who}${evs[0] && evs[0].note ? `: ${evs[0].note}` : ''}.`
      : `Approved in ${config.appName} on ${when} by ${who}.`;
    const bill = (await api(conn, 'GET', `/bill/${encodeURIComponent(billIdOf(inv.external_id))}`)).Bill;
    if (!String(bill.PrivateNote || '').includes(text)) {
      bill.PrivateNote = `${text}${bill.PrivateNote ? `\n${bill.PrivateNote}` : ''}`.slice(0, 4000);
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
      const counts = await db.one(`SELECT COUNT(*) AS n, SUM(status='pending') AS waiting, SUM(qbo_note='failed') AS notesFailed
        FROM invoices WHERE association_id=? AND source='qbo'`, [req.a.id]);
      res.json({
        configured: configured(), encryptionReady: box.ready(), environment: environment(), redirectUri: redirectUri(),
        canConnect: req.can('quickbooks.connect'), canSync: req.can('quickbooks.connect') || req.can('invoices.approve'),
        connection: c && {
          company: c.company_name, environment: c.environment, connectedAt: L.iso(c.connected_at), lastSyncAt: L.iso(c.last_sync_at), lastError: c.last_error,
          sandbox: c.environment !== 'production',
        },
        imported: Number(counts.n || 0), waiting: Number(counts.waiting || 0), notesFailed: Number(counts.notesFailed || 0),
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
