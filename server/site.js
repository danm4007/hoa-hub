// Public community website, served when a request comes in on an HOA's website address
// (e.g. whitemarsh.ourhoaoffice.com). Everything shown here is public: the HOA's intro and contacts,
// news posts marked public, calendar items marked public and files in public folders. Nothing else.
const fs = require('fs');
const express = require('express');
const db = require('./db');
const L = require('./lib');
const config = require('./config');

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Plain text to HTML: paragraphs, line breaks, and clickable web links, emails and phone numbers.
function text(s) {
  return String(s || '').trim().split(/\n{2,}/).map((para) => `<p>${esc(para)
    .replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '<a href="$1" rel="noopener">$1</a>')
    .replace(/\b([\w.+-]+@[\w-]+\.[\w.-]+\w)\b/g, '<a href="mailto:$1">$1</a>')
    .replace(/(^|[^\d])(\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4})(?!\d)/g, (m, pre, ph) => `${pre}<a href="tel:+1${ph.replace(/\D/g, '')}">${ph}</a>`)
    .replace(/\n/g, '<br>')}</p>`).join('');
}
const slug = (s) => String(s || 'file').toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'file';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const dt = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const niceDate = (s) => { const d = dt(s); return `${DAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`; };
const shortDate = (s) => { const d = dt(s); return `${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCDate()}`; };
function time12(t) { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; }
const postDate = (iso, tz) => new Intl.DateTimeFormat('en-US', { timeZone: tz, month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(iso));

const CSS = `
*{box-sizing:border-box}body{margin:0;background:#F4F6F8;color:#14213D;font:16px/1.6 Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
a{color:#0B5C56}a:focus-visible{outline:3px solid #B7791F;outline-offset:2px}
.top{background:#14213D;color:#fff}.top .in{max-width:1040px;margin:auto;padding:14px 20px;display:flex;align-items:center;gap:16px;flex-wrap:wrap}
.top .name{font-weight:800;font-size:19px;color:#fff;text-decoration:none;margin-right:auto}
.top nav{display:flex;gap:18px;flex-wrap:wrap;font-size:15px}.top nav a{color:#D7DEEA;text-decoration:none}.top nav a:hover,.top nav a[aria-current]{color:#fff}
.signin{background:#fff;color:#14213D!important;border-radius:999px;padding:7px 15px;font-weight:700;text-decoration:none}
.hero{position:relative;background:#1E2D50 center/cover no-repeat;color:#fff}.hero .in{max-width:1040px;margin:auto;padding:64px 20px 56px}
.hero.photo::before{content:"";position:absolute;inset:0;background:linear-gradient(90deg,rgba(20,33,61,.82),rgba(20,33,61,.35))}.hero .in{position:relative}
.hero h1{margin:0 0 8px;font-size:clamp(30px,5vw,48px);line-height:1.1;letter-spacing:-.02em}.hero p{margin:0;font-size:19px;max-width:38em;color:#E4E9F2}
main{max-width:1040px;margin:auto;padding:28px 20px 56px}.grid{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);gap:24px}
.card{background:#fff;border:1px solid #DFE4EA;border-radius:14px;padding:20px 22px;margin-bottom:20px}
h2{font-size:21px;margin:0 0 12px;letter-spacing:-.01em}h3{font-size:17px;margin:0 0 4px}
.muted{color:#5B6576;font-size:14px}.pin{display:inline-block;background:#F6E7C8;color:#7A4A0B;font-size:12px;font-weight:700;border-radius:999px;padding:2px 9px;margin-right:6px}
.ev{display:grid;grid-template-columns:64px minmax(0,1fr);gap:14px;padding:12px 0;border-top:1px solid #EEF1F5}.ev:first-of-type{border-top:0}
.day{background:#E6F2F1;color:#0B5C56;border-radius:10px;text-align:center;padding:6px 0;font-weight:800;line-height:1.1}.day small{display:block;font-size:11px;font-weight:700;text-transform:uppercase}
.tag{display:inline-block;font-size:12px;font-weight:700;border-radius:999px;padding:2px 9px;background:#EEF1F5;color:#475467;margin-left:6px}
.tag.cx{background:#FEE2E2;color:#991B1B}.tag.mv{background:#FEF3C7;color:#92400E}
.post{padding:12px 0;border-top:1px solid #EEF1F5}.post:first-of-type{border-top:0}
.files a{display:block;padding:9px 0;border-top:1px solid #EEF1F5;text-decoration:none}.files a:first-child{border-top:0}
.month{margin:26px 0 8px;font-size:15px;text-transform:uppercase;letter-spacing:.06em;color:#5B6576}
.owners{background:#14213D;color:#fff;border:0}.owners a.btn{display:inline-block;margin-top:10px;background:#fff;color:#14213D;border-radius:999px;padding:9px 18px;font-weight:800;text-decoration:none}
footer{text-align:center;color:#5B6576;font-size:13px;padding:0 20px 40px}
@media(max-width:820px){.grid{grid-template-columns:1fr}.hero .in{padding:44px 20px 40px}.top nav{gap:14px}}
`;

function page(site, title, active, body, { photo = false } = {}) {
  const nav = [['/', 'Home'], ['/calendar', 'Calendar'], ['/news', 'News'], ['/documents', 'Documents']];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title ? `${title} · ${site.name}` : site.name)}</title><meta name="description" content="${esc(site.tagline || `${site.name}: news, calendar and documents.`)}">
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 34 34"><rect width="34" height="34" rx="8" fill="#14213D"/><path d="M8 16.5 17 9l9 7.5V25a1 1 0 0 1-1 1h-5v-6h-6v6H9a1 1 0 0 1-1-1z" fill="none" stroke="#5EEAD4" stroke-width="2"/></svg>')}">
<style>${CSS}</style></head><body>
<header class="top"><div class="in"><a class="name" href="/">${esc(site.name)}</a><nav aria-label="Site">${nav.map(([h, l]) => `<a href="${h}"${active === h ? ' aria-current="page"' : ''}>${l}</a>`).join('')}
<a class="signin" href="${esc(config.baseUrl)}/login">Residents sign in</a></nav></div></header>
${active === '/' ? `<section class="hero${photo ? ' photo' : ''}"${photo ? ' style="background-image:url(/photo)"' : ''}><div class="in"><h1>${esc(site.name)}</h1>${site.tagline ? `<p>${esc(site.tagline)}</p>` : ''}</div></section>` : ''}
<main>${body}</main>
<footer>${esc(site.name)} · Owners: official records, minutes and financials are in the <a href="${esc(config.baseUrl)}/login">owner portal</a>. · Powered by <a href="https://ourhoaoffice.com">Our HOA Office</a></footer>
</body></html>`;
}

function eventRow(o) {
  const tags = o.status === 'cancelled' ? '<span class="tag cx">Cancelled</span>' : o.status === 'moved' ? `<span class="tag mv">Moved from ${shortDate(o.originalDate)}</span>` : '';
  const d = dt(o.date);
  return `<div class="ev"><div class="day"><small>${MONTHS[d.getUTCMonth()].slice(0, 3)}</small>${d.getUTCDate()}<small>${DAYS[d.getUTCDay()].slice(0, 3)}</small></div><div>
