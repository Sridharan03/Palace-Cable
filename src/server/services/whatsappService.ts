import crypto from 'crypto';
import type { Prisma } from '@prisma/client';
import { getPrisma } from '../db.ts';
import { createNotification, writeAuditLog } from '../audit.ts';
import { formatDateDDMMYYYY, formatMonthLabel, getISTParts } from '../../shared/date.ts';
import { generateMonthlyInvoicesForAllActive } from './ledgerService.ts';
import { generateMonthlyInvoicePdf } from './pdfInvoiceService.ts';

const GRAPH_URL = 'https://graph.facebook.com';

export const ALLOWED_WHATSAPP_TEMPLATES = [
  'monthly_bill',
  'payment_receipt',
  'payment_reminder',
  'new_connection',
  'renewal_reminder',
  'service_alert',
] as const;

export type AllowedWhatsAppTemplate = (typeof ALLOWED_WHATSAPP_TEMPLATES)[number];

export class WhatsAppConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WhatsAppConfigError';
  }
}

export function isSchedulerEnvEnabled(): boolean {
  const raw = (process.env.WHATSAPP_SCHEDULER_ENABLED ?? 'true').trim().toLowerCase();
  return raw !== 'false' && raw !== '0' && raw !== 'no';
}

export function getSchedulerHourIST(): number {
  const raw = Number.parseInt((process.env.WHATSAPP_SCHEDULER_HOUR_IST ?? '09').trim(), 10);
  if (!Number.isFinite(raw)) return 9;
  return Math.min(23, Math.max(0, raw));
}

export function getWhatsAppEnvStatus() {
  const token = process.env.WHATSAPP_ACCESS_TOKEN?.trim() || '';
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() || '';
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN?.trim() || '';
  const appSecret = process.env.WHATSAPP_APP_SECRET?.trim() || '';
  const apiVersion = process.env.WHATSAPP_API_VERSION?.trim() || 'v27.0';

  return {
    hasAccessToken: token.length > 0,
    hasPhoneNumberId: phoneNumberId.length > 0,
    hasVerifyToken: verifyToken.length > 0,
    hasAppSecret: appSecret.length > 0,
    isSendConfigured: token.length > 0 && phoneNumberId.length > 0,
    isWebhookConfigured: verifyToken.length > 0 && appSecret.length > 0,
    apiVersion,
    schedulerEnabled: isSchedulerEnvEnabled(),
    schedulerHourIST: getSchedulerHourIST(),
  };
}

function getWhatsAppConfig() {
  const token = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const version = process.env.WHATSAPP_API_VERSION?.trim() || 'v27.0';

  if (!token || !phoneNumberId || !version) {
    throw new WhatsAppConfigError('WhatsApp API environment variables are missing');
  }

  return { token, phoneNumberId, version };
}

export function normalizeWhatsAppPhone(rawPhone: string | null | undefined): string | null {
  if (!rawPhone) return null;
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length < 9) return null;
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 9) return `91${digits}`;
  return digits;
}

function formatTemplatePreview(templateName: string, parameters: string[], documentFilename?: string | null): string {
  switch (templateName) {
    case 'payment_receipt':
      return `Receipt for ${parameters[0] || 'Customer'}: ₹${parameters[1] || '0'} via ${parameters[2] || 'Cash/UPI'} (${parameters[3] || ''}) on ${parameters[4] || ''}`;
    case 'monthly_bill':
      return `${documentFilename ? `[PDF: ${documentFilename}] ` : ''}Monthly Bill (${parameters[1] || ''}) for ${parameters[0] || 'Customer'}: Balance ₹${parameters[2] || '0'}, Due ${parameters[3] || ''}`;
    case 'payment_reminder':
      return `Payment Reminder for ${parameters[0] || 'Customer'}: Balance ₹${parameters[2] || parameters[1] || '0'} due ${parameters[3] || ''}`;
    case 'new_connection':
      return `Welcome ${parameters[0] || 'Customer'} (${parameters[1] || ''}): ${parameters[2] || 'Cable TV'} activated on ${parameters[3] || ''}`;
    case 'renewal_reminder':
      return `Renewal Reminder for ${parameters[0] || 'Customer'}: ${parameters[1] || 'Plan'} expires on ${parameters[2] || ''}`;
    case 'service_alert':
      return `Service Alert (${parameters[1] || 'Network'} · ${parameters[2] || 'Area'}): ${parameters[3] || ''}`;
    default:
      return `${templateName}: ${parameters.join(' | ')}`;
  }
}

export async function recordCustomerConsentChange(
  db: Prisma.TransactionClient | ReturnType<typeof getPrisma>,
  params: {
    customerId: number;
    consented: boolean;
    source: string;
    actorId?: number | null;
    notes?: string | null;
  }
) {
  await db.whatsAppConsentLog.create({
    data: {
      customerId: params.customerId,
      consented: params.consented,
      source: params.source,
      actorId: params.actorId ?? null,
      notes: params.notes ?? null,
    },
  });
}

