// Public community website, served when a request comes in on an HOA's website address
// (e.g. whitemarsh.ourhoaoffice.com). Everything shown here is public: the HOA's intro and contacts,
// news posts marked public, calendar items marked public and files in public folders. Nothing else.
const fs = require('fs');
const express = require('express');
const db = require('./db');
const L = require('./lib');
const config = require('./config');

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Plain text to HTML: links, emails and phone numbers become tappable.
function linkify(s) {
  return esc(s)
    .replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '<a href="$1" rel="noopener">$1</a>')
    .replace(/\b([\w.+-]+@[\w-]+\.[\w.-]+\w)\b/g, '<a href="mailto:$1">$1</a>')
    .replace(/(^|[^\d])(\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4})(?!\d)/g, (m, pre, ph) => `${pre}<a href="tel:+1${ph.replace(/\D/g, '')}">${ph}</a>`);
}
const text = (s) => String(s || '').trim().split(/\n{2,}/).map((p) => `<p>${linkify(p).replace(/\n/g, '<br>')}</p>`).join('');
const lines = (s) => String(s || '').split('\n').map((x) => x.trim()).filter(Boolean);
const slug = (s) => String(s || 'file').toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'file';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const dt = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const niceDate = (s) => { const d = dt(s); return `${DAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`; };
const shortDate = (s) => { const d = dt(s); return `${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCDate()}`; };
function time12(t) { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; }
const postDate = (iso, tz) => new Intl.DateTimeFormat('en-US', { timeZone: tz, month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(iso));
const HOUSE = '<svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true"><rect width="34" height="34" rx="8" fill="#14213D"/><path d="M8 16.5 17 9l9 7.5V25a1 1 0 0 1-1 1h-5v-6h-6v6H9a1 1 0 0 1-1-1z" fill="none" stroke="#5EEAD4" stroke-width="2" stroke-linejoin="round"/></svg>';
const CHECK = '<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="10" fill="#D3EAE6"/><path d="M6 10.5l2.6 2.6L14.5 7" fill="none" stroke="#0B5C56" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

// Same look as the Our HOA Office site: Public Sans, ink and teal on vellum, pill buttons.
const CSS = `
:root{--ink:#14213D;--ink-2:#3B4660;--ink-3:#5E6880;--vellum:#F2F4EF;--paper:#FFFFFF;--line:#C8D1CB;--line-2:#DDE3DE;--teal:#0F766E;--teal-d:#0B5C56;--teal-l:#D3EAE6;--gold:#B7791F;--gold-l:#F6E7C8}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%;scroll-behavior:smooth}
body{margin:0;background:var(--vellum);color:var(--ink);font:400 17px/1.6 "Public Sans",system-ui,-apple-system,"Segoe UI",sans-serif}
a{color:var(--teal-d)}a:focus-visible,button:focus-visible{outline:3px solid var(--gold);outline-offset:3px;border-radius:4px}
.wrap{max-width:1180px;margin:0 auto;padding:0 24px}
.skip{position:absolute;left:-999px}.skip:focus{left:16px;top:12px;background:#fff;padding:8px 12px;z-index:9}
.top{display:flex;align-items:center;gap:22px;padding-top:20px;padding-bottom:20px;flex-wrap:wrap}
.brand{display:flex;align-items:center;gap:12px;font-weight:800;font-size:19px;letter-spacing:-.01em;color:var(--ink);text-decoration:none;margin-right:auto}
.brand img{height:40px;width:auto;display:block}
.top nav{display:flex;gap:20px;align-items:center;flex-wrap:wrap}
.top nav a{color:var(--ink-2);text-decoration:none;font-weight:500;font-size:15px}.top nav a:hover,.top nav a[aria-current]{color:var(--ink)}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:48px;padding:12px 22px;border-radius:999px;font:700 16px/1 "Public Sans",sans-serif;text-decoration:none;border:2px solid var(--ink);cursor:pointer}
.btn-ink{background:var(--ink);color:#fff!important}.btn-ink:hover{background:#0c1528}
.btn-line{background:transparent;color:var(--ink)!important}.btn-line:hover{background:#fff}
.top .btn{min-height:40px;padding:9px 18px;font-size:14px}
.hero{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:56px;align-items:center;padding-top:28px;padding-bottom:72px}
.eyebrow{display:inline-block;font-size:13px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--teal-d);background:var(--teal-l);border-radius:999px;padding:5px 12px;margin-bottom:18px}
.hero h1{font-weight:900;font-size:clamp(40px,5.4vw,70px);line-height:1;letter-spacing:-.035em;margin:0 0 22px}
.hero .lede{font-size:20px;line-height:1.55;color:var(--ink-2);max-width:32em;margin:0 0 30px}
.cta{display:flex;flex-wrap:wrap;gap:12px}
.fine{margin:20px 0 0;font-size:15px;color:var(--ink-3)}
.frame{position:relative;margin:0 18px 18px 0}
.frame img,.frame svg.scene{display:block;width:100%;aspect-ratio:5/4;object-fit:cover;border-radius:18px;border:2px solid var(--ink);box-shadow:10px 10px 0 var(--ink);background:#DCE8E3}
.note{position:absolute;background:#fff;border:1.5px solid var(--ink);border-radius:10px;padding:10px 13px;font-size:14px;line-height:1.35;max-width:250px;box-shadow:3px 3px 0 var(--ink)}
.note small{display:block;font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:var(--teal-d)}
.note b{display:block}.note.n1{left:-14px;bottom:28px}.note.n2{right:-10px;top:22px}
section.band{padding:64px 0;border-top:1px solid var(--line-2)}
section.band.white{background:var(--paper)}
.kicker{font-size:13px;font-weight:800;letter-spacing:.09em;text-transform:uppercase;color:var(--teal-d);margin:0 0 8px}
h2{font-weight:900;font-size:clamp(28px,3.4vw,42px);letter-spacing:-.03em;line-height:1.05;margin:0 0 14px}
h3{font-size:19px;letter-spacing:-.01em;margin:0 0 6px}
.sub{color:var(--ink-2);font-size:18px;max-width:40em;margin:0 0 30px}
.muted{color:var(--ink-3);font-size:15px}
.grid3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px}
.grid2{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:40px;align-items:start}
.card{background:var(--paper);border:1.5px solid var(--line);border-radius:14px;padding:22px 24px}
.white .card{background:var(--vellum)}
.card p{margin:8px 0 0}
.news .date{font-size:13px;font-weight:700;color:var(--ink-3);text-transform:uppercase;letter-spacing:.06em}
.news h3 a{color:var(--ink);text-decoration:none}.news h3 a:hover{text-decoration:underline}
.pin{display:inline-block;background:var(--gold-l);color:#7A4A0B;font-size:12px;font-weight:800;border-radius:999px;padding:2px 10px;margin-bottom:8px}
.ev{display:grid;grid-template-columns:64px minmax(0,1fr);gap:16px;padding:14px 0;border-top:1px solid var(--line-2)}.ev:first-child{border-top:0;padding-top:0}
.day{background:var(--teal-l);color:var(--teal-d);border-radius:12px;text-align:center;padding:7px 0;font-weight:900;font-size:22px;line-height:1.05}.day small{display:block;font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.05em}
.tag{display:inline-block;font-size:12px;font-weight:800;border-radius:999px;padding:2px 10px;margin-left:6px;vertical-align:2px}
.tag.cx{background:#FEE2E2;color:#991B1B}.tag.mv{background:var(--gold-l);color:#7A4A0B}
.amen{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:20px 0 0;padding:0;list-style:none}
.amen li{display:flex;gap:10px;align-items:flex-start;background:var(--paper);border:1.5px solid var(--line-2);border-radius:12px;padding:12px 14px;font-weight:600;font-size:16px}
.amen li svg{flex:none;margin-top:2px}
.people{list-style:none;margin:10px 0 0;padding:0}.people li{display:flex;justify-content:space-between;gap:12px;padding:9px 0;border-top:1px solid var(--line-2)}.people li:first-child{border-top:0}
.people .role{color:var(--ink-3);font-size:15px;text-align:right}
.cmte{margin:12px 0 0}.cmte b{display:block}.cmte span{color:var(--ink-2);font-size:15px}
.files a{display:flex;gap:10px;align-items:center;padding:10px 0;border-top:1px solid var(--line-2);text-decoration:none;font-weight:600}.files a:first-child{border-top:0}
.files a::before{content:"";flex:none;width:14px;height:17px;border:2px solid var(--teal);border-radius:3px}
.owners{background:var(--ink);color:#fff;border-radius:18px;padding:30px}
.owners h3{font-size:24px;color:#fff}.owners p{color:#D7DEEA}.owners .btn{border-color:#fff}
.owners .btn-ink{background:#fff;color:var(--ink)!important}.owners .btn-line{color:#fff!important}.owners .btn-line:hover{background:rgba(255,255,255,.1)}
.links a{display:block;padding:6px 0;font-weight:600}
.month{margin:30px 0 10px;font-size:14px;font-weight:800;text-transform:uppercase;letter-spacing:.08em;color:var(--ink-3)}
.page-head{padding:20px 0 10px}.page-head h1{font-weight:900;font-size:clamp(34px,4.4vw,54px);letter-spacing:-.035em;line-height:1;margin:0 0 10px}
.inner{padding-bottom:64px}
footer{background:var(--ink);color:#C9D2E3;padding:48px 0 40px;font-size:15px}
footer .cols{display:grid;grid-template-columns:1.3fr 1fr 1fr;gap:32px}
footer b{color:#fff;display:block;margin-bottom:8px}footer a{color:#fff}
footer .base{border-top:1px solid rgba(255,255,255,.15);margin-top:32px;padding-top:18px;font-size:13px;color:#98A3BA}
@media(max-width:900px){.hero,.grid2{grid-template-columns:1fr;gap:34px}.grid3{grid-template-columns:1fr}footer .cols{grid-template-columns:1fr}.hero{padding-bottom:56px}.amen{grid-template-columns:1fr}}
@media(max-width:600px){.top nav .hide-s{display:none}section.band{padding:48px 0}.note.n2{display:none}}
`;

// Drawn scene used until the HOA uploads its own photo: townhomes with tile roofs, a palm and the river.
const SCENE = `<svg class="scene" viewBox="0 0 500 400" role="img" aria-label="Townhomes by the river">
<defs><linearGradient id="sk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#CFE6E2"/><stop offset="1" stop-color="#F2F4EF"/></linearGradient></defs>
<rect width="500" height="400" fill="url(#sk)"/><circle cx="395" cy="88" r="34" fill="#F6E7C8"/>
<path d="M0 250h500v150H0z" fill="#BFDFE6"/><path d="M0 268c40-6 80 6 120 0s80-6 120 0 80 6 120 0 80-6 140 0" fill="none" stroke="#9CC9D3" stroke-width="3"/>
<path d="M0 300c50-6 90 6 140 0s90-6 140 0 90 6 140 0 60-4 80 0" fill="none" stroke="#9CC9D3" stroke-width="3"/>
<path d="M0 236h500v20H0z" fill="#8FB59B"/>
<g stroke="#14213D" stroke-width="2" stroke-linejoin="round">
<path d="M70 236V160h110v76z" fill="#FFFFFF"/><path d="M60 162l65-40 65 40z" fill="#C8693F"/>
<path d="M180 236V150h120v86z" fill="#FBF8F1"/><path d="M170 152l70-44 70 44z" fill="#B85C35"/>
<path d="M300 236V166h100v70z" fill="#FFFFFF"/><path d="M290 168l60-38 60 38z" fill="#C8693F"/>
</g>
<g fill="#14213D"><rect x="88" y="178" width="22" height="22" rx="2"/><rect x="140" y="178" width="22" height="22" rx="2"/><rect x="200" y="170" width="24" height="24" rx="2"/><rect x="256" y="170" width="24" height="24" rx="2"/><rect x="318" y="184" width="22" height="22" rx="2"/><rect x="360" y="184" width="22" height="22" rx="2"/></g>
<g fill="#0F766E"><rect x="112" y="208" width="20" height="28"/><rect x="230" y="204" width="22" height="32"/><rect x="340" y="210" width="20" height="26"/></g>
<path d="M448 236c-4-50 2-90 10-120" fill="none" stroke="#7A4A0B" stroke-width="6" stroke-linecap="round"/>
<g fill="#0F766E"><path d="M458 116c-30-8-52 4-62 18 22-8 42-8 62-18z"/><path d="M458 116c26-14 50-10 62 2-22-2-42 0-62-2z"/><path d="M458 116c-6-24 4-40 16-48-2 18-8 32-16 48z"/><path d="M458 116c-20 14-26 34-24 48 8-18 14-30 24-48z"/><path d="M458 116c22 6 34 24 36 38-12-14-22-24-36-38z"/></g>
</svg>`;

function shell(site, title, active, body) {
  const nav = [['/#news', 'News', '/news'], ['/calendar', 'Calendar', '/calendar'], ['/documents', 'Documents', '/documents'], ['/#contact', 'Contact', '']];
  const brand = site.logo_file_id ? `<img src="/logo" alt="">` : HOUSE;
  const links = lines(site.links).map((l) => { const [n, u] = l.split('|').map((x) => x.trim()); return u ? `<a href="${esc(u)}" rel="noopener">${esc(n)}</a>` : ''; }).join('<br>');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title ? `${title} · ${site.name}` : site.name)}</title><meta name="description" content="${esc(site.tagline || `${site.name}: news, calendar and documents.`)}">
