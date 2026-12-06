// Creator-only bulk filing: a screen proposes a folder for each document, the creator corrects it, then files are sent one at a time.
const db = require('../../db');
const L = require('../../lib');
const { fail, wrap } = L;
const { classify } = require('./classify');

module.exports = function importRoutes(r, { subfolderPath, ensureYear }) {
  const needCreator = (req) => { if (!req.creator) fail(403, 'Only the app creator can import files.'); };

  r.post('/import/plan', wrap(async (req, res) => {
    needCreator(req);
    const files = Array.isArray(req.body.files) ? req.body.files.slice(0, 500) : [];
    const folders = await db.q('SELECT id, slug, name, year_folders FROM record_folders WHERE association_id=? ORDER BY sort', [req.a.id]);
    const bySlug = new Map(folders.map((f) => [f.slug, f]));
    const items = [];
    for (const f of files) {
      const c = classify(String(f.name || ''), Number(f.mtime) || null);
      const folder = c.slug ? bySlug.get(c.slug) : null;
      let exists = false;
      if (folder) exists = !!(await db.one('SELECT id FROM files WHERE folder_id=? AND association_id=? AND name=? AND size_bytes=? LIMIT 1', [folder.id, req.a.id, String(f.name).split('/').pop().slice(0, 255), Number(f.size) || 0]));
      items.push({ name: f.name, slug: folder ? folder.slug : '', year: folder && folder.year_folders ? c.year : null, path: c.path, note: c.note, sure: c.sure && !!folder, exists });
    }
    res.json({ items, folders: folders.map((f) => ({ slug: f.slug, name: f.name, yearFolders: !!f.year_folders })) });
  }));

  // One file per request. Skips a file already filed with the same name and size, so a re-run is safe.
  r.post('/import/file', L.upload.single('file'), wrap(async (req, res) => {
    needCreator(req);
    if (!req.file) fail(400, 'No file.');
    const folder = await db.one('SELECT * FROM record_folders WHERE association_id=? AND slug=?', [req.a.id, String(req.body.slug || '')]);
    if (!folder) fail(400, 'Pick a folder.');
    const name = req.file.originalname.slice(0, 255);
    if (await db.one('SELECT id FROM files WHERE folder_id=? AND association_id=? AND name=? AND size_bytes=? LIMIT 1', [folder.id, req.a.id, name, req.file.size])) {
      L.purgeFileBytes({ storage_key: require('path').relative(require('../../config').uploadDir, req.file.path) });
      return res.json({ ok: true, skipped: true });
    }
    const year = folder.year_folders ? Number(req.body.year) || L.yearIn(new Date(), req.a.timezone) : null;
    let names = [];
    try { names = JSON.parse(req.body.path || '[]'); } catch { names = []; }
    if (!Array.isArray(names)) names = [];
    const subId = await subfolderPath(req.a.id, folder.id, folder.year_folders ? year : null, names.slice(0, 5), req.user.id);
    const id = await L.saveFile(req, req.file, { folderId: folder.id, module: 'records', visibility: folder.visibility, year, subfolderId: subId });
    if (folder.year_folders) await ensureYear(folder.id, year, req.user.id);
    res.json({ ok: true, id });
  }));
};
