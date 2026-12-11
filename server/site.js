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
const ICONS = {
  news: 'M5 4h12v16H5zM17 8h2v10a2 2 0 0 1-2 2M8 8h6M8 12h6M8 16h4', phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2',
  people: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14a6 6 0 0 1 3.5 6', group: 'M12 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM5 13a2.5 2.5 0 1 0 0-5M19 13a2.5 2.5 0 1 0 0-5M6 20a6 6 0 0 1 12 0M1.5 19a4.5 4.5 0 0 1 4-4.5M22.5 19a4.5 4.5 0 0 0-4-4.5',
  pool: 'M3 16c2 0 2-1.5 4.5-1.5S10 16 12 16s2-1.5 4.5-1.5S19 16 21 16M3 20c2 0 2-1.5 4.5-1.5S10 20 12 20s2-1.5 4.5-1.5S19 20 21 20M8 13V5a2 2 0 0 1 4 0M16 13V5a2 2 0 0 0-4 0M8 9h8',
  trail: 'M12 3v18M7 7l5-4 5 4M6 13l6-4 6 4M5 19l7-5 7 5', ball: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  play: 'M4 20V9l8-5 8 5v11M9 20v-6h6v6', leaf: 'M5 19C5 9 11 4 20 4c0 9-5 15-15 15zM5 19l8-8', star: 'M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6-5.3-3-5.3 3 1.2-6L3.4 9.3l6-.7z',
};
const ICON = (n, c, sz = 20) => `<svg width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[n] || ICONS.star}"/></svg>`;
const amenIcon = (x) => (/pool|spa|swim/i.test(x) ? 'pool' : /trail|walk|path/i.test(x) ? 'trail' : /basketball|tennis|court|pickle/i.test(x) ? 'ball' : /play|child|kid/i.test(x) ? 'play' : /landscap|lake|wetland|garden|tree|preserve/i.test(x) ? 'leaf' : 'star');

