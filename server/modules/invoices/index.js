// Invoice approvals: management, the board or the bookkeeper sends an invoice or another payment request
// (refund, reimbursement, transfer), directors approve under the HOA's rule, then payment is recorded and
// the bookkeeper marks it entered in the books. Every step is time-stamped in invoice_events.
const db = require('../../db');
const L = require('../../lib');
const records = require('../records');
const { fail, wrap, str } = L;

const STATUS_LABELS = { pending: 'Waiting for approval', approved: 'Approved · ready to pay', rejected: 'Rejected', paid: 'Paid' };
const KINDS = { invoice: 'Vendor invoice', payment: 'Payment request' };
const CATEGORIES = ['Owner refund', 'Reimbursement', 'Transfer to reserves', 'Tax or government fee', 'Insurance premium', 'Utility', 'Other'];
// Everyone who handles money hears about approvals and rejections.
const MONEY_ROLES = ['manager', 'board', 'bookkeeper'];
const QBO_FLAGS = require('../quickbooks/plan').FLAG_TEXT;

// A cell starting with = + - @ would run as a formula in Excel, so it gets a leading apostrophe (numbers stay as they are).
const csvCell = (v) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const ymd = (v) => (v ? String(v).slice(0, 10) : '');

// Some HOAs name who must approve (for example the President and the Treasurer). Stored in settings.invoiceApprovers.
const requiredTitles = (req) => (Array.isArray(req.a.settings.invoiceApprovers) ? req.a.settings.invoiceApprovers : []).map((x) => String(x).trim()).filter(Boolean);
// The title must name the office itself as a whole word: "Treasurer" or "President & Treasurer" count,
// but not "Vice President" or "Assistant Treasurer".
const titleMatches = (title, want) => {
  const w = String(want || '').trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!title || !w) return false;
  return new RegExp(`(?<![a-z])(?<!(?:vice|assistant|asst\\.?|deputy|co)[\\s-]+)${w}(?![a-z])`, 'i').test(String(title));
};
// Is this signed-in director one of the people whose approval is required (or is there no named-approver rule)?
function mayApprove(req) {
  const need = requiredTitles(req);
  return !need.length || need.some((t) => titleMatches(req.m.title, t));
}

function neededFor(cents, rule) {
  return cents >= rule.thresholdCents ? rule.over : rule.under;
}

async function load(req, id) {
  const inv = await db.one('SELECT * FROM invoices WHERE id=? AND association_id=?', [id, req.a.id]);
  if (!inv) fail(404, 'Invoice not found.');
  return inv;
}
async function approvalsOf(id) {
  return db.q("SELECT user_id FROM invoice_events WHERE invoice_id=? AND action='approve'", [id]);
}

function view(inv, extra) {
  return {
    id: inv.id, vendor: inv.vendor, description: inv.description, amountCents: Number(inv.amount_cents), amount: L.money(inv.amount_cents),
    budgetLine: inv.budget_line, invoiceNumber: inv.invoice_number, dueOn: inv.due_on, status: inv.status, statusLabel: STATUS_LABELS[inv.status],
    kind: inv.kind || 'invoice', kindLabel: KINDS[inv.kind] || KINDS.invoice, category: inv.category,
    approvalsNeeded: inv.approvals_needed, fileId: inv.file_id, projectId: inv.project_id, paidRef: inv.paid_ref, paidAt: L.iso(inv.paid_at),
    approvedAt: L.iso(inv.approved_at), postedAt: L.iso(inv.posted_at), createdAt: L.iso(inv.created_at),
    source: inv.source || null, qboNote: inv.qbo_note || null, qboNoteError: inv.qbo_note_error || null,
    // The amount the board approved, when it is not the amount the bill shows now.
    approvedAmount: inv.approved_amount_cents != null && Number(inv.approved_amount_cents) !== Number(inv.amount_cents) ? L.money(inv.approved_amount_cents) : null,
    qboBalance: inv.source === 'qbo' && inv.qbo_balance_cents != null ? L.money(inv.qbo_balance_cents) : null,
    qboPaidAt: L.iso(inv.qbo_paid_at), qboFlag: inv.qbo_flag || null, qboFlagText: inv.qbo_flag ? (QBO_FLAGS[inv.qbo_flag] || null) : null, ...extra,
  };
}

