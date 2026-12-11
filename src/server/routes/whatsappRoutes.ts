import { Router } from 'express';
import { z } from 'zod';
import { ciContains, getPrisma } from '../db.ts';
import { requireAuth, type AuthedRequest } from '../auth.ts';
import { ACTIVE_PENDING_BASELINE_MONTH, formatDateDDMMYYYY, getISTParts } from '../../shared/date.ts';
import {
  buildWhatsAppClickToChatUrl,
  buildWhatsAppTemplateMessage,
  formatIndianWhatsAppNumber,
} from '../../shared/whatsapp.ts';
import { buildPendingMonthsList } from '../services/ledgerService.ts';
import { getRollingCycleDueReminders } from '../services/whatsappService.ts';

const router = Router();

// Owner / Worker: Rolling 30-day cycle lists (Due today & Due in 3 days) with WhatsApp Click-to-Chat links
router.get('/rolling-due-reminders', requireAuth, async (req, res) => {
  const raw = String(req.query.service || 'ALL').toUpperCase();
  const service = raw === 'CABLE' || raw === 'INTERNET' ? raw : 'ALL';
  const data = await getRollingCycleDueReminders(new Date(), service);
  return res.json(data);
});

// Owner / Worker: Customer directory & Pending Customers messaging list for WhatsApp Click-to-Chat
router.get('/click-to-chat-customers', requireAuth, async (req, res) => {
  const prisma = getPrisma();
  const area = String(req.query.area || 'ALL');
  const service = String(req.query.service || 'ALL').toUpperCase();
  const search = String(req.query.search || '').trim();
  const dueOnly = String(req.query.dueOnly || 'false') === 'true';
  const minPendingMonths = Math.max(0, Number(req.query.minPendingMonths || 0) || 0);
  const currMonth = getISTParts().yearMonth;

  const where: Record<string, unknown> = { isDeleted: false };
  if (!dueOnly) {
    where.status = 'ACTIVE';
  }
  if (area !== 'ALL') where.area = area;
  if (service === 'CABLE') where.cableEnabled = true;
  else if (service === 'INTERNET') where.internetEnabled = true;
  else if (service === 'BOTH') {
    where.cableEnabled = true;
    where.internetEnabled = true;
  }
  if (search) {
    const qFilter = ciContains(search);
    where.OR = [
      { name: qFilter },
      { customerCode: qFilter },
      { mobile: qFilter },
      { area: qFilter },
    ];
  }

  const [settings, customers] = await Promise.all([
    prisma.businessSettings.findUnique({ where: { id: 1 } }),
    prisma.customer.findMany({
      where,
      orderBy: [{ area: 'asc' }, { name: 'asc' }],
      include: {
        invoices: {
          where: {
            accountingMonth:
              currMonth >= ACTIVE_PENDING_BASELINE_MONTH
                ? { gte: ACTIVE_PENDING_BASELINE_MONTH, lte: currMonth }
                : { lte: currMonth },
            status: { notIn: ['DEACTIVATED', 'CANCELLED'] },
            isDeactivatedInHistory: false,
          },
          orderBy: [{ accountingMonth: 'asc' }, { id: 'asc' }],
        },
        payments: {
          where: { status: { in: ['CONFIRMED', 'FLAGGED'] } },
          orderBy: { paymentDate: 'desc' },
          take: 1,
          select: {
            receiptNumber: true,
            amountPaise: true,
            method: true,
            paymentDate: true,
          },
        },
      },
      take: 1000,
    }),
  ]);

  const businessName = settings?.businessName || 'CableNet Manager';

  const allRows = customers.map((c) => {
    const custInvs = c.invoices || [];
    const currInv = custInvs.find((i) => i.accountingMonth === currMonth && i.serviceScope === 'COMBINED') ||
      custInvs.find((i) => i.accountingMonth === currMonth);
    const unpaidInvs = custInvs.filter((i) => i.remainingDuePaise > 0);
    const lastPay = c.payments[0];

    const monthlyBillPaise =
      (c.cableEnabled ? c.cableChargePaise : 0) + (c.internetEnabled ? c.internetChargePaise : 0);

    const remainingDuePaise =
      custInvs.length > 0
        ? unpaidInvs.reduce((s, u) => s + u.remainingDuePaise, 0)
        : c.status === 'ACTIVE'
        ? Math.max(0, c.openingBalancePaise + monthlyBillPaise)
        : Math.max(0, c.openingBalancePaise);

    const pendingMonthsList = buildPendingMonthsList(unpaidInvs, {
      monthlyBillPaise,
      fallbackMonth: custInvs.length === 0 ? currMonth : undefined,
      totalRemainingDuePaise: custInvs.length === 0 ? remainingDuePaise : undefined,
    });
    const pendingMonthsCount = remainingDuePaise > 0 ? Math.max(1, pendingMonthsList.length) : 0;
    const pendingMonthsLabels = pendingMonthsList.map((pm) => pm.monthLabel);

    const serviceLabel =
      c.cableEnabled && c.internetEnabled
        ? 'Cable TV & Internet'
        : c.internetEnabled
        ? 'Internet Broadband'
        : 'Cable TV';

    const refInv = unpaidInvs[0] || currInv;
    const dueDateText = c.nextPaymentDueDate
      ? formatDateDDMMYYYY(c.nextPaymentDueDate)
      : refInv?.dueDate
      ? formatDateDDMMYYYY(refInv.dueDate)
      : null;

    const formattedPhone = formatIndianWhatsAppNumber(c.mobile);
    const reminderMessage = buildWhatsAppTemplateMessage(
      'MONTHLY_REMINDER',
      {
        id: c.id,
        customerCode: c.customerCode,
        name: c.name,
        mobile: c.mobile,
        area: c.area,
        remainingDuePaise,
        monthlyBillPaise,
        pendingMonthsCount,
        pendingMonthsLabels,
        dueDateText,
        serviceLabel,
      },
      businessName
    );
    const clickToChatUrl = buildWhatsAppClickToChatUrl(c.mobile, reminderMessage);

    return {
      id: c.id,
      customerCode: c.customerCode,
      name: c.name,
      mobile: c.mobile,
      formattedPhone,
      area: c.area,
      status: c.status,
      cableEnabled: c.cableEnabled,
      internetEnabled: c.internetEnabled,
      serviceLabel,
      monthlyBillPaise,
      remainingDuePaise,
      pendingMonthsCount,
      pendingMonthsList,
      pendingMonthsLabels,
      dueDateText,
      lastPaymentAmountPaise: lastPay?.amountPaise ?? null,
      lastPaymentMethod: lastPay?.method ?? null,
      lastPaymentDateText: lastPay ? formatDateDDMMYYYY(lastPay.paymentDate) : null,
      receiptNumber: lastPay?.receiptNumber ?? null,
      reminderMessage,
      clickToChatUrl,
    };
  });

  const pendingAll = allRows.filter((r) => r.remainingDuePaise > 0);
  const summary = {
    totalCustomers: allRows.length,
    pendingCustomersCount: pendingAll.length,
    multiMonthPendingCount: pendingAll.filter((r) => r.pendingMonthsCount >= 2).length,
    validPhonePendingCount: pendingAll.filter((r) => Boolean(r.formattedPhone)).length,
    totalPendingAmountPaise: pendingAll.reduce((s, r) => s + r.remainingDuePaise, 0),
  };

  let rows = allRows.filter((row) => (!dueOnly ? true : row.remainingDuePaise > 0));
  if (minPendingMonths > 0) {
    rows = rows.filter((row) => row.pendingMonthsCount >= minPendingMonths);
  }
  if (dueOnly) {
    rows.sort(
      (a, b) =>
        b.pendingMonthsCount - a.pendingMonthsCount ||
        b.remainingDuePaise - a.remainingDuePaise ||
        a.name.localeCompare(b.name)
    );
  }

  return res.json({
    businessName,
    summary,
    customers: rows,
  });
});

// Customer support tickets (Owner & Worker can view, create, update, and reply manually via Click-to-Chat)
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
