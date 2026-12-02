# HOA Hub

HOA-owned records, approvals and communication for boards, owners, tenants, management companies, bookkeepers and attorneys.

- `server/` Express API (Node 20+), MySQL/MariaDB. Migrations run automatically on start.
- `server/modules/` one folder per feature (meetings, invoices, dues, insurance, projects, threads, parking, records). Add a folder and list it in `server/modules/index.js` to add a feature; each HOA turns features on or off in Settings.
- `client/` React web app (installable on phones). `npm run build` outputs `client/dist`, served by the API.

## Environment variables
`DB_HOST DB_PORT DB_NAME DB_USER DB_PASSWORD SESSION_SECRET BASE_URL UPLOAD_DIR CRON_SECRET NODE_ENV=production`
Email (optional until set): `SMTP_HOST SMTP_PORT SMTP_USER SMTP_PASS SMTP_FROM`.

## First run
Open the site: it shows a one-time setup page that creates the HOA and its first board admin.
