# CableNet Manager

Production full-stack business management application for local Cable TV & Internet Service Providers, featuring separate **Owner / Admin** and **Mobile-First Field Worker** portals backed strictly by **Neon PostgreSQL** via Prisma ORM, **13-tab Google Sheets** ledger synchronization, and independent off-site JSON snapshot backups.

---

## Production Safety & Data Persistence Guarantees

- **Strict PostgreSQL Startup in Production**:
  - When `NODE_ENV=production` or `REQUIRE_DB_ON_STARTUP=true`, startup **refuses any in-memory fallback** and exits non-zero (`exit 1`) if `DATABASE_URL` is missing/invalid, PostgreSQL is unreachable after cold-start retries, or Prisma migrations fail.
  - All customers, payments, daily collections, monthly totals, bills, pending balances, reversals, closings, and audit logs live permanently in PostgreSQL.
- **IST Midnight Daily & Monthly Totals (Zero Record Deletion)**:
  - Daily collection totals calculate strictly from permanently saved payment transactions within the current `Asia/Kolkata` day (`00:00:00` to `23:59:59 IST`), automatically showing `₹0` at 12:00 AM IST without deleting yesterday's records.
  - Monthly totals start fresh on the 1st of each month (`Asia/Kolkata`) while permanently retaining all prior months' payment history and unpaid balances.
  - Corrections use audited adjustments and payment reversals—never silent deletion.
- **Independent Off-Site Backups (Away from Render's Temporary Filesystem)**:
  - Ephemeral local disk backup writes are disabled in production/Render.
  - Full SHA-256 verified JSON snapshots of all 33 database tables are stored in:
    1. **PostgreSQL `BackupRecord.snapshotData`** (latest 14 full payloads retained; all history metadata kept permanently).
    2. **Google Drive** (optional — set `GOOGLE_DRIVE_BACKUP_FOLDER_ID` using your existing Google Service Account).
    3. **S3-Compatible Object Storage (Cloudflare R2 / AWS S3 / Backblaze B2)** (optional — set `BACKUP_S3_*` variables).
    4. **Google Sheets (13 Business Tabs)** — automatic server-side ledger mirror with persistent retry queue.
    5. **One-click Live Snapshot Download & Complete Restore** in **Administration -> Backup & Sheets Sync**.

---

## Prerequisites

- **Node.js** `>= 22.18.0` and **npm**
- A **Neon PostgreSQL** database (`DATABASE_URL` pooled + `DIRECT_URL` direct connection)
- *(Recommended for cloud backup)* A Google Cloud Service Account with **Google Sheets API** (and optionally **Google Drive API**) enabled, granted **Editor** access to your spreadsheet and optional backup Drive folder.

---

## Local Setup & Verification

1. **Install dependencies from lockfile**:
   ```bash
   npm ci
   ```
2. **Configure `.env`**:
   ```bash
   cp .env.example .env
   ```
   Fill in `DATABASE_URL`, `DIRECT_URL`, and `SESSION_SECRET` (at least 32 random characters).
3. **Validate schema, generate Prisma client, and deploy migrations**:
   ```bash
   npx prisma validate
   npx prisma generate
   npx prisma migrate deploy
   ```
4. **Verify existing Neon records & safely migrate any missing dataset records**:
   ```bash
   # Read-only audit of customers, payments, invoices, and dataset coverage
   npm run db:verify

   # Strictly additive migration: inserts ONLY missing dataset customers/invoices
   # Never overwrites, resets, or deletes existing customers, payments, or balances
   npm run db:migrate-missing
   ```
5. **Run the server (Express + Vite on port 3000)**:
   ```bash
   npm run dev
   ```

---

## Account Security (Owner & Worker Portals)

- **No Hardcoded Production Default Passwords**:
  - On an empty production database, set strong `SEED_OWNER_PASSWORD` and `SEED_WORKER_PASSWORD` before first boot, **or** leave them unset to claim the initial Owner account using the one-time **First-Run Owner Setup** form on the login page (which locks permanently once an Owner exists).
- **Strong Password Policy & Session Protection**:
  - Passwords require at least 8 characters with uppercase, lowercase, number, and symbol (common/default passwords are rejected).
  - Passwords are hashed with `bcrypt` (cost 12); login and password reset routes are rate-limited with account lockout after 6 failed attempts.
  - Changing or resetting a password automatically revokes other active sessions. Owners can also force sign-out or unlock any worker account from **Administration -> Users**.
  - On HTTPS, sessions use `HttpOnly; Secure; SameSite=None; Partitioned` cookies; no session tokens are written to `localStorage` or `sessionStorage`.

---

## Render Deployment (`render.yaml`)

1. **Build Command**:
   ```bash
   npm ci --include=dev && npm run build
   ```
2. **Start Command**:
   ```bash
   npx prisma migrate deploy && npm start
   ```
3. **Health Check Path**: `/api/health`
4. **Required Environment Variables on Render**:
   - `NODE_ENV=production`
   - `NODE_VERSION=22.18.0`
   - `TZ=Asia/Kolkata`
   - `REQUIRE_DB_ON_STARTUP=true`
   - `AUTO_BACKUP_ENABLED=true`
   - `DATABASE_URL` (Neon pooled URL with `?sslmode=require`)
   - `DIRECT_URL` (Neon direct non-pooled URL with `?sslmode=require`)
   - `SESSION_SECRET` (auto-generated 64-char secret via `render.yaml`)
   - `CRON_SECRET` (auto-generated secret for `/api/cron/backup` and `/api/cron/monthly-cycle`)
5. **Recommended Cloud Backup Variables on Render**:
   - `GOOGLE_SHEETS_SPREADSHEET_ID`
   - `GOOGLE_SERVICE_ACCOUNT_EMAIL`
   - `GOOGLE_PRIVATE_KEY`
   - `GOOGLE_DRIVE_BACKUP_FOLDER_ID` *(optional off-site JSON snapshots in Google Drive)*
   - `BACKUP_S3_ENDPOINT`, `BACKUP_S3_BUCKET`, `BACKUP_S3_REGION`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` *(optional off-site JSON snapshots in Cloudflare R2 / AWS S3 / Backblaze B2)*

---

## Google Sheets Backup Coverage (13 Tabs)

Missing tabs and header columns are created automatically without deleting existing rows:
1. `Customer Master` (includes STB No, Connection No, Internet Username, Plan, Assigned Worker, Remarks)
2. `Monthly Billing History` (all monthly invoices & payment allocations)
3. `Payment History` (every payment transaction, receipt, UPI ref, worker, reversal status)
4. `Daily Collections` (worker daily handovers, cash/UPI breakdown, owner verification)
5. `Monthly Summary` (month-wise totals, Cable vs Internet split, pending & paid counts)
6. `Monthly Closings` (finalized closing register with opening/closing balances)
7. `Pending Customers` (live unpaid balances, pending months count, oldest unpaid month)
8. `Payment Reversals` (all reversals & cancelled/voided transactions)
9. `Adjustments & Credits` (audited billing adjustments, customer credits, correction requests)
10. `Service Plans` (Cable TV & Internet plans and pricing)
11. `Business & Staff` (business profile settings & non-sensitive staff directory — zero credentials)
12. `Audit Trail` (append-only financial & administrative audit log)
13. `Backup Log` (sync execution history)

---

## Build, Lint & Readiness Verification

```bash
npm run lint
npm run build
npm run test:readiness
```
