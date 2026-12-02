// Projects & quotes: track upcoming, in-progress and completed projects, collect and compare quotes,
// record the board's choice, and keep a timeline. Owners see status; quotes stay with the board and management.
const db = require('../../db');
const L = require('../../lib');
const records = require('../records');
const { fail, wrap, str } = L;

const STAGES = ['upcoming', 'progress', 'done', 'cancelled'];
const dateOrNull = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : null);
const daysUntil = (d) => (d ? Math.ceil((new Date(d + 'T23:59:59Z').getTime() - Date.now()) / 86400000) : null);

async function load(req, id) {
  const p = await db.one('SELECT * FROM projects WHERE id=? AND association_id=?', [id, req.a.id]);
  if (!p) fail(404, 'Project not found.');
  return p;
}
async function event(projectId, userId, text) {
  await db.q('INSERT INTO project_events (project_id, user_id, text) VALUES (?,?,?)', [projectId, userId, text.slice(0, 500)]);
}
const seesQuotes = (req) => req.can('projects.quotes') || (req.can('projects.view') && req.a.settings.projects.ownersSeeQuotes);

function statusOf(p, quoteCount) {
  if (p.stage === 'done') return { text: 'Completed', level: 'ok' };
  if (p.stage === 'cancelled') return { text: 'Cancelled', level: 'mute' };
  if (p.stage === 'progress') return { text: 'In progress', level: 'info' };
  if (p.selected_quote_id) return { text: 'Quote approved · ready to schedule', level: 'ok' };
  if (quoteCount < p.quotes_wanted) return { text: `Collecting quotes · ${quoteCount} of ${p.quotes_wanted}`, level: 'warn' };
  return { text: 'Ready for board decision', level: 'warn' };
}