export async function uploadWhatsAppMediaPdf(pdfBuffer: Buffer, filename: string): Promise<string> {
  const cfg = getWhatsAppConfig();
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', 'application/pdf');
  const blob = new Blob([new Uint8Array(pdfBuffer)], { type: 'application/pdf' });
  form.append('file', blob, filename);

  const response = await fetch(`${GRAPH_URL}/${cfg.version}/${cfg.phoneNumberId}/media`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
    },
    body: form,
  });

  const result = (await response.json()) as {
    id?: string;
    error?: { message?: string };
  };

  if (!response.ok || !result.id) {
    throw new Error(result.error?.message || 'WhatsApp PDF media upload failed');
  }

  return result.id;
}

export async function sendWhatsAppTemplate({
  to,
  templateName,
  language = 'en',
  parameters = [],
  documentMedia = null,
  customerId = null,
  dedupeKey = null,
  sentById = null,
  respectConsent = true,
}: {
  to: string;
  templateName: string;
  language?: string;
  parameters?: string[];
  documentMedia?: { id?: string; buffer?: Buffer; filename: string } | null;
  customerId?: number | null;
  dedupeKey?: string | null;
  sentById?: number | null;
  respectConsent?: boolean;
}) {
  if (!ALLOWED_WHATSAPP_TEMPLATES.includes(templateName as AllowedWhatsAppTemplate)) {
    throw new Error('Template is not allowed');
  }

  const prisma = getPrisma();

  // Prevent duplicate sends for the same event/period
  if (dedupeKey) {
    const existing = await prisma.whatsAppMessage.findUnique({ where: { dedupeKey } });
    if (existing && ['ACCEPTED', 'SENT', 'DELIVERED', 'READ'].includes(existing.status)) {
      return {
        skipped: true,
        duplicate: true,
        reason: 'Duplicate message prevented',
        record: existing,
        messageId: existing.metaMessageId,
      };
    }
  }

  const normalizedPhone = normalizeWhatsAppPhone(to);
  const preview = formatTemplatePreview(templateName, parameters, documentMedia?.filename);

  if (customerId && respectConsent) {
    const customer = await prisma.customer.findUnique({ where: { id: customerId } });
    if (customer && !customer.whatsappConsent) {
      const skipped = await prisma.whatsAppMessage.create({
        data: {
          direction: 'OUTBOUND',
          customerId,
          phone: normalizedPhone || to || 'Not Provided',
          templateName,
          messageType: 'TEMPLATE',
          bodyPreview: preview,
          parametersJson: JSON.stringify(parameters),
          documentFilename: documentMedia?.filename || null,
          dedupeKey: dedupeKey ? `${dedupeKey}:skip:${Date.now()}` : null,
          status: 'SKIPPED',
          errorMessage: 'Customer has not granted WhatsApp opt-in consent',
          sentById,
        },
      });
      return { skipped: true, reason: 'No WhatsApp consent', record: skipped };
    }
  }

  if (!normalizedPhone) {
    const skipped = await prisma.whatsAppMessage.create({
      data: {
        direction: 'OUTBOUND',
        customerId,
        phone: to || 'Not Provided',
        templateName,
        messageType: 'TEMPLATE',
        bodyPreview: preview,
        parametersJson: JSON.stringify(parameters),
        documentFilename: documentMedia?.filename || null,
        status: 'SKIPPED',
        errorMessage: 'Customer phone number is missing or invalid',
        sentById,
      },
    });
    return { skipped: true, reason: 'Missing valid phone number', record: skipped };
  }

  let cfg: { token: string; phoneNumberId: string; version: string };
  try {
    cfg = getWhatsAppConfig();
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'WhatsApp API environment variables are missing';
    const failed = await prisma.whatsAppMessage.create({
      data: {
        direction: 'OUTBOUND',
        customerId,
        phone: normalizedPhone,
        templateName,
        messageType: 'TEMPLATE',
        bodyPreview: preview,
        parametersJson: JSON.stringify(parameters),
        documentFilename: documentMedia?.filename || null,
        status: 'FAILED',
        errorMessage: msg,
        sentById,
      },
    });
    throw Object.assign(new WhatsAppConfigError(msg), { record: failed });
  }

  let uploadedMediaId: string | null = documentMedia?.id || null;
  if (documentMedia && !uploadedMediaId && documentMedia.buffer) {
    try {
      uploadedMediaId = await uploadWhatsAppMediaPdf(documentMedia.buffer, documentMedia.filename);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'WhatsApp PDF upload failed';
      await prisma.whatsAppMessage.create({
        data: {
          direction: 'OUTBOUND',
          customerId,
          phone: normalizedPhone,
          templateName,
          messageType: 'TEMPLATE',
          bodyPreview: preview,
          parametersJson: JSON.stringify(parameters),
          documentFilename: documentMedia.filename,
          status: 'FAILED',
          errorMessage: errMsg,
          sentById,
        },
      });
      throw err instanceof Error ? err : new Error(errMsg);
    }
  }

  const components: Array<Record<string, unknown>> = [];
  if (uploadedMediaId && documentMedia) {
    components.push({
      type: 'header',
      parameters: [
        {
          type: 'document',
          document: {
            id: uploadedMediaId,
            filename: documentMedia.filename,
          },
        },
      ],
    });
  }
  if (parameters.length > 0) {
    components.push({
      type: 'body',
      parameters: parameters.map((value) => ({
        type: 'text',
        text: String(value),
      })),
    });
  }

  const body = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: normalizedPhone,
    type: 'template',
    template: {
      name: templateName,
      language: { code: language },
      ...(components.length > 0 ? { components } : {}),
    },
  };

  try {
    const response = await fetch(`${GRAPH_URL}/${cfg.version}/${cfg.phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    const result = (await response.json()) as {
      messages?: Array<{ id?: string }>;
      error?: { message?: string };
    };

    if (!response.ok) {
      const errMsg = result.error?.message || 'WhatsApp message sending failed';
      await prisma.whatsAppMessage.create({
        data: {
          direction: 'OUTBOUND',
          customerId,
          phone: normalizedPhone,
          templateName,
          messageType: 'TEMPLATE',
          bodyPreview: preview,
          parametersJson: JSON.stringify(parameters),
          mediaId: uploadedMediaId,
          documentFilename: documentMedia?.filename || null,
          status: 'FAILED',
          errorMessage: errMsg,
          sentById,
        },
      });
      throw new Error(errMsg);
    }

    const metaMessageId = result.messages?.[0]?.id || null;
    const record = await prisma.whatsAppMessage.create({
      data: {
        direction: 'OUTBOUND',
        customerId,
        phone: normalizedPhone,
        templateName,
        messageType: 'TEMPLATE',
        bodyPreview: preview,
        parametersJson: JSON.stringify(parameters),
        mediaId: uploadedMediaId,
        documentFilename: documentMedia?.filename || null,
        metaMessageId,
        dedupeKey,
        status: 'ACCEPTED',
        sentById,
        sentAt: new Date(),
      },
    });

    return {
      success: true,
      skipped: false,
      messageId: metaMessageId,
      mediaId: uploadedMediaId,
      status: 'accepted_by_meta',
      record,
      raw: result,
    };
  } catch (err) {
    if (err instanceof WhatsAppConfigError) throw err;
    throw err;
  }
}

export async function sendWhatsAppText({
  to,
  message,
  customerId = null,
  sentById = null,
}: {
  to: string;
  message: string;
  customerId?: number | null;
  sentById?: number | null;
}) {
  const prisma = getPrisma();
  const normalizedPhone = normalizeWhatsAppPhone(to);
  if (!normalizedPhone) {
    throw new Error('Customer phone number is missing or invalid');
  }

  const cfg = getWhatsAppConfig();
  const response = await fetch(`${GRAPH_URL}/${cfg.version}/${cfg.phoneNumberId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: normalizedPhone,
      type: 'text',
      text: { body: message },
    }),
  });

  const result = (await response.json()) as {
    messages?: Array<{ id?: string }>;
    error?: { message?: string };
  };

  if (!response.ok) {
    const errMsg = result.error?.message || 'WhatsApp reply failed';
    await prisma.whatsAppMessage.create({
      data: {
        direction: 'OUTBOUND',
        customerId,
        phone: normalizedPhone,
        messageType: 'TEXT',
        bodyPreview: message,
        status: 'FAILED',
        errorMessage: errMsg,
        sentById,
      },
    });
    throw new Error(errMsg);
  }

  const metaMessageId = result.messages?.[0]?.id || null;
  const record = await prisma.whatsAppMessage.create({
    data: {
      direction: 'OUTBOUND',
      customerId,
      phone: normalizedPhone,
      messageType: 'TEXT',
      bodyPreview: message,
      metaMessageId,
      status: 'ACCEPTED',
      sentById,
      sentAt: new Date(),
    },
  });

  return { success: true, messageId: metaMessageId, record, raw: result };
}