// Bright, friendly look in the Our HOA Office family: Public Sans, teal, sky and sun, soft cards.
const CSS = `
:root{--ink:#14213D;--ink-2:#3B4660;--ink-3:#5E6880;--bg:#FFFFFF;--mint:#EEF8F5;--sky:#EAF4FB;--line:#DCE5E8;--teal:#0E8C82;--teal-d:#0B6B63;--teal-l:#D5F0EA;--coral:#E2704F;--coral-l:#FDE6DD;--sun:#F6C14B;--sun-l:#FFF3D6;--blue:#2F7FC1;--blue-l:#E1EEFA;--shadow:0 1px 2px rgba(20,33,61,.06),0 10px 30px rgba(20,33,61,.08)}
*{box-sizing:border-box;min-width:0}html{-webkit-text-size-adjust:100%;scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--ink);font:400 17px/1.6 "Public Sans",system-ui,-apple-system,"Segoe UI",sans-serif;overflow-x:clip}
a{color:var(--teal-d)}a:focus-visible,button:focus-visible{outline:3px solid var(--sun);outline-offset:3px;border-radius:4px}
.wrap{max-width:1180px;margin:0 auto;padding:0 24px}
.skip{position:absolute;left:-999px}.skip:focus{left:16px;top:12px;background:#fff;padding:8px 12px;z-index:9}
.topbar{background:rgba(255,255,255,.92);backdrop-filter:blur(8px);position:sticky;top:0;z-index:5;border-bottom:1px solid var(--line)}
.top{display:flex;align-items:center;gap:22px;padding-top:14px;padding-bottom:14px;flex-wrap:wrap}
.brand{display:flex;align-items:center;gap:12px;font-weight:800;font-size:19px;letter-spacing:-.01em;color:var(--ink);text-decoration:none;margin-right:auto}
.brand img{height:42px;width:auto;display:block}
.top nav{display:flex;gap:20px;align-items:center;flex-wrap:wrap}
.top nav a{color:var(--ink-2);text-decoration:none;font-weight:600;font-size:15px}.top nav a:hover,.top nav a[aria-current]{color:var(--teal-d)}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:48px;padding:12px 24px;border-radius:999px;font:700 16px/1 "Public Sans",sans-serif;text-decoration:none;border:2px solid transparent;cursor:pointer;transition:transform .15s,box-shadow .15s}
.btn:hover{transform:translateY(-1px)}
.btn-ink{background:var(--teal);color:#fff!important;box-shadow:0 6px 16px rgba(14,140,130,.28)}.btn-ink:hover{background:var(--teal-d)}
.btn-line{background:#fff;color:var(--ink)!important;border-color:var(--line)}.btn-line:hover{border-color:var(--teal)}
.btn-sun{background:var(--sun);color:var(--ink)!important}
.top .btn{min-height:40px;padding:9px 18px;font-size:14px}
.heroband{background:linear-gradient(160deg,#E3F6F1 0%,#EAF4FB 55%,#FFF6E3 100%)}
.hero{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.05fr);gap:56px;align-items:center;padding-top:48px;padding-bottom:72px}
.eyebrow{display:inline-flex;align-items:center;gap:8px;font-size:14px;font-weight:700;color:var(--teal-d);background:#fff;border-radius:999px;padding:6px 14px;margin-bottom:18px;box-shadow:var(--shadow)}
.eyebrow i{width:8px;height:8px;border-radius:50%;background:var(--coral);display:inline-block}
.hero h1{font-weight:900;font-size:clamp(40px,5.4vw,68px);line-height:1;letter-spacing:-.035em;margin:0 0 20px;text-wrap:balance}
.hero .lede{font-size:20px;line-height:1.55;color:var(--ink-2);max-width:32em;margin:0 0 30px}
.cta{display:flex;flex-wrap:wrap;gap:12px}
.fine{margin:20px 0 0;font-size:15px;color:var(--ink-3)}
.frame{position:relative}
.frame img,.frame svg.scene{display:block;width:100%;aspect-ratio:5/4;object-fit:cover;border-radius:28px;box-shadow:0 24px 60px rgba(20,33,61,.18);background:#CFEAF5}
.note{position:absolute;background:#fff;border-radius:16px;padding:12px 15px;font-size:14px;line-height:1.35;max-width:260px;box-shadow:var(--shadow);display:flex;gap:11px;align-items:flex-start}
.note .dot{flex:none;width:36px;height:36px;border-radius:12px;display:grid;place-items:center;font-weight:900;font-size:13px;line-height:1}
.note small{display:block;font-size:12px;font-weight:700;color:var(--ink-3)}
.note b{display:block}.note.n1{left:-18px;bottom:26px}.note.n2{right:-14px;top:24px}
section.band{padding:72px 0}
section.mint{background:var(--mint)}section.sky{background:var(--sky)}
.kicker{display:inline-block;font-size:14px;font-weight:800;color:var(--coral);margin:0 0 6px}
h2{font-weight:900;font-size:clamp(30px,3.6vw,44px);letter-spacing:-.03em;line-height:1.05;margin:0 0 14px;text-wrap:balance}
h3{font-size:19px;letter-spacing:-.01em;margin:0 0 6px}
.sub{color:var(--ink-2);font-size:18px;max-width:40em;margin:0 0 28px}
.muted{color:var(--ink-3);font-size:15px}
.grid3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:22px}
.grid2{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:44px;align-items:start}
.card{background:#fff;border-radius:20px;padding:24px 26px;box-shadow:var(--shadow)}
.card p{margin:8px 0 0}
.chead{display:flex;align-items:center;gap:12px;margin-bottom:10px}.chead h3{margin:0}
.ico{flex:none;width:42px;height:42px;border-radius:14px;display:grid;place-items:center}
.news .date{font-size:13px;font-weight:700;color:var(--teal-d)}
.news h3 a{color:var(--ink);text-decoration:none}.news h3 a:hover{color:var(--teal-d)}
.news{border-top:6px solid var(--sun)}.news:nth-child(2){border-top-color:var(--teal)}.news:nth-child(3){border-top-color:var(--coral)}
.pin{display:inline-block;background:var(--sun-l);color:#8A5A00;font-size:12px;font-weight:800;border-radius:999px;padding:2px 10px;margin-bottom:8px}
.ev{display:grid;grid-template-columns:66px minmax(0,1fr);gap:16px;padding:16px 0;border-top:1px solid var(--line)}.ev:first-child{border-top:0;padding-top:0}
.day{background:var(--teal-l);color:var(--teal-d);border-radius:16px;text-align:center;padding:8px 0;font-weight:900;font-size:24px;line-height:1.05}.day small{display:block;font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.05em}
.day.k-meeting{background:var(--blue-l);color:#1F5F96}.day.k-sealcoating,.day.k-project{background:var(--sun-l);color:#8A5A00}.day.k-pool{background:#DDF1FB;color:#156A8F}.day.k-event{background:var(--coral-l);color:#A8462B}.day.k-pest,.day.k-trash,.day.k-other{background:#EEF0F4;color:#4A5467}
.kind{display:inline-block;font-size:12px;font-weight:800;border-radius:999px;padding:2px 10px;background:var(--teal-l);color:var(--teal-d);margin-right:6px}
.kind.k-meeting{background:var(--blue-l);color:#1F5F96}.kind.k-sealcoating,.kind.k-project{background:var(--sun-l);color:#8A5A00}.kind.k-pool{background:#DDF1FB;color:#156A8F}.kind.k-event{background:var(--coral-l);color:#A8462B}.kind.k-pest,.kind.k-trash,.kind.k-other{background:#EEF0F4;color:#4A5467}
.tag{display:inline-block;font-size:12px;font-weight:800;border-radius:999px;padding:2px 10px;margin-left:6px;vertical-align:2px}
.tag.cx{background:#FEE2E2;color:#991B1B}.tag.mv{background:var(--sun-l);color:#8A5A00}
.amen{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin:20px 0 0;padding:0;list-style:none}
.amen li{display:flex;gap:12px;align-items:center;background:#fff;border-radius:16px;padding:14px 16px;font-weight:600;font-size:16px;box-shadow:var(--shadow)}
.people{list-style:none;margin:6px 0 0;padding:0}.people li{display:flex;justify-content:space-between;gap:12px;padding:10px 0;border-top:1px solid var(--line)}.people li:first-child{border-top:0}
.people .role{color:var(--teal-d);font-size:14px;font-weight:700;text-align:right}
.cmte{margin:12px 0 0}.cmte b{display:block}.cmte span{color:var(--ink-2);font-size:15px}
.proj{display:flex;flex-direction:column;gap:6px}.proj .st{align-self:flex-start;font-size:12px;font-weight:800;border-radius:999px;padding:3px 11px}
.st.progress{background:var(--sun-l);color:#8A5A00}.st.upcoming{background:var(--blue-l);color:#1F5F96}.st.done{background:var(--teal-l);color:var(--teal-d)}
.files a{display:flex;gap:12px;align-items:center;padding:11px 0;border-top:1px solid var(--line);text-decoration:none;font-weight:600}.files a:first-child{border-top:0}
.files a::before{content:"";flex:none;width:28px;height:28px;border-radius:9px;background:var(--coral-l) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23A8462B' stroke-width='2'%3E%3Cpath d='M14 3H6v18h12V7zM14 3v4h4'/%3E%3C/svg%3E") center/16px no-repeat}
.owners{background:linear-gradient(150deg,#0E8C82,#14605A);color:#fff;border-radius:24px;padding:32px;box-shadow:0 20px 50px rgba(14,140,130,.3)}
.owners h3{font-size:26px;color:#fff}.owners p{color:#E1F5F1}
.owners .btn-ink{background:#fff;color:var(--teal-d)!important;box-shadow:none}.owners .btn-line{background:transparent;color:#fff!important;border-color:rgba(255,255,255,.6)}
.month{margin:30px 0 10px;font-size:15px;font-weight:800;color:var(--coral)}
.page-head{padding:36px 0 14px}.page-head h1{font-weight:900;font-size:clamp(34px,4.4vw,54px);letter-spacing:-.035em;line-height:1;margin:0 0 10px}
.inner{padding-bottom:72px}
footer{background:var(--ink);color:#C9D2E3;padding:52px 0 40px;font-size:15px}
footer .cols{display:grid;grid-template-columns:1.3fr 1fr 1fr;gap:32px}
footer b{color:#fff;display:block;margin-bottom:8px}footer a{color:#fff}
footer .base{border-top:1px solid rgba(255,255,255,.15);margin-top:32px;padding-top:18px;font-size:13px;color:#98A3BA}
@media(max-width:900px){.hero,.grid2{grid-template-columns:1fr;gap:34px}.grid3{grid-template-columns:1fr}footer .cols{grid-template-columns:1fr}.hero{padding-bottom:56px;padding-top:32px}.amen{grid-template-columns:1fr}}
@media(max-width:600px){.top nav .hide-s{display:none}section.band{padding:52px 0}.note.n2{display:none}.note.n1{left:10px;bottom:10px}}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
`;