<h3>${esc(o.title)}${tags}</h3><div class="muted">${esc(o.kindLabel)}${o.endDate ? ` · through ${niceDate(o.endDate)}` : ''}${o.startTime ? ` · ${time12(o.startTime)}${o.endTime ? `–${time12(o.endTime)}` : ''}` : ''}${o.repeatText ? ` · ${esc(o.repeatText)}` : ''}</div>
${o.areas ? `<div class="muted">Where: ${esc(o.areas)}</div>` : ''}${o.notes ? `<div style="margin-top:4px">${text(o.notes)}</div>` : ''}${o.note ? `<div class="muted">${esc(o.note)}</div>` : ''}
${o.fileId && o.filePublic ? `<div><a href="/d/${o.fileId}/${slug(o.fileName)}">${esc(o.fileName || 'Schedule')}</a></div>` : ''}</div></div>`;
}

module.exports = function buildSite(modules) {
  const website = modules.find((m) => m.key === 'website');
  const calendar = modules.find((m) => m.key === 'calendar');
  const router = express.Router();

  router.use(async (req, res, next) => {
    try {
      if (req.path.startsWith('/api/')) return next();
      const s = await website.siteForHost(req.get('x-forwarded-host') || req.get('host'));
      if (!s) return next();
      const enabledMods = L.parseJson((await db.one('SELECT enabled_modules FROM associations WHERE id=?', [s.aid])).enabled_modules, null);
      req.site = { ...s, id: s.aid, calendarOn: !enabledMods || enabledMods.includes('calendar') };
      res.setHeader('Cache-Control', 'public, max-age=60');
      return siteRoutes(req, res, () => res.status(404).send(page(req.site, 'Not found', '', '<div class="card"><h2>Page not found</h2><p><a href="/">Go to the home page</a></p></div>')));
    } catch (e) { return next(e); }
  });

  const siteRoutes = express.Router();
  const today = (site) => new Intl.DateTimeFormat('en-CA', { timeZone: site.timezone || 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const addDays = (s, n) => { const d = dt(s); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

  async function upcoming(site, days, limit) {
    if (!site.calendarOn || !calendar) return [];
    const t = today(site);
    const list = await calendar.agenda(site.id, ['public'], t, addDays(t, days), { limit });
    const ids = [...new Set(list.filter((o) => o.fileId).map((o) => o.fileId))];
    const files = ids.length ? await db.q("SELECT id, name FROM files WHERE id IN (?) AND visibility='public' AND archived=0", [ids]) : [];
    const byId = new Map(files.map((f) => [f.id, f]));
    return list.map((o) => ({ ...o, filePublic: byId.has(o.fileId), fileName: byId.get(o.fileId) ? byId.get(o.fileId).name : null }));
  }
  const posts = (site, limit) => db.q("SELECT * FROM site_posts WHERE association_id=? AND archived=0 AND audience='public' ORDER BY pinned DESC, created_at DESC LIMIT ?", [site.id, limit]);
  async function publicFiles(site, perFolder) {
    const folders = await db.q("SELECT * FROM record_folders WHERE association_id=? AND visibility='public' ORDER BY sort, name", [site.id]);
    const out = [];
    for (const f of folders) {
      const files = await db.q(`SELECT id, name, created_at, COALESCE(year, YEAR(created_at)) AS year FROM files
        WHERE folder_id=? AND association_id=? AND archived=0 AND visibility='public' ORDER BY year DESC, created_at DESC LIMIT ?`, [f.id, site.id, perFolder]);
      out.push({ folder: f, files });
    }
    return out;
  }

  siteRoutes.get('/', async (req, res) => {
    const s = req.site;
    const [evs, ps, docs] = await Promise.all([upcoming(s, 30, 8), posts(s, 3), publicFiles(s, 6)]);
    const left = `${ps.length ? `<section class="card"><h2>News</h2>${ps.map((p) => `<div class="post">${p.pinned ? '<span class="pin">Pinned</span>' : ''}<h3><a href="/news/${p.id}">${esc(p.title)}</a></h3><div class="muted">${postDate(p.created_at, s.timezone)}</div>${text(p.body.length > 400 ? `${p.body.slice(0, 400)}…` : p.body)}</div>`).join('')}<p><a href="/news">All news</a></p></section>` : ''}