export async function triggerPaymentReceiptWhatsApp(paymentId: number, actorId?: number | null) {
  try {
    const prisma = getPrisma();
    const settings = await prisma.businessSettings.findUnique({ where: { id: 1 } });
    if (!settings?.whatsappEnabled || !settings?.whatsappAutoReceipt) return;
    if (!getWhatsAppEnvStatus().isSendConfigured) return;

    const payment = await prisma.payment.findUnique({
      where: { id: paymentId },
      include: { customer: true },
    });
    if (!payment || !payment.customer.whatsappConsent) return;

    const amountRupees = (payment.amountPaise / 100).toFixed(0);
    await sendWhatsAppTemplate({
      to: payment.customer.mobile,
      templateName: 'payment_receipt',
      language: settings.whatsappDefaultLanguage || 'en',
      parameters: [
        payment.customer.name,
        amountRupees,
        payment.method,
        payment.receiptNumber,
        formatDateDDMMYYYY(payment.paymentDate),
      ],
      customerId: payment.customerId,
      dedupeKey: `receipt-${payment.id}`,
      sentById: actorId ?? payment.collectedById,
    });
  } catch (err) {
    console.warn('[WhatsApp] Auto payment receipt skipped/failed:', err instanceof Error ? err.message : err);
  }
}