<meta property="og:title" content="${esc(site.name)}"><meta property="og:description" content="${esc(site.tagline || '')}">${site.photo_file_id ? '<meta property="og:image" content="/photo">' : ''}
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(HOUSE.replace('aria-hidden="true"', 'xmlns="http://www.w3.org/2000/svg"'))}">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Public+Sans:wght@400..900&display=swap" rel="stylesheet">
<style>${CSS}</style></head><body><a class="skip" href="#main">Skip to content</a>
<header class="wrap top"><a class="brand" href="/">${brand}<span>${esc(site.name)}</span></a>
<nav aria-label="Site">${nav.map(([h, l, k]) => `<a class="hide-s" href="${h}"${k && active === k ? ' aria-current="page"' : ''}>${l}</a>`).join('')}
${site.duesUrl ? `<a class="btn btn-line" href="${esc(site.duesUrl)}" rel="noopener">Pay dues</a>` : ''}<a class="btn btn-ink" href="${esc(config.baseUrl)}/login">Owner sign in</a></nav></header>
<main id="main">${body}</main>
<footer><div class="wrap"><div class="cols">
<div><b>${esc(site.name)}</b>${site.tagline ? esc(site.tagline) : ''}</div>
<div><b>Pages</b><a href="/">Home</a><br><a href="/news">News</a><br><a href="/calendar">Calendar</a><br><a href="/documents">Documents</a><br><a href="${esc(config.baseUrl)}/login">Owner sign in</a></div>
<div>${links ? `<b>Useful links</b>${links}` : ''}</div>
</div><div class="base">© ${new Date().getFullYear()} ${esc(site.name)}. Official records, minutes and financials are in the <a href="${esc(config.baseUrl)}/login">owner portal</a>. Website and owner portal by <a href="https://ourhoaoffice.com">Our HOA Office</a>.</div></div></footer>
</body></html>`;
}

function eventRow(o) {
  const tags = o.status === 'cancelled' ? '<span class="tag cx">Cancelled</span>' : o.status === 'moved' ? `<span class="tag mv">Moved from ${shortDate(o.originalDate)}</span>` : '';
  const d = dt(o.date);
  return `<div class="ev"><div class="day"><small>${MONTHS[d.getUTCMonth()].slice(0, 3)}</small>${d.getUTCDate()}<small>${DAYS[d.getUTCDay()].slice(0, 3)}</small></div><div>
