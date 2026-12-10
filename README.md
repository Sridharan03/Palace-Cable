# CableNet Manager

Production-ready full-stack business management application for local Cable TV & Internet Service Providers, featuring separate **Owner/Admin** and **Mobile-First Worker Collection** portals backed strictly by **Neon PostgreSQL** via Prisma ORM and automatic **Google Sheets** backup synchronization.

## Key Capabilities

- **PostgreSQL-Only Primary Database**:
  - Uses **Neon PostgreSQL** (`DATABASE_URL` pooled + `DIRECT_URL` direct connection) with Prisma ORM migrations (`prisma/migrations/0001_init_postgresql`).
  - Zero local file-based or SQLite fallbacks: if PostgreSQL is unreachable at startup in production (`NODE_ENV=production` or `REQUIRE_DB_ON_STARTUP=true`), the server halts startup with a clear diagnostic error instead of serving empty records.
  - Real-time connection indicators for both **Neon PostgreSQL** and **Google Sheets Backup** on the Owner Dashboard and Backup Monitor.
- **Two Role-Isolated Portals**:
  - **Owner / Admin Portal**: Executive dashboard (12 KPIs + 6 charts + service-separated Cable TV & Internet sections), Customer CRM & Bulk Excel Import Wizard, Service Plans, Daily Collections, Payment History & Reversals, Monthly Accounts Ledger & Printable Statements, Outstanding Payments, Worker Monitoring, Month-End Closing Workflow (`OPEN` -> `PENDING_APPROVAL` -> `FINALIZED` -> controlled `REOPENED`), 8-Sheet Finalized Monthly Excel Export (`CableNet_Manager_<Month>_<Year>.xlsx`), Printable QR Receipts, Notifications, Append-only Audit Logs, User Management, JSON Database Backup/Restore, and Google Sheets Sync.
  - **Worker / Collection Portal**: Mobile-first field interface with `>=44px` touch targets, sticky bottom tab bar, quick customer search by name/code/mobile/area/Box No/username, Cash & UPI payment collection with offline queuing (`PENDING_SYNC`), QR printable receipts, daily handover submission, and payment reversal requests.
- **Financial & Accounting Discipline**:
  - Currency stored as integer paise (`₹` INR formatted across UI, receipts, and Excel).
  - `Asia/Kolkata` (`IST`) timezone and `DD/MM/YYYY` date formatting.
  - Double-payment protection via client-generated idempotency keys, database transactions, and unique constraints.
  - Immutable `MonthlyClosing` snapshots guarantee finalized Excel workbooks reflect exact point-in-time month-end figures.
- **Progressive Web App (PWA)**:
  - Installable on Android Chrome / desktop browsers and iOS Safari ("Add to Home Screen") with Workbox offline caching and explicit `PENDING_SYNC` offline queueing.

---

## Prerequisites

- **Node.js** v20+ and **npm**
- A **Neon PostgreSQL** database (pooled `DATABASE_URL` and direct `DIRECT_URL`)
- *(Optional for cloud backup)* A Google Cloud Service Account with Google Sheets API enabled and Editor access to spreadsheet `10gM1_tKdMmHWBIqxQHTN7Ay0enGIqXFPgiO1JKvL-8M`

## Local Setup & Startup (Neon PostgreSQL)

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Configure environment**:
   ```bash
   cp .env.example .env
   ```
   Set your Neon PostgreSQL credentials in `.env`:
   ```env
   DATABASE_URL="postgresql://<user>:<password>@<ep-pooler-host>/<dbname>?sslmode=require"
   DIRECT_URL="postgresql://<user>:<password>@<ep-direct-host>/<dbname>?sslmode=require"
   SESSION_SECRET="<random-64-char-hex-secret>"
   ```

3. **Validate schema, generate Prisma client, and apply PostgreSQL migrations**:
   ```bash
   npx prisma validate
   npx prisma generate
   npx prisma migrate deploy
   ```

4. **Optional development sample-data seed (never run automatically in production)**:
   ```bash
   npx prisma db seed
   ```

