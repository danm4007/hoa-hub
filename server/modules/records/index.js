// Records vault: folders of HOA documents with who-can-see rules. Files are archived, never deleted.
const db = require('../../db');
const L = require('../../lib');
const { VISIBILITY, VISIBILITY_LABELS, canSeeVisibility } = require('../../permissions');
const { fail, wrap, str } = L;

// years: 1 = organized into year folders (2026, 2025, ...).
const DEFAULT_FOLDERS = [
  { slug: 'governing', name: 'Governing documents', description: 'Declaration, bylaws, articles, rules and amendments', visibility: 'owners', retention: 'Permanent', sort: 10 },
  { slug: 'meetings', name: 'Meeting notices & minutes', description: 'Notices, agendas, approved minutes, proof of notice', visibility: 'owners', retention: '7 years', sort: 20, years: 1 },
  { slug: 'financials', name: 'Budgets & financials', description: 'Budgets, financial reports, reserve studies', visibility: 'owners', retention: '7 years', sort: 30, years: 1 },
  { slug: 'arc', name: 'Architectural applications', description: 'Exterior change applications, decisions and approval letters', visibility: 'staff', retention: 'Permanent', sort: 35, years: 1 },
  { slug: 'insurance', name: 'Insurance', description: 'Current policies and certificates', visibility: 'owners', retention: '7 years', sort: 40 },
  { slug: 'rules', name: 'Community rules & forms', description: 'Rules, pool and parking policies, forms', visibility: 'residents', retention: 'Permanent', sort: 50 },
  { slug: 'contracts', name: 'Vendor contracts & quotes', description: 'Contracts, renewals, bids, insurance certificates', visibility: 'staff', retention: '7 years', sort: 60, years: 1 },
  { slug: 'invoices', name: 'Invoices & payments', description: 'Vendor invoices and payment records', visibility: 'staff', retention: '7 years', sort: 70 },
  { slug: 'rentals', name: 'Rental & sale files', description: 'Leases, applications, approvals, estoppels', visibility: 'staff', retention: '7 years', sort: 80 },
  { slug: 'board', name: 'Board only', description: 'Executive session notes and board working files', visibility: 'board', retention: '7 years', sort: 90 },
  { slug: 'legal', name: 'Attorney correspondence', description: 'Privileged. Never shown to owners or management', visibility: 'privileged', retention: 'Permanent', sort: 100 },
];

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

module.exports = {
  key: 'records',
  ensureYear,
  name: 'Records vault',
  nameFor: (req) => (['owner', 'tenant'].includes(req.m.role) ? 'Documents' : 'Records vault'),
  hint: 'All HOA documents',
  hintFor: (req) => (['owner', 'tenant'].includes(req.m.role) ? 'Rules, minutes, budgets' : null),
  folderBySlug,

  async onAssociationCreated(aid) {
    for (const f of DEFAULT_FOLDERS) {
      await db.q('INSERT INTO record_folders (association_id, slug, name, description, visibility, retention, sort, year_folders) VALUES (?,?,?,?,?,?,?,?)',
        [aid, f.slug, f.name, f.description, f.visibility, f.retention, f.sort, f.years ? 1 : 0]);
    }
  },

  async exportData(aid) {
    return { record_folders: await db.q('SELECT * FROM record_folders WHERE association_id=?', [aid]) };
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
      });
    }));

    // Search every visible folder and every year at once.
    r.get('/search', wrap(async (req, res) => {
      req.need('records.view');
      const q = String(req.query.q || '').trim().slice(0, 80);
      if (q.length < 2) return res.json({ results: [] });
      const like = '%' + q.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
      const rows = await db.q(`SELECT x.id, x.name, x.created_at, x.visibility AS file_vis, COALESCE(x.year, YEAR(x.created_at)) AS year, f.id AS folder_id, f.name AS folder_name, f.visibility, f.year_folders
        FROM files x JOIN record_folders f ON f.id=x.folder_id WHERE x.association_id=? AND x.archived=0 AND x.name LIKE ? ORDER BY x.created_at DESC LIMIT 100`, [req.a.id, like]);
      res.json({ results: rows.filter((x) => canSeeVisibility(req.m.role, x.visibility) && canSeeVisibility(req.m.role, x.file_vis))
        .map((x) => ({ id: x.id, name: x.name, folderId: x.folder_id, folderName: x.folder_name, year: x.year_folders ? x.year : null, at: L.iso(x.created_at) })) });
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
      const out = {
        folder: { id: f.id, name: f.name, description: f.description, visibilityLabel: VISIBILITY_LABELS[f.visibility], retention: f.retention },
        yearFolders: byYear, year, years: byYear ? await yearsFor(f, req) : null, files: [],
        canUpload: req.can('records.upload'), canArchive: req.can('records.archive'), canManage: req.can('records.manage'), isCreator: req.creator,
      };
      if (byYear && !year) return res.json(out); // show the year folders first
      const files = await db.q(`SELECT x.id, x.name, x.mime, x.size_bytes, x.archived, x.created_at, x.module, COALESCE(x.year, YEAR(x.created_at)) AS year, u.name AS uploaded_by
        FROM files x LEFT JOIN users u ON u.id=x.uploaded_by WHERE x.folder_id=? AND x.association_id=? ${showArchived ? '' : 'AND x.archived=0'} ${year ? 'AND COALESCE(x.year, YEAR(x.created_at))=?' : ''} ORDER BY x.created_at DESC`,
        year ? [f.id, req.a.id, year] : [f.id, req.a.id]);
      out.files = files.map((x) => ({ ...x, created_at: L.iso(x.created_at), deletable: x.module === 'records' }));
      res.json(out);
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
      const on = req.body.yearFolders ? 1 : 0;
      await db.q('UPDATE record_folders SET year_folders=? WHERE id=?', [on, f.id]);
      await L.audit(req, 'records.folder.years', 'record_folder', f.id, { name: f.name, yearFolders: !!on });
      res.json({ ok: true });
    }));

    r.post('/folders/:id/upload', L.upload.single('file'), wrap(async (req, res) => {
      req.need('records.upload');
      const f = await db.one('SELECT * FROM record_folders WHERE id=? AND association_id=?', [req.params.id, req.a.id]);
      if (!f || !canSeeVisibility(req.m.role, f.visibility)) fail(404, 'Folder not found.');
      if (!req.file) fail(400, 'Choose a file to upload.');
      const year = yearFrom(req, req.body.year);
      const id = await L.saveFile(req, req.file, { folderId: f.id, module: 'records', visibility: f.visibility, year });
      if (f.year_folders) await ensureYear(f.id, year, req.user.id);
      res.json({ ok: true, id });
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
      await db.q('DELETE FROM record_years WHERE folder_id=?', [f.id]);
      await db.q('DELETE FROM record_folders WHERE id=?', [f.id]);
      res.json({ ok: true });
    }));
  },
};
