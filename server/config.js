// Reads settings from environment variables. A local .env file (never committed) is
// loaded for development; on Hostinger the variables are set in hPanel.
const fs = require('fs');
const path = require('path');

const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

const env = process.env;
const cfg = module.exports = {
  port: Number(env.PORT || 3000),
  appName: env.APP_NAME || 'Our HOA Office',
  baseUrl: (env.BASE_URL || 'http://localhost:3000').replace(/\/$/, ''),
  sessionSecret: env.SESSION_SECRET || (env.NODE_ENV === 'production' ? '' : 'dev-only-secret-change-me'),
  cronSecret: env.CRON_SECRET || '',
  // Emails of the app's creator(s), comma separated. When set, only these accounts are creators.
  // When empty, the account that ran first-time setup (marked in the database) is the creator.
  creatorEmails: (env.CREATOR_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  isProd: env.NODE_ENV === 'production',
  db: {
    // On Hostinger 'localhost' can resolve to IPv6; the database listens on 127.0.0.1.
    host: !env.DB_HOST || env.DB_HOST === 'localhost' ? '127.0.0.1' : env.DB_HOST,
    port: Number(env.DB_PORT || 3306),
    user: env.DB_USER || 'hoahub',
    password: env.DB_PASSWORD || '',
    database: env.DB_NAME || 'hoahub',
  },
  uploadDir: env.UPLOAD_DIR || path.join(__dirname, '..', '..', 'hoa-hub-uploads'),
  maxUploadMb: Number(env.MAX_UPLOAD_MB || 25),
  smtp: {
    host: env.SMTP_HOST || '',
    port: Number(env.SMTP_PORT || 465),
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
    from: env.SMTP_FROM || env.SMTP_USER || '',
  },
};

// Google Analytics for the app (page views only; see client/src/analytics.js). GA_MEASUREMENT_ID sets it,
// and GA_MEASUREMENT_ID=off turns it off. Without it, only the app at app.ourhoaoffice.com reports, to
// Our HOA Office's own Analytics, so a copy an HOA runs on its own hosting never sends anything unless it sets its own ID.
cfg.analyticsId = (() => {
  const v = String(env.GA_MEASUREMENT_ID || '').trim().toUpperCase();
  if (v === 'OFF') return '';
  if (/^G-[A-Z0-9]{4,20}$/.test(v)) return v;
  let host = '';
  try { host = new URL(cfg.baseUrl).hostname.toLowerCase(); } catch { host = ''; }
  return host === 'app.ourhoaoffice.com' ? 'G-NS5GXGKCN4' : '';
})();

// Invitation and password-reset emails build their links from BASE_URL. In production it must be the app's
// public https address, or those links would point somewhere owners can't reach.
cfg.checkBaseUrl = function checkBaseUrl(url = cfg.baseUrl, isProd = cfg.isProd) {
  if (!isProd) return null;
  let u = null;
  try { u = new URL(url); } catch { u = null; }
  if (!u || u.protocol !== 'https:' || /^(localhost|127\.|0\.0\.0\.0|\[?::1\]?$)/i.test(u.hostname) || !u.hostname.includes('.')) {
    return `BASE_URL must be the app's public https address (for example https://app.ourhoaoffice.com). It is "${env.BASE_URL || '(not set)'}". Invitation and password-reset links would not work, so the app will not start.`;
  }
  return null;
};