<h3>${esc(o.title)}${tags}</h3><div class="muted">${esc(o.kindLabel)}${o.endDate ? ` · through ${niceDate(o.endDate)}` : ''}${o.startTime ? ` · ${time12(o.startTime)}${o.endTime ? `–${time12(o.endTime)}` : ''}` : ''}${o.repeatText ? ` · ${esc(o.repeatText)}` : ''}</div>
${o.areas ? `<div class="muted">Where: ${esc(o.areas)}</div>` : ''}${o.notes ? `<div>${text(o.notes)}</div>` : ''}${o.note ? `<div class="muted">${esc(o.note)}</div>` : ''}
${o.fileId && o.filePublic ? `<div><a href="/d/${o.fileId}/${slug(o.fileName)}">${esc(o.fileName || 'Schedule')}</a></div>` : ''}</div></div>`;
}
const postCard = (p, tz, n) => `<article class="card news">${p.pinned ? '<span class="pin">Pinned</span>' : ''}<div class="date">${postDate(p.created_at, tz)}</div><h3><a href="/news/${p.id}">${esc(p.title)}</a></h3>${text(p.body.length > n ? `${p.body.slice(0, n)}…` : p.body)}</article>`;
function boardList(s) {
  return lines(s).map((l) => { const i = l.lastIndexOf(','); return i > 0 ? `<li><span>${esc(l.slice(0, i))}</span><span class="role">${esc(l.slice(i + 1).trim())}</span></li>` : `<li><span>${esc(l)}</span></li>`; }).join('');
}
function committeeList(s) {
  return lines(s).map((l) => { const i = l.indexOf(':'); return i > 0 ? `<div class="cmte"><b>${esc(l.slice(0, i))}</b><span>${esc(l.slice(i + 1).trim())}</span></div>` : `<div class="cmte"><span>${esc(l)}</span></div>`; }).join('');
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
      const a = await db.one('SELECT enabled_modules, settings FROM associations WHERE id=?', [s.aid]);
      const enabledMods = L.parseJson(a.enabled_modules, null);
      const settings = L.parseJson(a.settings, {});
      const duesUrl = settings.dues && /^https:\/\//i.test(settings.dues.paymentUrl || '') ? settings.dues.paymentUrl : '';
      req.site = { ...s, id: s.aid, duesUrl, calendarOn: !enabledMods || enabledMods.includes('calendar') };
      res.setHeader('Cache-Control', 'public, max-age=60');
      return siteRoutes(req, res, () => res.status(404).send(shell(req.site, 'Not found', '', '<div class="wrap inner"><div class="page-head"><h1>Page not found</h1></div><p><a class="btn btn-ink" href="/">Go to the home page</a></p></div>')));
    } catch (e) { return next(e); }
  });

  const siteRoutes = express.Router();
  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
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

  siteRoutes.get('/', wrap(async (req, res) => {
    const s = req.site;
    const [all, ps, docs] = await Promise.all([upcoming(s, 45, 80), posts(s, 3), publicFiles(s, 6)]);
    // A repeating item (weekly landscaping) shows once here, at its next date; the full calendar lists every date.
    const seen = new Set();
    const evs = all.filter((o) => (seen.has(o.eventId) ? false : seen.add(o.eventId))).slice(0, 5);
    const next1 = evs.find((o) => o.status !== 'cancelled');
    const login = `${esc(config.baseUrl)}/login`;
    const hero = `<section class="wrap hero">