5. **Start the full-stack server (Express + Vite on port 3000)**:
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000`.

---

## Initial Accounts

When an empty PostgreSQL database boots for the first time, `ensureProductionBootstrap()` initializes roles, default business settings, and starter accounts using `SEED_OWNER_PASSWORD` and `SEED_WORKER_PASSWORD` (falling back to the defaults below only when env vars are unset):

| Portal | Email / Username | Default Password (when `SEED_*_PASSWORD` unset) | Role |
|---|---|---|---|
| **Owner / Admin** | `owner@cablenet.in` (`owner`) | `Owner@1234` | `OWNER` |
| **Field Worker** | `worker@cablenet.in` (`worker`) | `Worker@1234` | `WORKER` |

*(Always set strong `SEED_OWNER_PASSWORD` and `SEED_WORKER_PASSWORD` in production before first boot, and rotate passwords via User Management.)*

---

## Render Deployment (`render.yaml`)

1. **Build Command**:
   ```bash
   npm ci --include=dev && npx prisma generate && npm run build
   ```
2. **Start Command**:
   ```bash
   npx prisma migrate deploy && npm start
   ```
3. **Health Check Path**: `/api/health`
4. **Required Environment Variables in Render**:
   ```env
   NODE_ENV=production
   PORT=3000
   DATABASE_URL="postgresql://<neon-pooled-url>?sslmode=require"
   DIRECT_URL="postgresql://<neon-direct-url>?sslmode=require"
   SESSION_SECRET="<strong-random-64-char-hex>"
   CRON_SECRET="<strong-random-secret>"
   SEED_OWNER_PASSWORD="<strong-owner-password>"
   SEED_WORKER_PASSWORD="<strong-worker-password>"
   GOOGLE_SHEETS_SPREADSHEET_ID="10gM1_tKdMmHWBIqxQHTN7Ay0enGIqXFPgiO1JKvL-8M"
   GOOGLE_SERVICE_ACCOUNT_EMAIL="<service-account>@<project>.iam.gserviceaccount.com"
   GOOGLE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
   MONTHLY_AUTOMATION_ENABLED="true"
   MONTHLY_AUTOMATION_HOUR_IST="0"
   ```
5. **Production Safety Guarantees**:
   - Sample customer seeding (`prisma/seed.ts`) refuses to run in production (`NODE_ENV=production`).
   - Startup immediately fails (`exit 1`) if `DATABASE_URL` is missing or PostgreSQL is unreachable.
   - `npx prisma migrate deploy` applies schema migrations safely without deleting customer records.

---

## Verification & Quality Checks

- **Prisma Schema Validation & Client Generation**:
  ```bash
  npx prisma validate
  npx prisma generate
  ```
- **TypeScript & Lint Check**:
  ```bash
  npm run lint
  ```
- **Production Bundle Check**:
  ```bash
  npm run build
  ```

---

## Customer-Specific Rolling 30-Day Payment Cycle & WhatsApp Click-to-Chat

- Every newly recorded confirmed payment updates that customer's `lastPaymentDate` and sets `nextPaymentDueDate` to exactly 30 calendar days after the actual payment date (`Asia/Kolkata`).
- If a customer pays early, the new payment date becomes the start of the next 30-day cycle. Older backdated entries do not overwrite a newer payment date.
- CableNet Manager uses **WhatsApp Click-to-Chat** (`https://wa.me/91XXXXXXXXXX?text=...`) directly from Customer List, Customer Profile, Payment Receipt, 30-Day Due Reminders, and Support Tickets with 4 editable templates and automatic Indian `91` mobile normalization.

## Monthly Cycle & Indian Calendar (`Asia/Kolkata`)

- On the 1st of each month, the automation prepares the previous month's closing report in `READY_FOR_APPROVAL` (Owner approval required; never silently finalized), carries balances forward, and generates missing monthly invoices.
- The Owner Portal includes an **Indian Calendar** (`Asia/Kolkata`, Gregorian + Indian Saka dates, Nager.Date India public holidays, and Tamil Nadu regional holidays).

---

## Automatic Google Sheets Backup & Recovery

CableNet Manager persists every write to **Neon PostgreSQL** first, then queues asynchronous synchronization to Google Sheets using the official `googleapis` Node.js library on the server (never exposing Google credentials to the browser).

### Target Spreadsheet & Tabs

- Spreadsheet ID: `10gM1_tKdMmHWBIqxQHTN7Ay0enGIqXFPgiO1JKvL-8M`
- Share the spreadsheet with `GOOGLE_SERVICE_ACCOUNT_EMAIL` as **Editor**.
- Missing tabs are created automatically without deleting existing rows:
  1. `Customer Master`
  2. `Payment History` (historical append/update by Payment ID — older payments are never overwritten or deleted)
  3. `Monthly Summary` (separate Year/Month rows)
  4. `Pending Customers`
  5. `Payment Reversals`
  6. `Backup Log`

### Reliability & Owner Controls

- **PostgreSQL Primary, Sheets Secondary**: Failed Google Sheets sync calls never roll back or block committed PostgreSQL payments; failed jobs remain queued in `GoogleSheetSyncJob` and retry automatically with exponential backoff.
- **Owner-Only Sync Now**: Available directly on the Owner Dashboard and under **Administration -> Backup & Sheets Sync**, alongside **Test Connection**, **Retry Failed Jobs**, **Export JSON Backup**, and **Inspect / Restore from Google Sheets**.