export async function triggerNewConnectionWhatsApp(customerId: number, actorId?: number | null) {
  try {
    const prisma = getPrisma();
    const settings = await prisma.businessSettings.findUnique({ where: { id: 1 } });
    if (!settings?.whatsappEnabled || !settings?.whatsappAutoWelcome) return;
    if (!getWhatsAppEnvStatus().isSendConfigured) return;

    const customer = await prisma.customer.findUnique({ where: { id: customerId } });
    if (!customer || customer.status !== 'ACTIVE' || !customer.whatsappConsent) return;

    const planLabel = customer.internetEnabled && customer.cableEnabled
      ? `Cable + ${customer.internetPlanName || 'Internet'}`
      : customer.internetEnabled
      ? customer.internetPlanName || 'Broadband Internet'
      : 'Cable TV Subscription';

    await sendWhatsAppTemplate({
      to: customer.mobile,
      templateName: 'new_connection',
      language: settings.whatsappDefaultLanguage || 'en',
      parameters: [
        customer.name,
        customer.customerCode,
        planLabel,
        formatDateDDMMYYYY(customer.registrationDate),
      ],
      customerId: customer.id,
      dedupeKey: `welcome-${customer.id}`,
      sentById: actorId ?? null,
    });
  } catch (err) {
    console.warn('[WhatsApp] Auto new connection skipped/failed:', err instanceof Error ? err.message : err);
  }
}

export async function sendMonthlyPdfBillToCustomer({
  customerId,
  accountingMonth,
  language = 'en',
  dedupeKey,
  sentById = null,
}: {
  customerId: number;
  accountingMonth: string;
  language?: string;
  dedupeKey?: string | null;
  sentById?: number | null;
}) {
  const prisma = getPrisma();
  const customer = await prisma.customer.findUnique({ where: { id: customerId } });
  if (!customer || customer.isDeleted) {
    throw new Error('Customer not found');
  }

  const effectiveDedupe = dedupeKey ?? `monthly_bill-${customerId}-${accountingMonth}`;
  const existingSent = await prisma.whatsAppMessage.findUnique({ where: { dedupeKey: effectiveDedupe } });
  if (existingSent && ['ACCEPTED', 'SENT', 'DELIVERED', 'READ'].includes(existingSent.status)) {
    return {
      skipped: true,
      duplicate: true,
      reason: 'Duplicate message prevented',
      record: existingSent,
      messageId: existingSent.metaMessageId,
    };
  }

  const inv = await prisma.invoice.findUnique({
    where: { customerId_accountingMonth: { customerId, accountingMonth } },
  });
  const dueRupees = inv ? Math.round(inv.remainingDuePaise / 100) : Math.round(((customer.cableEnabled ? customer.cableChargePaise : 0) + (customer.internetEnabled ? customer.internetChargePaise : 0)) / 100);
  const dueDateText = inv ? formatDateDDMMYYYY(inv.dueDate) : `10/${accountingMonth.slice(5, 7)}/${accountingMonth.slice(0, 4)}`;

  // Pre-check consent and phone BEFORE generating or uploading PDF to Meta media storage
  if (!customer.whatsappConsent || !normalizeWhatsAppPhone(customer.mobile)) {
    return sendWhatsAppTemplate({
      to: customer.mobile,
      templateName: 'monthly_bill',
      language,
      parameters: [customer.name, formatMonthLabel(accountingMonth), String(dueRupees), dueDateText],
      customerId: customer.id,
      dedupeKey: effectiveDedupe,
      sentById,
    });
  }

  const pdf = await generateMonthlyInvoicePdf(customerId, accountingMonth);
  return sendWhatsAppTemplate({
    to: customer.mobile,
    templateName: 'monthly_bill',
    language,
    parameters: [
      pdf.customerName,
      pdf.monthLabel,
      String(pdf.balanceDueRupees),
      pdf.dueDateFormatted,
    ],
    documentMedia: {
      buffer: pdf.buffer,
      filename: pdf.filename,
    },
    customerId: customer.id,
    dedupeKey: effectiveDedupe,
    sentById,
  });
}

