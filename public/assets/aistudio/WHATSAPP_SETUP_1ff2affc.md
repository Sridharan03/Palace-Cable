# CableNet Manager — WhatsApp Cloud API Setup

## 1. Configure Meta Cloud API

1. In Meta for Developers, create/select your business app and add the **WhatsApp** product.
2. Complete WhatsApp Business Account onboarding and register the API phone number.
   - **Coexistence warning:** If keeping your existing WhatsApp Business App number matters, check Meta's current **Coexistence** eligibility/onboarding before migrating it. Do not deregister, delete, or migrate your live production number experimentally unless you have deliberately chosen that route and understand its effects.
3. Copy the **Phone Number ID** (Meta's numeric ID, **not** the mobile phone number) and create a long-lived/permanent server-side access token with `whatsapp_business_messaging` and `whatsapp_business_management` permissions and access to the correct WhatsApp Business Account and phone number asset.
4. Put the values in the server-side `.env` file. Do not prefix these names with `VITE_` and do not expose the token in React.

```env
WHATSAPP_ACCESS_TOKEN="YOUR_ACCESS_TOKEN"
WHATSAPP_PHONE_NUMBER_ID="YOUR_NUMERIC_PHONE_NUMBER_ID"
WHATSAPP_VERIFY_TOKEN="YOUR_RANDOM_WEBHOOK_VERIFY_TOKEN"
WHATSAPP_APP_SECRET="YOUR_META_APP_SECRET"
WHATSAPP_API_VERSION="v27.0"
WHATSAPP_SCHEDULER_ENABLED="true"
WHATSAPP_SCHEDULER_HOUR_IST="09"
```

Use the Graph API version currently supported by your Meta app if it differs from the example.

## 2. Three distinct numbers (Sender vs Meta ID vs Recipient)

Keep these three values separate:

1. `WHATSAPP_PHONE_NUMBER_ID` (server `.env`): Meta's numeric Phone Number ID from WhatsApp → API Setup (not your mobile number).
2. **Business WhatsApp Sender Number (FROM)** (Owner → WhatsApp & Support → Connection & Settings): Your real business mobile number that sends messages. It starts blank by default (the old example number has been removed).
3. **Customer / Test Recipient Number (TO)** (Customer record `mobile` or the manual Send Template form): The recipient phone number receiving messages.

## 3. Verify your Meta connection before sending

1. Log in as **Owner → WhatsApp & Support → Connection & Settings**.
2. Enter your real sender phone number (with country code, e.g. `+91...`) in **Business WhatsApp Sender Number (FROM)** and click **Save WhatsApp Settings**.
3. Click **Test WhatsApp Number Connection**.
   - The backend performs a read-only Meta Graph API `GET` check against `WHATSAPP_PHONE_NUMBER_ID` using `WHATSAPP_ACCESS_TOKEN` (it never registers or migrates any number).
   - On success, it displays Meta's verified `display_phone_number`, `verified_name`, quality rating, and whether it matches your saved sender number.
   - On failure, it explains the cause (expired/invalid token Error `190`, missing `whatsapp_business_messaging` / `whatsapp_business_management` permissions, invalid or unlinked Phone Number ID Error `100`, non-numeric ID, or missing `.env` variables).

## 4. Configure approved templates

The application uses these names (template names are case-sensitive):

- `monthly_bill`
- `payment_receipt`
- `payment_reminder`
- `new_connection`
- `renewal_reminder`
- `service_alert`

**PDF invoice requirement:** `monthly_bill` must be approved with a **DOCUMENT header**. Its body must contain four text placeholders in this order:

1. Customer name
2. Billing month
3. Balance due (INR)
4. Due date

The backend first uploads a generated PDF invoice to the WhatsApp media endpoint and then sends the approved `monthly_bill` document-header template with that uploaded media ID. A body-only template is not sufficient. If Meta rejects the header or parameter count, check the exact approved template structure and selected language in WhatsApp Manager.

## 5. Configure webhooks

1. Deploy the app on a public HTTPS URL.
2. Open **Owner → WhatsApp & Support** and copy the displayed callback URL.
3. In Meta for Developers → WhatsApp → Configuration, set that callback URL and the same `WHATSAPP_VERIFY_TOKEN` value.
4. Subscribe to the `messages` webhook field and ensure the webhook subscription is linked to the same WhatsApp Business Account.
5. Ensure `WHATSAPP_APP_SECRET` matches the Meta app secret so webhook signatures can be verified.

A localhost-only server cannot receive Meta callbacks. Use a secure HTTPS tunnel for development testing.

## 6. Customer opt-in / opt-out

- The customer form checkbox is unchecked by default. Only check it after the customer has explicitly agreed to receive WhatsApp business messages.
- Consent timestamp and source are saved. Unchecking consent records a revocation timestamp and prevents future automated notifications.
- The consent migration resets legacy opt-in flags to false. This is intentional: the old default-true value was not proof of permission. Reconfirm permission before opting those customers in again.
- Imported and AI-created customer records default to no consent unless the owner records explicit opt-in.

## 7. Automated schedule, monthly closing & Indian calendar

When both **Enable WhatsApp Business Messaging** and **Enable scheduled monthly PDF bills & reminders** are enabled in the owner settings:

- On day 1 of each month, after the configured hour (default `09:00` IST), missing monthly invoices are generated and PDF bill templates are sent to active, opted-in customers.
- On each of the final five calendar days of the month, a pending-payment reminder is sent to active, opted-in customers with a positive outstanding balance.
- Successful messages use deterministic dedupe keys to avoid repeat sends after restarts.
- The scheduler runs in the Express process using `Asia/Kolkata` and also prepares the previous month's closing report in `READY_FOR_APPROVAL` (never silently finalizing it — Owner approval is required) and creates the new month's billing period without deleting customer records, history, or carry-forward balances.
- Run exactly one scheduler-enabled application instance against the SQLite database (`WHATSAPP_SCHEDULER_ENABLED=false` on extra instances if scaling).
- Configure `MONTHLY_AUTOMATION_ENABLED=true`, `MONTHLY_AUTOMATION_HOUR_IST=9`, and optionally `TAMIL_NADU_HOLIDAY_ICS_URL` for Tamil Nadu holiday calendar overrides.

## 8. Apply migrations and start

```bash
npm install
npx prisma generate
npx prisma migrate deploy
npm run lint
npm run build
npm run dev
```

Before messaging all customers, test with one internal recipient number that has explicitly opted in. Check the WhatsApp message log for Meta acceptance and then verify delivery/read webhook updates. Meta charges may apply under its current WhatsApp Business Platform pricing; check Meta's pricing page for current rates.
