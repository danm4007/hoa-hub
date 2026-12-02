// Dues & delinquencies: the bookkeeper uploads the delinquency report (a CSV export from the HOA's bank,
// such as AssociationPrime, or its accounting software), or types the accounts in. The board is told
// right away, sees who is behind and by how long, and records each step taken on an account.
const db = require('../../db');
const L = require('../../lib');
const { fail, wrap, str } = L;

const BUCKETS = ['0-30', '31-60', '61-90', '90+', 'Unknown'];
const bucketOf = (days) => (days == null ? 'Unknown' : days <= 30 ? '0-30' : days <= 60 ? '31-60' : days <= 90 ? '61-90' : '90+');

const ACTIONS = {
  reminder: { label: 'Reminder sent', perm: 'dues.note' },
  call: { label: 'Called the owner', perm: 'dues.note' },
  payment: { label: 'Payment received', perm: 'dues.note' },
  note: { label: 'Note', perm: 'dues.note' },
  plan: { label: 'Payment plan approved', perm: 'dues.decide' },
  attorney: { label: 'Referred to the attorney', perm: 'dues.decide' },
  hold: { label: 'Board hold (no action for now)', perm: 'dues.decide' },
};

// --- CSV reading -----------------------------------------------------------------------------------
function parseCsv(text) {
  const rows = []; let row = []; let cell = ''; let q = false;
  const s = String(text || '').replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}
const num = (v) => {
  let t = String(v ?? '').trim();
  if (!t) return null;
  const neg = /^\(.*\)$/.test(t) || t.startsWith('-');
  t = t.replace(/[()$,\s-]/g, '');
  if (!/^\d*\.?\d+$/.test(t)) return null;
  return Math.round(Number(t) * 100) * (neg ? -1 : 1);
};
const dateOf = (v) => {
  const t = String(v || '').trim();
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return null;
};

// Finds the columns by their headings, so exports from different systems work without setup.
function mapColumns(header) {
  const h = header.map((x) => x.trim().toLowerCase());
  const find = (re, not) => h.findIndex((x) => re.test(x) && !(not && not.test(x)));
  const aging = {
    '0-30': find(/^(current|0\s*-\s*30|1\s*-\s*30|30 days?)$/),
    '31-60': find(/31\s*-\s*60|^60 days?$/),
    '61-90': find(/61\s*-\s*90|^90 days?$/),
    '90+': find(/(90\s*\+|over\s*90|91\s*\+|>\s*90|91\s*-|120)/),
  };
  return {
    unit: find(/unit|lot|address|property|account|acct|home/, /owner|name|balance|amount/),
    owner: find(/owner|name|homeowner|resident/),
    balance: (() => { const b = find(/balance|total due|amount due|past due|total|amount/, /days|last|payment date/); return b; })(),
    days: find(/days/),
    lastPay: find(/last.*pay|pay.*date/),
    note: find(/note|status|comment|collection/),
    aging,
  };
}

function rowsFromCsv(text) {
  const all = parseCsv(text);
  if (all.length < 2) fail(400, 'The file has no rows. Export the delinquency report as CSV and try again.');
  const col = mapColumns(all[0]);
  if (col.unit < 0) fail(400, 'Could not find a unit, lot or address column in the file. The first row should be headings.');
  const hasAging = Object.values(col.aging).some((i) => i >= 0);
  if (col.balance < 0 && !hasAging) fail(400, 'Could not find a balance or amount column in the file.');
  const out = []; let skipped = 0;
  for (const r of all.slice(1)) {
    const unit = (r[col.unit] || '').trim();
    let cents = col.balance >= 0 ? num(r[col.balance]) : null;
    let days = col.days >= 0 ? Number(String(r[col.days]).replace(/[^\d]/g, '')) || null : null;
    if (hasAging) {
      let sum = 0; let oldest = null;
      for (const b of ['0-30', '31-60', '61-90', '90+']) {
        const i = col.aging[b]; if (i < 0) continue;
        const v = num(r[i]) || 0; sum += v; if (v > 0) oldest = b;
      }
      if (cents == null) cents = sum;
      if (days == null && oldest) days = { '0-30': 30, '31-60': 60, '61-90': 90, '90+': 91 }[oldest];
    }
    if (!unit || /^total/i.test(unit) || cents == null || cents <= 0) { skipped++; continue; }
    out.push({ unit, owner: col.owner >= 0 ? (r[col.owner] || '').trim() : '', cents, days, lastPay: col.lastPay >= 0 ? dateOf(r[col.lastPay]) : null, note: col.note >= 0 ? (r[col.note] || '').trim() : '' });
  }
  return { rows: out, skipped };
}

