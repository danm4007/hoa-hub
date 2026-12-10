// Records vault: folders of HOA documents with who-can-see rules. Files are archived, never deleted.
const db = require('../../db');
const L = require('../../lib');
const { VISIBILITY, VISIBILITY_LABELS, WEBMASTER_FOLDERS, canSeeVisibility } = require('../../permissions');
const { fail, wrap, str } = L;

// years: 1 = organized into year folders (2026, 2025, ...).
const DEFAULT_FOLDERS = [
  { slug: 'governing', name: 'Governing documents', description: 'Declaration, bylaws, articles, rules and amendments', visibility: 'owners', retention: 'Permanent', sort: 10 },
  { slug: 'meetings', name: 'Meeting notices & minutes', description: 'Notices, agendas, approved minutes, proof of notice', visibility: 'owners', retention: '7 years', sort: 20, years: 1 },
  { slug: 'financials', name: 'Budgets & financials', description: 'Budgets, financial reports, reserve studies', visibility: 'owners', retention: '7 years', sort: 30, years: 1 },
  { slug: 'arc', name: 'Architectural applications', description: 'Exterior change applications, decisions and approval letters', visibility: 'staff', retention: 'Permanent', sort: 35, years: 1 },
  { slug: 'insurance', name: 'Insurance', description: 'Current policies and certificates', visibility: 'owners', retention: '7 years', sort: 40 },
  { slug: 'rules', name: 'Community rules & forms', description: 'Rules, pool and parking policies, forms', visibility: 'public', retention: 'Permanent', sort: 50 },
  { slug: 'contracts', name: 'Vendor contracts & quotes', description: 'Contracts, renewals, bids, insurance certificates', visibility: 'staff', retention: '7 years', sort: 60, years: 1 },
  { slug: 'invoices', name: 'Invoices & payments', description: 'Vendor invoices and payment records', visibility: 'staff', retention: '7 years', sort: 70, years: 1 },
  { slug: 'rentals', name: 'Rental & sale files', description: 'Leases, applications, approvals, estoppels', visibility: 'staff', retention: '7 years', sort: 80 },
  { slug: 'board', name: 'Board only', description: 'Executive session notes and board working files', visibility: 'board', retention: '7 years', sort: 90 },
  { slug: 'legal', name: 'Attorney correspondence', description: 'Privileged. Never shown to owners or management', visibility: 'privileged', retention: 'Permanent', sort: 100 },
];

// The webmaster uploads only into public and owner folders; staff into any folder they can see.
const canUploadTo = (req, f) => req.can('records.upload') && canSeeVisibility(req.m.role, f.visibility)
  && (req.m.role !== 'webmaster' || WEBMASTER_FOLDERS.includes(f.visibility));
const canDecideRemovals = (req) => req.can('records.archive') && (req.m.isAdmin || req.creator);

async function folderBySlug(aid, slug) {
  return db.one('SELECT * FROM record_folders WHERE association_id=? AND slug=?', [aid, slug]);
}

const currentYear = (req) => L.yearIn(new Date(), req.a.timezone);
function yearFrom(req, v) {
  if (v === undefined || v === null || v === '') return currentYear(req);
  const y = Number(v);
  if (!Number.isInteger(y) || y < 1990 || y > currentYear(req) + 1) fail(400, 'Pick a year between 1990 and next year.');
  return y;
}
// Every year a folder holds: years with files, years added by hand, and this year. Newest first.
async function yearsFor(f, req) {
  const counts = await db.q('SELECT COALESCE(year, YEAR(created_at)) AS y, COUNT(*) AS n FROM files WHERE folder_id=? AND archived=0 GROUP BY y', [f.id]);
  const added = await db.q('SELECT year FROM record_years WHERE folder_id=?', [f.id]);
  const map = new Map();
  for (const r of counts) map.set(Number(r.y), r.n);
  for (const r of added) if (!map.has(r.year)) map.set(r.year, 0);
  if (!map.has(currentYear(req))) map.set(currentYear(req), 0);
  return [...map.entries()].sort((a, b) => b[0] - a[0]).map(([year, count]) => ({ year, count }));
}
async function ensureYear(folderId, year, userId) {
  await db.q('INSERT IGNORE INTO record_years (folder_id, year, created_by) VALUES (?,?,?)', [folderId, year, userId || null]);
}

