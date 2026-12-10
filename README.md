# Our HOA Office

HOA-owned records, approvals and communication for boards, owners, tenants, management companies, bookkeepers and attorneys.

**Copyright (c) 2026 Dan Marteen. All rights reserved.** Our HOA Office is licensed, not sold. See [LICENSE](LICENSE). Do not copy, share or resell this code.

- `server/` Express API (Node 20+), MySQL/MariaDB. Migrations run automatically on start.
- `server/modules/` one folder per feature (meetings, invoices, dues, insurance, projects, threads, parking, records). Add a folder and list it in `server/modules/index.js` to add a feature; each HOA turns features on or off in Settings.
- `client/` React web app (installable on phones). `npm run build` outputs `client/dist`, served by the API.

## Environment variables
`DB_HOST DB_PORT DB_NAME DB_USER DB_PASSWORD SESSION_SECRET BASE_URL UPLOAD_DIR CRON_SECRET NODE_ENV=production`
Email (optional until set): `SMTP_HOST SMTP_PORT SMTP_USER SMTP_PASS SMTP_FROM`.

## First run
Open the site: it shows a one-time setup page that creates the HOA and its first board admin.

## Architectural requests, year folders, archive and the creator login

- **Architectural requests** (`arc` module): owners apply using the same questions as a paper ACC form; the manager and board review and ask for more information. Only the full board decides: at a board meeting (the vote is recorded) or by unanimous consent of every director in the app; a split vote sends it to the next meeting. A PDF decision letter stating how the board decided is filed in Records > Architectural applications under the year. A director cannot vote on an application for their own home. Review time (business days) is a setting.
- **Resident reports** (`requests` module): owners and tenants report a problem or complaint from their phone, with photos taken on the spot or chosen from the camera roll (shrunk before upload). It goes to the property manager and the board by email and in the app, or to the board alone when there is no active manager. Staff reply, add internal notes, mark it being handled, and resolve or close it with a note the resident sees. Only the resident who sent it and the board and manager can see a report. Photos are filed in Records > Resident reports under the year.
- **Year folders**: Meeting notices & minutes, Budgets & financials, Vendor contracts & quotes and Architectural applications are organized by year, newest first. Board admins can add earlier years; search covers every folder and year.
- **Archive vs delete**: board admins archive and restore threads, messages and files (hidden, kept, logged). Only the creator can delete permanently.
- **Creator**: the account that ran first-time setup (or the emails in `CREATOR_EMAILS`) can open every HOA and set up new ones at `/creator`. Each HOA's board can switch "Creator support access" off in Settings. Creator actions are marked in the activity log.
