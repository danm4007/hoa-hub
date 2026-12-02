const path = require('path');
const fs = require('fs');
const express = require('express');
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);
const config = require('./config');
const db = require('./db');
const modules = require('./modules');
const core = require('./core');

// Scripts only from this site; the Inter font from Google Fonts; nothing may frame the app.
const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' https://fonts.googleapis.com", "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:", "connect-src 'self'", "manifest-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'self'",
].join('; ');

async function main() {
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
    // A private, invitation-only portal: keep every page out of search results.
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    // Once a browser has reached the site over HTTPS, it uses HTTPS from then on (this host only).
    if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
    // The app's pages may run only the app's own scripts. Uploaded files (under /api) are left alone so PDFs still open.
    if (!req.path.startsWith('/api/')) res.setHeader('Content-Security-Policy', CSP);
    next();
  });

  // Crawlers may read pages (so they see the noindex above) but have no reason to touch the API.
  app.get('/robots.txt', (req, res) => res.type('text/plain').send('User-agent: *\nDisallow: /api/\n'));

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
    if (origin && config.isProd && !config.baseUrl.startsWith(origin)) return res.status(403).json({ error: 'Blocked request.' });
    next();
  });

  app.get('/api/health', (req, res) => res.json({ ok: true }));
  app.use('/api/auth', core.buildAuthRouter(modules));

  // Public pages some modules offer (e.g. the parking plate lookup for security or towing).
  for (const m of modules) {
    if (m.publicRoutes) {
      const pr = express.Router();
      m.publicRoutes(pr);
      app.use(`/api/public/${m.key}`, pr);
    }
  }

  const scoped = express.Router({ mergeParams: true });
  for (const m of modules) {
    const mr = express.Router({ mergeParams: true });
    m.routes(mr);
    scoped.use(`/${m.key}`, core.moduleGate(m.key), mr);
  }
  scoped.use('/', core.buildCoreRouter(modules));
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
    // Addresses that look like files (sitemap.xml, wp-login.php ...) and don't exist get a real 404, not the app.
    app.get(/\.(xml|txt|php\d?|aspx?|jsp|cgi|env|ini|bak|sql|zip|gz|ya?ml|json|js|mjs|css|map|html?|png|jpe?g|gif|webp|svg|ico|pdf)$/i, (req, res) => res.status(404).type('text/plain').send('Not found'));
    app.get('*', (req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(dist, 'index.html')); });
  }

  app.use((err, req, res, next) => {
    const status = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 500);
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'Something went wrong. Please try again.' : err.message });
  });

  app.listen(config.port, () => console.log(`${config.appName} listening on ${config.port}`));
}

main().catch((e) => { console.error(e); process.exit(1); });