export async function sendBillReminders({
  accountingMonth,
  templateName = 'monthly_bill',
  customerId,
  sentById = null,
  onlyPositiveBalance = true,
  dailyDedupe = false,
}: {
  accountingMonth: string;
  templateName?: 'monthly_bill' | 'payment_reminder';
  customerId?: number;
  sentById?: number | null;
  onlyPositiveBalance?: boolean;
  dailyDedupe?: boolean;
}) {
  const prisma = getPrisma();
  const settings = await prisma.businessSettings.findUnique({ where: { id: 1 } });
  const language = settings?.whatsappDefaultLanguage || 'en';
  const istDate = getISTParts().isoDate;

  const invoices = await prisma.invoice.findMany({
    where: {
      accountingMonth,
      ...(onlyPositiveBalance ? { remainingDuePaise: { gt: 0 } } : { OR: [{ remainingDuePaise: { gt: 0 } }, { totalPayablePaise: { gt: 0 } }] }),
      ...(customerId ? { customerId } : {}),
      customer: { isDeleted: false, status: 'ACTIVE' },
    },
    include: { customer: true },
  });

  const summary = { totalTargeted: invoices.length, sent: 0, skipped: 0, failed: 0 };

  for (const inv of invoices) {
    const dedupeKey = dailyDedupe
      ? `${templateName}-${inv.customerId}-${accountingMonth}-${istDate}`
      : `${templateName}-${inv.customerId}-${accountingMonth}`;
    const balanceRupees = Math.round(inv.remainingDuePaise / 100);
    try {
      const res =
        templateName === 'monthly_bill'
          ? await sendMonthlyPdfBillToCustomer({
              customerId: inv.customerId,
              accountingMonth,
              language,
              dedupeKey,
              sentById,
            })
          : await sendWhatsAppTemplate({
              to: inv.customer.mobile,
              templateName: 'payment_reminder',
              language,
              parameters: [
                inv.customer.name,
                formatMonthLabel(accountingMonth),
                String(balanceRupees),
                formatDateDDMMYYYY(inv.dueDate),
              ],
              customerId: inv.customerId,
              dedupeKey,
              sentById,
            });
      if (res.skipped) summary.skipped++;
      else summary.sent++;
    } catch {
      summary.failed++;
    }
  }

  await writeAuditLog({
    userId: sentById ?? null,
    userRole: sentById ? 'OWNER' : 'SYSTEM',
    actionType: sentById ? 'WHATSAPP_BILL_REMINDERS' : 'WHATSAPP_SCHEDULED_BILL_RUN',
    entityType: 'WhatsAppMessage',
    entityId: accountingMonth,
    newData: { templateName, customerId: customerId ?? 'ALL', ...summary },
  });

  return summary;
}

export async function sendRenewalReminders({
  daysAhead = 7,
  sentById,
}: {
  daysAhead?: number;
  sentById: number;
}) {
  const prisma = getPrisma();
  const settings = await prisma.businessSettings.findUnique({ where: { id: 1 } });
  const language = settings?.whatsappDefaultLanguage || 'en';
  const now = new Date();
  const cutoff = new Date(now.getTime() + daysAhead * 86400000);
  const dateTag = getISTParts().isoDate;

  const customers = await prisma.customer.findMany({
    where: {
      isDeleted: false,
      status: 'ACTIVE',
      internetEnabled: true,
      renewalDate: { gte: now, lte: cutoff },
    },
  });

  const summary = { totalTargeted: customers.length, sent: 0, skipped: 0, failed: 0 };
  for (const c of customers) {
    try {
      const res = await sendWhatsAppTemplate({
        to: c.mobile,
        templateName: 'renewal_reminder',
        language,
        parameters: [
          c.name,
          c.internetPlanName || 'Broadband Plan',
          c.renewalDate ? formatDateDDMMYYYY(c.renewalDate) : 'Soon',
        ],
        customerId: c.id,
        dedupeKey: `renewal-${c.id}-${dateTag}`,
        sentById,
      });
      if (res.skipped) summary.skipped++;
      else summary.sent++;
    } catch {
      summary.failed++;
    }
  }

  return summary;
}

export async function sendOutageAlert({
  service,
  area,
  expectedUpdate,
  sentById,
}: {
  service: 'CABLE' | 'INTERNET' | 'BOTH';
  area: string;
  expectedUpdate: string;
  sentById: number;
}) {
  const prisma = getPrisma();
  const settings = await prisma.businessSettings.findUnique({ where: { id: 1 } });
  const language = settings?.whatsappDefaultLanguage || 'en';

  const where: Record<string, unknown> = {
    isDeleted: false,
    status: 'ACTIVE',
  };
  if (area !== 'ALL') where.area = area;
  if (service === 'CABLE') where.cableEnabled = true;
  else if (service === 'INTERNET') where.internetEnabled = true;
  else {
    where.OR = [{ cableEnabled: true }, { internetEnabled: true }];
  }

  const customers = await prisma.customer.findMany({ where });
  const summary = { totalTargeted: customers.length, sent: 0, skipped: 0, failed: 0 };
  const incidentKey = crypto.createHash('sha1').update(`${service}:${area}:${expectedUpdate}:${getISTParts().isoDate}`).digest('hex').slice(0, 10);

  for (const c of customers) {
    try {
      const res = await sendWhatsAppTemplate({
        to: c.mobile,
        templateName: 'service_alert',
        language,
        parameters: [
          c.name,
          service === 'BOTH' ? 'Cable TV & Internet' : service === 'CABLE' ? 'Cable TV' : 'Broadband Internet',
          c.area,
          expectedUpdate,
        ],
        customerId: c.id,
        dedupeKey: `outage-${incidentKey}-${c.id}`,
        sentById,
      });
      if (res.skipped) summary.skipped++;
      else summary.sent++;
    } catch {
      summary.failed++;
    }
  }

  await writeAuditLog({
    userId: sentById,
    userRole: 'OWNER',
    actionType: 'WHATSAPP_OUTAGE_ALERT',
    entityType: 'WhatsAppMessage',
    entityId: incidentKey,
    newData: { service, area, expectedUpdate, ...summary },
  });

  return summary;
}

