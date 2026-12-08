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
```

Configure the Meta webhook callback shown in **Owner -> WhatsApp & Support** and subscribe to the `messages` webhook field. The public HTTPS URL must be reachable by Meta.

### Connect your real mobile/business number (required before messages can send)

1. In Meta for Developers, create/select your business app and add **WhatsApp**. Complete the WhatsApp Business Account onboarding and add/verify the business phone number you intend to send from. If you want to keep using the same number in the WhatsApp Business mobile app, check Meta's **Coexistence** eligibility/onboarding flow. Do not deregister, delete, or migrate your existing number as an experiment.
2. In the WhatsApp product's API Setup, select the correct WhatsApp Business Account and phone number. Copy the **Phone Number ID** (a numeric Meta ID, not the mobile number) and create a long-lived/permanent server-side access token with `whatsapp_business_messaging` and `whatsapp_business_management` permissions and access to that WABA/phone number.
3. On the server hosting CableNet Manager, set `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, and `WHATSAPP_API_VERSION`. Restart the server after changing environment variables. Never paste tokens into the website, mobile browser, chat, or source code.
4. Log in as Owner -> WhatsApp & Support -> Connection & Settings. Enter the real sender mobile number (with country code, e.g. `+91...`) in **Business WhatsApp Number**, save, and press **Test WhatsApp number connection**. The app performs a read-only Meta Graph API check and displays the number/name returned by Meta. This test does not register or migrate a number.
5. Copy the displayed webhook URL. In Meta for Developers -> WhatsApp -> Configuration, set it as the Callback URL, enter the same `WHATSAPP_VERIFY_TOKEN`, verify, and subscribe to the `messages` webhook field. Also ensure the app's webhook subscription is connected to the same WABA.
6. In WhatsApp Manager, create and get approval for the message templates below. Template names and language codes must match exactly. Add the template's document header to `monthly_bill` because CableNet attaches a PDF invoice.
7. In CableNet Manager, enable the required automation switches. Add your own phone as a consenting test customer, save explicit WhatsApp opt-in, and use **Send Template** to test an approved template to that recipient mobile. The business sender number is the number Meta sends FROM; the recipient mobile is the number entered in the send/test form.
8. Confirm a message appears in the app's WhatsApp Delivery Logs and test delivery/read webhook updates. Only then enable automatic messages for the rest of your consenting customers.

**Important number distinction:** `WHATSAPP_PHONE_NUMBER_ID` is Meta's numeric sender ID; `whatsappBusinessNumber` is the human-readable sender phone number; each customer's `mobile` is the recipient. They are three different values. The app intentionally no longer fills a demo sender number.

### Required Meta message templates

Create and get approval for the templates referenced by the application: `monthly_bill`, `payment_receipt`, `payment_reminder`, `new_connection`, `renewal_reminder`, and `service_alert`. The `monthly_bill` template must have a **DOCUMENT header** and four body text parameters in this order: customer name, billing month, balance due, due date. The application uploads a generated PDF invoice to Meta media storage and supplies that media ID as the template's document header. A body-only `monthly_bill` template will reject the PDF send; update/approve the template in WhatsApp Manager before enabling automatic PDF billing. Template language must match the language selected in the owner settings.

### Automatic schedule (Asia/Kolkata)

- On the 1st of each month, generate missing monthly invoices and send each opted-in active customer their PDF invoice.
- During the final five calendar days of each month, send daily reminders to opted-in active customers whose invoice balance is greater than zero.
- The scheduler runs inside the Express process. Keep one application instance continuously running. Run exactly one scheduler-enabled application instance against the persistent SQLite database. Successful sends are idempotent and stored in `WhatsAppMessage`.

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


## Automatic month start, closing and Indian calendar

- The scheduler uses `Asia/Kolkata` and runs on the 1st of each month at `MONTHLY_AUTOMATION_HOUR_IST` (default 09:00).
- It prepares the previous month's closing report if one does not already exist or is still DRAFT/REOPENED. The report enters `READY_FOR_APPROVAL`; it is **not silently approved or finalized**. The Owner reviews it in Approval Center and explicitly approves/finalizes it.
- It creates the current month's invoices idempotently. Customer records, old invoices, payments, receipts, collection sessions and finalized snapshots are never deleted or cleared at month start. The new month's dashboard totals are naturally scoped to the new accounting month; unpaid balances carry forward through the invoice ledger.
- The Owner Portal now has an Indian Calendar page showing Gregorian dates, Indian Saka dates, and public India holidays. Tamil Nadu regional holidays load from the Office Holidays iCalendar feed by default (refreshes weekly according to its provider). You can override it with `TAMIL_NADU_HOLIDAY_ICS_URL` if you prefer another trusted HTTPS ICS source. National holiday data is fetched from Nager.Date when the server has internet access.
- Configure `MONTHLY_AUTOMATION_ENABLED=true` and `MONTHLY_AUTOMATION_HOUR_IST=9`. Run one scheduler-enabled application instance with the persistent SQLite database; do not run multiple schedulers against the same SQLite file.