// Drawn scene used until the HOA uploads its own photo: townhomes with tile roofs, a palm and the river.
const SCENE = `<svg class="scene" viewBox="0 0 500 400" role="img" aria-label="Townhomes by the river">
<defs><linearGradient id="sk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8FD3F0"/><stop offset=".75" stop-color="#D8F1FA"/><stop offset="1" stop-color="#FFF4DA"/></linearGradient>
<linearGradient id="wt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4DB6D6"/><stop offset="1" stop-color="#2C8FB8"/></linearGradient></defs>
<rect width="500" height="400" fill="url(#sk)"/><circle cx="392" cy="84" r="40" fill="#FFD866"/><circle cx="392" cy="84" r="56" fill="#FFD866" opacity=".25"/>
<g fill="#fff" opacity=".9"><ellipse cx="110" cy="70" rx="46" ry="14"/><ellipse cx="140" cy="60" rx="30" ry="14"/><ellipse cx="270" cy="100" rx="38" ry="11"/></g>
<path d="M0 252h500v148H0z" fill="url(#wt)"/>
<g stroke="#BDE8F5" stroke-width="3" fill="none" stroke-linecap="round" opacity=".8"><path d="M30 284h60M150 300h80M300 280h50M380 318h70M70 340h90M240 352h60"/></g>
<path d="M0 230c80-10 160 8 250 2s170-10 250 0v24H0z" fill="#5DBB7A"/>
<g stroke="#14213D" stroke-width="2" stroke-linejoin="round">
<path d="M66 238V160h112v78z" fill="#FFFDF7"/><path d="M56 162l66-42 66 42z" fill="#E2704F"/>
<path d="M178 238V148h124v90z" fill="#FFF6E8"/><path d="M168 150l72-46 72 46z" fill="#D45E3E"/>
<path d="M302 238V164h102v74z" fill="#FFFDF7"/><path d="M292 166l61-40 61 40z" fill="#E2704F"/>
</g>
<g fill="#2F7FC1"><rect x="84" y="176" width="22" height="22" rx="3"/><rect x="138" y="176" width="22" height="22" rx="3"/><rect x="198" y="168" width="24" height="24" rx="3"/><rect x="258" y="168" width="24" height="24" rx="3"/><rect x="320" y="182" width="22" height="22" rx="3"/><rect x="364" y="182" width="22" height="22" rx="3"/></g>
<g fill="#0E8C82"><rect x="110" y="208" width="20" height="30" rx="2"/><rect x="229" y="204" width="22" height="34" rx="2"/><rect x="343" y="210" width="20" height="28" rx="2"/></g>
<g fill="#3FA463"><circle cx="40" cy="226" r="16"/><circle cx="168" cy="230" r="10"/><circle cx="420" cy="228" r="12"/></g>
<path d="M452 240c-4-52 2-94 12-126" fill="none" stroke="#8A5A2B" stroke-width="7" stroke-linecap="round"/>
<g fill="#2E9E5B"><path d="M464 114c-32-8-56 4-66 20 24-9 44-9 66-20z"/><path d="M464 114c28-15 54-11 66 2-24-2-44 0-66-2z"/><path d="M464 114c-6-26 4-42 18-50-2 20-9 34-18 50z"/><path d="M464 114c-22 15-28 36-26 50 9-19 15-32 26-50z"/><path d="M464 114c24 6 36 26 38 40-13-15-24-26-38-40z"/></g>
</svg>`;

