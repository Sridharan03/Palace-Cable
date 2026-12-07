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


## WhatsApp Cloud API Integration

CableNet Manager includes a server-side Meta WhatsApp Cloud API integration. Keep all Meta credentials in the backend `.env` file; never put access tokens in React/Vite variables.

### Required environment variables

```env
WHATSAPP_ACCESS_TOKEN="YOUR_META_PERMANENT_ACCESS_TOKEN"
WHATSAPP_PHONE_NUMBER_ID="YOUR_META_PHONE_NUMBER_ID"
WHATSAPP_VERIFY_TOKEN="A_LONG_RANDOM_WEBHOOK_VERIFY_TOKEN"
WHATSAPP_APP_SECRET="YOUR_META_APP_SECRET"
WHATSAPP_API_VERSION="v27.0"
WHATSAPP_SCHEDULER_ENABLED="true"
WHATSAPP_SCHEDULER_HOUR_IST="09"
```

Configure the Meta webhook callback shown in **Owner -> WhatsApp & Support** and subscribe to the `messages` webhook field. The public HTTPS URL must be reachable by Meta.

### Required Meta message templates

Create and get approval for the templates referenced by the application: `monthly_bill`, `payment_receipt`, `payment_reminder`, `new_connection`, `renewal_reminder`, and `service_alert`. The `monthly_bill` template must have a **DOCUMENT header** and four body text parameters in this order: customer name, billing month, balance due, due date. The application uploads a generated PDF invoice to Meta media storage and supplies that media ID as the template's document header. A body-only `monthly_bill` template will reject the PDF send; update/approve the template in WhatsApp Manager before enabling automatic PDF billing. Template language must match the language selected in the owner settings.

### Automatic schedule (Asia/Kolkata)

- On the 1st of each month, generate missing monthly invoices and send each opted-in active customer their PDF invoice.
- During the final five calendar days of each month, send daily reminders to opted-in active customers whose invoice balance is greater than zero.
- The scheduler runs inside the Express process. Keep one application instance continuously running. For multi-instance deployments, disable the in-process scheduler on all but one dedicated worker (`WHATSAPP_SCHEDULER_ENABLED=false` on web instances). Successful sends are idempotent and stored in `WhatsAppMessage`.

### Customer consent

WhatsApp consent now defaults to **false**. The customer form checkbox is an owner confirmation that the customer explicitly opted in. The app stores the opt-in timestamp/source and records a revocation timestamp when consent is switched off. The migration intentionally resets existing `whatsappConsent=true` values to false because an old default value is not proof of customer permission. Confirm permission with customers and record it before re-enabling notifications. Imports and AI-created customers also default to no consent unless an explicit opt-in is recorded.

### Apply changes and run

```bash
npm install
npx prisma generate
npx prisma migrate deploy
npm run lint
npm run build
npm run dev
```

Use a public HTTPS deployment or secure tunnel to test webhooks; `localhost` alone cannot receive Meta webhook callbacks. Test with a consenting internal number first, and verify the template's approved language and document header before sending to customers. Meta charges may apply according to its current pricing and message categories.