${s.calendarOn ? `<section class="card"><h2>Coming up</h2>${evs.length ? evs.map(eventRow).join('') : '<p class="muted">Nothing scheduled in the next 30 days.</p>'}<p><a href="/calendar">Full calendar</a></p></section>` : ''}
${s.about ? `<section class="card"><h2>About ${esc(s.name)}</h2>${text(s.about)}</section>` : ''}`;
    const right = `<section class="card owners"><h2 style="color:#fff">Residents</h2><div style="color:#D7DEEA">Sign in to pay dues, see minutes and financials, report a problem or apply for an exterior change.</div><a class="btn" href="${esc(config.baseUrl)}/login">Sign in</a></section>
${s.contact ? `<section class="card"><h2>Contact</h2>${text(s.contact)}</section>` : ''}${s.office_hours ? `<section class="card"><h2>Office hours</h2>${text(s.office_hours)}</section>` : ''}
${s.amenities ? `<section class="card"><h2>Amenities</h2>${text(s.amenities)}</section>` : ''}
${docs.some((d) => d.files.length) ? `<section class="card"><h2>Documents</h2>${docs.filter((d) => d.files.length).map((d) => `<h3 style="margin-top:6px">${esc(d.folder.name)}</h3><div class="files">${d.files.map((f) => `<a href="/d/${f.id}/${slug(f.name)}">${esc(f.name)}</a>`).join('')}</div>`).join('')}<p><a href="/documents">All documents</a></p></section>` : ''}`;
    res.send(page(s, '', '/', `<div class="grid"><div>${left}</div><div>${right}</div></div>`, { photo: !!s.photo_file_id }));
  });

  siteRoutes.get('/calendar', async (req, res) => {
    const s = req.site;
    if (!s.calendarOn) return res.redirect('/');
    const evs = await upcoming(s, 180, 400);
    let html = '<h1 style="margin:0 0 4px">Calendar</h1><p class="muted">Landscaping, projects and community events for the next six months. Dates can change with the weather.</p>';
    let month = '';
    let open = false;
    for (const o of evs) {
      const m = o.date.slice(0, 7);
      if (m !== month) { if (open) html += '</section>'; const d = dt(o.date); html += `<div class="month">${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}</div><section class="card">`; month = m; open = true; }
      html += eventRow(o);
    }
    if (open) html += '</section>';
    if (!evs.length) html += '<div class="card"><p class="muted">Nothing on the calendar yet.</p></div>';
    res.send(page(s, 'Calendar', '/calendar', html));
  });

  siteRoutes.get('/news', async (req, res) => {
    const s = req.site;
    const ps = await posts(s, 50);
    res.send(page(s, 'News', '/news', `<h1 style="margin:0 0 14px">News</h1><section class="card">${ps.length ? ps.map((p) => `<div class="post">${p.pinned ? '<span class="pin">Pinned</span>' : ''}<h3><a href="/news/${p.id}">${esc(p.title)}</a></h3><div class="muted">${postDate(p.created_at, s.timezone)}</div>${text(p.body.length > 300 ? `${p.body.slice(0, 300)}…` : p.body)}</div>`).join('') : '<p class="muted">No news yet.</p>'}</section>`));
  });
  siteRoutes.get('/news/:id(\\d+)', async (req, res, next) => {
    const s = req.site;
    const p = await db.one("SELECT * FROM site_posts WHERE id=? AND association_id=? AND archived=0 AND audience='public'", [req.params.id, s.id]);
    if (!p) return next();
    res.send(page(s, p.title, '/news', `<p><a href="/news">← All news</a></p><article class="card"><h1 style="margin:0 0 4px;font-size:28px">${esc(p.title)}</h1><div class="muted">${postDate(p.created_at, s.timezone)}</div>${text(p.body)}</article>`));
  });

  siteRoutes.get('/documents', async (req, res) => {
    const s = req.site;
    const docs = await publicFiles(s, 500);
    const body = docs.filter((d) => d.files.length).map((d) => {
      const byYear = d.folder.year_folders;
      let inner = ''; let yr = null;
      for (const f of d.files) {
        if (byYear && f.year !== yr) { yr = f.year; inner += `<div class="month" style="margin:14px 0 4px">${yr}</div>`; }
        inner += `<a href="/d/${f.id}/${slug(f.name)}">${esc(f.name)}</a>`;
      }
      return `<section class="card"><h2>${esc(d.folder.name)}</h2>${d.folder.description ? `<p class="muted" style="margin-top:-6px">${esc(d.folder.description)}</p>` : ''}<div class="files">${inner}</div></section>`;
    }).join('');
    res.send(page(s, 'Documents', '/documents', `<h1 style="margin:0 0 4px">Documents</h1><p class="muted">Public documents. Owners can sign in to see minutes, budgets, financials and the governing documents.</p>${body || '<div class="card"><p class="muted">No public documents yet.</p></div>'}`));
  });

  // A public file: only files marked public, never archived ones.
  siteRoutes.get('/d/:id(\\d+)/:name?', async (req, res, next) => {
    const f = await db.one("SELECT * FROM files WHERE id=? AND association_id=? AND archived=0 AND visibility='public'", [req.params.id, req.site.id]);
    if (!f) return next();
    if (f.folder_id) {
      const folder = await db.one('SELECT visibility FROM record_folders WHERE id=?', [f.folder_id]);
      if (!folder || folder.visibility !== 'public') return next();
    }
    const p = L.filePath(f);
    if (!fs.existsSync(p)) return next();
    res.setHeader('Content-Type', f.mime || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    fs.createReadStream(p).pipe(res);
  });
  siteRoutes.get('/photo', async (req, res, next) => {
    if (!req.site.photo_file_id) return next();
    const f = await db.one("SELECT * FROM files WHERE id=? AND association_id=? AND visibility='public'", [req.site.photo_file_id, req.site.id]);
    if (!f || !fs.existsSync(L.filePath(f))) return next();
    res.setHeader('Content-Type', f.mime || 'image/jpeg');
    fs.createReadStream(L.filePath(f)).pipe(res);
  });
  siteRoutes.get('/robots.txt', (req, res) => res.type('text/plain').send('User-agent: *\nAllow: /\n'));

  return router;
};
