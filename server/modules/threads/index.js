// Topic threads: one conversation per topic, each with its own audience
// (board only, board + management, board + attorney, or all three). Decisions are recorded.
const db = require('../../db');
const L = require('../../lib');
const { fail, wrap, str } = L;

const ACCESS = {
  board: { label: 'Board only', roles: ['board'] },
  board_manager: { label: 'Board + management', roles: ['board', 'manager'] },
  board_attorney: { label: 'Board + attorney · privileged', roles: ['board', 'attorney'] },
  all: { label: 'Board + management + attorney', roles: ['board', 'manager', 'attorney'] },
};
const canSee = (req, t) => req.can('threads.view') && (ACCESS[t.access] || ACCESS.board).roles.some((r) => req.m.roles.includes(r));

async function load(req, id) {
  const t = await db.one('SELECT * FROM threads WHERE id=? AND association_id=?', [id, req.a.id]);
  if (!t || !canSee(req, t)) fail(404, 'Thread not found.');
  return t;
}

module.exports = {
  key: 'threads',
  name: 'Topic threads',
  nameFor: (req) => (req.m.role === 'attorney' ? 'Shared threads' : 'Topic threads'),
  hint: 'Discuss by topic, record decisions',
  visible: (req) => req.can('threads.view'),
  ACCESS,

  async canSeeFile(req, f) {
    const m = await db.one('SELECT t.* FROM thread_messages x JOIN threads t ON t.id=x.thread_id WHERE x.file_id=? AND t.association_id=?', [f.id, req.a.id]);
    return !!m && canSee(req, m);
  },

  async exportData(aid) {
    return {
      threads: await db.q('SELECT * FROM threads WHERE association_id=?', [aid]),
      thread_messages: await db.q('SELECT x.* FROM thread_messages x JOIN threads t ON t.id=x.thread_id WHERE t.association_id=?', [aid]),
    };
  },

  routes(r) {
    r.get('/', wrap(async (req, res) => {
      req.need('threads.view');
      const rows = await db.q(`SELECT t.*, (SELECT COUNT(*) FROM thread_messages x WHERE x.thread_id=t.id) AS n,
          (SELECT CONCAT(COALESCE(u.name,'Someone'), ': ', LEFT(x.body, 140)) FROM thread_messages x LEFT JOIN users u ON u.id=x.user_id WHERE x.thread_id=t.id ORDER BY x.id DESC LIMIT 1) AS last
        FROM threads t WHERE t.association_id=? AND t.archived=0 ORDER BY t.last_activity_at DESC`, [req.a.id]);
      res.json({
        threads: rows.filter((t) => canSee(req, t)).map((t) => ({ id: t.id, topic: t.topic, access: t.access, accessLabel: ACCESS[t.access].label, messages: t.n, last: t.last, decided: !!t.decision, lastActivity: L.iso(t.last_activity_at) })),
        accessOptions: Object.entries(ACCESS).map(([k, v]) => ({ key: k, label: v.label })),
        canCreate: req.can('threads.create'),
      });
    }));

    r.post('/', wrap(async (req, res) => {
      req.need('threads.create');
      const access = ACCESS[req.body.access] ? req.body.access : 'board';
      const topic = str(req.body.topic, 160, { required: true, label: 'Topic' });
      const rr = await db.q('INSERT INTO threads (association_id, topic, access, created_by) VALUES (?,?,?,?)', [req.a.id, topic, access, req.user.id]);
      const body = str(req.body.body, 8000);
      if (body) await db.q('INSERT INTO thread_messages (thread_id, user_id, body) VALUES (?,?,?)', [rr.insertId, req.user.id, body]);
      await L.audit(req, 'thread.create', 'thread', rr.insertId, { topic, access });
      const others = ACCESS[access].roles.filter((x) => x !== 'board');
      if (others.length) await L.notifyRoles(req.a.id, others, `New topic shared with you: ${topic}`, `/threads/${rr.insertId}`, null, req.user.id);
      res.json({ ok: true, id: rr.insertId });
    }));

    r.get('/:id(\\d+)', wrap(async (req, res) => {
      const t = await load(req, req.params.id);
      const msgs = await db.q(`SELECT x.id, x.body, x.file_id, x.created_at, x.user_id, u.name, f.name AS file_name,
          (SELECT m.role FROM memberships m WHERE m.user_id=x.user_id AND m.association_id=? ORDER BY FIELD(m.role,'board','manager','attorney','owner','tenant') LIMIT 1) AS role,
          (SELECT m.title FROM memberships m WHERE m.user_id=x.user_id AND m.association_id=? AND m.title IS NOT NULL LIMIT 1) AS title
        FROM thread_messages x LEFT JOIN users u ON u.id=x.user_id LEFT JOIN files f ON f.id=x.file_id WHERE x.thread_id=? ORDER BY x.id`, [req.a.id, req.a.id, t.id]);
      const decider = t.decided_by ? await db.one('SELECT name FROM users WHERE id=?', [t.decided_by]) : null;
      res.json({
        thread: { id: t.id, topic: t.topic, access: t.access, accessLabel: ACCESS[t.access].label, decision: t.decision, decidedAt: L.iso(t.decided_at), decidedBy: decider && decider.name },
        messages: msgs.map((x) => ({ id: x.id, body: x.body, by: x.name || 'Someone', role: x.role, title: x.title, mine: x.user_id === req.user.id, at: L.iso(x.created_at), fileId: x.file_id, fileName: x.file_name })),
        accessOptions: Object.entries(ACCESS).map(([k, v]) => ({ key: k, label: v.label })),
        canDecide: req.can('threads.decide'), canChangeAccess: req.can('threads.create'),
      });
    }));

    r.post('/:id(\\d+)/messages', L.upload.single('file'), wrap(async (req, res) => {
      const t = await load(req, req.params.id);
      const body = str(req.body.body, 8000);
      if (!body && !req.file) fail(400, 'Write a message or attach a file.');
      const fileId = req.file ? await L.saveFile(req, req.file, { module: 'threads', visibility: 'board' }) : null;
      await db.q('INSERT INTO thread_messages (thread_id, user_id, body, file_id) VALUES (?,?,?,?)', [t.id, req.user.id, body || '(attachment)', fileId]);
      await db.q('UPDATE threads SET last_activity_at=UTC_TIMESTAMP() WHERE id=?', [t.id]);
      const people = await db.q(`SELECT DISTINCT user_id FROM memberships WHERE association_id=? AND active=1 AND role IN (?) AND user_id<>?`, [req.a.id, ACCESS[t.access].roles, req.user.id]);
      for (const p of people) await L.notifyUser(req.a.id, p.user_id, `${req.user.name} in "${t.topic}"`, `/threads/${t.id}`, body.slice(0, 200));
      res.json({ ok: true });
    }));

    r.post('/:id(\\d+)/decision', wrap(async (req, res) => {
      req.need('threads.decide');
      const t = await load(req, req.params.id);
      const decision = str(req.body.decision, 2000, { required: true, label: 'The decision' });
      await db.q('UPDATE threads SET decision=?, decided_at=UTC_TIMESTAMP(), decided_by=?, last_activity_at=UTC_TIMESTAMP() WHERE id=?', [decision, req.user.id, t.id]);
      await db.q('INSERT INTO thread_messages (thread_id, user_id, body) VALUES (?,?,?)', [t.id, req.user.id, `Decision recorded: ${decision}`]);
      await L.audit(req, 'thread.decision', 'thread', t.id, { decision, previous: t.decision });
      res.json({ ok: true });
    }));

    r.post('/:id(\\d+)/access', wrap(async (req, res) => {
      req.need('threads.create');
      const t = await load(req, req.params.id);
      const access = ACCESS[req.body.access] ? req.body.access : null;
      if (!access) fail(400, 'Pick who can see this thread.');
      await db.q('UPDATE threads SET access=? WHERE id=?', [access, t.id]);
      await db.q('INSERT INTO thread_messages (thread_id, user_id, body) VALUES (?,?,?)', [t.id, req.user.id, `Changed who can see this thread to: ${ACCESS[access].label}`]);
      await L.audit(req, 'thread.access', 'thread', t.id, { from: t.access, to: access });
      res.json({ ok: true });
    }));

    r.post('/:id(\\d+)/archive', wrap(async (req, res) => {
      req.need('threads.create');
      const t = await load(req, req.params.id);
      await db.q('UPDATE threads SET archived=1 WHERE id=?', [t.id]);
      await L.audit(req, 'thread.archive', 'thread', t.id);
      res.json({ ok: true });
    }));
  },
};