<div><div class="eyebrow">Welcome home</div><h1>${esc(s.name)}</h1>${s.tagline ? `<p class="lede">${esc(s.tagline)}</p>` : ''}
<div class="cta"><a class="btn btn-ink" href="${login}">Owner sign in</a>${s.calendarOn ? '<a class="btn btn-line" href="/calendar">See the calendar</a>' : ''}${s.duesUrl ? `<a class="btn btn-line" href="${esc(s.duesUrl)}" rel="noopener">Pay HOA dues</a>` : ''}</div>
<p class="fine">Owners sign in to see minutes, budgets, financials and governing documents, report a problem or apply for an exterior change.</p></div>
<div class="frame">${s.photo_file_id ? `<img src="/photo" alt="${esc(s.name)}">` : SCENE}
${next1 ? `<div class="note n1"><small>Coming up</small><b>${esc(next1.title)}</b>${niceDate(next1.date)}${next1.startTime ? ` · ${time12(next1.startTime)}` : ''}</div>` : ''}
${ps[0] ? `<div class="note n2"><small>Latest news</small><b>${esc(ps[0].title)}</b></div>` : ''}</div></section>`;
    const news = ps.length ? `<section class="band white" id="news"><div class="wrap"><p class="kicker">News & announcements</p><h2>What's new</h2>
