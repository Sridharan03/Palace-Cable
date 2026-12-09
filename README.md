# CableNet Manager

Production-ready full-stack business management application for local Cable TV & Internet Service Providers (~200+ customers and field collection workers), featuring separate **Owner/Admin** and **Mobile-First Worker Collection** portals backed by persistent local SQLite via Prisma ORM.

## Key Capabilities

- **Two Role-Isolated Portals**:
  - **Owner / Admin Portal**: Executive dashboard (12 KPIs + 6 charts), Customer CRM & Bulk Excel Import Wizard, Service Plans, Daily Collections, Payment History, Monthly Accounts Ledger & Printable Statements, Outstanding Payments, Worker Monitoring, Month-End Closing Workflow (`OPEN` -> `PENDING_APPROVAL` -> `FINALIZED` -> controlled `REOPENED`), 8-Sheet Finalized Monthly Excel Export (`CableNet_Manager_<Month>_<Year>.xlsx`), Printable QR Receipts, Notifications, Append-only Audit Logs, User Management, and Online SQLite Backup & Restore.
  - **Worker / Collection Portal**: Mobile-first field interface with `>=44px` touch targets, sticky bottom tab bar, quick customer search by name/code/mobile/area, Cash & UPI payment collection with offline queuing (`PENDING_SYNC`), QR printable receipts, daily handover submission, and payment correction requests.
- **Financial & Accounting Discipline**:
  - Currency stored as integer paise (`₹` INR formatted across UI, receipts, and Excel).
  - Asia/Kolkata (`IST`) timezone and `DD/MM/YYYY` date formatting.
  - Double-payment protection via client-generated idempotency keys and database unique constraints.
  - Immutable `MonthlyClosing` snapshots guarantee finalized Excel workbooks reflect exact point-in-time month-end figures.
- **Progressive Web App (PWA)**:
  - Installable on Android Chrome / desktop browsers and iOS Safari ("Add to Home Screen") with Workbox offline caching and explicit `PENDING_SYNC` offline queueing.

---

## Prerequisites

- **Node.js** v20+ and **npm**
- Local filesystem write access for SQLite (`prisma/cablenet.db`) and backups (`data/backups/`)

## Local Setup & Startup

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Configure environment** (optional — defaults are preconfigured for local SQLite):
   ```bash
   cp .env.example .env
   ```
   Ensure `.env` contains:
   ```env
   DATABASE_URL="file:./cablenet.db"
   ```

3. **Run Prisma database migrations**:
   ```bash
   npx prisma migrate deploy
   npx prisma generate
   ```

4. **Seed initial business data, 200 customers, plans, and accounts**:
   ```bash
   npx prisma db seed
   ```

