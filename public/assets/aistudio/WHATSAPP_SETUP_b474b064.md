# CableNet Manager — WhatsApp Cloud API Setup

## 1. Configure Meta Cloud API

1. In Meta for Developers, create/select your business app and add the WhatsApp product.
2. Complete WhatsApp Business Account onboarding and register the API phone number. If keeping the existing WhatsApp Business App number matters, check Meta's current Coexistence eligibility before migrating it.
3. Copy the **Phone Number ID** (Meta's numeric ID, not the phone number) and create a long-lived/permanent server-side access token with `whatsapp_business_messaging` and `whatsapp_business_management` permissions and access to the correct WhatsApp Business Account/phone number.
4. Put the values in the server-side `.env` file. Do not prefix these names with `VITE_` and do not expose the token in React.
5. If you need to keep using the same number in the WhatsApp Business mobile app, check Meta's current **Coexistence** eligibility/onboarding. Do not deregister or migrate your production number unless you have deliberately chosen that route and understand its effects.

```env
WHATSAPP_ACCESS_TOKEN="YOUR_ACCESS_TOKEN"
WHATSAPP_PHONE_NUMBER_ID="YOUR_PHONE_NUMBER_ID"
WHATSAPP_VERIFY_TOKEN="YOUR_RANDOM_WEBHOOK_VERIFY_TOKEN"
WHATSAPP_APP_SECRET="YOUR_META_APP_SECRET"
WHATSAPP_API_VERSION="v27.0"
```

Use the Graph API version currently supported by your Meta app if it differs from the example.

## 2. Configure approved templates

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

## 3. Configure webhooks

1. Deploy the app on a public HTTPS URL.
2. Open **Owner → WhatsApp & Support** and copy the displayed callback URL.
3. In Meta for Developers → WhatsApp → Configuration, set that callback URL and the same `WHATSAPP_VERIFY_TOKEN` value.
4. Subscribe to the `messages` webhook field.
5. Ensure `WHATSAPP_APP_SECRET` matches the Meta app secret so webhook signatures can be verified.

A localhost-only server cannot receive Meta callbacks. Use a secure HTTPS tunnel for development testing.

## 4. Customer opt-in / opt-out

- The customer form checkbox is unchecked by default. Only check it after the customer has explicitly agreed to receive WhatsApp business messages.
- Consent timestamp and source are saved. Unchecking consent records a revocation timestamp and prevents future automated notifications.
- The consent migration resets legacy opt-in flags to false. This is intentional: the old default-true value was not proof of permission. Reconfirm permission before opting those customers in again.
- Imported and AI-created customer records default to no consent unless the owner records explicit opt-in.

## 5. Automated schedule

When both **Enable WhatsApp Business Messaging** and **Enable scheduled monthly bill reminders** are enabled in the owner settings:

- On day 1 of each month, after the configured hour (default 09:00 IST), missing monthly invoices are generated and PDF bill templates are sent to active, opted-in customers.
- On each of the final five calendar days of the month, a pending-payment reminder is sent to active, opted-in customers with a positive outstanding balance.
- Successful messages use deterministic dedupe keys to avoid repeat sends after restarts.

The scheduler runs in the Express process. Keep the backend process running. This SQLite deployment is designed to run one scheduler-enabled application instance. Do not start multiple copies of the scheduler against the same database file.

## 6. Apply migrations and start

```bash
npm install
npx prisma generate
npx prisma migrate deploy
npm run lint
npm run build
npm run dev
```

Before messaging all customers, save your real sender number in the Business WhatsApp Sender Number field. This is the business number messages are sent FROM. `WHATSAPP_PHONE_NUMBER_ID` is a separate numeric Meta ID. The mobile number in a customer record or the manual Send Template form is the recipient number messages are sent TO. The old demo sender number is not prefilled.

Test with one internal recipient number that has explicitly opted in. Use an approved template whose name and language exactly match WhatsApp Manager. Check the WhatsApp message log for Meta acceptance and then verify delivery/read webhook updates. Meta charges may apply under its current WhatsApp Business Platform pricing; check Meta's pricing page for current rates.


## Automatic month start, closing and Indian calendar

- The scheduler uses `Asia/Kolkata` and runs on the 1st of each month at `MONTHLY_AUTOMATION_HOUR_IST` (default 09:00).
- It prepares the previous month's closing report if one does not already exist or is still DRAFT/REOPENED. The report enters `READY_FOR_APPROVAL`; it is **not silently approved or finalized**. The Owner reviews it in Approval Center and explicitly approves/finalizes it.
- It creates the current month's invoices idempotently. Customer records, old invoices, payments, receipts, collection sessions and finalized snapshots are never deleted or cleared at month start. The new month's dashboard totals are naturally scoped to the new accounting month; unpaid balances carry forward through the invoice ledger.
- The Owner Portal now has an Indian Calendar page showing Gregorian dates, Indian Saka dates, and public India holidays. Tamil Nadu regional holidays load from the Office Holidays iCalendar feed by default (refreshes weekly according to its provider). You can override it with `TAMIL_NADU_HOLIDAY_ICS_URL` if you prefer another trusted HTTPS ICS source. National holiday data is fetched from Nager.Date when the server has internet access.
- Configure `MONTHLY_AUTOMATION_ENABLED=true` and `MONTHLY_AUTOMATION_HOUR_IST=9`. Run one scheduler-enabled application instance with the persistent SQLite database; do not run multiple schedulers against the same SQLite file.