// ============================================================================
// In-Process Monthly IST Scheduler
// - Day 1 of month (>= WHATSAPP_SCHEDULER_HOUR_IST): generate bills + send PDF monthly_bill
// - Final 5 calendar days of month (>= WHATSAPP_SCHEDULER_HOUR_IST): send daily payment_reminder
// ============================================================================
let schedulerTimer: NodeJS.Timeout | null = null;
let schedulerRunning = false;
let lastSchedulerRunAt: string | null = null;
let lastSchedulerNote = 'Not yet triggered in this server session';

export function getWhatsAppSchedulerStatus() {
  return {
    envEnabled: isSchedulerEnvEnabled(),
    hourIST: getSchedulerHourIST(),
    isRunningTick: schedulerRunning,
    lastRunAt: lastSchedulerRunAt,
    lastNote: lastSchedulerNote,
  };
}

export async function runScheduledWhatsAppTasks(now: Date = new Date()) {
  if (schedulerRunning) {
    return { skipped: true, reason: 'Scheduler tick already running' };
  }
  if (!isSchedulerEnvEnabled()) {
    lastSchedulerNote = 'Disabled via WHATSAPP_SCHEDULER_ENABLED=false';
    return { skipped: true, reason: lastSchedulerNote };
  }

  schedulerRunning = true;
  try {
    const prisma = getPrisma();
    const settings = await prisma.businessSettings.findUnique({ where: { id: 1 } });
    if (!settings?.whatsappEnabled || !settings?.whatsappAutoBillReminder) {
      lastSchedulerNote = 'Paused (enable WhatsApp Messaging & Scheduled Monthly Reminders in settings)';
      return { skipped: true, reason: lastSchedulerNote };
    }

    if (!getWhatsAppEnvStatus().isSendConfigured) {
      lastSchedulerNote = 'Waiting for WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID';
      return { skipped: true, reason: lastSchedulerNote };
    }

    const ist = getISTParts(now);
    const targetHour = getSchedulerHourIST();
    if (ist.hour < targetHour) {
      lastSchedulerNote = `Waiting until ${String(targetHour).padStart(2, '0')}:00 IST`;
      return { skipped: true, reason: lastSchedulerNote };
    }

    const daysInMonth = new Date(Date.UTC(ist.year, ist.month, 0)).getUTCDate();
    const isDay1 = ist.day === 1;
    const isLastFiveDays = ist.day >= daysInMonth - 4;

    if (!isDay1 && !isLastFiveDays) {
      lastSchedulerNote = `No scheduled campaign for day ${ist.day} of ${ist.yearMonth} (runs on day 1 & last 5 days)`;
      return { skipped: true, reason: lastSchedulerNote };
    }

    lastSchedulerRunAt = now.toISOString();

    if (isDay1) {
      await generateMonthlyInvoicesForAllActive(ist.yearMonth);
      // Only target consented active customers in automated scheduler runs
      const optedInInvoices = await prisma.invoice.findMany({
        where: {
          accountingMonth: ist.yearMonth,
          OR: [{ remainingDuePaise: { gt: 0 } }, { totalPayablePaise: { gt: 0 } }],
          customer: { isDeleted: false, status: 'ACTIVE', whatsappConsent: true },
        },
        select: { customerId: true },
      });

      const summary = { totalTargeted: optedInInvoices.length, sent: 0, skipped: 0, failed: 0 };
      const language = settings.whatsappDefaultLanguage || 'en';
      for (const item of optedInInvoices) {
        try {
          const res = await sendMonthlyPdfBillToCustomer({
            customerId: item.customerId,
            accountingMonth: ist.yearMonth,
            language,
            dedupeKey: `monthly_bill-${item.customerId}-${ist.yearMonth}`,
            sentById: null,
          });
          if (res.skipped) summary.skipped++;
          else summary.sent++;
        } catch {
          summary.failed++;
        }
      }
      lastSchedulerNote = `1st-of-month PDF billing (${ist.yearMonth}): ${summary.sent} sent, ${summary.skipped} skipped, ${summary.failed} failed`;
      return { executed: 'MONTHLY_PDF_BILL', accountingMonth: ist.yearMonth, ...summary };
    }

    // Last 5 calendar days: daily payment reminder for due, opted-in customers
    const dueOptedIn = await prisma.invoice.findMany({
      where: {
        accountingMonth: ist.yearMonth,
        remainingDuePaise: { gt: 0 },
        customer: { isDeleted: false, status: 'ACTIVE', whatsappConsent: true },
      },
      include: { customer: true },
    });

    const summary = { totalTargeted: dueOptedIn.length, sent: 0, skipped: 0, failed: 0 };
    const language = settings.whatsappDefaultLanguage || 'en';
    const monthLabel = formatMonthLabel(ist.yearMonth);
    for (const inv of dueOptedIn) {
      try {
        const res = await sendWhatsAppTemplate({
          to: inv.customer.mobile,
          templateName: 'payment_reminder',
          language,
          parameters: [
            inv.customer.name,
            monthLabel,
            String(Math.round(inv.remainingDuePaise / 100)),
            formatDateDDMMYYYY(inv.dueDate),
          ],
          customerId: inv.customerId,
          dedupeKey: `payment_reminder-${inv.customerId}-${ist.yearMonth}-${ist.isoDate}`,
          sentById: null,
        });
        if (res.skipped) summary.skipped++;
        else summary.sent++;
      } catch {
        summary.failed++;
      }
    }

    lastSchedulerNote = `End-of-month reminder (${ist.isoDate}): ${summary.sent} sent, ${summary.skipped} skipped, ${summary.failed} failed`;
    return { executed: 'DAILY_PAYMENT_REMINDER', isoDate: ist.isoDate, ...summary };
  } finally {
    schedulerRunning = false;
  }
}