function rowsFromManual(list) {
  if (!Array.isArray(list)) return { rows: [], skipped: 0 };
  const out = []; let skipped = 0;
  for (const x of list.slice(0, 5000)) {
    const unit = str(x.unit, 120); const cents = num(x.balance);
    if (!unit || !cents || cents <= 0) { skipped++; continue; }
    const d = Number(x.days);
    out.push({ unit, owner: str(x.owner, 160), cents, days: Number.isFinite(d) && x.days !== '' && x.days != null ? Math.max(0, Math.round(d)) : null, lastPay: dateOf(x.lastPay), note: str(x.note, 255) });
  }
  return { rows: out, skipped };
}

// --- Views -------------------------------------------------------------------------------------------
async function latestReports(aid, n = 2) {
  return db.q('SELECT * FROM dues_reports WHERE association_id=? ORDER BY as_of DESC, id DESC LIMIT ?', [aid, n]);
}
function summarize(accounts) {
  const by = Object.fromEntries(BUCKETS.map((b) => [b, { count: 0, cents: 0 }]));
  for (const a of accounts) { by[a.bucket].count++; by[a.bucket].cents += Number(a.balance_cents); }
  const total = accounts.reduce((s, a) => s + Number(a.balance_cents), 0);
  return {
    accounts: accounts.length, totalCents: total, total: L.money(total),
    buckets: BUCKETS.filter((b) => b !== 'Unknown' || by[b].count).map((b) => ({ bucket: b, count: by[b].count, amount: L.money(by[b].cents), cents: by[b].cents })),
  };
}
function reportView(r, who) {
  return { id: r.id, asOf: L.iso(r.as_of).slice(0, 10), source: r.source, note: r.note, fileId: r.file_id, accounts: r.accounts, total: L.money(r.total_cents), totalCents: Number(r.total_cents), submittedBy: who || null, createdAt: L.iso(r.created_at) };
}