// The HOA's own Google Analytics, when a board admin has added its measurement ID in Community website.
// Everything on these pages is already public; Google's ad features are turned off.
function analyticsTag(site) {
  const id = String(site.analytics_id || '').toUpperCase();
  if (!/^G-[A-Z0-9]{4,20}$/.test(id)) return '';
  return `<script async src="https://www.googletagmanager.com/gtag/js?id=${id}"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${id}',{allow_google_signals:false,allow_ad_personalization_signals:false});</script>`;
}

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
<style>${CSS}</style>${analyticsTag(site)}</head><body><a class="skip" href="#main">Skip to content</a>
<div class="topbar"><header class="wrap top"><a class="brand" href="/">${brand}<span>${esc(site.name)}</span></a>
<nav aria-label="Site">${nav.map(([h, l, k]) => `<a class="hide-s" href="${h}"${k && active === k ? ' aria-current="page"' : ''}>${l}</a>`).join('')}
${site.duesUrl ? `<a class="btn btn-line" href="${esc(site.duesUrl)}" rel="noopener">Pay dues</a>` : ''}<a class="btn btn-ink" href="${esc(config.baseUrl)}/login">Owner sign in</a></nav></header></div>
<main id="main">${body}</main>
<footer><div class="wrap"><div class="cols">
<div><b>${esc(site.name)}</b>${site.tagline ? esc(site.tagline) : ''}</div>
<div><b>Pages</b><a href="/">Home</a><br><a href="/news">News</a><br><a href="/calendar">Calendar</a><br><a href="/documents">Documents</a><br><a href="${esc(config.baseUrl)}/login">Owner sign in</a></div>
<div>${links ? `<b>Useful links</b>${links}` : ''}</div>
</div><div class="base">© ${new Date().getFullYear()} ${esc(site.name)}. Official records, minutes and financials are in the <a href="${esc(config.baseUrl)}/login">owner portal</a>. Website and owner portal by <a href="https://ourhoaoffice.com">Our HOA Office</a>.${analyticsTag(site) ? ' This site counts visits with Google Analytics.' : ''}</div></div></footer>
</body></html>`;
}

function eventRow(o) {
  const tags = o.status === 'cancelled' ? '<span class="tag cx">Cancelled</span>' : o.status === 'moved' ? `<span class="tag mv">Moved from ${shortDate(o.originalDate)}</span>` : '';
  const d = dt(o.date);
  return `<div class="ev"><div class="day k-${esc(o.kind)}"><small>${MONTHS[d.getUTCMonth()].slice(0, 3)}</small>${d.getUTCDate()}<small>${DAYS[d.getUTCDay()].slice(0, 3)}</small></div><div>