export function startWhatsAppScheduler() {
  if (!isSchedulerEnvEnabled()) {
    console.log('[WhatsApp Scheduler] Disabled via WHATSAPP_SCHEDULER_ENABLED=false');
    return;
  }
  if (schedulerTimer) return;

  console.log(`[WhatsApp Scheduler] Started (IST hour >= ${String(getSchedulerHourIST()).padStart(2, '0')}:00)`);
  setTimeout(() => {
    void runScheduledWhatsAppTasks().catch((err) => {
      console.error('[WhatsApp Scheduler] Initial run error:', err);
    });
  }, 15_000);

  schedulerTimer = setInterval(() => {
    void runScheduledWhatsAppTasks().catch((err) => {
      console.error('[WhatsApp Scheduler] Tick error:', err);
    });
  }, 15 * 60 * 1000);
}

export function verifyMetaWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined): boolean {
  const appSecret = process.env.WHATSAPP_APP_SECRET?.trim();
  if (!signatureHeader || !appSecret) return false;

  const expected = 'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const receivedBuffer = Buffer.from(signatureHeader);
  const expectedBuffer = Buffer.from(expected);

  if (receivedBuffer.length !== expectedBuffer.length) return false;
  return crypto.timingSafeEqual(receivedBuffer, expectedBuffer);
}

function classifyComplaintCategory(text: string): string {
  const lower = text.toLowerCase();
  if (/no signal|blank|channel|cable|box|stb|dish|tv/.test(lower)) return 'NO_SIGNAL';
  if (/slow|wifi|internet|broadband|fiber|disconnect|ping|net/.test(lower)) return 'SLOW_INTERNET';
  if (/bill|payment|due|amount|receipt|gpay|upi|balance/.test(lower)) return 'BILLING';
  if (/remote|set top|adapter|power|cable wire|cut/.test(lower)) return 'BOX_ISSUE';
  return 'GENERAL';
}

export async function findCustomerByPhone(rawPhone: string) {
  const prisma = getPrisma();
  const digits = rawPhone.replace(/\D/g, '');
  const last10 = digits.slice(-10);
  if (!last10 || last10.length < 9) return null;

  return prisma.customer.findFirst({
    where: {
      isDeleted: false,
      OR: [
        { mobile: { contains: last10 } },
        { alternateMobile: { contains: last10 } },
      ],
    },
  });
}

