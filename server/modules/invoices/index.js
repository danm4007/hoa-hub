// Invoice approvals: management or the board uploads an invoice, directors approve under the HOA's rule,
// then payment is recorded. Every step is time-stamped in invoice_events.
const db = require('../../db');
const L = require('../../lib');
const records = require('../records');
const { fail, wrap, str } = L;

const STATUS_LABELS = { pending: 'Waiting for approval', approved: 'Approved · ready to pay', rejected: 'Rejected', paid: 'Paid' };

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
    approvalsNeeded: inv.approvals_needed, fileId: inv.file_id, projectId: inv.project_id, paidRef: inv.paid_ref, paidAt: L.iso(inv.paid_at), createdAt: L.iso(inv.created_at), ...extra,
  };
}

module.exports = {
  key: 'invoices',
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
    if (req.can('invoices.approve')) {
      const rows = await db.q(`SELECT COUNT(*) AS n FROM invoices i WHERE i.association_id=? AND i.status='pending'
        AND NOT EXISTS (SELECT 1 FROM invoice_events e WHERE e.invoice_id=i.id AND e.user_id=? AND e.action IN ('approve','reject'))`, [req.a.id, req.user.id]);
      if (rows[0].n) out.push({ tag: 'Approve', level: 'warn', text: `${rows[0].n} invoice${rows[0].n > 1 ? 's need' : ' needs'} your approval`, link: '/invoices' });
    }
    if (req.can('invoices.pay')) {
      const n = (await db.one("SELECT COUNT(*) AS n FROM invoices WHERE association_id=? AND status='approved'", [req.a.id])).n;
      if (n) out.push({ tag: 'Pay', level: 'info', text: `${n} approved invoice${n > 1 ? 's' : ''} ready to pay`, link: '/invoices?status=approved' });
    }
    return out;
  },

  routes(r) {
    r.get('/', wrap(async (req, res) => {
      req.need('invoices.view');
      const status = ['pending', 'approved', 'paid', 'rejected'].includes(req.query.status) ? req.query.status : null;
      const rows = await db.q(`SELECT i.*, (SELECT COUNT(*) FROM invoice_events e WHERE e.invoice_id=i.id AND e.action='approve') AS approvals,
          EXISTS (SELECT 1 FROM invoice_events e WHERE e.invoice_id=i.id AND e.user_id=? AND e.action IN ('approve','reject')) AS acted
        FROM invoices i WHERE i.association_id=? ${status ? 'AND i.status=?' : ''} ORDER BY FIELD(i.status,'pending','approved','rejected','paid'), i.created_at DESC LIMIT 200`,
        status ? [req.user.id, req.a.id, status] : [req.user.id, req.a.id]);
      const rule = req.a.settings.invoiceRule;
      res.json({
        invoices: rows.map((i) => view(i, { approvals: i.approvals, needsMe: req.can('invoices.approve') && i.status === 'pending' && !i.acted })),
        rule: { threshold: L.money(rule.thresholdCents), under: rule.under, over: rule.over },
        canUpload: req.can('invoices.upload'),
      });
    }));

    r.post('/', L.upload.single('file'), wrap(async (req, res) => {
      req.need('invoices.upload');
      const cents = L.toCents(req.body.amount);
      if (!cents) fail(400, 'Enter the invoice amount.');
      const needed = neededFor(cents, req.a.settings.invoiceRule);
      let fileId = null;
      if (req.file) {
        const folder = await records.folderBySlug(req.a.id, 'invoices');
        fileId = await L.saveFile(req, req.file, { folderId: folder ? folder.id : null, module: 'invoices', visibility: 'staff' });
      }
      const due = /^\d{4}-\d{2}-\d{2}$/.test(req.body.dueOn || '') ? req.body.dueOn : null;
      const rr = await db.q(`INSERT INTO invoices (association_id, vendor, description, amount_cents, budget_line, invoice_number, due_on, approvals_needed, file_id, project_id, uploaded_by)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`, [req.a.id, str(req.body.vendor, 160, { required: true, label: 'Vendor' }), str(req.body.description, 255) || null, cents,
        str(req.body.budgetLine, 120) || null, str(req.body.invoiceNumber, 60) || null, due, needed, fileId, Number(req.body.projectId) || null, req.user.id]);
      await db.q('INSERT INTO invoice_events (invoice_id, user_id, action) VALUES (?,?,?)', [rr.insertId, req.user.id, 'upload']);
      await L.audit(req, 'invoice.upload', 'invoice', rr.insertId, { vendor: req.body.vendor, cents });
      await L.notifyRoles(req.a.id, ['board'], `Invoice to approve: ${req.body.vendor}, ${L.money(cents)}`, `/invoices/${rr.insertId}`, null, req.user.id);
      res.json({ ok: true, id: rr.insertId });
    }));

    r.get('/:id(\\d+)', wrap(async (req, res) => {
      req.need('invoices.view');
      const inv = await load(req, req.params.id);
      const events = await db.q(`SELECT e.action, e.note, e.created_at, e.user_id, u.name,
          (SELECT m.title FROM memberships m WHERE m.user_id=e.user_id AND m.association_id=? AND m.role IN ('board','manager') ORDER BY m.active DESC LIMIT 1) AS title
        FROM invoice_events e LEFT JOIN users u ON u.id=e.user_id WHERE e.invoice_id=? ORDER BY e.id`, [req.a.id, inv.id]);
      const approvals = events.filter((e) => e.action === 'approve').length;
      const acted = events.some((e) => e.user_id === req.user.id && ['approve', 'reject'].includes(e.action));
      res.json({
        invoice: view(inv, { approvals }),
        events: events.map((e) => ({ action: e.action, note: e.note, by: e.name ? `${e.name}${e.title ? ' (' + e.title + ')' : ''}` : 'Someone', at: L.iso(e.created_at) })),
        canApprove: req.can('invoices.approve') && inv.status === 'pending' && !acted,
        canPay: req.can('invoices.pay') && inv.status === 'approved',
      });
    }));

    r.post('/:id(\\d+)/approve', wrap(async (req, res) => {
      req.need('invoices.approve');
      const result = await db.tx(async (t) => {
        const inv = await t.one('SELECT * FROM invoices WHERE id=? AND association_id=? FOR UPDATE', [req.params.id, req.a.id]);
        if (!inv) fail(404, 'Invoice not found.');
        if (inv.status !== 'pending') fail(400, 'This invoice is no longer waiting for approval.');
        const mine = await t.one("SELECT id FROM invoice_events WHERE invoice_id=? AND user_id=? AND action IN ('approve','reject')", [inv.id, req.user.id]);
        if (mine) fail(400, 'You already acted on this invoice.');
        await t.q('INSERT INTO invoice_events (invoice_id, user_id, action, note) VALUES (?,?,?,?)', [inv.id, req.user.id, 'approve', str(req.body.note, 500) || null]);
        const n = (await t.one("SELECT COUNT(*) AS n FROM invoice_events WHERE invoice_id=? AND action='approve'", [inv.id])).n;
        const done = n >= inv.approvals_needed;
        if (done) {
          await t.q("UPDATE invoices SET status='approved' WHERE id=?", [inv.id]);
          await t.q('INSERT INTO invoice_events (invoice_id, user_id, action, note) VALUES (?,?,?,?)', [inv.id, null, 'approved', `Fully approved (${n} of ${inv.approvals_needed})`]);
        }
        return { inv, done, n };
      });
      await L.audit(req, 'invoice.approve', 'invoice', result.inv.id, { approvals: result.n });
      if (result.done) await L.notifyRoles(req.a.id, ['manager', 'board'], `Approved to pay: ${result.inv.vendor}, ${L.money(result.inv.amount_cents)}`, `/invoices/${result.inv.id}`, null, req.user.id);
      res.json({ ok: true, approved: result.done, approvals: result.n, needed: result.inv.approvals_needed });
    }));

    r.post('/:id(\\d+)/reject', wrap(async (req, res) => {
      req.need('invoices.approve');
      const note = str(req.body.note, 500, { required: true, label: 'A reason' });
      const inv = await load(req, req.params.id);
      if (inv.status !== 'pending') fail(400, 'This invoice is no longer waiting for approval.');
      await db.q("UPDATE invoices SET status='rejected' WHERE id=?", [inv.id]);
      await db.q('INSERT INTO invoice_events (invoice_id, user_id, action, note) VALUES (?,?,?,?)', [inv.id, req.user.id, 'reject', note]);
      await L.audit(req, 'invoice.reject', 'invoice', inv.id, { note });
      await L.notifyRoles(req.a.id, ['manager', 'board'], `Invoice rejected: ${inv.vendor}`, `/invoices/${inv.id}`, note, req.user.id);
      res.json({ ok: true });
    }));

    r.post('/:id(\\d+)/paid', wrap(async (req, res) => {
      req.need('invoices.pay');
      const inv = await load(req, req.params.id);
      if (inv.status !== 'approved') fail(400, 'Only approved invoices can be marked paid.');
      const ref = str(req.body.reference, 120, { required: true, label: 'Check or ACH number' });
      await db.q("UPDATE invoices SET status='paid', paid_ref=?, paid_at=UTC_TIMESTAMP() WHERE id=?", [ref, inv.id]);
      await db.q('INSERT INTO invoice_events (invoice_id, user_id, action, note) VALUES (?,?,?,?)', [inv.id, req.user.id, 'paid', ref]);
      await L.audit(req, 'invoice.paid', 'invoice', inv.id, { ref });
      res.json({ ok: true });
    }));

    r.post('/:id(\\d+)/comment', wrap(async (req, res) => {
      req.need('invoices.view');
      const inv = await load(req, req.params.id);
      await db.q('INSERT INTO invoice_events (invoice_id, user_id, action, note) VALUES (?,?,?,?)', [inv.id, req.user.id, 'comment', str(req.body.note, 500, { required: true, label: 'Comment' })]);
      res.json({ ok: true });
    }));
  },
};
