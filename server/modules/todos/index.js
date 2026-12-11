// To-do list: actions the board and the property manager need to take, with who, by when, and a link to the topic.
// Open items appear in "Needs attention" on Home for the people who can see them (top 10, most urgent first).
const db = require('../../db');
const L = require('../../lib');
const { fail, wrap, str } = L;

const AUDIENCES = { board: { label: 'Board only', roles: ['board'] }, board_manager: { label: 'Board + management', roles: ['board', 'manager'] } };
const MAX_ALERTS = 10;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ymd = (v) => (v ? String(v).slice(0, 10) : null);

const todayIn = (tz) => { try { return new Date().toLocaleDateString('en-CA', { timeZone: tz }); } catch { return new Date().toISOString().slice(0, 10); } };
const shortDate = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const daysBetween = (a, b) => Math.round((new Date(`${b}T12:00:00Z`) - new Date(`${a}T12:00:00Z`)) / 86400000);

// What each role may see: managers see only items shared with them.
const visibleAudiences = (req) => Object.keys(AUDIENCES).filter((k) => AUDIENCES[k].roles.includes(req.m.role));

function view(t, today) {
  const due = ymd(t.due_on);
  const days = due ? daysBetween(today, due) : null;
  return {
    id: t.id, title: t.title, detail: t.detail, audience: t.audience, audienceLabel: (AUDIENCES[t.audience] || AUDIENCES.board).label,
    owner: t.owner_label, dueOn: due, daysLeft: days, overdue: !t.done_at && days !== null && days < 0,
    priority: t.priority, link: t.link, done: !!t.done_at, doneAt: L.iso(t.done_at), doneBy: t.done_by_name || null, doneNote: t.done_note,
  };
}

module.exports = {
  key: 'todos',
  name: 'To-do list',
  hint: 'Who does what, by when',
  visible: (req) => req.can('todos.view'),

  async exportData(aid) { return { todos: await db.q('SELECT * FROM todos WHERE association_id=?', [aid]) }; },

  async alerts(req) {
    if (!req.can('todos.view')) return [];
    const aud = visibleAudiences(req);
    if (!aud.length) return [];
    const today = todayIn(req.a.timezone);
    const rows = await db.q(`SELECT * FROM todos WHERE association_id=? AND done_at IS NULL AND audience IN (?)
      ORDER BY (due_on IS NOT NULL AND due_on < ?) DESC, priority ASC, due_on IS NULL, due_on ASC, id ASC`, [req.a.id, aud, today]);
    const out = rows.slice(0, MAX_ALERTS).map((t) => {
      const due = ymd(t.due_on), days = due ? daysBetween(today, due) : null;
      const level = days !== null && days < 0 ? 'bad' : days !== null && days <= 7 ? 'warn' : 'info';
      const tag = days !== null && days < 0 ? 'Overdue' : 'To do';
      const when = due ? ` · ${days < 0 ? 'was due' : 'due'} ${shortDate(due)}` : '';
      return { tag, level, text: `${t.owner_label ? `${t.owner_label}: ` : ''}${t.title}${when}`, link: t.link || '/todos' };
    });
    if (rows.length > MAX_ALERTS) out.push({ tag: 'To do', level: 'mute', text: `${rows.length - MAX_ALERTS} more on the to-do list`, link: '/todos' });
    return out;
  },

  routes(r) {
    r.get('/', wrap(async (req, res) => {
      req.need('todos.view');
      const today = todayIn(req.a.timezone);
      const rows = await db.q(`SELECT t.*, u.name AS done_by_name FROM todos t LEFT JOIN users u ON u.id=t.done_by
        WHERE t.association_id=? AND t.audience IN (?) ORDER BY (t.done_at IS NOT NULL), (t.due_on IS NOT NULL AND t.due_on < ?) DESC, t.priority, t.due_on IS NULL, t.due_on, t.id LIMIT 500`,
        [req.a.id, visibleAudiences(req), today]);
      res.json({
        items: rows.map((t) => view(t, today)), canManage: req.can('todos.manage'), canDone: req.can('todos.done'), canAddQuietly: !!req.creator,
        audiences: Object.entries(AUDIENCES).map(([key, v]) => ({ key, label: v.label })),
      });
    }));

    r.post('/', wrap(async (req, res) => {
      req.need('todos.manage');
      const audience = AUDIENCES[req.body.audience] ? req.body.audience : 'board_manager';
      const title = str(req.body.title, 200, { required: true, label: 'What needs to be done' });
      const due = DATE.test(req.body.dueOn || '') ? req.body.dueOn : null;
      const priority = Math.max(1, Math.min(9, Number(req.body.priority) || 5));
      const link = /^\/[A-Za-z0-9/_?=&.-]*$/.test(req.body.link || '') ? req.body.link : null;
      const rr = await db.q('INSERT INTO todos (association_id, title, detail, audience, owner_label, due_on, priority, link, created_by) VALUES (?,?,?,?,?,?,?,?,?)',
        [req.a.id, title, str(req.body.detail, 4000) || null, audience, str(req.body.owner, 80) || null, due, priority, link, req.user.id]);
      // Only the app creator may add a to-do without notifying anyone (for loading items in bulk).
      const notify = !(req.creator && req.body.notify === false);
      await L.audit(req, 'todo.create', 'todo', rr.insertId, { title, audience, notified: notify });
      if (notify) await L.notifyRoles(req.a.id, AUDIENCES[audience].roles, `To do: ${title}`, '/todos', null, req.user.id);
      res.json({ ok: true, id: rr.insertId });
    }));

    const loadTodo = async (req) => {
      const t = await db.one('SELECT * FROM todos WHERE id=? AND association_id=?', [req.params.id, req.a.id]);
      if (!t || !visibleAudiences(req).includes(t.audience)) fail(404, 'To-do not found.');
      return t;
    };

    r.post('/:id(\\d+)/done', wrap(async (req, res) => {
      req.need('todos.done');
      const t = await loadTodo(req);
      await db.q('UPDATE todos SET done_at=UTC_TIMESTAMP(), done_by=?, done_note=? WHERE id=?', [req.user.id, str(req.body.note, 500) || null, t.id]);
      await L.audit(req, 'todo.done', 'todo', t.id, { title: t.title });
      res.json({ ok: true });
    }));

    r.post('/:id(\\d+)/reopen', wrap(async (req, res) => {
      req.need('todos.done');
      const t = await loadTodo(req);
      await db.q('UPDATE todos SET done_at=NULL, done_by=NULL, done_note=NULL WHERE id=?', [t.id]);
      await L.audit(req, 'todo.reopen', 'todo', t.id, { title: t.title });
      res.json({ ok: true });
    }));

    r.post('/:id(\\d+)/delete', wrap(async (req, res) => {
      req.need('todos.manage');
      const t = await loadTodo(req);
      await db.q('DELETE FROM todos WHERE id=?', [t.id]);
      await L.audit(req, 'todo.delete', 'todo', t.id, { title: t.title });
      res.json({ ok: true });
    }));
  },
};