// Find or make a folder path such as ['Dakota Landscaping'] inside a folder (and year). Returns the last folder's id.
async function subfolderPath(aid, folderId, year, names, userId) {
  let parent = null;
  for (const n of names) {
    const name = String(n || '').trim().slice(0, 120);
    if (!name) continue;
    const row = await db.one('SELECT id FROM record_subfolders WHERE folder_id=? AND (year <=> ?) AND (parent_id <=> ?) AND name=?', [folderId, year, parent, name]);
    if (row) parent = row.id;
    else parent = (await db.q('INSERT INTO record_subfolders (association_id, folder_id, year, parent_id, name, created_by) VALUES (?,?,?,?,?,?)', [aid, folderId, year, parent, name, userId || null])).insertId;
  }
  return parent;
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = (m) => `${String(m).padStart(2, '0')} ${MONTHS[Number(m) - 1]}`;
async function subfolderOf(req, id) {
  const s = await db.one('SELECT * FROM record_subfolders WHERE id=? AND association_id=?', [id, req.a.id]);
  if (!s) fail(404, 'Folder not found.');
  return s;
}
async function crumbs(s) {
  const out = [];
  let cur = s;
  for (let i = 0; cur && i < 20; i++) { out.unshift({ id: cur.id, name: cur.name }); cur = cur.parent_id ? await db.one('SELECT * FROM record_subfolders WHERE id=?', [cur.parent_id]) : null; }
  return out;
}

module.exports = {
  key: 'records',
  ensureYear, subfolderPath, monthName,
  name: 'Records vault',
  nameFor: (req) => (['owner', 'tenant'].includes(req.m.role) ? 'Documents' : 'Records vault'),
  hint: 'All HOA documents',
  hintFor: (req) => (['owner', 'tenant'].includes(req.m.role) ? 'Rules, minutes, budgets' : null),
  folderBySlug,

  // Board admins see removal requests waiting for them; the webmaster sees the answers to theirs.
  async alerts(req) {
    if (canDecideRemovals(req)) {
      const n = (await db.one("SELECT COUNT(*) AS n FROM record_removals WHERE association_id=? AND status='pending'", [req.a.id])).n;
      if (n) return [{ tag: 'Records', level: 'warn', text: `${n} document removal request${n > 1 ? 's' : ''} to approve or deny`, link: '/records' }];
    }
    if (req.can('records.request_removal')) {
      const rows = await db.q(`SELECT r.status, x.name FROM record_removals r JOIN files x ON x.id=r.file_id WHERE r.association_id=? AND r.requested_by=?
        AND r.status<>'pending' AND r.decided_at > UTC_TIMESTAMP() - INTERVAL 7 DAY ORDER BY r.id DESC LIMIT 3`, [req.a.id, req.user.id]);
      return rows.map((x) => ({ tag: 'Records', level: x.status === 'approved' ? 'ok' : 'mute', text: `Removal of "${x.name}" ${x.status === 'approved' ? 'approved: taken down' : 'denied: it stays up'}`, link: '/records' }));
    }
    return [];
  },

  async onAssociationCreated(aid) {
    for (const f of DEFAULT_FOLDERS) {
      await db.q('INSERT INTO record_folders (association_id, slug, name, description, visibility, retention, sort, year_folders) VALUES (?,?,?,?,?,?,?,?)',
        [aid, f.slug, f.name, f.description, f.visibility, f.retention, f.sort, f.years ? 1 : 0]);
    }
  },

  async exportData(aid) {
    return { record_folders: await db.q('SELECT * FROM record_folders WHERE association_id=?', [aid]), record_subfolders: await db.q('SELECT * FROM record_subfolders WHERE association_id=?', [aid]),
      record_removals: await db.q('SELECT * FROM record_removals WHERE association_id=?', [aid]) };
  },

  routes(r) {
    r.get('/', wrap(async (req, res) => {
      req.need('records.view');
      const folders = await db.q(`SELECT f.*, (SELECT COUNT(*) FROM files x WHERE x.folder_id=f.id AND x.archived=0) AS file_count
        FROM record_folders f WHERE f.association_id=? ORDER BY f.sort, f.name`, [req.a.id]);
      res.json({
        folders: folders.filter((f) => canSeeVisibility(req.m.role, f.visibility))
          .map((f) => ({ id: f.id, name: f.name, description: f.description, visibility: f.visibility, visibilityLabel: VISIBILITY_LABELS[f.visibility], retention: f.retention, fileCount: f.file_count, yearFolders: !!f.year_folders })),
        visibilityOptions: Object.keys(VISIBILITY).map((k) => ({ key: k, label: VISIBILITY_LABELS[k] })),
        canUpload: req.can('records.upload'), canArchive: req.can('records.archive'), canExport: req.can('records.export'),
        removals: canDecideRemovals(req) || req.can('records.request_removal') ? (await db.q(`SELECT r.id, r.reason, r.status, r.created_at, x.id AS file_id, x.name, f.name AS folder, u.name AS requested_by
          FROM record_removals r JOIN files x ON x.id=r.file_id LEFT JOIN record_folders f ON f.id=x.folder_id LEFT JOIN users u ON u.id=r.requested_by
          WHERE r.association_id=? AND r.status='pending' ${canDecideRemovals(req) ? '' : 'AND r.requested_by=?'} ORDER BY r.id`, canDecideRemovals(req) ? [req.a.id] : [req.a.id, req.user.id]))
          .map((x) => ({ id: x.id, reason: x.reason, fileId: x.file_id, name: x.name, folder: x.folder, requestedBy: x.requested_by, at: L.iso(x.created_at) })) : [],
        canDecideRemovals: canDecideRemovals(req),
      });
    }));

    // Search every visible folder and every year at once.
    r.get('/search', wrap(async (req, res) => {
      req.need('records.view');
      const q = String(req.query.q || '').trim().slice(0, 80);
      if (q.length < 2) return res.json({ results: [] });
      const like = '%' + q.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
      const rows = await db.q(`SELECT x.id, x.name, x.created_at, x.visibility AS file_vis, COALESCE(x.year, YEAR(x.created_at)) AS year, x.subfolder_id, f.id AS folder_id, f.name AS folder_name, f.visibility, f.year_folders
        FROM files x JOIN record_folders f ON f.id=x.folder_id WHERE x.association_id=? AND x.archived=0 AND x.name LIKE ? ORDER BY x.created_at DESC LIMIT 100`, [req.a.id, like]);
      res.json({ results: rows.filter((x) => canSeeVisibility(req.m.role, x.visibility) && canSeeVisibility(req.m.role, x.file_vis))
        .map((x) => ({ id: x.id, name: x.name, folderId: x.folder_id, folderName: x.folder_name, year: x.year_folders ? x.year : null, subfolderId: x.subfolder_id || null, at: L.iso(x.created_at) })) });
    }));

    r.post('/folders', wrap(async (req, res) => {
      req.need('records.archive');
      const vis = String(req.body.visibility || 'staff');
      if (!VISIBILITY[vis]) fail(400, 'Pick who can see this folder.');
      const rr = await db.q('INSERT INTO record_folders (association_id, name, description, visibility, retention, year_folders) VALUES (?,?,?,?,?,?)',
        [req.a.id, str(req.body.name, 120, { required: true, label: 'Folder name' }), str(req.body.description, 255) || null, vis, str(req.body.retention, 40) || null, req.body.yearFolders ? 1 : 0]);
      await L.audit(req, 'records.folder.create', 'record_folder', rr.insertId, { name: req.body.name, visibility: vis });
      res.json({ ok: true, id: rr.insertId });
    }));

    r.get('/folders/:id', wrap(async (req, res) => {
      req.need('records.view');
      const f = await db.one('SELECT * FROM record_folders WHERE id=? AND association_id=?', [req.params.id, req.a.id]);
      if (!f || !canSeeVisibility(req.m.role, f.visibility)) fail(404, 'Folder not found.');
      const showArchived = req.query.archived === '1' && req.can('records.archive');
      const byYear = !!f.year_folders;
      const year = byYear && req.query.year ? yearFrom(req, req.query.year) : null;
      const subId = req.query.sub ? Number(req.query.sub) : null;
      const sub = subId ? await subfolderOf(req, subId) : null;
      if (sub && sub.folder_id !== f.id) fail(404, 'Folder not found.');
      const out = {
        folder: { id: f.id, name: f.name, description: f.description, visibilityLabel: VISIBILITY_LABELS[f.visibility], retention: f.retention },
        yearFolders: byYear, year, years: byYear ? await yearsFor(f, req) : null, files: [], subfolders: [], crumbs: sub ? await crumbs(sub) : [],
        subfolderId: sub ? sub.id : null,
        canUpload: canUploadTo(req, f), canArchive: req.can('records.archive'), canManage: req.can('records.manage'), isCreator: req.creator,
        canRequestRemoval: req.can('records.request_removal'), visibility: f.visibility,
        visibilityOptions: req.can('records.manage') ? Object.keys(VISIBILITY).map((k) => ({ key: k, label: VISIBILITY_LABELS[k] })) : undefined,
      };
      if (byYear && !year) return res.json(out); // show the year folders first
      const where = sub ? sub.year : (byYear ? year : null);
      out.subfolders = (await db.q(`SELECT s.id, s.name, (SELECT COUNT(*) FROM files x WHERE x.subfolder_id=s.id AND x.archived=0) AS files,
          (SELECT COUNT(*) FROM record_subfolders c WHERE c.parent_id=s.id) AS folders FROM record_subfolders s
          WHERE s.folder_id=? AND (s.year <=> ?) AND (s.parent_id <=> ?) ORDER BY s.name`, [f.id, where, sub ? sub.id : null])).map((x) => ({ id: x.id, name: x.name, files: x.files, folders: x.folders }));
      if (req.can('records.manage')) { // every folder in this scope with its path, for the Move picker
        const all = await db.q('SELECT id, parent_id, name FROM record_subfolders WHERE folder_id=? AND (year <=> ?) ORDER BY name', [f.id, where]);
        const byId = new Map(all.map((x) => [x.id, x]));
        const path = (x) => { const n = []; for (let c = x, i = 0; c && i < 20; i++) { n.unshift(c.name); c = c.parent_id ? byId.get(c.parent_id) : null; } return n.join(' / '); };
        out.allSubfolders = all.map((x) => ({ id: x.id, path: path(x) })).sort((a, b) => a.path.localeCompare(b.path));
      }
      const files = await db.q(`SELECT x.id, x.name, x.mime, x.size_bytes, x.archived, x.created_at, x.module, COALESCE(x.year, YEAR(x.created_at)) AS year, u.name AS uploaded_by
        FROM files x LEFT JOIN users u ON u.id=x.uploaded_by WHERE x.folder_id=? AND x.association_id=? AND x.subfolder_id <=> ? ${showArchived ? '' : 'AND x.archived=0'} ${year ? 'AND COALESCE(x.year, YEAR(x.created_at))=?' : ''} ORDER BY x.created_at DESC`,
        year ? [f.id, req.a.id, sub ? sub.id : null, year] : [f.id, req.a.id, sub ? sub.id : null]);
      const pending = new Set((await db.q("SELECT file_id FROM record_removals WHERE association_id=? AND status='pending'", [req.a.id])).map((r) => r.file_id));
      out.files = files.map((x) => ({ ...x, created_at: L.iso(x.created_at), deletable: x.module === 'records', removalPending: pending.has(x.id) }));
      res.json(out);
    }));

    // Make a folder inside a folder (or inside a year, or inside another subfolder).
    r.post('/folders/:id/subfolders', wrap(async (req, res) => {
      req.need('records.manage');
      const f = await db.one('SELECT * FROM record_folders WHERE id=? AND association_id=?', [req.params.id, req.a.id]);
      if (!f) fail(404, 'Folder not found.');
      const name = str(req.body.name, 120, { required: true, label: 'Folder name' });
      let year = f.year_folders ? yearFrom(req, req.body.year) : null;
      let parent = null;
      if (req.body.parent) { const p = await subfolderOf(req, req.body.parent); if (p.folder_id !== f.id) fail(404, 'Folder not found.'); parent = p.id; year = p.year; }
      if (await db.one('SELECT id FROM record_subfolders WHERE folder_id=? AND (year <=> ?) AND (parent_id <=> ?) AND name=?', [f.id, year, parent, name])) fail(400, 'A folder with that name is already here.');
      const id = (await db.q('INSERT INTO record_subfolders (association_id, folder_id, year, parent_id, name, created_by) VALUES (?,?,?,?,?,?)', [req.a.id, f.id, year, parent, name, req.user.id])).insertId;
      if (f.year_folders && year) await ensureYear(f.id, year, req.user.id);
      await L.audit(req, 'records.subfolder.create', 'record_subfolder', id, { name, folder: f.name });
      res.json({ ok: true, id });
    }));
    r.post('/subfolders/:sid/rename', wrap(async (req, res) => {
      req.need('records.manage');
      const s = await subfolderOf(req, req.params.sid);
      const name = str(req.body.name, 120, { required: true, label: 'Folder name' });
      if (await db.one('SELECT id FROM record_subfolders WHERE folder_id=? AND (year <=> ?) AND (parent_id <=> ?) AND name=? AND id<>?', [s.folder_id, s.year, s.parent_id, name, s.id])) fail(400, 'A folder with that name is already here.');
      await db.q('UPDATE record_subfolders SET name=? WHERE id=?', [name, s.id]);
      await L.audit(req, 'records.subfolder.rename', 'record_subfolder', s.id, { from: s.name, name });
      res.json({ ok: true });
    }));
    // Only an empty folder can be removed. Files are never deleted this way.
    r.post('/subfolders/:sid/delete', wrap(async (req, res) => {
      req.need('records.manage');
      const s = await subfolderOf(req, req.params.sid);
      const n = await db.one('SELECT (SELECT COUNT(*) FROM files WHERE subfolder_id=?) AS files, (SELECT COUNT(*) FROM record_subfolders WHERE parent_id=?) AS kids', [s.id, s.id]);
      if (n.files || n.kids) fail(400, 'This folder is not empty. Move its files and folders first.');
      await db.q('DELETE FROM record_subfolders WHERE id=?', [s.id]);
      await L.audit(req, 'records.subfolder.delete', 'record_subfolder', s.id, { name: s.name });
      res.json({ ok: true });
    }));
    // Move a file into a folder (or back to the top of its folder or year).
    r.post('/files/:id/move', wrap(async (req, res) => {
      req.need('records.manage');
      const x = await db.one('SELECT * FROM files WHERE id=? AND association_id=?', [req.params.id, req.a.id]);
      if (!x || !x.folder_id) fail(404, 'File not found.');
      let subId = null; let year = x.year;
      if (req.body.subfolderId) {
        const s = await subfolderOf(req, req.body.subfolderId);
        if (s.folder_id !== x.folder_id) fail(400, 'That folder belongs to another section.');
        subId = s.id; if (s.year) year = s.year;
      }
      await db.q('UPDATE files SET subfolder_id=?, year=? WHERE id=?', [subId, year, x.id]);
      await L.audit(req, 'file.move', 'file', x.id, { name: x.name });
      res.json({ ok: true });
    }));

    // Add a year folder, for example to upload records from earlier years.
    r.post('/folders/:id/years', wrap(async (req, res) => {
      req.need('records.manage');
      const f = await db.one('SELECT * FROM record_folders WHERE id=? AND association_id=?', [req.params.id, req.a.id]);
      if (!f || !f.year_folders) fail(404, 'This folder is not organized by year.');
      const year = yearFrom(req, req.body.year);
      await ensureYear(f.id, year, req.user.id);
      await L.audit(req, 'records.year.add', 'record_folder', f.id, { name: f.name, year });
      res.json({ ok: true, year });
    }));

    // Turn year folders on or off for a folder. Files keep their year either way.
    r.post('/folders/:id/settings', wrap(async (req, res) => {
      req.need('records.manage');
      const f = await db.one('SELECT * FROM record_folders WHERE id=? AND association_id=?', [req.params.id, req.a.id]);
      if (!f) fail(404, 'Folder not found.');
      if (req.body.visibility !== undefined) {
        // Who can see the folder: its vault uploads follow it. Only a board admin can make a folder public.
        const vis = String(req.body.visibility);
        if (!VISIBILITY[vis]) fail(400, 'Pick who can see this folder.');
        if (vis !== f.visibility) {
          if (!(req.m.isAdmin || req.creator)) fail(403, 'Only a board admin can change who sees a folder.');
          await db.q('UPDATE record_folders SET visibility=? WHERE id=?', [vis, f.id]);
          await db.q("UPDATE files SET visibility=? WHERE folder_id=? AND module='records'", [vis, f.id]);
          await L.audit(req, 'records.folder.visibility', 'record_folder', f.id, { name: f.name, from: f.visibility, to: vis });
        }
        return res.json({ ok: true });
      }
      const on = req.body.yearFolders ? 1 : 0;
      await db.q('UPDATE record_folders SET year_folders=? WHERE id=?', [on, f.id]);
      await L.audit(req, 'records.folder.years', 'record_folder', f.id, { name: f.name, yearFolders: !!on });
      res.json({ ok: true });
    }));

    r.post('/folders/:id/upload', L.upload.single('file'), wrap(async (req, res) => {
      req.need('records.upload');
      const f = await db.one('SELECT * FROM record_folders WHERE id=? AND association_id=?', [req.params.id, req.a.id]);
      if (!f || !canSeeVisibility(req.m.role, f.visibility)) fail(404, 'Folder not found.');
      if (!canUploadTo(req, f)) fail(403, 'You can upload only to public and owner folders.');
      if (!req.file) fail(400, 'Choose a file to upload.');
      let year = yearFrom(req, req.body.year);
      let subfolderId = null;
      if (req.body.subfolder) { const s = await subfolderOf(req, req.body.subfolder); if (s.folder_id !== f.id) fail(404, 'Folder not found.'); subfolderId = s.id; if (s.year) year = s.year; }
      const id = await L.saveFile(req, req.file, { folderId: f.id, module: 'records', visibility: f.visibility, year, subfolderId });
      if (f.year_folders) await ensureYear(f.id, year, req.user.id);
      res.json({ ok: true, id });
    }));

    require('./import')(r, { subfolderPath, ensureYear });

    // The webmaster asks for a document to come down. It stays up until a board admin approves.
    r.post('/files/:id/request-removal', wrap(async (req, res) => {
      req.need('records.request_removal');
      const x = await db.one('SELECT x.*, f.visibility AS folder_vis FROM files x JOIN record_folders f ON f.id=x.folder_id WHERE x.id=? AND x.association_id=? AND x.archived=0', [req.params.id, req.a.id]);
      if (!x || !canSeeVisibility(req.m.role, x.folder_vis)) fail(404, 'File not found.');
      if (await db.one("SELECT id FROM record_removals WHERE file_id=? AND status='pending'", [x.id])) fail(400, 'Removal of this document is already waiting for the board.');
      const reason = str(req.body.reason, 500, { required: true, label: 'Why it should come down' });
      const id = (await db.q('INSERT INTO record_removals (association_id, file_id, requested_by, reason) VALUES (?,?,?,?)', [req.a.id, x.id, req.user.id, reason])).insertId;
      await L.audit(req, 'records.removal.request', 'file', x.id, { name: x.name, reason });
      const admins = await db.q("SELECT user_id FROM memberships WHERE association_id=? AND role='board' AND is_admin=1 AND active=1", [req.a.id]);
      for (const a of admins) await L.notifyUser(req.a.id, a.user_id, `Approve removing a document? ${x.name}`, '/records', `${req.user.name}: ${reason.slice(0, 160)}`);
      res.json({ ok: true, id });
    }));
    r.post('/removals/:id/decide', wrap(async (req, res) => {
      if (!canDecideRemovals(req)) fail(403, 'Only a board admin can approve removing a document.');
      const rr = await db.one("SELECT r.*, x.name FROM record_removals r JOIN files x ON x.id=r.file_id WHERE r.id=? AND r.association_id=? AND r.status='pending'", [req.params.id, req.a.id]);
      if (!rr) fail(404, 'That request was already decided.');
      const approve = !!req.body.approve;
      await db.q("UPDATE record_removals SET status=?, decided_by=?, decided_at=UTC_TIMESTAMP() WHERE id=?", [approve ? 'approved' : 'denied', req.user.id, rr.id]);
      if (approve) await db.q('UPDATE files SET archived=1 WHERE id=?', [rr.file_id]);
      await L.audit(req, approve ? 'records.removal.approve' : 'records.removal.deny', 'file', rr.file_id, { name: rr.name });
      await L.notifyUser(req.a.id, rr.requested_by, approve ? `Removal approved: ${rr.name}` : `Removal denied: ${rr.name}`, '/records', approve ? 'It was taken down (archived, kept in the records).' : 'It stays up.');
      res.json({ ok: true });
    }));

    r.post('/files/:id/archive', wrap(async (req, res) => {
      req.need('records.archive');
      const x = await db.one('SELECT * FROM files WHERE id=? AND association_id=?', [req.params.id, req.a.id]);
      if (!x) fail(404, 'File not found.');
      const archived = req.body.archived === false ? 0 : 1;
      await db.q('UPDATE files SET archived=? WHERE id=?', [archived, x.id]);
      await L.audit(req, archived ? 'file.archive' : 'file.restore', 'file', x.id, { name: x.name });
      res.json({ ok: true });
    }));

    // The app creator only: remove a vault upload for good, including the stored file.
    r.post('/files/:id/delete', wrap(async (req, res) => {
      req.needCreator();
      const x = await db.one('SELECT * FROM files WHERE id=? AND association_id=?', [req.params.id, req.a.id]);
      if (!x) fail(404, 'File not found.');
      if (x.module !== 'records') fail(400, 'This file belongs to another feature. Archive it there instead.');
      await L.audit(req, 'file.delete', 'file', x.id, { name: x.name });
      await db.q('DELETE FROM files WHERE id=?', [x.id]);
      await L.purgeFileBytes(x);
      res.json({ ok: true });
    }));

    // The app creator only: remove a folder. Folders with files need force, and only hold vault uploads.
    r.post('/folders/:id/delete', wrap(async (req, res) => {
      req.needCreator();
      const f = await db.one('SELECT * FROM record_folders WHERE id=? AND association_id=?', [req.params.id, req.a.id]);
      if (!f) fail(404, 'Folder not found.');
      const files = await db.q('SELECT * FROM files WHERE folder_id=? AND association_id=?', [f.id, req.a.id]);
      if (files.some((x) => x.module !== 'records')) fail(400, 'This folder holds files from other features (invoices, minutes, applications). Archive those instead.');
      if (files.length && !req.body.force) fail(400, `This folder has ${files.length} file${files.length > 1 ? 's' : ''}. Delete them too?`);
      await L.audit(req, 'records.folder.delete', 'record_folder', f.id, { name: f.name, files: files.length });
      for (const x of files) { await db.q('DELETE FROM files WHERE id=?', [x.id]); await L.purgeFileBytes(x); }
      await db.q('DELETE FROM record_subfolders WHERE folder_id=?', [f.id]);
      await db.q('DELETE FROM record_years WHERE folder_id=?', [f.id]);
      await db.q('DELETE FROM record_folders WHERE id=?', [f.id]);
      res.json({ ok: true });
    }));
  },
};
