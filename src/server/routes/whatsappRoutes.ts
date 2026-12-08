import { Router, type Request, type Response } from 'express';
import { timingSafeEqual } from 'crypto';
import { z } from 'zod';
import { getPrisma } from '../db.ts';
import { requireAuth, requireRole, type AuthedRequest } from '../auth.ts';
import { writeAuditLog } from '../audit.ts';
import { getISTParts } from '../../shared/date.ts';
import {
  ALLOWED_WHATSAPP_TEMPLATES,
  WhatsAppConfigError,
  getRollingCycleDueReminders,
  getWhatsAppEnvStatus,
  getWhatsAppSchedulerStatus,
  processWhatsAppWebhook,
  runScheduledWhatsAppTasks,
  sendBillReminders,
  sendMonthlyPdfBillToCustomer,
  sendOutageAlert,
  sendRenewalReminders,
  sendWhatsAppTemplate,
  sendWhatsAppText,
  testWhatsAppConnection,
  verifyMetaWebhookSignature,
} from '../services/whatsappService.ts';

const router = Router();

// Meta Webhook Verification (GET)
router.get('/webhook', (req: Request, res: Response) => {
  const mode = String(req.query['hub.mode'] || '');
  const token = String(req.query['hub.verify_token'] || '');
  const challenge = String(req.query['hub.challenge'] || '');
  const expectedToken = process.env.WHATSAPP_VERIFY_TOKEN?.trim() || '';

  if (mode === 'subscribe' && expectedToken.length > 0 && challenge.length > 0) {
    const a = Buffer.from(token);
    const b = Buffer.from(expectedToken);
    if (a.length === b.length && timingSafeEqual(a, b)) {
      return res.status(200).send(challenge);
    }
  }

  return res.status(403).json({ error: 'Webhook verification failed' });
});

// Meta Webhook Callback (POST) - verifies X-Hub-Signature-256 against raw request bytes
router.post('/webhook', async (req: Request & { rawBody?: Buffer }, res: Response) => {
  try {
    const rawBody = req.rawBody;
    const signature = req.headers['x-hub-signature-256'] as string | undefined;

    if (!rawBody || !signature || !process.env.WHATSAPP_APP_SECRET) {
      return res.status(401).json({ error: 'Missing webhook signature configuration' });
    }

    if (!verifyMetaWebhookSignature(rawBody, signature)) {
      return res.status(401).json({ error: 'Invalid signature' });
    }

    const payload = JSON.parse(rawBody.toString('utf8'));
    const summary = await processWhatsAppWebhook(payload);
    return res.json({ success: true, ...summary });
  } catch (err) {
    console.error('WhatsApp webhook error:', err);
    return res.status(500).json({ error: 'Webhook processing failed' });
  }
});

// Owner: Read WhatsApp connection status & operational toggles (never exposes secrets)
router.get('/config', requireAuth, requireRole('OWNER'), async (req, res) => {
  const prisma = getPrisma();
  const [settings, activeCount, optedInCount] = await Promise.all([
    prisma.businessSettings.findUnique({ where: { id: 1 } }),
    prisma.customer.count({ where: { isDeleted: false, status: 'ACTIVE' } }),
    prisma.customer.count({ where: { isDeleted: false, status: 'ACTIVE', whatsappConsent: true } }),
  ]);
  const env = getWhatsAppEnvStatus();
  const scheduler = getWhatsAppSchedulerStatus();

  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
  const webhookUrl = `${String(proto).split(',')[0]}://${host}/api/whatsapp/webhook`;

  return res.json({
    env,
    scheduler,
    consentStats: {
      activeCustomers: activeCount,
      optedInCustomers: optedInCount,
    },
    webhookUrl,
    settings: {
      whatsappEnabled: settings?.whatsappEnabled ?? false,
      whatsappBusinessNumber: settings?.whatsappBusinessNumber || '',
      whatsappAutoReceipt: settings?.whatsappAutoReceipt ?? true,
      whatsappAutoBillReminder: settings?.whatsappAutoBillReminder ?? false,
      whatsappAutoWelcome: settings?.whatsappAutoWelcome ?? false,
      whatsappAutoComplaintAck: settings?.whatsappAutoComplaintAck ?? true,
      whatsappDefaultLanguage: settings?.whatsappDefaultLanguage ?? 'en',
      whatsappAutoReplyText:
        settings?.whatsappAutoReplyText ??
        'Thank you for contacting CableNet Support. Your message has been received. Our team will assist you shortly.',
    },
  });
});