<div class="grid3" style="margin-top:24px">${ps.map((p) => postCard(p, s.timezone, 260)).join('')}</div><p style="margin-top:22px"><a class="btn btn-line" href="/news">All news</a></p></div></section>` : '';
    const cal = s.calendarOn ? `<section class="band" id="calendar"><div class="wrap grid2"><div><p class="kicker">Calendar</p><h2>Coming up</h2>
<p class="sub">Landscaping, projects like sealcoating, pool work and community events. Dates can change with the weather; changes show here right away.</p><a class="btn btn-ink" href="/calendar">Full calendar</a></div>
<div class="card">${evs.length ? evs.map(eventRow).join('') : '<p class="muted" style="margin:0">Nothing scheduled in the next few weeks.</p>'}</div></div></section>` : '';
    const amen = lines(s.amenities);
    const community = (s.about || amen.length || s.location) ? `<section class="band white" id="community"><div class="wrap grid2"><div><p class="kicker">The community</p><h2>About ${esc(s.name)}</h2>${text(s.about)}
${s.location ? `<h3 style="margin-top:26px">Location</h3>${text(s.location)}` : ''}</div>
<div>${amen.length ? `<h3>Lifestyle and amenities</h3><ul class="amen">${amen.map((x) => `<li>${CHECK}<span>${esc(x)}</span></li>`).join('')}</ul>` : ''}</div></div></section>` : '';
    const contact = (s.contact || s.board || s.committees || s.office_hours) ? `<section class="band" id="contact"><div class="wrap"><p class="kicker">Contact</p><h2>Who to contact</h2>
