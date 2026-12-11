# Our HOA Office

HOA-owned records, approvals and communication for boards, owners, tenants, management companies, bookkeepers and attorneys.

**Copyright (c) 2026 Dan Marteen. All rights reserved.** Our HOA Office is licensed, not sold. See [LICENSE](LICENSE). Do not copy, share or resell this code.

- `server/` Express API (Node 20+), MySQL/MariaDB. Migrations run automatically on start.
- `server/modules/` one folder per feature (meetings, invoices, dues, insurance, projects, threads, parking, records). Add a folder and list it in `server/modules/index.js` to add a feature; each HOA turns features on or off in Settings.
- `client/` React web app (installable on phones). `npm run build` outputs `client/dist`, served by the API.

## Environment variables
`DB_HOST DB_PORT DB_NAME DB_USER DB_PASSWORD SESSION_SECRET BASE_URL UPLOAD_DIR CRON_SECRET NODE_ENV=production`
Email (optional until set): `SMTP_HOST SMTP_PORT SMTP_USER SMTP_PASS SMTP_FROM`.
In production `BASE_URL` must be the app's public https address (for example `https://app.ourhoaoffice.com`). Invitation and password-reset links are built from it, so the app refuses to start without a valid one.
Sales-site leads: `LEADS_TO` (default danmarteen@gmail.com), `LEADS_ORIGINS` (extra allowed origins). Old app addresses to redirect: `OLD_APP_HOSTS`.
Encryption: `ENCRYPTION_KEY`, a random string of at least 32 characters (for example the output of `openssl rand -base64 48`). Legal and QuickBooks need it in production. Set it once and keep a copy somewhere safe: if it is changed or lost, Legal messages and files and the QuickBooks connection can no longer be read.
QuickBooks Online (optional): `QBO_CLIENT_ID QBO_CLIENT_SECRET` from the Intuit developer app, and `QBO_ENVIRONMENT` (`sandbox` or `production`, default sandbox). In the Intuit app, the redirect URI is `BASE_URL` + `/api/quickbooks/callback`.

## Legal (board and attorney)
A private section for directors and the association's attorney. Titles, messages, file names and files are encrypted with `ENCRYPTION_KEY`. Each visit needs a code from an authenticator app or a 6-digit code by email, which opens Legal for 12 hours. Notices and emails say only "New message in Legal". Every look and post is in a log that every member can read. Nothing is deleted automatically. Creator support access does not reach Legal, and custom permissions cannot open it to other roles. The records export includes Legal (decrypted, under `legal/`) only when a director or the attorney runs it.

## QuickBooks Online
The bookkeeper keeps entering bills in QuickBooks. Every 15 minutes, bills created since the last check come in as invoices (with their attached files) for the board to approve. The import pages through every new bill and remembers where it stopped for each QuickBooks company, so disconnecting and connecting the same company again brings in the bills entered in between. The decision is written at the top of the bill's private note in QuickBooks; the bookkeeper's note is never shortened, and if there is no room the invoice says so.

Payment is tracked apart from approval. An approved bill paid in QuickBooks is marked paid here. A bill paid (in full or in part) before the board approved it, or after the board rejected it, is flagged and the board and bookkeeper are told. If a bill's amount changes in QuickBooks, the invoice shows the new amount and keeps the amount the board approved: before approval, earlier approvals stop counting; after approval but before payment, it goes back to the board; after payment, the difference is flagged. A director approving an amount that changed while they were looking is asked to look again. A file that failed to download is tried again (up to 5 times), and a file attached to the bill later is brought in too.

Tests: `npm test` runs the QuickBooks checks without a database. `scripts/check-legal-quickbooks.js` runs the whole flow against a server and an empty MySQL database (see the top of that file). The bookkeeper or a board admin connects it under Invoices > QuickBooks Online; Intuit lets only a QuickBooks admin approve the connection.

Sign-in links: on the sign-in page, "Email me a sign-in link" sends a one-time link that works for 15 minutes. Opening the link shows a Sign in button, so mail scanners that open links don't use it up.

## New HOA installation checklist
1. `BASE_URL` is the HOA's public https address and the sign-in page loads there.
2. SMTP settings are set; send one real invitation and confirm it arrives and its link opens the app.
3. Request one password reset and confirm the email arrives and the link works.
4. Download Settings > Export and confirm README.txt says COMPLETE.
5. Architectural decisions: leave in-app written consent off unless the association's attorney approves it.

## First run
Open the site: it shows a one-time setup page that creates the HOA and its first board admin.

## Architectural requests, year folders, archive and the creator login

- **Architectural requests** (`arc` module): owners apply using the same questions as a paper ACC form; the manager and board review and ask for more information. Only the full board decides, at a board meeting: the vote is recorded, at least one director must vote for or against, and a director confirms a quorum was present. Unanimous written consent in the app is off by default; a board admin can turn it on in Settings (after the HOA's attorney confirms it applies), and then a split vote sends it to the next meeting. A PDF decision letter stating how the board decided is filed in Records > Architectural applications under the year. A director cannot vote on an application for their own home. Review time (business days) is a setting.
- **Resident reports** (`requests` module): owners and tenants report a problem or complaint from their phone, with photos taken on the spot or chosen from the camera roll (shrunk before upload). It goes to the property manager and the board by email and in the app, or to the board alone when there is no active manager. Staff reply, add internal notes, mark it being handled, and resolve or close it with a note the resident sees. Only the resident who sent it and the board and manager can see a report. Photos are filed in Records > Resident reports under the year.
- **Year folders**: Meeting notices & minutes, Budgets & financials, Vendor contracts & quotes and Architectural applications are organized by year, newest first. Board admins can add earlier years; search covers every folder and year.
- **Archive vs delete**: board admins archive and restore threads, messages and files (hidden, kept, logged). Only the creator can delete permanently.
- **Creator**: the account that ran first-time setup (or the emails in `CREATOR_EMAILS`) can open every HOA and set up new ones at `/creator`. Each HOA's board can switch "Creator support access" off in Settings. Creator actions are marked in the activity log.
