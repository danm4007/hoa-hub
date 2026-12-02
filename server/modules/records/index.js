// Records vault: folders of HOA documents with who-can-see rules. Files are archived, never deleted.
const db = require('../../db');
const L = require('../../lib');
const { VISIBILITY, VISIBILITY_LABELS, canSeeVisibility } = require('../../permissions');
const { fail, wrap, str } = L;

const DEFAULT_FOLDERS = [
  { slug: 'governing', name: 'Governing documents', description: 'Declaration, bylaws, articles, rules and amendments', visibility: 'owners', retention: 'Permanent', sort: 10 },
  { slug: 'meetings', name: 'Meeting notices & minutes', description: 'Notices, agendas, approved minutes, proof of notice', visibility: 'owners', retention: '7 years', sort: 20 },
  { slug: 'financials', name: 'Budgets & financials', description: 'Budgets, financial reports, reserve studies', visibility: 'owners', retention: '7 years', sort: 30 },
  { slug: 'insurance', name: 'Insurance', description: 'Current policies and certificates', visibility: 'owners', retention: '7 years', sort: 40 },
  { slug: 'rules', name: 'Community rules & forms', description: 'Rules, pool and parking policies, forms', visibility: 'residents', retention: 'Permanent', sort: 50 },
  { slug: 'contracts', name: 'Vendor contracts & quotes', description: 'Contracts, renewals, bids, insurance certificates', visibility: 'staff', retention: '7 years', sort: 60 },
  { slug: 'invoices', name: 'Invoices & payments', description: 'Vendor invoices and payment records', visibility: 'staff', retention: '7 years', sort: 70 },
  { slug: 'rentals', name: 'Rental & sale files', description: 'Leases, applications, approvals, estoppels', visibility: 'staff', retention: '7 years', sort: 80 },
  { slug: 'board', name: 'Board only', description: 'Executive session notes and board working files', visibility: 'board', retention: '7 years', sort: 90 },
  { slug: 'legal', name: 'Attorney correspondence', description: 'Privileged. Never shown to owners or management', visibility: 'privileged', retention: 'Permanent', sort: 100 },
];

async function folderBySlug(aid, slug) {
  return db.one('SELECT * FROM record_folders WHERE association_id=? AND slug=?', [aid, slug]);
}

module.exports = {
  key: 'records',
  name: 'Records vault',
  nameFor: (req) => (['owner', 'tenant'].includes(req.m.role) ? 'Documents' : 'Records vault'),
  hint: 'All HOA documents',
  hintFor: (req) => (['owner', 'tenant'].includes(req.m.role) ? 'Rules, minutes, budgets' : null),
  folderBySlug,

  async onAssociationCreated(aid) {
    for (const f of DEFAULT_FOLDERS) {
      await db.q('INSERT INTO record_folders (association_id, slug, name, description, visibility, retention, sort) VALUES (?,?,?,?,?,?,?)',
        [aid, f.slug, f.name, f.description, f.visibility, f.retention, f.sort]);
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
          .map((f) => ({ id: f.id, name: f.name, description: f.description, visibility: f.visibility, visibilityLabel: VISIBILITY_LABELS[f.visibility], retention: f.retention, fileCount: f.file_count })),
        visibilityOptions: Object.keys(VISIBILITY).map((k) => ({ key: k, label: VISIBILITY_LABELS[k] })),
        canUpload: req.can('records.upload'), canArchive: req.can('records.archive'), canExport: req.can('records.export'),
      });
    }));

    r.post('/folders', wrap(async (req, res) => {
      req.need('records.archive');
      const vis = String(req.body.visibility || 'staff');
      if (!VISIBILITY[vis]) fail(400, 'Pick who can see this folder.');
      const rr = await db.q('INSERT INTO record_folders (association_id, name, description, visibility, retention) VALUES (?,?,?,?,?)',
        [req.a.id, str(req.body.name, 120, { required: true, label: 'Folder name' }), str(req.body.description, 255) || null, vis, str(req.body.retention, 40) || null]);
      await L.audit(req, 'records.folder.create', 'record_folder', rr.insertId, { name: req.body.name, visibility: vis });
      res.json({ ok: true, id: rr.insertId });
    }));

    r.get('/folders/:id', wrap(async (req, res) => {
      req.need('records.view');
      const f = await db.one('SELECT * FROM record_folders WHERE id=? AND association_id=?', [req.params.id, req.a.id]);
      if (!f || !canSeeVisibility(req.m.role, f.visibility)) fail(404, 'Folder not found.');
      const showArchived = req.query.archived === '1' && req.can('records.archive');
      const files = await db.q(`SELECT x.id, x.name, x.mime, x.size_bytes, x.archived, x.created_at, u.name AS uploaded_by
        FROM files x LEFT JOIN users u ON u.id=x.uploaded_by WHERE x.folder_id=? AND x.association_id=? ${showArchived ? '' : 'AND x.archived=0'} ORDER BY x.created_at DESC`, [f.id, req.a.id]);
      res.json({
        folder: { id: f.id, name: f.name, description: f.description, visibilityLabel: VISIBILITY_LABELS[f.visibility], retention: f.retention },
        files: files.map((x) => ({ ...x, created_at: L.iso(x.created_at) })),
        canUpload: req.can('records.upload'), canArchive: req.can('records.archive'),
      });
    }));

    r.post('/folders/:id/upload', L.upload.single('file'), wrap(async (req, res) => {
      req.need('records.upload');
      const f = await db.one('SELECT * FROM record_folders WHERE id=? AND association_id=?', [req.params.id, req.a.id]);
      if (!f || !canSeeVisibility(req.m.role, f.visibility)) fail(404, 'Folder not found.');
      if (!req.file) fail(400, 'Choose a file to upload.');
      const id = await L.saveFile(req, req.file, { folderId: f.id, module: 'records', visibility: f.visibility });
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
  },
};