module.exports = {
  key: 'dues',
  name: 'Dues & delinquencies',
  hint: 'Who is behind, and what was done',
  visible: (req) => req.can('dues.view'),
  async canSeeFile(req) { return req.can('dues.view'); },

  async exportData(aid) {
    return {
      dues_reports: await db.q('SELECT * FROM dues_reports WHERE association_id=?', [aid]),
      dues_accounts: await db.q('SELECT * FROM dues_accounts WHERE association_id=?', [aid]),
      dues_actions: await db.q('SELECT * FROM dues_actions WHERE association_id=?', [aid]),
    };
  },

  async alerts(req) {
    const out = [];
    if (!req.can('dues.view')) return out;
    const [r] = await latestReports(req.a.id, 1);
    const every = Number(req.a.settings.dues.reportEveryDays) || 31;
    const ageDays = r ? Math.floor((Date.now() - L.fromSql(r.as_of).getTime()) / 864e5) : null;
    if (req.can('dues.report') && req.m.role !== 'board' && (!r || ageDays > every)) {
      out.push({ tag: 'Dues', level: 'warn', text: r ? `The delinquency report is ${ageDays} days old. Upload this month's.` : 'Upload the first delinquency report.', link: '/dues/new' });
    }
    if (r && req.m.role === 'board' && ageDays <= every + 14 && r.accounts > 0) {
      const over90 = (await db.one("SELECT COUNT(*) AS n FROM dues_accounts WHERE report_id=? AND bucket='90+'", [r.id])).n;
      out.push({ tag: 'Dues', level: over90 ? 'bad' : 'warn', text: `${r.accounts} home${r.accounts > 1 ? 's' : ''} behind on dues, ${L.money(r.total_cents)} past due${over90 ? `, ${over90} over 90 days` : ''} (as of ${L.fmtDate(r.as_of, req.a.timezone)})`, link: '/dues' });
    }
    return out;
  },

  routes(r) {
    r.get('/', wrap(async (req, res) => {
      req.need('dues.view');
      const [cur, prev] = await latestReports(req.a.id, 2);
      const history = await db.q(`SELECT r.*, u.name AS who FROM dues_reports r LEFT JOIN users u ON u.id=r.submitted_by
        WHERE r.association_id=? ORDER BY r.as_of DESC, r.id DESC LIMIT 24`, [req.a.id]);
      let accounts = []; let summary = null; let change = null;
      if (cur) {
        accounts = await db.q('SELECT * FROM dues_accounts WHERE report_id=? ORDER BY balance_cents DESC', [cur.id]);
        summary = summarize(accounts);
        if (prev) {
          const prevUnits = new Set((await db.q('SELECT unit_label FROM dues_accounts WHERE report_id=?', [prev.id])).map((x) => x.unit_label.toLowerCase()));
          change = {
            asOf: L.iso(prev.as_of).slice(0, 10), accounts: cur.accounts - prev.accounts, cents: Number(cur.total_cents) - Number(prev.total_cents),
            amount: L.money(Math.abs(Number(cur.total_cents) - Number(prev.total_cents))),
            newlyBehind: accounts.filter((a) => !prevUnits.has(a.unit_label.toLowerCase())).length,
          };
        }
      }
      const labels = accounts.map((a) => a.unit_label);
      const acts = labels.length ? await db.q(`SELECT a.*, u.name FROM dues_actions a LEFT JOIN users u ON u.id=a.user_id
        WHERE a.association_id=? AND a.unit_label IN (?) ORDER BY a.id DESC`, [req.a.id, labels]) : [];
      const lastAct = {};
      for (const a of acts) if (!lastAct[a.unit_label]) lastAct[a.unit_label] = a;
      res.json({
        report: cur ? reportView(cur, (history.find((h) => h.id === cur.id) || {}).who) : null,
        summary, change,
        accounts: accounts.map((a) => ({
          id: a.id, unit: a.unit_label, owner: a.owner_name, balance: L.money(a.balance_cents), cents: Number(a.balance_cents), days: a.days_past_due, bucket: a.bucket,
          lastPayment: a.last_payment_on ? L.iso(a.last_payment_on).slice(0, 10) : null, note: a.note,
          lastAction: lastAct[a.unit_label] ? { label: (ACTIONS[lastAct[a.unit_label].action] || {}).label || lastAct[a.unit_label].action, at: L.iso(lastAct[a.unit_label].created_at), by: lastAct[a.unit_label].name } : null,
        })),
        history: history.map((h) => reportView(h, h.who)),
        actions: Object.entries(ACTIONS).filter(([, v]) => req.can(v.perm)).map(([k, v]) => ({ key: k, label: v.label })),
        canReport: req.can('dues.report'),
        paymentPortal: req.a.settings.dues.paymentUrl || null,
      });
    }));

    // New report: a CSV export, a PDF/statement plus typed rows, or typed rows alone.
    r.post('/reports', L.upload.single('file'), wrap(async (req, res) => {
      req.need('dues.report');
      const asOf = /^\d{4}-\d{2}-\d{2}$/.test(req.body.asOf || '') ? req.body.asOf : null;
      if (!asOf) fail(400, 'Enter the date the report is as of.');
      let parsed = { rows: [], skipped: 0 };
      const isCsv = req.file && (/\.csv$/i.test(req.file.originalname || '') || /csv|text\/plain/.test(req.file.mimetype || ''));
      if (isCsv) {
        const fs = require('fs');
        parsed = rowsFromCsv(fs.readFileSync(req.file.path, 'utf8'));
      } else {
        parsed = rowsFromManual(L.parseJson(req.body.rows, []));
      }
      const none = String(req.body.noneBehind || '') === '1';
      if (!parsed.rows.length && !none) fail(400, isCsv ? 'No past-due balances were found in the file.' : 'Add at least one account, or check "No one is behind".');
      if (none) parsed.rows = [];
      const fileId = req.file ? await L.saveFile(req, req.file, { module: 'dues', visibility: 'board' }) : null;
      const units = await db.q('SELECT id, label FROM units WHERE association_id=?', [req.a.id]);
      const unitByLabel = new Map(units.map((u) => [u.label.toLowerCase(), u.id]));
      const total = parsed.rows.reduce((s, x) => s + x.cents, 0);
      const id = await db.tx(async (t) => {
        const rr = await t.q(`INSERT INTO dues_reports (association_id, as_of, source, note, file_id, accounts, total_cents, submitted_by) VALUES (?,?,?,?,?,?,?,?)`,
          [req.a.id, asOf, str(req.body.source, 120) || null, str(req.body.note, 500) || null, fileId, parsed.rows.length, total, req.user.id]);
        for (const x of parsed.rows) {
          await t.q(`INSERT INTO dues_accounts (report_id, association_id, unit_id, unit_label, owner_name, balance_cents, days_past_due, bucket, last_payment_on, note) VALUES (?,?,?,?,?,?,?,?,?,?)`,
            [rr.insertId, req.a.id, unitByLabel.get(x.unit.toLowerCase()) || null, x.unit.slice(0, 120), x.owner ? x.owner.slice(0, 160) : null, x.cents, x.days, bucketOf(x.days), x.lastPay, x.note ? x.note.slice(0, 255) : null]);
        }
        return rr.insertId;
      });
      const over90 = parsed.rows.filter((x) => bucketOf(x.days) === '90+').length;
      await L.audit(req, 'dues.report', 'dues_report', id, { asOf, accounts: parsed.rows.length, cents: total });
      const title = parsed.rows.length
        ? `Delinquency report: ${parsed.rows.length} home${parsed.rows.length > 1 ? 's' : ''} behind, ${L.money(total)} past due${over90 ? ` (${over90} over 90 days)` : ''}`
        : 'Delinquency report: no one is behind on dues';
      await L.notifyRoles(req.a.id, ['board'], title, '/dues', `As of ${L.fmtDate(asOf, req.a.timezone)}`, req.user.id);
      res.json({ ok: true, id, accounts: parsed.rows.length, total: L.money(total), skipped: parsed.skipped });
    }));

    r.post('/actions', wrap(async (req, res) => {
      const def = ACTIONS[req.body.action];
      if (!def) fail(400, 'Pick what was done.');
      req.need(def.perm);
      const unit = str(req.body.unit, 120, { required: true, label: 'The home' });
      const note = str(req.body.note, 500);
      if (['note', 'payment', 'plan', 'attorney'].includes(req.body.action) && !note) fail(400, 'Add a short note.');
      await db.q('INSERT INTO dues_actions (association_id, unit_label, action, note, user_id) VALUES (?,?,?,?,?)', [req.a.id, unit, req.body.action, note || null, req.user.id]);
      await L.audit(req, 'dues.action', 'dues_account', null, { unit, action: req.body.action });
      if (req.body.action === 'attorney') await L.notifyRoles(req.a.id, ['attorney'], `Board referred ${unit} for dues collection`, '/dues', note, req.user.id);
      if (def.perm === 'dues.note' && req.m.role !== 'board') await L.notifyRoles(req.a.id, ['board'], `${unit}: ${def.label.toLowerCase()}`, '/dues', note, req.user.id);
      res.json({ ok: true });
    }));

    r.get('/accounts/:unit', wrap(async (req, res) => {
      req.need('dues.view');
      const unit = String(req.params.unit).slice(0, 120);
      const hist = await db.q(`SELECT a.balance_cents, a.days_past_due, a.bucket, r.as_of FROM dues_accounts a JOIN dues_reports r ON r.id=a.report_id
        WHERE a.association_id=? AND a.unit_label=? ORDER BY r.as_of DESC LIMIT 24`, [req.a.id, unit]);
      const acts = await db.q(`SELECT a.action, a.note, a.created_at, u.name FROM dues_actions a LEFT JOIN users u ON u.id=a.user_id
        WHERE a.association_id=? AND a.unit_label=? ORDER BY a.id DESC LIMIT 100`, [req.a.id, unit]);
      res.json({
        unit,
        history: hist.map((h) => ({ asOf: L.iso(h.as_of).slice(0, 10), balance: L.money(h.balance_cents), days: h.days_past_due, bucket: h.bucket })),
        actions: acts.map((a) => ({ label: (ACTIONS[a.action] || {}).label || a.action, note: a.note, by: a.name, at: L.iso(a.created_at) })),
      });
    }));

    r.get('/export.csv', wrap(async (req, res) => {
      req.need('dues.view');
      const [cur] = await latestReports(req.a.id, 1);
      if (!cur) fail(404, 'No report yet.');
      const rows = await db.q('SELECT * FROM dues_accounts WHERE report_id=? ORDER BY balance_cents DESC', [cur.id]);
      const cell = (v) => { const s = v == null ? '' : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
      const lines = [['Unit', 'Owner', 'Balance', 'Days past due', 'Aging', 'Last payment', 'Note'].join(',')]
        .concat(rows.map((a) => [a.unit_label, a.owner_name, (Number(a.balance_cents) / 100).toFixed(2), a.days_past_due, a.bucket, a.last_payment_on ? String(a.last_payment_on).slice(0, 10) : '', a.note].map(cell).join(',')));
      await L.audit(req, 'dues.export', 'dues_report', cur.id);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${req.a.slug}-delinquencies-${String(cur.as_of).slice(0, 10)}.csv"`);
      res.send('﻿' + lines.join('\r\n') + '\r\n');
    }));
  },

  // Exposed for tests.
  _test: { parseCsv, rowsFromCsv, bucketOf },
};