<h3>${esc(o.title)}${tags}</h3><div class="muted"><span class="kind k-${esc(o.kind)}">${esc(o.kindLabel)}</span>${o.endDate ? ` · through ${niceDate(o.endDate)}` : ''}${o.startTime ? ` · ${time12(o.startTime)}${o.endTime ? `–${time12(o.endTime)}` : ''}` : ''}${o.repeatText ? ` · ${esc(o.repeatText)}` : ''}</div>
${o.areas ? `<div class="muted">Where: ${esc(o.areas)}</div>` : ''}${o.projectName ? `<div class="muted">Project: ${esc(o.projectName)}</div>` : ''}${o.notes ? `<div>${text(o.notes)}</div>` : ''}${o.note ? `<div class="muted">${esc(o.note)}</div>` : ''}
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
    const key = (o) => (o.meetingId ? `m${o.meetingId}` : `e${o.eventId}`);
    const evs = all.filter((o) => (seen.has(key(o)) ? false : seen.add(key(o)))).slice(0, 5);
    const next1 = evs.find((o) => o.status !== 'cancelled');
    const projects = s.show_projects === 0 ? [] : await db.q(`SELECT id, name, scope, stage, status_note FROM projects WHERE association_id=?
      AND (stage IN ('upcoming','progress') OR (stage='done' AND completed_at > UTC_TIMESTAMP() - INTERVAL 90 DAY)) ORDER BY FIELD(stage,'progress','upcoming','done'), name LIMIT 6`, [s.id]).catch(() => []);
    const nextFor = new Map();
    for (const o of all) if (o.projectId && !nextFor.has(o.projectId) && o.status !== 'cancelled') nextFor.set(o.projectId, o);
    const login = `${esc(config.baseUrl)}/login`;
    const hero = `<div class="heroband"><section class="wrap hero">
<div><div class="eyebrow"><i></i>Welcome home</div><h1>${esc(s.name)}</h1>${s.tagline ? `<p class="lede">${esc(s.tagline)}</p>` : ''}
<div class="cta"><a class="btn btn-ink" href="${login}">Owner sign in</a>${s.calendarOn ? '<a class="btn btn-line" href="/calendar">See the calendar</a>' : ''}${s.duesUrl ? `<a class="btn btn-sun" href="${esc(s.duesUrl)}" rel="noopener">Pay HOA dues</a>` : ''}</div>
<p class="fine">Owners sign in to see minutes, budgets, financials and governing documents, report a problem or apply for an exterior change.</p></div>
<div class="frame">${s.photo_file_id ? `<img src="/photo" alt="${esc(s.name)}">` : SCENE}
${next1 ? `<div class="note n1"><span class="dot day k-${esc(next1.kind)}" style="font-size:15px">${dt(next1.date).getUTCDate()}</span><span><small>Coming up</small><b>${esc(next1.title)}</b>${niceDate(next1.date)}${next1.startTime ? ` · ${time12(next1.startTime)}` : ''}</span></div>` : ''}
${ps[0] ? `<div class="note n2"><span class="dot" style="background:var(--sun-l);color:#8A5A00">${ICON('news', '#8A5A00', 18)}</span><span><small>Latest news</small><b>${esc(ps[0].title)}</b></span></div>` : ''}</div></section></div>`;
    const news = ps.length ? `<section class="band" id="news"><div class="wrap"><p class="kicker">News & announcements</p><h2>What's new</h2>
<div class="grid3" style="margin-top:24px">${ps.map((p) => postCard(p, s.timezone, 260)).join('')}</div><p style="margin-top:24px"><a class="btn btn-line" href="/news">All news</a></p></div></section>` : '';
    const cal = s.calendarOn ? `<section class="band mint" id="calendar"><div class="wrap grid2"><div><p class="kicker">Calendar</p><h2>Coming up</h2>
<p class="sub">Landscaping, projects like sealcoating, board meetings, pool work and community events. Dates can change with the weather; changes show here right away.</p><a class="btn btn-ink" href="/calendar">Full calendar</a></div>
<div class="card">${evs.length ? evs.map(eventRow).join('') : '<p class="muted" style="margin:0">Nothing scheduled in the next few weeks.</p>'}</div></div></section>` : '';
    const STAGE = { progress: 'In progress', upcoming: 'Planned', done: 'Completed' };
    const proj = projects.length ? `<section class="band" id="projects"><div class="wrap"><p class="kicker">Projects</p><h2>Community projects</h2>
<p class="sub">What the board is working on around the community, and when work is scheduled.</p>
<div class="grid3">${projects.map((p) => { const n = nextFor.get(p.id); return `<div class="card proj"><span class="st ${esc(p.stage)}">${STAGE[p.stage] || ''}</span><h3>${esc(p.name)}</h3>${p.scope ? `<div class="muted">${esc(p.scope.length > 220 ? `${p.scope.slice(0, 220)}…` : p.scope)}</div>` : ''}${p.status_note ? `<div>${esc(p.status_note)}</div>` : ''}${n ? `<div class="muted"><b style="color:var(--ink)">Next:</b> ${niceDate(n.date)}${n.endDate ? ` to ${niceDate(n.endDate)}` : ''}</div>` : ''}</div>`; }).join('')}</div></div></section>` : '';
    const amen = lines(s.amenities);
    const AMEN_COLORS = [['var(--teal-l)', 'var(--teal-d)'], ['#DDF1FB', '#156A8F'], ['var(--sun-l)', '#8A5A00'], ['var(--coral-l)', '#A8462B'], ['var(--blue-l)', '#1F5F96']];
    const community = (s.about || amen.length || s.location) ? `<section class="band sky" id="community"><div class="wrap grid2"><div><p class="kicker">The community</p><h2>About ${esc(s.name)}</h2>${text(s.about)}
${s.location ? `<h3 style="margin-top:26px">Location</h3>${text(s.location)}` : ''}</div>
<div>${amen.length ? `<h3>Lifestyle and amenities</h3><ul class="amen">${amen.map((x, i) => { const [bg, fg] = AMEN_COLORS[i % AMEN_COLORS.length]; return `<li><span class="ico" style="background:${bg}">${ICON(amenIcon(x), fg, 20)}</span><span>${esc(x)}</span></li>`; }).join('')}</ul>` : ''}</div></div></section>` : '';
    const contact = (s.contact || s.board || s.committees || s.office_hours) ? `<section class="band" id="contact"><div class="wrap"><p class="kicker">Contact</p><h2>Who to contact</h2>
<div class="grid3" style="margin-top:24px">
${s.contact ? `<div class="card"><div class="chead"><span class="ico" style="background:var(--teal-l)">${ICON('phone', '#0B6B63', 20)}</span><h3>Management</h3></div>${text(s.contact)}${s.office_hours ? `<h3 style="margin-top:16px">Office hours</h3>${text(s.office_hours)}` : ''}</div>` : ''}
${s.board ? `<div class="card"><div class="chead"><span class="ico" style="background:var(--blue-l)">${ICON('people', '#1F5F96', 20)}</span><h3>Board of directors</h3></div><ul class="people">${boardList(s.board)}</ul></div>` : ''}
${s.committees ? `<div class="card"><div class="chead"><span class="ico" style="background:var(--sun-l)">${ICON('group', '#8A5A00', 20)}</span><h3>Committees</h3></div>${committeeList(s.committees)}</div>` : ''}
</div></div></section>` : '';
    const withFiles = docs.filter((d) => d.files.length);
    const documents = `<section class="band mint" id="documents"><div class="wrap grid2"><div><p class="kicker">Documents</p><h2>Rules and forms</h2>
${withFiles.length ? withFiles.map((d) => `<h3 style="margin-top:18px">${esc(d.folder.name)}</h3><div class="card files" style="padding:8px 20px">${d.files.map((f) => `<a href="/d/${f.id}/${slug(f.name)}">${esc(f.name)}</a>`).join('')}</div>`).join('') : '<p class="muted">Public documents will be posted here.</p>'}
<p style="margin-top:24px"><a class="btn btn-line" href="/documents">All documents</a></p></div>
<div class="owners"><h3>Owners</h3><p>Minutes, budgets, monthly financials, the declaration, bylaws and other official records are in the owner portal. Sign in with your email, or ask the board for an invitation.</p>
<div class="cta" style="margin-top:18px"><a class="btn btn-ink" href="${login}">Owner sign in</a>${s.duesUrl ? `<a class="btn btn-line" href="${esc(s.duesUrl)}" rel="noopener">Pay HOA dues</a>` : ''}</div></div></div></section>`;
    res.send(shell(s, '', '/', hero + news + cal + proj + community + contact + documents));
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
    L.sendStoredFile(res, f, p);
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