<div class="grid3" style="margin-top:24px">
${s.contact ? `<div class="card"><h3>Management</h3>${text(s.contact)}${s.office_hours ? `<h3 style="margin-top:16px">Office hours</h3>${text(s.office_hours)}` : ''}</div>` : ''}
${s.board ? `<div class="card"><h3>Board of directors</h3><ul class="people">${boardList(s.board)}</ul></div>` : ''}
${s.committees ? `<div class="card"><h3>Committees</h3>${committeeList(s.committees)}</div>` : ''}
</div></div></section>` : '';
    const withFiles = docs.filter((d) => d.files.length);
    const documents = `<section class="band white" id="documents"><div class="wrap grid2"><div><p class="kicker">Documents</p><h2>Rules and forms</h2>
${withFiles.length ? withFiles.map((d) => `<h3 style="margin-top:18px">${esc(d.folder.name)}</h3><div class="files">${d.files.map((f) => `<a href="/d/${f.id}/${slug(f.name)}">${esc(f.name)}</a>`).join('')}</div>`).join('') : '<p class="muted">Public documents will be posted here.</p>'}
<p style="margin-top:22px"><a class="btn btn-line" href="/documents">All documents</a></p></div>
<div class="owners"><h3>Owners</h3><p>Minutes, budgets, monthly financials, the declaration, bylaws and other official records are in the owner portal. Sign in with your email, or ask the board for an invitation.</p>
<div class="cta" style="margin-top:18px"><a class="btn btn-ink" href="${login}">Owner sign in</a>${s.duesUrl ? `<a class="btn btn-line" href="${esc(s.duesUrl)}" rel="noopener">Pay HOA dues</a>` : ''}</div></div></div></section>`;
    res.send(shell(s, '', '/', hero + news + cal + community + contact + documents));
  }));

  siteRoutes.get('/calendar', wrap(async (req, res) => {
    const s = req.site;
    if (!s.calendarOn) return res.redirect('/');
    const evs = await upcoming(s, 180, 400);
    let html = '<div class="wrap inner"><div class="page-head"><p class="kicker">Calendar</p><h1>Coming up</h1><p class="sub">Landscaping, projects and community events for the next six months. Dates can change with the weather.</p></div>';
    let month = ''; let open = false;
    for (const o of evs) {
      const m = o.date.slice(0, 7);
      if (m !== month) { if (open) html += '</div>'; const d = dt(o.date); html += `<div class="month">${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}</div><div class="card">`; month = m; open = true; }
      html += eventRow(o);
    }
    if (open) html += '</div>';
    if (!evs.length) html += '<div class="card"><p class="muted" style="margin:0">Nothing on the calendar yet.</p></div>';
    res.send(shell(s, 'Calendar', '/calendar', `${html}</div>`));
  }));

  siteRoutes.get('/news', wrap(async (req, res) => {
    const s = req.site;
    const ps = await posts(s, 50);
    res.send(shell(s, 'News', '/news', `<div class="wrap inner"><div class="page-head"><p class="kicker">News & announcements</p><h1>News</h1></div>${ps.length ? `<div class="grid3">${ps.map((p) => postCard(p, s.timezone, 320)).join('')}</div>` : '<div class="card"><p class="muted" style="margin:0">No news yet.</p></div>'}</div>`));
  }));
  siteRoutes.get('/news/:id(\\d+)', wrap(async (req, res, next) => {
    const s = req.site;
    const p = await db.one("SELECT * FROM site_posts WHERE id=? AND association_id=? AND archived=0 AND audience='public'", [req.params.id, s.id]);
    if (!p) return next();
    res.send(shell(s, p.title, '/news', `<div class="wrap inner" style="max-width:780px"><p style="padding-top:20px"><a href="/news">← All news</a></p><article class="card"><div class="muted">${postDate(p.created_at, s.timezone)}</div><h1 style="font-weight:900;font-size:clamp(30px,4vw,44px);letter-spacing:-.03em;line-height:1.05;margin:6px 0 12px">${esc(p.title)}</h1>${text(p.body)}</article></div>`));
  }));

  siteRoutes.get('/documents', wrap(async (req, res) => {
    const s = req.site;
    const docs = await publicFiles(s, 500);
    const body = docs.filter((d) => d.files.length).map((d) => {
      const byYear = d.folder.year_folders;
      let inner = ''; let yr = null;
      for (const f of d.files) {
        if (byYear && f.year !== yr) { yr = f.year; inner += `<div class="month" style="margin:14px 0 4px">${yr}</div>`; }
        inner += `<a href="/d/${f.id}/${slug(f.name)}">${esc(f.name)}</a>`;
      }
      return `<div class="card" style="margin-bottom:20px"><h3>${esc(d.folder.name)}</h3>${d.folder.description ? `<p class="muted" style="margin:0 0 8px">${esc(d.folder.description)}</p>` : ''}<div class="files">${inner}</div></div>`;
    }).join('');
    res.send(shell(s, 'Documents', '/documents', `<div class="wrap inner"><div class="page-head"><p class="kicker">Documents</p><h1>Rules and forms</h1><p class="sub">Public documents. Owners can <a href="${esc(config.baseUrl)}/login">sign in</a> to see minutes, budgets, financials and the governing documents.</p></div>${body || '<div class="card"><p class="muted" style="margin:0">No public documents yet.</p></div>'}</div>`));
  }));

  // A public file: only files marked public, never archived ones.
  siteRoutes.get('/d/:id(\\d+)/:name?', wrap(async (req, res, next) => {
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
  }));
  // The top photo and the logo.
  for (const [path, col] of [['/photo', 'photo_file_id'], ['/logo', 'logo_file_id']]) {
    siteRoutes.get(path, wrap(async (req, res, next) => {
      if (!req.site[col]) return next();
      const f = await db.one("SELECT * FROM files WHERE id=? AND association_id=? AND visibility='public'", [req.site[col], req.site.id]);
      if (!f || !/^image\/(png|jpe?g|webp|gif)$/.test(f.mime || '') || !fs.existsSync(L.filePath(f))) return next();
      res.setHeader('Content-Type', f.mime);
      fs.createReadStream(L.filePath(f)).pipe(res);
    }));
  }
  siteRoutes.get('/robots.txt', (req, res) => res.type('text/plain').send('User-agent: *\nAllow: /\n'));

  return router;
};