module.exports = {
  key: 'projects',
  name: 'Projects & quotes',
  nameFor: (req) => (['owner', 'tenant'].includes(req.m.role) ? 'Community projects' : 'Projects & quotes'),
  hint: 'Quotes, decisions, progress',
  hintFor: (req) => (['owner', 'tenant'].includes(req.m.role) ? "What's planned and underway" : null),
  visible: (req) => req.can('projects.view'),

  async canSeeFile(req, f) { return seesQuotes(req); },

  async exportData(aid) {
    return {
      projects: await db.q('SELECT * FROM projects WHERE association_id=?', [aid]),
      project_quotes: await db.q('SELECT q.* FROM project_quotes q JOIN projects p ON p.id=q.project_id WHERE p.association_id=?', [aid]),
      project_events: await db.q('SELECT e.* FROM project_events e JOIN projects p ON p.id=e.project_id WHERE p.association_id=?', [aid]),
    };
  },

  async alerts(req) {
    if (!req.can('projects.quotes')) return [];
    const out = [];
    const rows = await db.q(`SELECT p.*, (SELECT COUNT(*) FROM project_quotes q WHERE q.project_id=p.id AND q.withdrawn=0) AS qn
      FROM projects p WHERE p.association_id=? AND p.stage='upcoming' AND p.selected_quote_id IS NULL`, [req.a.id]);
    for (const p of rows) {
      if (req.can('projects.select') && p.qn >= p.quotes_wanted) out.push({ tag: 'Quotes', level: 'warn', text: `${p.name}: ${p.qn} quotes ready for a board decision`, link: `/projects/${p.id}` });
      else if (!req.can('projects.select') && p.qn < p.quotes_wanted) out.push({ tag: 'Quotes', level: 'warn', text: `${p.name}: needs ${p.quotes_wanted - p.qn} more quote${p.quotes_wanted - p.qn > 1 ? 's' : ''}`, link: `/projects/${p.id}` });
    }
    const soon = await db.q(`SELECT q.vendor, q.expires_on, p.id, p.name FROM project_quotes q JOIN projects p ON p.id=q.project_id
      WHERE p.association_id=? AND p.stage='upcoming' AND p.selected_quote_id IS NULL AND q.withdrawn=0 AND q.expires_on BETWEEN CURDATE() AND CURDATE() + INTERVAL 14 DAY`, [req.a.id]);
    for (const s of soon) out.push({ tag: 'Expiring', level: 'info', text: `${s.vendor} quote for ${s.name} expires ${L.fmtDate(s.expires_on, req.a.timezone)}`, link: `/projects/${s.id}` });
    return out;
  },

  routes(r) {
    r.get('/', wrap(async (req, res) => {
      req.need('projects.view');
      const rows = await db.q(`SELECT p.*, (SELECT COUNT(*) FROM project_quotes q WHERE q.project_id=p.id AND q.withdrawn=0) AS qn,
          (SELECT MIN(amount_cents) FROM project_quotes q WHERE q.project_id=p.id AND q.withdrawn=0) AS low,
          (SELECT amount_cents FROM project_quotes q WHERE q.id=p.selected_quote_id) AS sel
        FROM projects p WHERE p.association_id=? ORDER BY p.created_at DESC`, [req.a.id]);
      const q = seesQuotes(req);
      res.json({
        projects: rows.map((p) => {
          const st = statusOf(p, p.qn);
          const cost = p.stage === 'done' ? p.final_cost_cents : p.sel;
          return {
            id: p.id, name: p.name, stage: p.stage, funding: p.funding, budget: p.budget_cents != null ? L.money(p.budget_cents) : null,
            statusText: st.text, level: st.level, statusNote: p.status_note,
            cost: cost != null ? L.money(cost) : null, lowQuote: q && p.low != null ? L.money(p.low) : null,
          };
        }),
        canManage: req.can('projects.manage'),
      });
    }));

    r.post('/', wrap(async (req, res) => {
      req.need('projects.manage');
      const rr = await db.q('INSERT INTO projects (association_id, name, scope, funding, budget_cents, quotes_wanted, created_by) VALUES (?,?,?,?,?,?,?)',
        [req.a.id, str(req.body.name, 160, { required: true, label: 'Project name' }), str(req.body.scope, 4000) || null, str(req.body.funding, 120) || null,
          req.body.budget ? L.toCents(req.body.budget) : null, Math.max(1, Math.min(10, Number(req.body.quotesWanted) || 3)), req.user.id]);
      await event(rr.insertId, req.user.id, 'Project created');
      await L.audit(req, 'project.create', 'project', rr.insertId, { name: req.body.name });
      res.json({ ok: true, id: rr.insertId });
    }));

    r.get('/:id(\\d+)', wrap(async (req, res) => {
      req.need('projects.view');
      const p = await load(req, req.params.id);
      const quotes = await db.q('SELECT q.*, u.name AS added_by_name FROM project_quotes q LEFT JOIN users u ON u.id=q.added_by WHERE q.project_id=? AND q.withdrawn=0 ORDER BY q.amount_cents', [p.id]);
      const events = await db.q('SELECT e.text, e.created_at, u.name FROM project_events e LEFT JOIN users u ON u.id=e.user_id WHERE e.project_id=? ORDER BY e.id', [p.id]);
      const st = statusOf(p, quotes.length);
      const sel = quotes.find((x) => x.id === p.selected_quote_id);
      const low = quotes.length ? Math.min(...quotes.map((x) => Number(x.amount_cents))) : null;
      const q = seesQuotes(req);
      const upcomingOpen = p.stage === 'upcoming' && !p.selected_quote_id;
      res.json({
        project: {
          id: p.id, name: p.name, scope: p.scope, funding: p.funding, budget: p.budget_cents != null ? L.money(p.budget_cents) : null, budgetRaw: p.budget_cents != null ? p.budget_cents / 100 : '',
          quotesWanted: p.quotes_wanted, stage: p.stage, statusText: st.text, level: st.level, statusNote: p.status_note,
          approvedCost: sel ? L.money(sel.amount_cents) : null, finalCost: p.final_cost_cents != null ? L.money(p.final_cost_cents) : null,
          startedAt: L.iso(p.started_at), completedAt: L.iso(p.completed_at),
        },
        quotes: q ? quotes.map((x) => ({
          id: x.id, vendor: x.vendor, amount: L.money(x.amount_cents), amountCents: Number(x.amount_cents), receivedOn: x.received_on, expiresOn: x.expires_on,
          expiresInDays: daysUntil(x.expires_on), scopeNote: x.scope_note, fileId: x.file_id, addedBy: x.added_by_name,
          lowest: quotes.length > 1 && Number(x.amount_cents) === low, selected: x.id === p.selected_quote_id,
          overBudget: p.budget_cents != null && Number(x.amount_cents) > Number(p.budget_cents),
        })) : null,
        timeline: events.map((e) => ({ text: e.text, by: e.name, at: L.iso(e.created_at) })),
        can: {
          addQuote: req.can('projects.manage') && upcomingOpen,
          select: req.can('projects.select') && upcomingOpen,
          start: req.can('projects.manage') && p.stage === 'upcoming' && !!p.selected_quote_id,
          complete: req.can('projects.manage') && p.stage === 'progress',
          edit: req.can('projects.manage'),
          cancel: req.can('projects.manage') && ['upcoming', 'progress'].includes(p.stage),
        },
      });
    }));

    r.post('/:id(\\d+)', wrap(async (req, res) => {
      req.need('projects.manage');
      const p = await load(req, req.params.id);
      await db.q('UPDATE projects SET name=?, scope=?, funding=?, budget_cents=?, quotes_wanted=?, status_note=? WHERE id=?', [
        str(req.body.name, 160) || p.name, req.body.scope !== undefined ? str(req.body.scope, 4000) : p.scope, req.body.funding !== undefined ? str(req.body.funding, 120) : p.funding,
        req.body.budget !== undefined ? (req.body.budget === '' ? null : L.toCents(req.body.budget)) : p.budget_cents,
        req.body.quotesWanted ? Math.max(1, Math.min(10, Number(req.body.quotesWanted))) : p.quotes_wanted,
        req.body.statusNote !== undefined ? str(req.body.statusNote, 255) : p.status_note, p.id]);
      if (req.body.statusNote) await event(p.id, req.user.id, `Update: ${str(req.body.statusNote, 255)}`);
      await L.audit(req, 'project.update', 'project', p.id);
      res.json({ ok: true });
    }));

    r.post('/:id(\\d+)/quotes', L.upload.single('file'), wrap(async (req, res) => {
      req.need('projects.manage');
      const p = await load(req, req.params.id);
      if (p.stage !== 'upcoming' || p.selected_quote_id) fail(400, 'Quotes can only be added before the board picks one.');
      const cents = L.toCents(req.body.amount);
      if (!cents) fail(400, 'Enter the quote amount.');
      let fileId = null;
      if (req.file) {
        const folder = await records.folderBySlug(req.a.id, 'contracts');
        fileId = await L.saveFile(req, req.file, { folderId: folder ? folder.id : null, module: 'projects', visibility: 'staff' });
      }
      const vendor = str(req.body.vendor, 160, { required: true, label: 'Vendor' });
      const rr = await db.q('INSERT INTO project_quotes (project_id, vendor, amount_cents, received_on, expires_on, scope_note, file_id, added_by) VALUES (?,?,?,?,?,?,?,?)',
        [p.id, vendor, cents, dateOrNull(req.body.receivedOn) || new Date().toISOString().slice(0, 10), dateOrNull(req.body.expiresOn), str(req.body.scopeNote, 500) || null, fileId, req.user.id]);
      await event(p.id, req.user.id, `Quote added: ${vendor}, ${L.money(cents)}`);
      await L.audit(req, 'project.quote.add', 'project_quote', rr.insertId, { projectId: p.id, vendor, cents });
      const qn = (await db.one('SELECT COUNT(*) AS n FROM project_quotes WHERE project_id=? AND withdrawn=0', [p.id])).n;
      if (qn >= p.quotes_wanted) await L.notifyRoles(req.a.id, ['board'], `${p.name}: ${qn} quotes ready for your decision`, `/projects/${p.id}`, null, req.user.id);
      res.json({ ok: true, id: rr.insertId });
    }));

    r.post('/:id(\\d+)/quotes/:qid(\\d+)/withdraw', wrap(async (req, res) => {
      req.need('projects.manage');
      const p = await load(req, req.params.id);
      if (p.selected_quote_id === Number(req.params.qid)) fail(400, 'That quote was selected by the board.');
      const q = await db.one('SELECT * FROM project_quotes WHERE id=? AND project_id=?', [req.params.qid, p.id]);
      if (!q) fail(404, 'Quote not found.');
      await db.q('UPDATE project_quotes SET withdrawn=1 WHERE id=?', [q.id]);
      await event(p.id, req.user.id, `Quote removed: ${q.vendor}`);
      await L.audit(req, 'project.quote.withdraw', 'project_quote', q.id);
      res.json({ ok: true });
    }));

    r.post('/:id(\\d+)/select', wrap(async (req, res) => {
      req.need('projects.select');
      const p = await load(req, req.params.id);
      if (p.stage !== 'upcoming' || p.selected_quote_id) fail(400, 'A quote is already selected.');
      const q = await db.one('SELECT * FROM project_quotes WHERE id=? AND project_id=? AND withdrawn=0', [req.body.quoteId, p.id]);
      if (!q) fail(404, 'Quote not found.');
      await db.q('UPDATE projects SET selected_quote_id=? WHERE id=?', [q.id, p.id]);
      await event(p.id, req.user.id, `Board selected ${q.vendor}, ${L.money(q.amount_cents)}${req.body.note ? ' · ' + str(req.body.note, 200) : ''}`);
      await L.audit(req, 'project.select', 'project', p.id, { quoteId: q.id, vendor: q.vendor, cents: q.amount_cents });
      await L.notifyRoles(req.a.id, ['manager', 'board'], `${p.name}: board selected ${q.vendor}`, `/projects/${p.id}`, null, req.user.id);
      res.json({ ok: true });
    }));

    r.post('/:id(\\d+)/stage', wrap(async (req, res) => {
      req.need('projects.manage');
      const p = await load(req, req.params.id);
      const to = String(req.body.stage || '');
      if (!STAGES.includes(to)) fail(400, 'Unknown stage.');
      if (to === 'progress') {
        if (!(p.stage === 'upcoming' && p.selected_quote_id)) fail(400, 'Select a quote before starting.');
        await db.q("UPDATE projects SET stage='progress', started_at=UTC_TIMESTAMP() WHERE id=?", [p.id]);
        await event(p.id, req.user.id, 'Work started');
      } else if (to === 'done') {
        if (p.stage !== 'progress') fail(400, 'Only projects in progress can be completed.');
        const sel = p.selected_quote_id ? await db.one('SELECT amount_cents FROM project_quotes WHERE id=?', [p.selected_quote_id]) : null;
        const final = req.body.finalCost !== undefined && req.body.finalCost !== '' ? L.toCents(req.body.finalCost) : (sel ? sel.amount_cents : null);
        await db.q("UPDATE projects SET stage='done', completed_at=UTC_TIMESTAMP(), final_cost_cents=? WHERE id=?", [final, p.id]);
        await event(p.id, req.user.id, `Completed${final != null ? ', final cost ' + L.money(final) : ''}`);
      } else if (to === 'cancelled') {
        await db.q("UPDATE projects SET stage='cancelled' WHERE id=?", [p.id]);
        await event(p.id, req.user.id, `Cancelled${req.body.note ? ': ' + str(req.body.note, 200) : ''}`);
      } else {
        await db.q("UPDATE projects SET stage='upcoming' WHERE id=?", [p.id]);
        await event(p.id, req.user.id, 'Moved back to upcoming');
      }
      await L.audit(req, 'project.stage', 'project', p.id, { to });
      res.json({ ok: true });
    }));
  },
};