export async function processWhatsAppWebhook(payload: {
  entry?: Array<{
    changes?: Array<{
      value?: {
        messages?: Array<{
          id?: string;
          from?: string;
          timestamp?: string;
          type?: string;
          text?: { body?: string };
        }>;
        statuses?: Array<{
          id?: string;
          status?: string;
          recipient_id?: string;
          timestamp?: string;
          errors?: Array<{ message?: string; title?: string }>;
        }>;
      };
    }>;
  }>;
}) {
  const prisma = getPrisma();
  const settings = await prisma.businessSettings.findUnique({ where: { id: 1 } });

  let inboundProcessed = 0;
  let statusesUpdated = 0;

  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};

      // 1. Incoming customer messages -> Save message, match customer, create/update ticket, optionally reply
      for (const message of value.messages || []) {
        const metaId = message.id;
        const customerPhone = message.from || '';
        const textBody = message.type === 'text' ? message.text?.body || '' : `[${message.type || 'media'} message]`;
        const eventKey = metaId ? `msg:${metaId}` : `msg:${customerPhone}:${message.timestamp}:${crypto.createHash('sha1').update(textBody).digest('hex')}`;

        // Deduplicate webhook events
        const already = await prisma.whatsAppWebhookEvent.findUnique({ where: { eventKey } });
        if (already) continue;

        await prisma.whatsAppWebhookEvent.create({
          data: { eventKey, eventType: 'MESSAGE', payloadJson: JSON.stringify(message) },
        });

        const matchedCustomer = await findCustomerByPhone(customerPhone);
        const normalizedPhone = normalizeWhatsAppPhone(customerPhone) || customerPhone;

        await prisma.whatsAppMessage.upsert({
          where: metaId ? { metaMessageId: metaId } : { id: -1 },
          update: {},
          create: {
            direction: 'INBOUND',
            customerId: matchedCustomer?.id ?? null,
            phone: normalizedPhone,
            messageType: message.type === 'text' ? 'TEXT' : 'TEMPLATE',
            bodyPreview: textBody,
            metaMessageId: metaId || null,
            status: 'RECEIVED',
            sentAt: message.timestamp ? new Date(Number(message.timestamp) * 1000) : new Date(),
          },
        });

        // Create or append to open SupportTicket
        const openTicket = await prisma.supportTicket.findFirst({
          where: {
            phone: normalizedPhone,
            status: { in: ['OPEN', 'IN_PROGRESS'] },
          },
          orderBy: { createdAt: 'desc' },
        });

        let ticketNo: string;
        if (openTicket) {
          await prisma.supportTicket.update({
            where: { id: openTicket.id },
            data: {
              description: `${openTicket.description}\n[${formatDateDDMMYYYY(new Date())}] ${textBody}`,
              lastInboundMessageId: metaId || openTicket.lastInboundMessageId,
              lastInboundAt: new Date(),
            },
          });
          ticketNo = openTicket.ticketNumber;
        } else {
          const count = await prisma.supportTicket.count();
          ticketNo = `CN-TKT-${String(count + 1).padStart(4, '0')}`;
          const category = classifyComplaintCategory(textBody);
          await prisma.supportTicket.create({
            data: {
              ticketNumber: ticketNo,
              customerId: matchedCustomer?.id ?? null,
              phone: normalizedPhone,
              customerName: matchedCustomer ? `${matchedCustomer.name} (${matchedCustomer.customerCode})` : normalizedPhone,
              subject: textBody.slice(0, 80) || 'WhatsApp Support Inquiry',
              description: textBody,
              category,
              priority: category === 'NO_SIGNAL' || category === 'SLOW_INTERNET' ? 'HIGH' : 'NORMAL',
              status: 'OPEN',
              source: 'WHATSAPP',
              lastInboundMessageId: metaId || null,
              lastInboundAt: new Date(),
            },
          });
        }

        await createNotification({
          targetRole: 'OWNER',
          title: `WhatsApp Complaint (${ticketNo})`,
          message: `${matchedCustomer ? matchedCustomer.name : normalizedPhone}: ${textBody.slice(0, 120)}`,
          category: 'SYSTEM',
          linkPath: '/owner/whatsapp',
        });

        if (settings?.whatsappAutoComplaintAck && getWhatsAppEnvStatus().isSendConfigured) {
          const replyText =
            settings.whatsappAutoReplyText ||
            'Thank you for contacting CableNet Support. Your message has been received. Our team will assist you shortly.';
          await sendWhatsAppText({
            to: normalizedPhone,
            message: `${replyText} (Ref: ${ticketNo})`,
            customerId: matchedCustomer?.id ?? null,
          }).catch((err) => {
            console.warn('[WhatsApp] Auto-reply failed:', err instanceof Error ? err.message : err);
          });
        }

        inboundProcessed++;
      }

      // 2. Outgoing delivery status updates -> Update WhatsAppMessage delivery status
      for (const st of value.statuses || []) {
        const metaId = st.id;
        const statusUpper = String(st.status || '').toUpperCase();
        if (!metaId || !statusUpper) continue;

        const eventKey = `status:${metaId}:${statusUpper}:${st.timestamp || ''}`;
        const already = await prisma.whatsAppWebhookEvent.findUnique({ where: { eventKey } });
        if (already) continue;

        await prisma.whatsAppWebhookEvent.create({
          data: { eventKey, eventType: 'STATUS', payloadJson: JSON.stringify(st) },
        });

        const existing = await prisma.whatsAppMessage.findUnique({ where: { metaMessageId: metaId } });
        if (existing) {
          const ts = st.timestamp ? new Date(Number(st.timestamp) * 1000) : new Date();
          const mappedStatus =
            statusUpper === 'SENT' || statusUpper === 'DELIVERED' || statusUpper === 'READ' || statusUpper === 'FAILED'
              ? statusUpper
              : existing.status;

          await prisma.whatsAppMessage.update({
            where: { id: existing.id },
            data: {
              status: mappedStatus,
              deliveredAt: mappedStatus === 'DELIVERED' && !existing.deliveredAt ? ts : existing.deliveredAt,
              readAt: mappedStatus === 'READ' && !existing.readAt ? ts : existing.readAt,
              errorMessage:
                mappedStatus === 'FAILED'
                  ? st.errors?.[0]?.message || st.errors?.[0]?.title || 'Delivery failed by Meta'
                  : existing.errorMessage,
            },
          });
          statusesUpdated++;
        }
      }
    }
  }

  return { inboundProcessed, statusesUpdated };
}
