// Leads from the sales website (ourhoaoffice.com). The form there posts here; each lead is saved and
// emailed to Dan (LEADS_TO), and the person gets a short reply with next steps.
// Lives outside /api so the app's same-site guard doesn't block posts from the sales site.
const express = require('express');
const db = require('./db');
const L = require('./lib');
const config = require('./config');

const LEADS_TO = (process.env.LEADS_TO || 'danmarteen@gmail.com').trim();
const ORIGINS = new Set(['https://ourhoaoffice.com', 'https://www.ourhoaoffice.com',
  ...String(process.env.LEADS_ORIGINS || '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean)]);
const ROLES = ['Board president', 'Board director or officer', 'Property manager', 'Management company owner', 'Webmaster or committee member', 'Homeowner', 'Other'];
const MANAGED = ['Self-managed', 'Has a management company', 'Not sure'];
const INTEREST = ['Board proposal and price', 'A walkthrough with Dan', 'A custom HOA app', 'A question'];

// A few posts per address per hour is plenty for a real person.
const hits = new Map();
function tooMany(ip) {
  const now = Date.now(), hour = 60 * 60 * 1000;
  const list = (hits.get(ip) || []).filter((t) => now - t < hour);
  list.push(now); hits.set(ip, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < hour)) hits.delete(k);
  return list.length > 5;
}

const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
// One line only: used for anything that can reach an email subject or the Reply-To name.
const line = (v, max) => clean(v, max).replace(/[\r\n\u2028\u2029]+/g, ' ');
const pick = (v, list) => (list.includes(v) ? v : null);
const EMAIL = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[a-z]{2,}$/i;

module.exports = function leads() {
  const r = express.Router();
  r.use((req, res, next) => {
    const origin = req.get('origin');
    if (origin && ORIGINS.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Max-Age', '86400');
    }
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') return res.status(origin && ORIGINS.has(origin) ? 204 : 403).end();
    // The form on the sales site always sends its Origin. A post without one is a script, not a visitor.
    if (config.isProd && (origin ? !ORIGINS.has(origin) : req.method === 'POST')) return res.status(403).json({ error: 'Blocked request.' });
    next();
  });

  r.post('/', L.wrap(async (req, res) => {
    const b = req.body || {};
    // Bots fill the hidden field or post instantly. Answer "ok" so they move on, and keep nothing.
    if (clean(b.website, 200) || (Number(b.elapsed) > 0 && Number(b.elapsed) < 2500)) return res.json({ ok: true });
    if (tooMany(req.ip || 'x')) return res.status(429).json({ error: 'Too many tries. Please email support@ourhoaoffice.com instead.' });

    const lead = {
      name: line(b.name, 120), email: line(b.email, 190).toLowerCase(), phone: line(b.phone, 40),
      hoa_name: line(b.hoa, 160), homes: clean(b.homes, 20).replace(/[^\d,+\- ]/g, ''),
      role: pick(clean(b.role, 60), ROLES), managed: pick(clean(b.managed, 60), MANAGED), interest: pick(clean(b.interest, 60), INTEREST),
      message: clean(b.message, 4000), page: clean(b.page, 255), source: clean(b.source, 255),
    };
    if (!lead.name) L.fail(400, 'Please add your name.');
    if (!EMAIL.test(lead.email)) L.fail(400, 'Please add a valid email address.');

    const rr = await db.q(`INSERT INTO leads (name, email, phone, hoa_name, homes, role, managed, interest, message, page, source)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`, [lead.name, lead.email, lead.phone || null, lead.hoa_name || null, lead.homes || null, lead.role,
      lead.managed, lead.interest, lead.message || null, lead.page || null, lead.source || null]);

    const lines = [
      `New Our HOA Office lead #${rr.insertId}`, '',
      `Name: ${lead.name}`, `Email: ${lead.email}`, `Phone: ${lead.phone || '-'}`,
      `HOA: ${lead.hoa_name || '-'}`, `Homes: ${lead.homes || '-'}`, `Role: ${lead.role || '-'}`,
      `Management: ${lead.managed || '-'}`, `Wants: ${lead.interest || '-'}`, '',
      'Message:', lead.message || '-', '',
      `Page: ${lead.page || '-'}`, `Came from: ${lead.source || '-'}`, '',
      'Reply to this email to answer them directly.',
    ];
    const subj = `New lead: ${lead.hoa_name || lead.name}${lead.homes ? ` (${lead.homes} homes)` : ''}`;
    await L.sendEmail(null, LEADS_TO, subj.slice(0, 250), lines.join('\n'), { replyTo: `${lead.name.replace(/[<>"]/g, '')} <${lead.email}>` });

    // The thank-you email goes to whatever address was typed, so it is capped per hour for everyone together.
    if (L.tooMany('leads-autoreply', 30, 60 * 60 * 1000)) return res.json({ ok: true });
    const first = lead.name.split(/\s+/)[0];
    await L.sendEmail(null, lead.email, 'Thanks for your interest in Our HOA Office', [
      `Hi ${first},`, '',
      `Thanks for reaching out about Our HOA Office${lead.hoa_name ? ` for ${lead.hoa_name}` : ''}. I'll get back to you personally within one business day.`, '',
      'While you wait:',
      '- Try the demo as a board member, owner, manager, bookkeeper or webmaster: https://ourhoaoffice.com/demo/',
      '- Share the one-page summary with your board: https://ourhoaoffice.com/summary/', '',
      'Dan Marteen',
      'Our HOA Office · 631-880-9447 · support@ourhoaoffice.com',
    ].join('\n'), { replyTo: 'support@ourhoaoffice.com' });

    res.json({ ok: true });
  }));
  return r;
};