// Owner: Read-only Meta Graph API check for WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID
router.post('/test-connection', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const result = await testWhatsAppConnection();

  await writeAuditLog({
    userId: req.authUser!.id,
    userRole: 'OWNER',
    actionType: 'WHATSAPP_CONNECTION_TESTED',
    entityType: 'BusinessSettings',
    entityId: '1',
    newData: {
      ok: result.ok,
      errorCode: 'errorCode' in result ? result.errorCode : null,
      displayPhoneNumber: 'meta' in result ? result.meta?.displayPhoneNumber : null,
      verifiedName: 'meta' in result ? result.meta?.verifiedName : null,
    },
    ipAddress: req.ip,
  });

  return res.json(result);
});

// Owner: Update WhatsApp automation toggles
router.put('/config', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const schema = z.object({
    whatsappEnabled: z.boolean(),
    whatsappBusinessNumber: z.union([z.literal(''), z.string().trim().min(8).max(25)]).optional(),
    whatsappAutoReceipt: z.boolean(),
    whatsappAutoBillReminder: z.boolean(),
    whatsappAutoWelcome: z.boolean(),
    whatsappAutoComplaintAck: z.boolean(),
    whatsappDefaultLanguage: z.string().trim().min(2).max(10).default('en'),
    whatsappAutoReplyText: z.string().trim().min(5).max(500),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid WhatsApp settings' });
  }

  const prisma = getPrisma();
  const updated = await prisma.businessSettings.update({
    where: { id: 1 },
    data: parsed.data,
  });

  await writeAuditLog({
    userId: req.authUser!.id,
    userRole: 'OWNER',
    actionType: 'WHATSAPP_CONFIG_UPDATED',
    entityType: 'BusinessSettings',
    entityId: '1',
    newData: parsed.data,
    ipAddress: req.ip,
  });

  return res.json({ settings: updated });
});