// How many approvals a new item needs, from the HOA's saved settings (used by the QuickBooks import too).
function approvalsNeeded(settings, cents) {
  const rule = (settings && settings.invoiceRule) || { thresholdCents: 100000, under: 1, over: 2 };
  const named = (Array.isArray(settings && settings.invoiceApprovers) ? settings.invoiceApprovers : []).map((x) => String(x).trim()).filter(Boolean);
  return Math.max(neededFor(cents, rule), named.length);
}

module.exports = {
  key: 'invoices',
  approvalsNeeded,
  name: 'Invoice approvals',
  hint: 'Approve and track payments',
  visible: (req) => req.can('invoices.view'),

  async canSeeFile(req, f) { return req.can('invoices.view'); },

  async exportData(aid) {
    return {
      invoices: await db.q('SELECT * FROM invoices WHERE association_id=?', [aid]),
      invoice_events: await db.q('SELECT e.* FROM invoice_events e JOIN invoices i ON i.id=e.invoice_id WHERE i.association_id=?', [aid]),
    };
  },

  async alerts(req) {
    const out = [];
    if (req.can('invoices.approve') && mayApprove(req)) {
      const rows = await db.q(`SELECT COUNT(*) AS n FROM invoices i WHERE i.association_id=? AND i.status='pending'
        AND NOT EXISTS (SELECT 1 FROM invoice_events e WHERE e.invoice_id=i.id AND e.user_id=? AND e.action IN ('approve','reject'))`, [req.a.id, req.user.id]);
      if (rows[0].n) out.push({ tag: 'Approve', level: 'warn', text: `${rows[0].n} invoice${rows[0].n > 1 ? 's need' : ' needs'} your approval`, link: '/invoices' });
    }
    if (req.can('invoices.pay')) {
      const n = (await db.one("SELECT COUNT(*) AS n FROM invoices WHERE association_id=? AND status='approved'", [req.a.id])).n;
      if (n) out.push({ tag: 'Pay', level: 'info', text: `${n} approved item${n > 1 ? 's' : ''} ready to pay`, link: '/invoices?status=approved' });
    }
    if (req.can('invoices.post')) {
      const n = (await db.one("SELECT COUNT(*) AS n FROM invoices WHERE association_id=? AND status IN ('approved','paid') AND posted_at IS NULL", [req.a.id])).n;
      if (n) out.push({ tag: 'Books', level: 'info', text: `${n} approved item${n > 1 ? 's' : ''} not yet entered in the books`, link: '/invoices?status=unposted' });
    }
    if (req.m.role === 'bookkeeper') {
      const n = (await db.one("SELECT COUNT(*) AS n FROM invoices WHERE association_id=? AND status='pending' AND uploaded_by=?", [req.a.id, req.user.id])).n;
      if (n) out.push({ tag: 'Waiting', level: 'mute', text: `${n} of your request${n > 1 ? 's are' : ' is'} waiting for the board`, link: '/invoices?status=pending' });
    }
    return out;
  },

  routes(r) {
    r.get('/', wrap(async (req, res) => {
      req.need('invoices.view');
      const status = ['pending', 'approved', 'paid', 'rejected', 'unposted'].includes(req.query.status) ? req.query.status : null;
      const where = status === 'unposted' ? "AND i.status IN ('approved','paid') AND i.posted_at IS NULL" : status ? 'AND i.status=?' : '';
      const rows = await db.q(`SELECT i.*, (SELECT COUNT(*) FROM invoice_events e WHERE e.invoice_id=i.id AND e.action='approve') AS approvals,
          EXISTS (SELECT 1 FROM invoice_events e WHERE e.invoice_id=i.id AND e.user_id=? AND e.action IN ('approve','reject')) AS acted
        FROM invoices i WHERE i.association_id=? ${where} ORDER BY FIELD(i.status,'pending','approved','rejected','paid'), i.created_at DESC LIMIT 200`,
        status && status !== 'unposted' ? [req.user.id, req.a.id, status] : [req.user.id, req.a.id]);
      const rule = req.a.settings.invoiceRule;
      res.json({
        invoices: rows.map((i) => view(i, { approvals: i.approvals, needsMe: req.can('invoices.approve') && mayApprove(req) && i.status === 'pending' && !i.acted })),
        rule: { threshold: L.money(rule.thresholdCents), under: rule.under, over: rule.over, approvers: requiredTitles(req) },
        canUpload: req.can('invoices.upload'), canExport: req.can('invoices.export'), canPost: req.can('invoices.post'),
        categories: CATEGORIES,
      });
    }));

    // Approved and paid items as a spreadsheet for the HOA's accounting software.
    r.get('/export.csv', wrap(async (req, res) => {
      req.need('invoices.export');
      const status = ['approved', 'paid', 'unposted', 'all'].includes(req.query.status) ? req.query.status : 'approved_paid';
      const where = status === 'all' ? '' : status === 'unposted' ? "AND i.status IN ('approved','paid') AND i.posted_at IS NULL"
        : status === 'approved_paid' ? "AND i.status IN ('approved','paid')" : 'AND i.status=?';
      const params = [req.a.id];
      if (['approved', 'paid'].includes(status)) params.push(status);
      const from = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '') ? req.query.from : null;
      const to = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '') ? req.query.to : null;
      let dates = '';
      if (from) { dates += ' AND COALESCE(i.approved_at, i.created_at) >= ?'; params.push(from); }
      if (to) { dates += ' AND COALESCE(i.approved_at, i.created_at) < ? + INTERVAL 1 DAY'; params.push(to); }
      const rows = await db.q(`SELECT i.*, (SELECT GROUP_CONCAT(u.name ORDER BY e.id SEPARATOR '; ') FROM invoice_events e JOIN users u ON u.id=e.user_id
          WHERE e.invoice_id=i.id AND e.action='approve') AS approvers
        FROM invoices i WHERE i.association_id=? ${where}${dates} ORDER BY COALESCE(i.approved_at, i.created_at)`, params);
      const head = ['ID', 'Type', 'Category', 'Payee', 'Description', 'Budget line', 'Invoice number', 'Amount', 'Due date', 'Status', 'Approved on', 'Approved by', 'Paid on', 'Check or ACH', 'Entered in books'];
      const lines = [head.join(',')].concat(rows.map((i) => [i.id, KINDS[i.kind] || KINDS.invoice, i.category, i.vendor, i.description, i.budget_line, i.invoice_number,
        (Number(i.amount_cents) / 100).toFixed(2), ymd(i.due_on), STATUS_LABELS[i.status], ymd(i.approved_at), i.approvers, ymd(i.paid_at), i.paid_ref, ymd(i.posted_at)].map(csvCell).join(',')));
      await L.audit(req, 'invoice.export', 'invoice', null, { status, from, to, rows: rows.length });
      const stamp = new Date().toISOString().slice(0, 10);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${req.a.slug}-invoices-${stamp}.csv"`);
      res.send(String.fromCharCode(0xfeff) + lines.join('\r\n') + '\r\n');
    }));

    r.post('/', L.upload.single('file'), wrap(async (req, res) => {
      req.need('invoices.upload');
      const cents = L.toCents(req.body.amount);
      if (!cents) fail(400, 'Enter the amount.');
      const kind = req.body.kind === 'payment' ? 'payment' : 'invoice';
      const category = kind === 'payment' ? (CATEGORIES.includes(req.body.category) ? req.body.category : 'Other') : null;
      const needed = Math.max(neededFor(cents, req.a.settings.invoiceRule), requiredTitles(req).length);
      let fileId = null;
      if (req.file) {
        const folder = await records.folderBySlug(req.a.id, 'invoices');
        fileId = await L.saveFile(req, req.file, { folderId: folder ? folder.id : null, module: 'invoices', visibility: 'staff' });
      }
      const due = /^\d{4}-\d{2}-\d{2}$/.test(req.body.dueOn || '') ? req.body.dueOn : null;
      const rr = await db.q(`INSERT INTO invoices (association_id, kind, category, vendor, description, amount_cents, budget_line, invoice_number, due_on, approvals_needed, file_id, project_id, uploaded_by)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, [req.a.id, kind, category, str(req.body.vendor, 160, { required: true, label: kind === 'payment' ? 'Pay to' : 'Vendor' }),
        kind === 'payment' ? str(req.body.description, 255, { required: true, label: 'What the payment is for' }) : (str(req.body.description, 255) || null), cents,
        str(req.body.budgetLine, 120) || null, str(req.body.invoiceNumber, 60) || null, due, needed, fileId, Number(req.body.projectId) || null, req.user.id]);
      await db.q('INSERT INTO invoice_events (invoice_id, user_id, action) VALUES (?,?,?)', [rr.insertId, req.user.id, 'upload']);
      await L.audit(req, 'invoice.upload', 'invoice', rr.insertId, { vendor: req.body.vendor, cents, kind, category });
      await L.notifyRoles(req.a.id, ['board'], `${kind === 'payment' ? 'Payment request' : 'Invoice'} to approve: ${req.body.vendor}, ${L.money(cents)}${req.m.role === 'bookkeeper' ? ' (from the bookkeeper)' : ''}`, `/invoices/${rr.insertId}`, null, req.user.id);
      res.json({ ok: true, id: rr.insertId });
    }));

    r.get('/:id(\\d+)', wrap(async (req, res) => {
      req.need('invoices.view');
      const inv = await load(req, req.params.id);
      const events = await db.q(`SELECT e.action, e.note, e.created_at, e.user_id, u.name,
          (SELECT m.title FROM memberships m WHERE m.user_id=e.user_id AND m.association_id=? AND m.role IN ('board','manager') ORDER BY m.active DESC LIMIT 1) AS title
        FROM invoice_events e LEFT JOIN users u ON u.id=e.user_id WHERE e.invoice_id=? ORDER BY e.id`, [req.a.id, inv.id]);
      const approvals = events.filter((e) => e.action === 'approve').length;
      // Other files brought in from the bill in QuickBooks, besides the invoice's own file.
      const otherFiles = inv.source === 'qbo' ? await db.q(`SELECT f.id, f.name FROM qbo_attachments q JOIN files f ON f.id=q.file_id
        WHERE q.invoice_id=? AND q.status='saved' AND f.association_id=? AND f.archived=0 AND (? IS NULL OR f.id<>?) ORDER BY f.id`, [inv.id, req.a.id, inv.file_id, inv.file_id]) : [];
      const acted = events.some((e) => e.user_id === req.user.id && ['approve', 'reject'].includes(e.action));
      res.json({
        invoice: view(inv, { approvals, otherFiles: otherFiles.map((f) => ({ id: f.id, name: f.name })) }),
        events: events.map((e) => ({ action: e.action, note: e.note, by: e.name ? `${e.name}${e.title ? ' (' + e.title + ')' : ''}` : (!e.user_id && inv.source === 'qbo' ? 'QuickBooks' : 'Someone'), at: L.iso(e.created_at) })),
        canApprove: req.can('invoices.approve') && mayApprove(req) && inv.status === 'pending' && !acted,
        requiredApprovers: requiredTitles(req),
        canPay: req.can('invoices.pay') && inv.status === 'approved',
        canPost: req.can('invoices.post') && ['approved', 'paid'].includes(inv.status) && !inv.posted_at,
        vendorInsurance: inv.kind !== 'payment' && req.a.enabled.includes('insurance') && req.can('insurance.vendors')
          ? await require('../insurance').vendorCoverage(req.a.id, req.a.timezone, inv.vendor) : null,
      });
    }));

    // Every decision locks the invoice row, so two people acting at once can't leave the status and the history
    // disagreeing. Clicking the same action twice returns the result already recorded; a late action by someone
    // else is refused with who handled it and when.
    const lastEvent = (t, invId, actions) => t.one(`SELECT e.*, u.name FROM invoice_events e LEFT JOIN users u ON u.id=e.user_id
      WHERE e.invoice_id=? AND e.action IN (?) ORDER BY e.id DESC LIMIT 1`, [invId, actions]);
    const handled = (req, ev, what) => fail(409, `Already ${what} by ${(ev && ev.name) || 'someone else'}${ev ? ` on ${L.fmtDateTime(ev.created_at, req.a.timezone)}` : ''}.`);
    const lockInvoice = async (t, req) => {
      const inv = await t.one('SELECT * FROM invoices WHERE id=? AND association_id=? FOR UPDATE', [req.params.id, req.a.id]);
      if (!inv) fail(404, 'Invoice not found.');
      return inv;
    };

    r.post('/:id(\\d+)/approve', wrap(async (req, res) => {
      req.need('invoices.approve');
      if (!mayApprove(req)) fail(403, `In this HOA, invoices are approved by the ${requiredTitles(req).join(' and the ')}.`);
      const need = requiredTitles(req);
      const result = await db.tx(async (t) => {
        const inv = await lockInvoice(t, req);
        const mine = await t.one("SELECT action FROM invoice_events WHERE invoice_id=? AND user_id=? AND action IN ('approve','reject')", [inv.id, req.user.id]);
        if (mine && mine.action === 'approve') {
          // A repeated click: report what is already recorded.
          const n = (await t.one("SELECT COUNT(*) AS n FROM invoice_events WHERE invoice_id=? AND action='approve'", [inv.id])).n;
          return { inv, done: inv.status === 'approved' || inv.status === 'paid', n, repeat: true };
        }
        if (mine) fail(400, 'You already rejected this invoice.');
        if (inv.status === 'rejected') handled(req, await lastEvent(t, inv.id, ['reject']), 'rejected');
        if (inv.status !== 'pending') fail(409, 'This invoice is no longer waiting for approval.');
        // The app sends the amount the director was looking at. If it changed since (for example in QuickBooks),
        // the approval is refused so the new amount is seen before it is approved.
        if (req.body.amountCents != null && Number(req.body.amountCents) !== Number(inv.amount_cents)) {
          fail(409, `The amount changed to ${L.money(inv.amount_cents)} since you opened this invoice. Please look it over and approve again.`);
        }
        await t.q('INSERT INTO invoice_events (invoice_id, user_id, action, note) VALUES (?,?,?,?)', [inv.id, req.user.id, 'approve', str(req.body.note, 500) || null]);
        const n = (await t.one("SELECT COUNT(*) AS n FROM invoice_events WHERE invoice_id=? AND action='approve'", [inv.id])).n;
        // Named approvers (such as President and Treasurer) must each have approved, as well as the count being met.
        let covered = true;
        if (need.length) {
          const who = await t.q("SELECT m.title FROM invoice_events e JOIN memberships m ON m.user_id=e.user_id AND m.association_id=? AND m.active=1 WHERE e.invoice_id=? AND e.action='approve'", [req.a.id, inv.id]);
          covered = need.every((want) => who.some((w) => titleMatches(w.title, want)));
        }
        const done = n >= Math.max(inv.approvals_needed, need.length) && covered;
        let paidAlready = false;
        if (done) {
          await t.q("UPDATE invoices SET status='approved', approved_at=UTC_TIMESTAMP(), approved_amount_cents=amount_cents WHERE id=?", [inv.id]);
          await t.q('INSERT INTO invoice_events (invoice_id, user_id, action, note) VALUES (?,?,?,?)', [inv.id, null, 'approved', `Fully approved (${n} of ${Math.max(inv.approvals_needed, need.length)}) for ${L.money(inv.amount_cents)}`]);
          // Already paid in full in QuickBooks before the approval: it is paid, and stays marked as paid before approval.
          if (inv.qbo_paid_at && Number(inv.qbo_balance_cents) === 0) {
            await t.q("UPDATE invoices SET status='paid', paid_ref='Paid in QuickBooks before approval', paid_at=qbo_paid_at WHERE id=?", [inv.id]);
            await t.q('INSERT INTO invoice_events (invoice_id, user_id, action, note) VALUES (?,?,?,?)', [inv.id, null, 'paid', 'Paid in QuickBooks before approval']);
            paidAlready = true;
          }
        }
        return { inv, done, n, paidAlready };
      });
      if (!result.repeat) {
        await L.audit(req, 'invoice.approve', 'invoice', result.inv.id, { approvals: result.n });
        if (result.done) await L.notifyRoles(req.a.id, MONEY_ROLES, `${result.paidAlready ? 'Approved (already paid in QuickBooks)' : 'Approved to pay'}: ${result.inv.vendor}, ${L.money(result.inv.amount_cents)}`, `/invoices/${result.inv.id}`, null, req.user.id);
        // A bill from QuickBooks gets the approval written on it there.
        if (result.done && result.inv.source === 'qbo') await require('../quickbooks').queueNote(req.a.id, result.inv.id);
      }
      res.json({ ok: true, approved: result.done, approvals: result.n, needed: result.inv.approvals_needed, alreadyRecorded: !!result.repeat });
    }));

    r.post('/:id(\\d+)/reject', wrap(async (req, res) => {
      req.need('invoices.approve');
      const note = str(req.body.note, 500, { required: true, label: 'A reason' });
      const result = await db.tx(async (t) => {
        const inv = await lockInvoice(t, req);
        if (inv.status === 'rejected') {
          const ev = await lastEvent(t, inv.id, ['reject']);
          if (ev && ev.user_id === req.user.id) return { inv, repeat: true };
          handled(req, ev, 'rejected');
        }
        if (inv.status !== 'pending') handled(req, await lastEvent(t, inv.id, ['approved', 'paid']), inv.status === 'paid' ? 'paid' : 'approved');
        await t.q("UPDATE invoices SET status='rejected' WHERE id=?", [inv.id]);
        await t.q('INSERT INTO invoice_events (invoice_id, user_id, action, note) VALUES (?,?,?,?)', [inv.id, req.user.id, 'reject', note]);
        return { inv };
      });
      if (!result.repeat) {
        await L.audit(req, 'invoice.reject', 'invoice', result.inv.id, { note });
        await L.notifyRoles(req.a.id, MONEY_ROLES, `${result.inv.kind === 'payment' ? 'Payment request' : 'Invoice'} rejected: ${result.inv.vendor}`, `/invoices/${result.inv.id}`, note, req.user.id);
        if (result.inv.source === 'qbo') await require('../quickbooks').queueNote(req.a.id, result.inv.id);
      }
      res.json({ ok: true, alreadyRecorded: !!result.repeat });
    }));

    r.post('/:id(\\d+)/paid', wrap(async (req, res) => {
      req.need('invoices.pay');
      const ref = str(req.body.reference, 120, { required: true, label: 'Check or ACH number' });
      const result = await db.tx(async (t) => {
        const inv = await lockInvoice(t, req);
        if (inv.status === 'paid') {
          const ev = await lastEvent(t, inv.id, ['paid']);
          if (ev && ev.user_id === req.user.id && inv.paid_ref === ref) return { inv, repeat: true };
          handled(req, ev, `marked paid (${inv.paid_ref})`);
        }
        if (inv.status !== 'approved') fail(400, 'Only approved invoices can be marked paid.');
        await t.q("UPDATE invoices SET status='paid', paid_ref=?, paid_at=UTC_TIMESTAMP() WHERE id=?", [ref, inv.id]);
        await t.q('INSERT INTO invoice_events (invoice_id, user_id, action, note) VALUES (?,?,?,?)', [inv.id, req.user.id, 'paid', ref]);
        return { inv };
      });
      if (!result.repeat) await L.audit(req, 'invoice.paid', 'invoice', result.inv.id, { ref });
      res.json({ ok: true, alreadyRecorded: !!result.repeat });
    }));

    // The bookkeeper records that an approved item is entered in the accounting books.
    r.post('/:id(\\d+)/posted', wrap(async (req, res) => {
      req.need('invoices.post');
      const result = await db.tx(async (t) => {
        const inv = await lockInvoice(t, req);
        if (inv.posted_at) {
          if (inv.posted_by === req.user.id) return { inv, repeat: true };
          handled(req, await lastEvent(t, inv.id, ['posted']), 'entered in the books');
        }
        if (!['approved', 'paid'].includes(inv.status)) fail(400, 'Only approved or paid items can be entered in the books.');
        await t.q('UPDATE invoices SET posted_at=UTC_TIMESTAMP(), posted_by=? WHERE id=?', [req.user.id, inv.id]);
        await t.q('INSERT INTO invoice_events (invoice_id, user_id, action, note) VALUES (?,?,?,?)', [inv.id, req.user.id, 'posted', str(req.body.note, 500) || null]);
        return { inv };
      });
      if (!result.repeat) await L.audit(req, 'invoice.posted', 'invoice', result.inv.id);
      res.json({ ok: true, alreadyRecorded: !!result.repeat });
    }));

    // Who must approve: a list of director titles, for example President and Treasurer. Empty means any directors under the count rule.
    r.get('/approvers', wrap(async (req, res) => {
      req.need('invoices.view');
      res.json({ approvers: requiredTitles(req) });
    }));
    r.post('/approvers', wrap(async (req, res) => {
      req.need('settings.manage');
      const list = (Array.isArray(req.body.approvers) ? req.body.approvers : []).map((x) => str(x, 60)).filter(Boolean).slice(0, 5);
      const s = req.a.settings;
      s.invoiceApprovers = list;
      await db.q('UPDATE associations SET settings=? WHERE id=?', [JSON.stringify(s), req.a.id]);
      await L.audit(req, 'invoice.approvers', 'association', req.a.id, { approvers: list });
      res.json({ ok: true, approvers: list });
    }));

    r.post('/:id(\\d+)/comment', wrap(async (req, res) => {
      req.need('invoices.view');
      const inv = await load(req, req.params.id);
      await db.q('INSERT INTO invoice_events (invoice_id, user_id, action, note) VALUES (?,?,?,?)', [inv.id, req.user.id, 'comment', str(req.body.note, 500, { required: true, label: 'Comment' })]);
      res.json({ ok: true });
    }));
  },
};
