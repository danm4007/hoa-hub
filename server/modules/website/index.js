// The HOA's community website: public pages served from the app at the HOA's own address
// (e.g. whitemarsh.ourhoaoffice.com). It shows the HOA's intro, contacts, news posts, the public calendar
// and the documents in public folders, so the board, manager or webmaster updates it from the app.
const db = require('../../db');
const L = require('../../lib');
const config = require('../../config');
const { fail, wrap, str } = L;

const AUDIENCES = { public: 'Public (also on the community website)', residents: 'Residents only (in the app)' };
const isAdmin = (req) => req.m.isAdmin || req.creator;

async function settingsFor(aid) {
  return (await db.one('SELECT * FROM site_settings WHERE association_id=?', [aid])) || { association_id: aid, enabled: 0, domains: '' };
}
const domainList = (s) => String(s || '').split(/[\s,]+/).map((d) => d.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')).filter(Boolean);
const validDomain = (d) => /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(d);

function postOut(p) {
  return { id: p.id, title: p.title, body: p.body, audience: p.audience, audienceLabel: AUDIENCES[p.audience], pinned: !!p.pinned,
    by: p.by_name || null, createdAt: L.iso(p.created_at), updatedAt: L.iso(p.updated_at) };
}

// Domain -> association, refreshed every minute. Used by the public site.
let cache = { at: 0, map: new Map() };
async function siteForHost(host) {
  const h = String(host || '').toLowerCase().split(':')[0].replace(/^www\./, '');
  if (!h) return null;
  if (Date.now() - cache.at > 60000) {
    const rows = await db.q('SELECT s.*, a.name, a.timezone, a.id AS aid FROM site_settings s JOIN associations a ON a.id=s.association_id WHERE s.enabled=1 ORDER BY s.association_id');
    const map = new Map();
    // The first HOA to claim an address keeps it, and the app's own address is never a community website.
    const appHost = domainList(config.baseUrl)[0].replace(/^www\./, '');
    for (const r of rows) for (const d of domainList(r.domains)) { const k = d.replace(/^www\./, ''); if (k !== appHost && !map.has(k)) map.set(k, r); }
    cache = { at: Date.now(), map };
  }
  return cache.map.get(h) || null;
}
const forgetCache = () => { cache.at = 0; };

module.exports = {
  key: 'website',
  name: 'Community website',
  hint: 'Public pages, news',
  nameFor: () => 'Community website',
  hintFor: () => 'Public pages and news posts',
  visible: (req) => req.can('website.manage'),
  settingsFor, siteForHost, domainList,

  async exportData(aid) {
    return { site_settings: await db.q('SELECT * FROM site_settings WHERE association_id=?', [aid]), site_posts: await db.q('SELECT * FROM site_posts WHERE association_id=?', [aid]) };
  },
  async canSeeFile(req, f) { return f.visibility === 'public' || req.can('website.manage'); },

  routes(r) {
    r.get('/', wrap(async (req, res) => {
      req.need('website.manage');
      const s = await settingsFor(req.a.id);
      const posts = await db.q(`SELECT p.*, u.name AS by_name FROM site_posts p LEFT JOIN users u ON u.id=COALESCE(p.updated_by, p.created_by)
        WHERE p.association_id=? AND p.archived=0 ORDER BY p.pinned DESC, p.created_at DESC LIMIT 100`, [req.a.id]);
      const folders = await db.q(`SELECT f.id, f.name, f.visibility, (SELECT COUNT(*) FROM files x WHERE x.folder_id=f.id AND x.archived=0) AS files
        FROM record_folders f WHERE f.association_id=? AND f.visibility='public' ORDER BY f.sort, f.name`, [req.a.id]);
      const domains = domainList(s.domains);
      res.json({
        settings: { enabled: !!s.enabled, domains, tagline: s.tagline || '', about: s.about || '', contact: s.contact || '', officeHours: s.office_hours || '', amenities: s.amenities || '',
          location: s.location || '', board: s.board || '', analyticsId: s.analytics_id || '', committees: s.committees || '', links: s.links || '', showProjects: s.show_projects !== 0, photoFileId: s.photo_file_id || null, logoFileId: s.logo_file_id || null },
        duesUrl: (req.a.settings.dues && req.a.settings.dues.paymentUrl) || '',
        siteUrl: s.enabled && domains[0] ? `https://${domains[0]}` : null,
        posts: posts.map(postOut), publicFolders: folders, audiences: Object.entries(AUDIENCES).map(([k, v]) => ({ key: k, label: v })),
        canEditDomains: isAdmin(req),
      });
    }));

    r.post('/settings', wrap(async (req, res) => {
      req.need('website.manage');
      const b = req.body;
      const cur = await settingsFor(req.a.id);
      let enabled = cur.enabled ? 1 : 0; let domains = cur.domains || '';
      let showProjects = cur.show_projects === 0 ? 0 : 1;
      let analyticsId = cur.analytics_id || null;
      // A field left out of the request keeps its current text.
      const keep = (k, col, max) => (b[k] === undefined ? cur[col] || null : str(b[k], max) || null);
      if (isAdmin(req)) {
        if (b.enabled !== undefined) enabled = b.enabled ? 1 : 0;
        if (b.showProjects !== undefined) showProjects = b.showProjects ? 1 : 0;
        if (b.analyticsId !== undefined) {
          const id = String(b.analyticsId || '').trim().toUpperCase();
          if (id && !/^G-[A-Z0-9]{4,20}$/.test(id)) fail(400, 'The Google Analytics measurement ID starts with G-, for example G-AB12CD34EF.');
          analyticsId = id || null;
        }
        if (b.domains !== undefined) {
          const list = domainList(b.domains);
          const bad = list.find((d) => !validDomain(d));
          if (bad) fail(400, `"${bad}" isn't a web address like whitemarsh.ourhoaoffice.com.`);
          // Addresses are compared without "www.", the same way visitors are matched to a website.
          const bare = (d) => d.replace(/^www\./, '');
          const appHosts = new Set([domainList(config.baseUrl)[0], 'hoa.ourhoaoffice.com', 'hoa.connect2localbusinesses.com',
            ...String(process.env.OLD_APP_HOSTS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean)].map(bare));
          if (list.some((d) => appHosts.has(bare(d)))) fail(400, 'That is the app\'s own address. Use a different one for the website.');
          const other = await db.q('SELECT association_id, domains FROM site_settings WHERE association_id<>?', [req.a.id]);
          for (const d of list) {
            if (other.some((o) => domainList(o.domains).map(bare).includes(bare(d)))) fail(400, `${d} is already used by another HOA.`);
          }
          domains = list.join(', ');
        }
      }
      const links = keep('links', 'links', 4000);
      for (const line of String(links || '').split('\n').filter((x) => x.trim())) {
        const url = (line.split('|')[1] || '').trim();
        if (!/^https:\/\/\S+$/i.test(url)) fail(400, `Useful links: write each as Name | https://address. Check "${line.slice(0, 60)}".`);
      }
      await db.q(`INSERT INTO site_settings (association_id, enabled, domains, tagline, about, contact, office_hours, amenities, location, board, committees, links, show_projects, analytics_id, updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON DUPLICATE KEY UPDATE enabled=VALUES(enabled), domains=VALUES(domains), tagline=VALUES(tagline), about=VALUES(about), contact=VALUES(contact),
          office_hours=VALUES(office_hours), amenities=VALUES(amenities), location=VALUES(location), board=VALUES(board), committees=VALUES(committees), links=VALUES(links), show_projects=VALUES(show_projects), analytics_id=VALUES(analytics_id), updated_by=VALUES(updated_by)`,
      [req.a.id, enabled, domains, keep('tagline', 'tagline', 255), keep('about', 'about', 8000), keep('contact', 'contact', 4000), keep('officeHours', 'office_hours', 2000), keep('amenities', 'amenities', 4000),
        keep('location', 'location', 4000), keep('board', 'board', 4000), keep('committees', 'committees', 4000), links, showProjects, analyticsId, req.user.id]);
      forgetCache();
      await L.audit(req, 'website.settings', 'association', req.a.id, { enabled: !!enabled, domains, analyticsId });
      res.json({ ok: true });
    }));

    // The top photo and the logo. Both are public.
    for (const [path, col, label] of [['/photo', 'photo_file_id', 'photo'], ['/logo', 'logo_file_id', 'logo']]) {
      r.post(path, L.upload.single('file'), wrap(async (req, res) => {
        req.need('website.manage');
        if (!req.file || !/^image\/(png|jpe?g|webp|gif)$/.test(req.file.mimetype || '')) fail(400, `Choose a ${label} image (JPG, PNG or WebP).`);
        const id = await L.saveFile(req, req.file, { module: 'website', visibility: 'public' });
        await db.q(`INSERT INTO site_settings (association_id, ${col}, updated_by) VALUES (?,?,?)
          ON DUPLICATE KEY UPDATE ${col}=VALUES(${col}), updated_by=VALUES(updated_by)`, [req.a.id, id, req.user.id]);
        forgetCache();
        await L.audit(req, `website.${label}`, 'file', id, {});
        res.json({ ok: true, id });
      }));
    }

    r.post('/posts', wrap(async (req, res) => {
      req.need('website.manage');
      const title = str(req.body.title, 160, { required: true, label: 'Title' });
      const body = str(req.body.body, 20000, { required: true, label: 'The post' });
      const audience = AUDIENCES[req.body.audience] ? req.body.audience : 'public';
      const id = (await db.q('INSERT INTO site_posts (association_id, title, body, audience, pinned, created_by, updated_by) VALUES (?,?,?,?,?,?,?)',
        [req.a.id, title, body, audience, req.body.pinned ? 1 : 0, req.user.id, req.user.id])).insertId;
      await L.audit(req, 'website.post.create', 'site_post', id, { title });
      if (req.body.notify) await L.notifyRoles(req.a.id, ['owner', 'tenant'], `News: ${title}`, '/', body.slice(0, 200), req.user.id);
      res.json({ ok: true, id });
    }));
    r.post('/posts/:id(\\d+)', wrap(async (req, res) => {
      req.need('website.manage');
      const p = await db.one('SELECT * FROM site_posts WHERE id=? AND association_id=? AND archived=0', [req.params.id, req.a.id]);
      if (!p) fail(404, 'Post not found.');
      const title = str(req.body.title, 160, { required: true, label: 'Title' });
      const body = str(req.body.body, 20000, { required: true, label: 'The post' });
      const audience = AUDIENCES[req.body.audience] ? req.body.audience : p.audience;
      await db.q('UPDATE site_posts SET title=?, body=?, audience=?, pinned=?, updated_by=? WHERE id=?', [title, body, audience, req.body.pinned ? 1 : 0, req.user.id, p.id]);
      await L.audit(req, 'website.post.update', 'site_post', p.id, { title });
      res.json({ ok: true });
    }));
    // Take a post down. It is kept (hidden) and logged.
    r.post('/posts/:id(\\d+)/remove', wrap(async (req, res) => {
      req.need('website.manage');
      const p = await db.one('SELECT * FROM site_posts WHERE id=? AND association_id=? AND archived=0', [req.params.id, req.a.id]);
      if (!p) fail(404, 'Post not found.');
      await db.q('UPDATE site_posts SET archived=1, updated_by=? WHERE id=?', [req.user.id, p.id]);
      await L.audit(req, 'website.post.remove', 'site_post', p.id, { title: p.title });
      res.json({ ok: true });
    }));
  },
};
