const path = require('path');
const fs = require('fs');
const express = require('express');
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);
const config = require('./config');
const db = require('./db');
const modules = require('./modules');
const core = require('./core');
const L = require('./lib');

async function main() {
  const badBase = config.checkBaseUrl();
  if (badBase) throw new Error(badBase);
  if (config.isProd && !config.sessionSecret) throw new Error('SESSION_SECRET is not set. Add a long random value in the hosting settings, then restart.');
  await require('./copydb')();
  const applied = await db.migrate(modules);
  if (applied.length) console.log('Applied migrations:', applied.join(', '));

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    if (config.isProd) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    next();
  });

  // Old app addresses (and any listed in OLD_APP_HOSTS) send people to the real one, keeping the
  // path and query so invitation, password-reset and bookmarked links still land in the right place.
  const oldHosts = new Set(['hoa.ourhoaoffice.com', 'hoa.connect2localbusinesses.com',
    ...String(process.env.OLD_APP_HOSTS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean)]);
  app.use((req, res, next) => {
    const host = String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');
    if (oldHosts.has(host) || oldHosts.has(host.replace(/^www\./, ''))) return res.redirect(301, config.baseUrl + req.originalUrl);
    next();
  });

  // Leads from the sales website's contact form.
  app.use('/leads', require('./leads')());

  // The HOA's public community website, on its own address (e.g. whitemarsh.ourhoaoffice.com).
  app.use(require('./site')(modules));

  const store = new MySQLStore({ createDatabaseTable: true, clearExpired: true, expiration: 1000 * 60 * 60 * 24 * 30 }, db.pool);
  app.use(session({
    name: 'hoahub.sid', secret: config.sessionSecret, store, resave: false, saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure: config.isProd, maxAge: 1000 * 60 * 60 * 24 * 30 },
  }));

  // Who is signed in
  app.use(async (req, res, next) => {
    try {
      if (req.session && req.session.userId) req.user = await db.one('SELECT * FROM users WHERE id=?', [req.session.userId]);
      next();
    } catch (e) { next(e); }
  });

  // Simple guard against cross-site form posts: JSON API calls must come from our own pages.
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store'); // never let a CDN or browser keep API answers
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    const origin = req.get('origin');
    // Allowed: our BASE_URL, or the same address the page was served from (so a second domain
    // pointed at this app, or an old one, keeps working). A post from any other site is refused.
    let originHost = '';
    try { originHost = new URL(origin).host; } catch { originHost = ''; }
    const ownHost = req.get('x-forwarded-host') || req.get('host') || '';
    const sameSite = originHost && ownHost.split(',')[0].trim().toLowerCase() === originHost.toLowerCase();
    let baseOrigin = '';
    try { baseOrigin = new URL(config.baseUrl).origin; } catch { baseOrigin = ''; }
    if (origin && config.isProd && origin !== baseOrigin && !sameSite) return res.status(403).json({ error: 'Blocked request.' });
    next();
  });

  app.get('/api/health', (req, res) => res.json({ ok: true }));
  app.use('/api/auth', core.buildAuthRouter(modules));
  app.use('/api/creator', core.requireUser, core.buildCreatorRouter(modules));

  // Public pages some modules offer (e.g. the parking plate lookup for security or towing).
  for (const m of modules) {
    if (m.publicRoutes) {
      const pr = express.Router();
      m.publicRoutes(pr);
      app.use(`/api/public/${m.key}`, pr);
    }
  }

  // Routes that need the signed-in session but live outside one HOA's address (e.g. the QuickBooks return address).
  for (const m of modules) {
    if (m.sessionRoutes) {
      const sr = express.Router();
      m.sessionRoutes(sr);
      app.use(`/api/${m.key}`, sr);
    }
  }

  const scoped = express.Router({ mergeParams: true });
  for (const m of modules) {
    const mr = express.Router({ mergeParams: true });
    m.routes(mr);
    scoped.use(`/${m.key}`, core.moduleGate(m.key), mr);
  }
  scoped.use('/', core.buildCoreRouter(modules));
  app.use('/api/a/:aid/people', core.associationContext(modules), require('./people')());
  app.use('/api/a/:aid', core.associationContext(modules), scoped);

  // Periodic jobs (reminders, expirations). Runs in-process and can also be triggered by a cron URL.
  async function tick() {
    for (const m of modules) {
      if (!m.tick) continue;
      try { await m.tick(); } catch (e) { console.error('tick', m.key, e.message); }
    }
  }
  app.post('/api/cron/tick', async (req, res) => {
    if (!config.cronSecret || req.query.key !== config.cronSecret) return res.status(403).json({ error: 'Forbidden' });
    await tick();
    res.json({ ok: true });
  });
  setInterval(tick, 15 * 60 * 1000).unref();
  setTimeout(tick, 10 * 1000).unref();

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

  // The web app
  const dist = path.join(__dirname, '..', 'client', 'dist');
  if (fs.existsSync(dist)) {
    // Built files have a fingerprint in their name, so they can be cached for good. The page itself
    // must always be checked again, so an update shows up right away.
    app.use(express.static(dist, {
      index: false,
      setHeaders: (res, file) => res.setHeader('Cache-Control', file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache'),
    }));
    app.get('*', (req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(dist, 'index.html')); });
  }

  app.use((err, req, res, next) => {
    const status = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 500);
    if (status >= 500) console.error(err);
    // Messages the app wrote itself (for example "needs ENCRYPTION_KEY") are shown; unexpected errors are not.
    const own = err instanceof L.HttpError;
    res.status(status).json({ error: status >= 500 && !own ? 'Something went wrong. Please try again.' : err.message });
  });

  app.listen(config.port, () => console.log(`${config.appName} listening on ${config.port}`));
}

main().catch((e) => { console.error(e); process.exit(1); });