// Authenticated Owner or Worker: Send approved WhatsApp template
router.post('/send', requireAuth, async (req: AuthedRequest, res) => {
  const schema = z.object({
    phone: z.string().trim().min(1, 'Phone number is required'),
    templateName: z.string().trim().min(1, 'Template name is required'),
    language: z.string().trim().optional().default('en'),
    parameters: z.array(z.string()).optional().default([]),
    customerId: z.number().int().positive().optional().nullable(),
    dedupeKey: z.string().trim().optional().nullable(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid send payload' });
  }

  const { phone, templateName, language, parameters, customerId, dedupeKey } = parsed.data;
  if (!ALLOWED_WHATSAPP_TEMPLATES.includes(templateName as (typeof ALLOWED_WHATSAPP_TEMPLATES)[number])) {
    return res.status(400).json({ error: 'Template is not allowed' });
  }

  // Workers may only send receipts or individual reminders, not bulk/service alerts
  if (req.authUser!.role === 'WORKER' && !['payment_receipt', 'payment_reminder', 'monthly_bill'].includes(templateName)) {
    return res.status(403).json({ error: 'Workers can only send payment receipts or bill reminders' });
  }

  try {
    const result =
      templateName === 'monthly_bill' && customerId
        ? await sendMonthlyPdfBillToCustomer({
            customerId,
            accountingMonth: getISTParts().yearMonth,
            language,
            dedupeKey: dedupeKey ?? null,
            sentById: req.authUser!.id,
          })
        : await sendWhatsAppTemplate({
            to: phone,
            templateName,
            language,
            parameters,
            customerId: customerId ?? null,
            dedupeKey: dedupeKey ?? null,
            sentById: req.authUser!.id,
          });

    return res.json({
      success: !result.skipped,
      skipped: result.skipped,
      reason: result.reason,
      messageId: result.messageId || null,
      status: result.skipped ? 'skipped' : 'accepted_by_meta',
      record: result.record,
    });
  } catch (err) {
    const status = err instanceof WhatsAppConfigError ? 400 : 500;
    return res.status(status).json({
      error: err instanceof Error ? err.message : 'Unable to send WhatsApp message',
    });
  }
});

// Owner: Send monthly PDF bills or payment reminders (bulk or single customerId test)
router.post('/bill-reminders', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const schema = z.object({
    accountingMonth: z.string().regex(/^\d{4}-\d{2}$/).optional(),
    templateName: z.enum(['monthly_bill', 'payment_reminder']).default('monthly_bill'),
    customerId: z.number().int().positive().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid input' });
  }

  const month = parsed.data.accountingMonth || getISTParts().yearMonth;
  const summary = await sendBillReminders({
    accountingMonth: month,
    templateName: parsed.data.templateName,
    customerId: parsed.data.customerId,
    sentById: req.authUser!.id,
    onlyPositiveBalance: parsed.data.customerId ? false : parsed.data.templateName === 'payment_reminder',
  });

  return res.json({ accountingMonth: month, ...summary });
});

// Owner / Worker: Rolling 30-day cycle lists (Due today & Due in 3 days) with WhatsApp Click-to-Chat URLs
router.get('/rolling-due-reminders', requireAuth, async (_req, res) => {
  const data = await getRollingCycleDueReminders(new Date());
  return res.json(data);
});

// Owner: Evaluate scheduled monthly tasks immediately
router.post('/scheduler/run', requireAuth, requireRole('OWNER'), async (_req, res) => {
  const result = await runScheduledWhatsAppTasks(new Date());
  return res.json({ result, scheduler: getWhatsAppSchedulerStatus() });
});

// Owner: Send internet renewal reminders
router.post('/renewal-reminders', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const daysAhead = Math.min(30, Math.max(1, Number(req.body?.daysAhead || 7)));
  const summary = await sendRenewalReminders({ daysAhead, sentById: req.authUser!.id });
  return res.json(summary);
});

// Owner: Send service outage alert to matching area + service subscribers
router.post('/outage-alert', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const schema = z.object({
    service: z.enum(['CABLE', 'INTERNET', 'BOTH']),
    area: z.string().trim().min(1),
    expectedUpdate: z.string().trim().min(3, 'Expected update or resolution time is required'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid outage alert payload' });
  }

  const summary = await sendOutageAlert({
    service: parsed.data.service,
    area: parsed.data.area,
    expectedUpdate: parsed.data.expectedUpdate,
    sentById: req.authUser!.id,
  });

  return res.json(summary);
});

// Owner: Message delivery & inbox logs
router.get('/messages', requireAuth, requireRole('OWNER'), async (req, res) => {
  const prisma = getPrisma();
  const status = String(req.query.status || 'ALL');
  const direction = String(req.query.direction || 'ALL');
  const search = String(req.query.search || '').trim();

  const where: Record<string, unknown> = {};
  if (status !== 'ALL') where.status = status;
  if (direction !== 'ALL') where.direction = direction;
  if (search) {
    where.OR = [
      { phone: { contains: search } },
      { bodyPreview: { contains: search } },
      { templateName: { contains: search } },
    ];
  }

  const [messages, counts] = await Promise.all([
    prisma.whatsAppMessage.findMany({
      where,
      include: { customer: { select: { id: true, customerCode: true, name: true, area: true } } },
      orderBy: { createdAt: 'desc' },
      take: 150,
    }),
    prisma.whatsAppMessage.groupBy({
      by: ['status'],
      _count: { id: true },
    }),
  ]);

  return res.json({ messages, counts });
});

// Customer support tickets (Owner & Worker can view/create; Owner replies via WhatsApp)
router.get('/tickets', requireAuth, async (req, res) => {
  const prisma = getPrisma();
  const status = String(req.query.status || 'ALL');
  const where: Record<string, unknown> = {};
  if (status !== 'ALL') where.status = status;

  const tickets = await prisma.supportTicket.findMany({
    where,
    include: { customer: { select: { id: true, customerCode: true, name: true, area: true, mobile: true } } },
    orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
    take: 100,
  });

  return res.json({ tickets });
});

router.post('/tickets', requireAuth, async (req: AuthedRequest, res) => {
  const schema = z.object({
    customerId: z.number().int().positive().optional().nullable(),
    phone: z.string().trim().min(5),
    customerName: z.string().trim().min(2),
    subject: z.string().trim().min(3),
    description: z.string().trim().min(3),
    category: z.enum(['NO_SIGNAL', 'BILLING', 'SLOW_INTERNET', 'BOX_ISSUE', 'GENERAL']).default('GENERAL'),
    priority: z.enum(['NORMAL', 'HIGH']).default('NORMAL'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid complaint ticket' });
  }

  const prisma = getPrisma();
  const count = await prisma.supportTicket.count();
  const ticketNumber = `CN-TKT-${String(count + 1).padStart(4, '0')}`;

  const ticket = await prisma.supportTicket.create({
    data: {
      ticketNumber,
      customerId: parsed.data.customerId ?? null,
      phone: parsed.data.phone,
      customerName: parsed.data.customerName,
      subject: parsed.data.subject,
      description: parsed.data.description,
      category: parsed.data.category,
      priority: parsed.data.priority,
      status: 'OPEN',
      source: 'MANUAL',
    },
  });

  return res.status(201).json({ ticket });
});

router.post('/tickets/:id/reply', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const schema = z.object({
    message: z.string().trim().min(2, 'Reply message is required'),
    markStatus: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reply' });
  }

  const prisma = getPrisma();
  const ticket = await prisma.supportTicket.findUnique({ where: { id } });
  if (!ticket) return res.status(404).json({ error: 'Support ticket not found' });

  try {
    const sent = await sendWhatsAppText({
      to: ticket.phone,
      message: `${parsed.data.message} (${ticket.ticketNumber})`,
      customerId: ticket.customerId,
      sentById: req.authUser!.id,
    });

    const nextStatus = parsed.data.markStatus || ticket.status;
    const updated = await prisma.supportTicket.update({
      where: { id },
      data: {
        status: nextStatus,
        resolutionNote: parsed.data.message,
        resolvedById: nextStatus === 'RESOLVED' || nextStatus === 'CLOSED' ? req.authUser!.id : ticket.resolvedById,
        resolvedAt: nextStatus === 'RESOLVED' || nextStatus === 'CLOSED' ? new Date() : ticket.resolvedAt,
      },
    });

    return res.json({ ticket: updated, messageId: sent.messageId });
  } catch (err) {
    const status = err instanceof WhatsAppConfigError ? 400 : 500;
    return res.status(status).json({ error: err instanceof Error ? err.message : 'Unable to send WhatsApp reply' });
  }
});

router.patch('/tickets/:id', requireAuth, async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const schema = z.object({
    status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']),
    resolutionNote: z.string().trim().optional().nullable(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid status update' });
  }

  const prisma = getPrisma();
  const updated = await prisma.supportTicket.update({
    where: { id },
    data: {
      status: parsed.data.status,
      resolutionNote: parsed.data.resolutionNote ?? undefined,
      resolvedById: parsed.data.status === 'RESOLVED' || parsed.data.status === 'CLOSED' ? req.authUser!.id : undefined,
      resolvedAt: parsed.data.status === 'RESOLVED' || parsed.data.status === 'CLOSED' ? new Date() : undefined,
    },
  });

  return res.json({ ticket: updated });
});

export default router;