5. **Start the full-stack server (Express + Vite on port 3000)**:
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000`.

---

## Seeded Test Accounts

| Portal | Email / Username | Password | Role |
|---|---|---|---|
| **Owner / Admin** | `owner@cablenet.in` (`owner`) | `Owner@1234` | `OWNER` |
| **Field Worker** | `worker@cablenet.in` (`worker`) | `Worker@1234` | `WORKER` |

*(Change default passwords after first login via User Management or Worker Profile.)*

---

## Production Build & VPS Deployment

1. **Build frontend assets and run Prisma client generation**:
   ```bash
   npx prisma generate
   npm run build
   ```

2. **Apply production database migrations**:
   ```bash
   npx prisma migrate deploy
   ```

3. **Start production server**:
   ```bash
   NODE_ENV=production npm start
   ```
   The Express server serves the compiled `dist/` bundle, `/api/*` endpoints, and keeps local SQLite in `prisma/cablenet.db` (outside `public/`).

---

## Backup & Restore

- **Automated / Manual Backups**: Owners can trigger safe online SQLite backups via **Administration -> Backup & Restore** (`better-sqlite3` `.backup()` API + `PRAGMA integrity_check`), download `.db` files, or restore from an uploaded `.db` backup (automatically creating a pre-restore safety snapshot first).
- **Backup Location**: Stored securely on disk in `data/backups/` (gitignored and never exposed as static public files).

---

## Verification & Quality Checks

- **TypeScript & Lint Check**:
  ```bash
  npm run lint
  ```
- **Production Bundle Check**:
  ```bash
  npm run build
  ```
- **Core Workflows to Verify**:
  - Owner login (`owner@cablenet.in`) -> Dashboard KPIs & charts load cleanly.
  - Worker login (`worker@cablenet.in`) -> Cannot access `/api/closings`, `/api/admin/audit-logs`, or `/api/admin/backups` (returns `403`).
  - Record Cash / UPI collection -> Idempotent receipt generated -> Printable receipt with QR code.
  - Month-End Closing -> Prepare -> Approve & Finalize -> Download 8-sheet Excel workbook (`CableNet_Manager_<Month>_<Year>.xlsx`).

---


### Customer-specific rolling 30-day payment cycle

- Every newly recorded confirmed payment updates that customer's `lastPaymentDate` and sets `nextPaymentDueDate` to exactly 30 calendar days after the actual payment date (Asia/Kolkata date).
- If a customer pays early, the new payment date becomes the start of the next 30-day cycle. Older backdated entries do not overwrite a newer payment date.
- Owner -> WhatsApp & Support -> 30-Day Due Reminders includes **Due today** and **Due in 3 days** lists with pre-filled WhatsApp Click-to-Chat links.
- Click-to-Chat opens WhatsApp / WhatsApp Web with an editable pre-filled message (`https://wa.me/91XXXXXXXXXX?text=...`). The owner or worker always reviews and presses **Send** manually inside WhatsApp.
- Existing customers start their rolling cycle when their next payment is recorded. The migration adds nullable `lastPaymentDate` and `nextPaymentDueDate` fields without changing historical payment records.

## WhatsApp Click-to-Chat Integration

CableNet Manager uses **WhatsApp Click-to-Chat** (`https://wa.me/<formattedPhone>?text=<encodedMessage>`) directly from the Owner and Worker portals — no Meta Cloud API tokens, Phone Number IDs, webhooks, or background messaging jobs are required.

### Supported Message Templates

Every WhatsApp button across the Customer List, Customer Profile, Payment Receipt, 30-Day Due Reminders, and Support Tickets opens an editable composer modal with 4 built-in templates:

1. **Monthly Payment Reminder**: Prefills customer name, code, service, due/bill amount, and due date.
2. **Payment Confirmation**: Prefills paid amount, payment mode (Cash/UPI), receipt number, payment date, and remaining balance.
3. **General Customer Message**: Prefills greeting with customer name, code, and business name for custom messages.
4. **Service Outage / Maintenance**: Prefills area maintenance / service restoration update.

### Indian Mobile Number Formatting

- Automatically strips spaces, hyphens, parentheses, `+` signs, and leading `0` / `00` trunk prefixes.
- Formats 10-digit Indian mobile numbers with country code `91` (e.g. `+91 98765-43210`, `09876543210`, or `9876543210` -> `919876543210`) without duplicating `91`.

### Monthly Cycle & Indian Calendar (`Asia/Kolkata`)

- On the 1st of each month (via the local monthly cycle scheduler or manual Owner action in Closing & Reports), the server prepares the previous month's closing report in `READY_FOR_APPROVAL` (Owner approval required; never silently finalized), starts the new month's billing period with carried-forward balances, and generates missing monthly invoices.
- The Owner Portal includes an **Indian Calendar** (`Asia/Kolkata`, Gregorian + Indian Saka dates, Nager.Date India public holidays, and Tamil Nadu regional holidays via Office Holidays ICS or `TAMIL_NADU_HOLIDAY_ICS_URL`).

---

## Automatic Google Sheets Backup & Recovery

CableNet Manager automatically synchronizes business records from SQLite to Google Sheets after database transactions commit using the official `googleapis` Node.js library on the server.

### 1. Required Server Environment Variables

Set these variables in `.env` (locally) or in **Render Dashboard -> Environment** (never commit credentials or JSON key files to Git):

- `GOOGLE_SHEETS_SPREADSHEET_ID` — Target spreadsheet ID (`10gM1_tKdMmHWBIqxQHTN7Ay0enGIqXFPgiO1JKvL-8M`)
- `GOOGLE_SERVICE_ACCOUNT_EMAIL` — Service account `client_email` (e.g., `...iam.gserviceaccount.com`)
- `GOOGLE_PRIVATE_KEY` — Service account `private_key` (escaped `\n` newlines are automatically restored by the server)

Ensure the target spreadsheet is shared with the service account email as **Editor**.

### 2. Automatic Tabs Created Without Deleting Existing Data

On connection test, startup reconciliation, or sync, missing tabs are added automatically without deleting existing sheets or rows:

1. `Customer Master`
2. `Payment History` (historical append/update by Payment ID — older payments are never overwritten or deleted)
3. `Monthly Summary` (separate Year/Month rows — previous months are preserved when new months start)
4. `Pending Customers`
5. `Payment Reversals`
6. `Backup Log`

### 3. Render Free & SQLite Safety Notice

- **Render Free uses an ephemeral filesystem**: local SQLite files (`prisma/cablenet.db`) can be wiped whenever Render restarts, sleeps/redeploys, or replaces the container.
- **Google Sheets complements but does not replace a persistent database**: every committed customer, payment, reversal, adjustment, and monthly closing is queued in `GoogleSheetSyncJob` with automatic exponential retry backoff, and failed Google Sheets API calls never block or roll back saved SQLite payments.
- **Production Seed Guard**: When `NODE_ENV=production`, demo seed data never runs automatically (`ensureProductionBootstrap` only creates roles, default settings, and initial Owner/Worker logins if `users` count is `0`, using `SEED_OWNER_PASSWORD` / `SEED_WORKER_PASSWORD`).
- **Owner-Controlled Safe Recovery**: Under **Administration -> Backup & Sheets Sync**, the Owner can run **Inspect Google Sheets Backup** (dry run) and confirm restoration with `"RESTORE FROM GOOGLE SHEETS"`. Recovery creates a pre-restore SQLite snapshot first and restores only missing customers/payments without overwriting newer existing database records.

### 4. Recommended Render Environment Variables

```env
NODE_ENV=production
DATABASE_URL="file:./cablenet.db"
SEED_OWNER_PASSWORD="<strong-owner-password>"
SEED_WORKER_PASSWORD="<strong-worker-password>"
GOOGLE_SHEETS_SPREADSHEET_ID="10gM1_tKdMmHWBIqxQHTN7Ay0enGIqXFPgiO1JKvL-8M"
GOOGLE_SERVICE_ACCOUNT_EMAIL="<your-service-account>@<project>.iam.gserviceaccount.com"
GOOGLE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
```
