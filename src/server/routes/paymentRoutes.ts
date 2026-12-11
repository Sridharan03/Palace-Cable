import { Router } from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { ciContains, getPrisma } from '../db.ts';
import { requireAuth, requireRole, type AuthedRequest } from '../auth.ts';
import { createNotification, writeAuditLog } from '../audit.ts';
import {
  formatDateTimeIST,
  getISTParts,
  istDateRangeToUTC,
  rupeesToPaise,
} from '../../shared/date.ts';
import {
  approvePendingPaymentTx,
  cancelOrRejectPendingPaymentTx,
  executeOrApproveReversalTx,
  flagOrCorrectOrVoidPaymentTx,
  getCustomerCurrentBalance,
  recordPaymentTx,
  rejectPaymentReversalTx,
  requestPaymentReversalTx,
} from '../services/ledgerService.ts';
import { syncPaymentImmediatelyWithFallback } from '../services/googleSheetsService.ts';

const router = Router();

const createPaymentSchema = z.object({
  customerId: z.number().int().positive(),
  serviceType: z.enum(['CABLE', 'INTERNET', 'BOTH']).optional(),
  amountRupees: z.number().positive('Amount must be greater than ₹0'),
  method: z.enum(['CASH', 'UPI']),
  upiReference: z.string().trim().optional().nullable(),
  paymentDate: z.string().optional(),
  remarks: z.string().trim().optional().nullable(),
  idempotencyKey: z.string().min(8),
  requiresApproval: z.boolean().optional(),
});

async function getWorkerDayTotals(workerId: number, dateStr: string) {
  const prisma = getPrisma();
  const { start, end } = istDateRangeToUTC(dateStr);
  const dayPayments = await prisma.payment.findMany({
    where: {
      collectedById: workerId,
      paymentDate: { gte: start, lte: end },
      status: { in: ['CONFIRMED', 'FLAGGED', 'PENDING_APPROVAL'] },
    },
    select: {
      id: true,
      amountPaise: true,
      method: true,
      status: true,
      customer: {
        select: {
          cableEnabled: true,
          internetEnabled: true,
          cableChargePaise: true,
          internetChargePaise: true,
        },
      },
    },
  });

  const confirmed = dayPayments.filter((p) => p.status === 'CONFIRMED' || p.status === 'FLAGGED');
  const pending = dayPayments.filter((p) => p.status === 'PENDING_APPROVAL');

  const cashTotalPaise = confirmed.filter((p) => p.method === 'CASH').reduce((s, p) => s + p.amountPaise, 0);
  const upiTotalPaise = confirmed.filter((p) => p.method === 'UPI').reduce((s, p) => s + p.amountPaise, 0);
  const pendingCashPaise = pending.filter((p) => p.method === 'CASH').reduce((s, p) => s + p.amountPaise, 0);
  const pendingUpiPaise = pending.filter((p) => p.method === 'UPI').reduce((s, p) => s + p.amountPaise, 0);

  let cableTotalPaise = 0;
  let internetTotalPaise = 0;
  for (const p of dayPayments) {
    const c = p.customer;
    if (c.cableEnabled && !c.internetEnabled) cableTotalPaise += p.amountPaise;
    else if (!c.cableEnabled && c.internetEnabled) internetTotalPaise += p.amountPaise;
    else if (c.cableEnabled && c.internetEnabled) {
      const tot = (c.cableChargePaise || 0) + (c.internetChargePaise || 0);
      const cablePart = tot > 0 ? Math.round((p.amountPaise * (c.cableChargePaise || 0)) / tot) : Math.round(p.amountPaise / 2);
      cableTotalPaise += cablePart;
      internetTotalPaise += p.amountPaise - cablePart;
    }
  }

  return {
    cashTotalPaise,
    upiTotalPaise,
    transactionCount: confirmed.length,
    pendingApprovalCount: pending.length,
    pendingAmountPaise: pendingCashPaise + pendingUpiPaise,
    totalEnteredPaise: cashTotalPaise + upiTotalPaise + pendingCashPaise + pendingUpiPaise,
    totalEnteredCount: dayPayments.length,
    cableTotalPaise,
    internetTotalPaise,
  };
}

router.get('/sessions/today', requireAuth, async (req: AuthedRequest, res) => {
  const prisma = getPrisma();
  const dateStr = String(req.query.date || getISTParts().isoDate);

  if (req.authUser!.role === 'WORKER') {
    const stats = await getWorkerDayTotals(req.authUser!.id, dateStr);
    let session = await prisma.collectionSession.findUnique({
      where: { workerId_sessionDate: { workerId: req.authUser!.id, sessionDate: dateStr } },
      include: {
        worker: { select: { id: true, fullName: true, username: true, phone: true } },
        verifiedBy: { select: { id: true, fullName: true } },
      },
    });
    if (!session && stats.totalEnteredCount > 0) {
      session = await prisma.collectionSession.create({
        data: {
          workerId: req.authUser!.id,
          sessionDate: dateStr,
          cashTotalPaise: stats.cashTotalPaise,
          upiTotalPaise: stats.upiTotalPaise,
          transactionCount: stats.transactionCount,
          status: 'OPEN',
        },
        include: {
          worker: { select: { id: true, fullName: true, username: true, phone: true } },
          verifiedBy: { select: { id: true, fullName: true } },
        },
      });
    }
    return res.json({
      sessions: session ? [{ ...session, ...stats }] : [],
      todaySummary: stats,
      date: dateStr,
    });
  }

  const rawSessions = await prisma.collectionSession.findMany({
    where: { sessionDate: dateStr },
    include: {
      worker: { select: { id: true, fullName: true, username: true, phone: true } },
      verifiedBy: { select: { id: true, fullName: true } },
    },
    orderBy: { createdAt: 'desc' },
  });
  const sessions = await Promise.all(
    rawSessions.map(async (s) => {
      const stats = await getWorkerDayTotals(s.workerId, s.sessionDate);
      return { ...s, ...stats };
    })
  );
  return res.json({ sessions, date: dateStr });
});

router.post('/sessions/submit-today', requireAuth, async (req: AuthedRequest, res) => {
  const prisma = getPrisma();
  const dateStr = String(req.body?.date || getISTParts().isoDate);
  const workerId = req.authUser!.id;
  const stats = await getWorkerDayTotals(workerId, dateStr);

  if (stats.totalEnteredCount === 0) {
    return res.status(400).json({ error: 'No collection entries recorded for today yet.' });
  }

  const existing = await prisma.collectionSession.findUnique({
    where: { workerId_sessionDate: { workerId, sessionDate: dateStr } },
  });

  const updated = await prisma.collectionSession.upsert({
    where: { workerId_sessionDate: { workerId, sessionDate: dateStr } },
    update: {
      cashTotalPaise: stats.cashTotalPaise,
      upiTotalPaise: stats.upiTotalPaise,
      transactionCount: stats.transactionCount,
      status: 'SUBMITTED',
      submittedAt: new Date(),
      verifiedById: null,
      verifiedAt: null,
      notes: req.body?.notes ? String(req.body.notes).trim() : existing?.notes || null,
    },
    create: {
      workerId,
      sessionDate: dateStr,
      cashTotalPaise: stats.cashTotalPaise,
      upiTotalPaise: stats.upiTotalPaise,
      transactionCount: stats.transactionCount,
      status: 'SUBMITTED',
      submittedAt: new Date(),
      notes: req.body?.notes ? String(req.body.notes).trim() : null,
    },
    include: {
      worker: { select: { id: true, fullName: true, username: true, phone: true } },
      verifiedBy: { select: { id: true, fullName: true } },
    },
  });

  await writeAuditLog({
    userId: workerId,
    userRole: req.authUser!.role,
    actionType: 'SESSION_SUBMITTED',
    entityType: 'CollectionSession',
    entityId: updated.id,
    newData: {
      sessionDate: dateStr,
      totalEnteredPaise: stats.totalEnteredPaise,
      cashTotalPaise: stats.cashTotalPaise,
      upiTotalPaise: stats.upiTotalPaise,
      pendingApprovalCount: stats.pendingApprovalCount,
    },
    ipAddress: req.ip,
  });

  await createNotification({
    targetRole: 'OWNER',
    title: 'Daily Collection Submitted for Acceptance',
    message: `${req.authUser!.fullName} submitted today's collection (${dateStr}): ₹${(stats.totalEnteredPaise / 100).toFixed(0)} (${stats.totalEnteredCount} entries).`,
    category: 'PAYMENT',
    linkPath: '/owner/workers',
  });

  return res.json({ session: { ...updated, ...stats } });
});

router.post('/sessions/:id/submit', requireAuth, async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const prisma = getPrisma();
  const session = await prisma.collectionSession.findUnique({ where: { id } });
  if (!session) return res.status(404).json({ error: 'Collection session not found' });
  if (req.authUser!.role === 'WORKER' && session.workerId !== req.authUser!.id) {
    return res.status(403).json({ error: 'Cannot submit another worker session' });
  }

  const stats = await getWorkerDayTotals(session.workerId, session.sessionDate);
  const updated = await prisma.collectionSession.update({
    where: { id },
    data: {
      cashTotalPaise: stats.cashTotalPaise,
      upiTotalPaise: stats.upiTotalPaise,
      transactionCount: stats.transactionCount,
      status: 'SUBMITTED',
      submittedAt: new Date(),
      verifiedById: null,
      verifiedAt: null,
      notes: req.body?.notes ? String(req.body.notes).trim() : session.notes,
    },
  });

  await writeAuditLog({
    userId: req.authUser!.id,
    userRole: req.authUser!.role,
    actionType: 'SESSION_SUBMITTED',
    entityType: 'CollectionSession',
    entityId: updated.id,
    newData: { sessionDate: session.sessionDate, totalEnteredPaise: stats.totalEnteredPaise },
    ipAddress: req.ip,
  });

  await createNotification({
    targetRole: 'OWNER',
    title: 'Daily Collection Submitted for Acceptance',
    message: `${req.authUser!.fullName} submitted daily collection for ${session.sessionDate}: ₹${(stats.totalEnteredPaise / 100).toFixed(0)}`,
    category: 'PAYMENT',
    linkPath: '/owner/workers',
  });

  return res.json({ session: { ...updated, ...stats } });
});

// Delete a miss-sent daily collection handover submission (Worker own or Owner) when not yet verified
router.delete('/sessions/:id/submission', requireAuth, async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Invalid session ID' });
  }

  const prisma = getPrisma();
  const existing = await prisma.collectionSession.findUnique({
    where: { id },
    include: { worker: { select: { id: true, fullName: true } } },
  });
  if (!existing) {
    return res.status(404).json({ error: 'Collection session not found' });
  }
  if (req.authUser!.role === 'WORKER' && existing.workerId !== req.authUser!.id) {
    return res.status(403).json({ error: 'Cannot delete another worker collection submission' });
  }
  if (existing.status === 'VERIFIED') {
    return res.status(400).json({ error: 'Verified collection sessions cannot be deleted.' });
  }

  const stats = await getWorkerDayTotals(existing.workerId, existing.sessionDate);
  const shouldDeleteRow = stats.totalEnteredCount === 0;

  const result = await prisma.$transaction(async (tx) => {
    let updatedSession = null;
    if (shouldDeleteRow) {
      await tx.collectionSession.delete({ where: { id: existing.id } });
    } else {
      updatedSession = await tx.collectionSession.update({
        where: { id: existing.id },
        data: {
          status: 'OPEN',
          submittedAt: null,
          verifiedById: null,
          verifiedAt: null,
          notes: null,
          cashTotalPaise: stats.cashTotalPaise,
          upiTotalPaise: stats.upiTotalPaise,
          transactionCount: stats.transactionCount,
        },
        include: {
          worker: { select: { id: true, fullName: true, username: true, phone: true } },
          verifiedBy: { select: { id: true, fullName: true } },
        },
      });
    }

    const ownerNotifs = await tx.notification.findMany({
      where: {
        targetRole: 'OWNER',
        title: 'Daily Collection Submitted for Acceptance',
      },
      select: { id: true, message: true },
    });
    const matchingNotifIds = ownerNotifs
      .filter((n) => n.message.includes(existing.sessionDate) && n.message.includes(existing.worker.fullName))
      .map((n) => n.id);
    if (matchingNotifIds.length > 0) {
      await tx.notification.deleteMany({ where: { id: { in: matchingNotifIds } } });
    }

    await writeAuditLog(
      {
        userId: req.authUser!.id,
        userRole: req.authUser!.role,
        actionType: 'SESSION_SUBMISSION_DELETED',
        entityType: 'CollectionSession',
        entityId: existing.id,
        previousData: {
          workerId: existing.workerId,
          sessionDate: existing.sessionDate,
          status: existing.status,
          submittedAt: existing.submittedAt,
        },
        newData: shouldDeleteRow ? { deleted: true } : { status: 'OPEN', submittedAt: null },
        ipAddress: req.ip,
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );

    return { deletedSession: shouldDeleteRow, session: updatedSession ? { ...updatedSession, ...stats } : null };
  });

  return res.json({ ok: true, ...result });
});

router.get('/', requireAuth, async (req: AuthedRequest, res) => {
  const prisma = getPrisma();
  const search = String(req.query.search || '').trim();
  const method = String(req.query.method || 'ALL');
  const status = String(req.query.status || 'ALL');
  const serviceRaw = String(req.query.service || 'ALL').toUpperCase();
  const service = serviceRaw === 'CABLE' || serviceRaw === 'INTERNET' ? serviceRaw : 'ALL';
  const date = String(req.query.date || '');
  const month = String(req.query.month || '');
  const workerId = req.query.workerId ? Number(req.query.workerId) : undefined;
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(200, Math.max(10, Number(req.query.pageSize || 30)));

  const baseWhere: Record<string, unknown> = {};
  if (req.authUser!.role === 'WORKER') {
    baseWhere.collectedById = req.authUser!.id;
  } else if (workerId) {
    baseWhere.collectedById = workerId;
  }
  if (service === 'CABLE') {
    baseWhere.customer = { cableEnabled: true };
  } else if (service === 'INTERNET') {
    baseWhere.customer = { internetEnabled: true };
  }

  const where: Record<string, unknown> = { ...baseWhere };
  if (method !== 'ALL') where.method = method;
  if (status === 'REVERSAL_REQUESTED') {
    where.reversalStatus = 'REVERSAL_REQUESTED';
    where.status = { in: ['CONFIRMED', 'FLAGGED'] };
  } else if (status !== 'ALL') {
    where.status = status;
  }
  if (month) where.accountingMonth = month;
  if (date) {
    const { start, end } = istDateRangeToUTC(date);
    where.paymentDate = { gte: start, lte: end };
  }

  if (search) {
    const qFilter = ciContains(search);
    where.OR = [
      { receiptNumber: qFilter },
      { transactionId: qFilter },
      { reversalTransactionId: qFilter },
      { upiReference: qFilter },
      { customer: { name: qFilter } },
      { customer: { customerCode: qFilter } },
      { customer: { mobile: qFilter } },
    ];
  }

  // Only CONFIRMED and FLAGGED payments count toward effective totals
  const aggregateWhere: Record<string, unknown> = { ...where };
  if (status === 'ALL') {
    aggregateWhere.status = { in: ['CONFIRMED', 'FLAGGED'] };
  } else if (status !== 'CONFIRMED' && status !== 'FLAGGED' && status !== 'REVERSAL_REQUESTED') {
    aggregateWhere.status = '__NONE__';
  }

  const [total, payments, aggregates, pendingApprovalCount, reversalRequestedCount] = await Promise.all([
    prisma.payment.count({ where }),
    prisma.payment.findMany({
      where,
      include: {
        customer: {
          select: {
            id: true,
            customerCode: true,
            name: true,
            mobile: true,
            area: true,
            cableEnabled: true,
            internetEnabled: true,
            cableChargePaise: true,
            internetChargePaise: true,
            setTopBoxNo: true,
            internetPlanName: true,
            internetUsername: true,
          },
        },
        collectedBy: { select: { id: true, fullName: true, username: true } },
        cancelledBy: { select: { id: true, fullName: true } },
        approvedBy: { select: { id: true, fullName: true } },
        reversedBy: { select: { id: true, fullName: true } },
        reversals: {
          include: {
            initiatedBy: { select: { id: true, fullName: true } },
            reviewedBy: { select: { id: true, fullName: true } },
          },
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: [{ paymentDate: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.payment.findMany({
      where: aggregateWhere,
      select: {
        amountPaise: true,
        method: true,
        customer: {
          select: {
            cableEnabled: true,
            internetEnabled: true,
            cableChargePaise: true,
            internetChargePaise: true,
          },
        },
      },
    }),
    prisma.payment.count({ where: { ...baseWhere, status: 'PENDING_APPROVAL' } }),
    prisma.payment.count({
      where: { ...baseWhere, reversalStatus: 'REVERSAL_REQUESTED', status: { in: ['CONFIRMED', 'FLAGGED'] } },
    }),
  ]);

  let cashTotalPaise = 0;
  let upiTotalPaise = 0;
  let cableCollectedPaise = 0;
  let internetCollectedPaise = 0;

  for (const p of aggregates) {
    if (p.method === 'CASH') cashTotalPaise += p.amountPaise;
    else upiTotalPaise += p.amountPaise;

    const c = p.customer;
    if (c.cableEnabled && !c.internetEnabled) {
      cableCollectedPaise += p.amountPaise;
    } else if (!c.cableEnabled && c.internetEnabled) {
      internetCollectedPaise += p.amountPaise;
    } else if (c.cableEnabled && c.internetEnabled) {
      const tot = (c.cableChargePaise || 0) + (c.internetChargePaise || 0);
      const cablePart = tot > 0 ? Math.round((p.amountPaise * (c.cableChargePaise || 0)) / tot) : Math.round(p.amountPaise / 2);
      cableCollectedPaise += cablePart;
      internetCollectedPaise += p.amountPaise - cablePart;
    }
  }

  return res.json({
    service,
    payments,
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
    summary: {
      cashTotalPaise,
      upiTotalPaise,
      totalCollectedPaise: cashTotalPaise + upiTotalPaise,
      cableCollectedPaise,
      internetCollectedPaise,
      validCount: aggregates.length,
      pendingApprovalCount,
      reversalRequestedCount,
    },
  });
});

router.get('/:id', requireAuth, async (req: AuthedRequest, res) => {
  const prisma = getPrisma();
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid payment ID' });

  const payment = await prisma.payment.findUnique({
    where: { id },
    include: {
      customer: true,
      collectedBy: { select: { id: true, fullName: true, username: true, phone: true } },
      cancelledBy: { select: { id: true, fullName: true } },
      approvedBy: { select: { id: true, fullName: true } },
      reversedBy: { select: { id: true, fullName: true } },
      allocations: { include: { invoice: true } },
      correctionRequests: {
        include: {
          requestedBy: { select: { fullName: true } },
          reviewedBy: { select: { fullName: true } },
        },
        orderBy: { createdAt: 'desc' },
      },
      reversals: {
        include: {
          initiatedBy: { select: { id: true, fullName: true } },
          reviewedBy: { select: { id: true, fullName: true } },
        },
        orderBy: { createdAt: 'desc' },
      },
    },
  });

  if (!payment) return res.status(404).json({ error: 'Payment not found' });
  if (req.authUser!.role === 'WORKER' && payment.collectedById !== req.authUser!.id) {
    return res.status(403).json({ error: 'Access denied' });
  }

  const reversalIds = payment.reversals.map((r) => String(r.id));
  const auditLogs = await prisma.auditLog.findMany({
    where: {
      OR: [
        { entityType: 'Payment', entityId: String(payment.id) },
        ...(reversalIds.length > 0 ? [{ entityType: 'PaymentReversal', entityId: { in: reversalIds } }] : []),
      ],
    },
    include: { user: { select: { id: true, fullName: true } } },
    orderBy: { createdAt: 'desc' },
    take: 30,
  });

  const settings = await prisma.businessSettings.findUnique({ where: { id: 1 } });
  const balance = await getCustomerCurrentBalance(payment.customerId, payment.accountingMonth);

  const qrPayload = JSON.stringify({
    receipt: payment.receiptNumber,
    txn: payment.transactionId,
    customer: payment.customer.customerCode,
    amountINR: payment.amountPaise / 100,
    method: payment.method,
    status: payment.status,
    date: formatDateTimeIST(payment.paymentDate),
  });
  const qrDataUrl = await QRCode.toDataURL(qrPayload, { width: 140, margin: 1 });

  return res.json({
    payment,
    auditLogs,
    business: settings,
    remainingBalancePaise: balance?.remainingDuePaise ?? 0,
    creditBalancePaise: balance?.creditBalancePaise ?? 0,
    qrDataUrl,
  });
});

router.post('/', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = createPaymentSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payment input' });
  }

  try {
    const d = parsed.data;
    let parsedDate = new Date();
    if (d.paymentDate) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(d.paymentDate)) {
        const nowIst = getISTParts();
        const t = `${String(nowIst.hour).padStart(2, '0')}:${String(nowIst.minute).padStart(2, '0')}:${String(nowIst.second).padStart(2, '0')}`;
        parsedDate = new Date(`${d.paymentDate}T${t}+05:30`);
      } else {
        parsedDate = new Date(d.paymentDate);
      }
    }

    const cleanRemarks = d.remarks?.trim() || null;
    const serviceTag =
      d.serviceType && d.serviceType !== 'BOTH'
        ? `[${d.serviceType === 'CABLE' ? 'Cable' : 'Internet'}]`
        : null;
    const finalRemarks =
      serviceTag && cleanRemarks && !cleanRemarks.includes(serviceTag)
        ? `${serviceTag} ${cleanRemarks}`
        : cleanRemarks || (serviceTag ? `${serviceTag} payment` : null);

    const result = await recordPaymentTx({
      customerId: d.customerId,
      collectedById: req.authUser!.id,
      collectedByRole: req.authUser!.role,
      collectedByName: req.authUser!.fullName,
      amountPaise: rupeesToPaise(d.amountRupees),
      method: d.method,
      upiReference: d.upiReference,
      paymentDate: parsedDate,
      remarks: finalRemarks,
      idempotencyKey: d.idempotencyKey,
      requiresApproval: Boolean(d.requiresApproval),
      ipAddress: req.ip,
    });

    const updatedBalance = result.payment
      ? await getCustomerCurrentBalance(result.payment.customerId, result.payment.accountingMonth)
      : null;

    const sheetsSync =
      !result.duplicate && result.payment
        ? await syncPaymentImmediatelyWithFallback(result.payment.id)
        : null;

    return res.status(result.duplicate ? 200 : 201).json({
      ...result,
      updatedBalance: updatedBalance
        ? {
            remainingDuePaise: updatedBalance.remainingDuePaise,
            pendingMonthsCount: updatedBalance.pendingMonthsCount,
            creditBalancePaise: updatedBalance.creditBalancePaise,
            status:
              updatedBalance.remainingDuePaise <= 0
                ? 'PAID'
                : 'PARTIAL',
          }
        : null,
      sheetsSync,
    });
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to record payment' });
  }
});

// Owner approves a pending payment entry -> CONFIRMED + updates balances/allocations
router.post('/:id/approve', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid payment ID' });
  try {
    const result = await approvePendingPaymentTx({
      paymentId: id,
      ownerId: req.authUser!.id,
      ipAddress: req.ip,
    });
    return res.json(result);
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Approval failed' });
  }
});

// Worker (own pending) or Owner (any pending) cancels a pending entry
router.post('/:id/cancel', requireAuth, async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid payment ID' });
  const schema = z.object({
    reason: z.string().trim().min(3, 'Please provide a reason (min 3 characters) to cancel entry'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Reason is required' });
  }
  try {
    const result = await cancelOrRejectPendingPaymentTx({
      paymentId: id,
      action: 'CANCEL',
      reason: parsed.data.reason,
      actorId: req.authUser!.id,
      actorRole: req.authUser!.role,
      ipAddress: req.ip,
    });
    return res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Cancel failed';
    return res.status(msg.includes('only cancel their own') ? 403 : 400).json({ error: msg });
  }
});

// Owner rejects a pending entry
router.post('/:id/reject', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid payment ID' });
  const schema = z.object({
    reason: z.string().trim().min(3, 'Please provide a reason (min 3 characters) to reject entry'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Reason is required' });
  }
  try {
    const result = await cancelOrRejectPendingPaymentTx({
      paymentId: id,
      action: 'REJECT',
      reason: parsed.data.reason,
      actorId: req.authUser!.id,
      actorRole: 'OWNER',
      ipAddress: req.ip,
    });
    return res.json(result);
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Reject failed' });
  }
});

// Permanently delete a miss-sent PENDING_APPROVAL entry (and its Owner/Worker pending notifications)
router.delete('/:id', requireAuth, async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Invalid payment ID' });
  }

  const prisma = getPrisma();
  const payment = await prisma.payment.findUnique({
    where: { id },
    include: {
      customer: { select: { id: true, customerCode: true, name: true } },
    },
  });
  if (!payment) {
    return res.status(404).json({ error: 'Payment entry not found' });
  }
  if (req.authUser!.role === 'WORKER' && payment.collectedById !== req.authUser!.id) {
    return res.status(403).json({ error: 'Workers can only delete their own pending entries.' });
  }
  if (payment.status !== 'PENDING_APPROVAL') {
    return res.status(400).json({
      error: 'Only pending approval entries can be deleted. Approved/confirmed payments require reversal.',
    });
  }

  await prisma.$transaction(async (tx) => {
    await tx.correctionRequest.deleteMany({ where: { paymentId: payment.id } });
    await tx.paymentReversal.deleteMany({ where: { originalPaymentId: payment.id } });
    await tx.paymentAllocation.deleteMany({ where: { paymentId: payment.id } });

    const relatedNotifs = await tx.notification.findMany({
      where: {
        OR: [
          { message: { contains: payment.receiptNumber } },
          { title: { contains: payment.receiptNumber } },
        ],
      },
      select: { id: true },
    });
    const notifIds = relatedNotifs.map((n) => n.id);
    if (notifIds.length > 0) {
      await tx.notification.deleteMany({ where: { id: { in: notifIds } } });
    }

    await tx.payment.delete({ where: { id: payment.id } });

    await writeAuditLog(
      {
        userId: req.authUser!.id,
        userRole: req.authUser!.role,
        actionType: 'PENDING_PAYMENT_DELETED',
        entityType: 'Payment',
        entityId: payment.id,
        previousData: {
          receiptNumber: payment.receiptNumber,
          transactionId: payment.transactionId,
          customerCode: payment.customer.customerCode,
          customerName: payment.customer.name,
          amountPaise: payment.amountPaise,
          method: payment.method,
          status: payment.status,
        },
        newData: { deleted: true },
        ipAddress: req.ip,
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );
  });

  return res.json({
    ok: true,
    deletedId: payment.id,
    receiptNumber: payment.receiptNumber,
  });
});

// Worker (own confirmed) or Owner requests reversal of an approved entry
router.post('/:id/request-reversal', requireAuth, async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid payment ID' });
  const schema = z.object({
    reasonCategory: z
      .enum(['WRONG_CUSTOMER', 'WRONG_AMOUNT', 'DUPLICATE_ENTRY', 'WRONG_METHOD', 'OTHER'])
      .optional(),
    reason: z.string().trim().min(3, 'Please provide a clear reason for reversal'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Reason is required' });
  }
  try {
    const result = await requestPaymentReversalTx({
      paymentId: id,
      reasonCategory: parsed.data.reasonCategory,
      reason: parsed.data.reason,
      actorId: req.authUser!.id,
      actorRole: req.authUser!.role,
      actorName: req.authUser!.fullName,
      ipAddress: req.ip,
    });
    return res.status(201).json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Reversal request failed';
    return res.status(msg.includes('only request reversal') ? 403 : 400).json({ error: msg });
  }
});

// Owner directly reverses a confirmed/flagged entry
router.post('/:id/reverse', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid payment ID' });
  const schema = z.object({
    reasonCategory: z
      .enum(['WRONG_CUSTOMER', 'WRONG_AMOUNT', 'DUPLICATE_ENTRY', 'WRONG_METHOD', 'OTHER'])
      .optional(),
    reason: z.string().trim().min(3, 'A mandatory reason (min 3 characters) is required for reversal'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Reason is required' });
  }
  try {
    const result = await executeOrApproveReversalTx({
      paymentId: id,
      reasonCategory: parsed.data.reasonCategory,
      reason: parsed.data.reason,
      ownerId: req.authUser!.id,
      ipAddress: req.ip,
    });
    return res.json(result);
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Reversal failed' });
  }
});

// Owner approves a worker reversal request
router.post('/reversals/:reversalId/approve', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const reversalId = Number(req.params.reversalId);
  if (!Number.isInteger(reversalId)) return res.status(400).json({ error: 'Invalid reversal ID' });
  const reviewNote = typeof req.body?.reviewNote === 'string' ? req.body.reviewNote.trim() : undefined;
  try {
    const result = await executeOrApproveReversalTx({
      reversalId,
      reviewNote,
      ownerId: req.authUser!.id,
      ipAddress: req.ip,
    });
    return res.json(result);
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to approve reversal' });
  }
});

// Owner rejects a worker reversal request
router.post('/reversals/:reversalId/reject', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const reversalId = Number(req.params.reversalId);
  if (!Number.isInteger(reversalId)) return res.status(400).json({ error: 'Invalid reversal ID' });
  const schema = z.object({
    reviewNote: z.string().trim().min(3, 'A mandatory reason is required to reject a reversal request'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Reason is required' });
  }
  try {
    const result = await rejectPaymentReversalTx({
      reversalId,
      reviewNote: parsed.data.reviewNote,
      ownerId: req.authUser!.id,
      ipAddress: req.ip,
    });
    return res.json(result);
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to reject reversal' });
  }
});

router.post('/:id/action', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const schema = z.object({
    action: z.enum(['FLAG', 'UNFLAG', 'VOID', 'CORRECT']),
    reason: z.string().trim().min(3, 'A clear audit reason is required'),
    newAmountRupees: z.number().positive().optional(),
    newMethod: z.enum(['CASH', 'UPI']).optional(),
    newUpiReference: z.string().optional().nullable(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid action payload' });
  }

  try {
    const d = parsed.data;
    const result = await flagOrCorrectOrVoidPaymentTx({
      paymentId: id,
      action: d.action,
      reason: d.reason,
      newAmountPaise: d.newAmountRupees ? rupeesToPaise(d.newAmountRupees) : undefined,
      newMethod: d.newMethod,
      newUpiReference: d.newUpiReference,
      actorId: req.authUser!.id,
      actorRole: 'OWNER',
      ipAddress: req.ip,
    });
    return res.json(result);
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Action failed' });
  }
});

router.post('/:id/correction-request', requireAuth, async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const schema = z.object({
    requestedAmountRupees: z.number().positive().optional(),
    requestedMethod: z.enum(['CASH', 'UPI']).optional(),
    reason: z.string().trim().min(5, 'Please explain why a correction is needed'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid request' });
  }

  const prisma = getPrisma();
  const payment = await prisma.payment.findUnique({ where: { id }, include: { customer: true } });
  if (!payment) return res.status(404).json({ error: 'Payment not found' });
  if (req.authUser!.role === 'WORKER' && payment.collectedById !== req.authUser!.id) {
    return res.status(403).json({ error: 'Cannot request correction for another worker payment' });
  }

  const reqRecord = await prisma.correctionRequest.create({
    data: {
      paymentId: payment.id,
      requestedById: req.authUser!.id,
      requestedAmountPaise: parsed.data.requestedAmountRupees ? rupeesToPaise(parsed.data.requestedAmountRupees) : null,
      requestedMethod: parsed.data.requestedMethod || null,
      reason: parsed.data.reason,
      status: 'PENDING',
    },
  });

  await writeAuditLog({
    userId: req.authUser!.id,
    userRole: req.authUser!.role,
    actionType: 'CORRECTION_REQUESTED',
    entityType: 'CorrectionRequest',
    entityId: reqRecord.id,
    newData: { paymentId: payment.id, receiptNumber: payment.receiptNumber, reason: parsed.data.reason },
    ipAddress: req.ip,
  });

  await createNotification({
    targetRole: 'OWNER',
    title: `Payment Correction Requested`,
    message: `${req.authUser!.fullName} requested correction on ${payment.receiptNumber} (${payment.customer.name}): ${parsed.data.reason}`,
    category: 'CORRECTION',
    linkPath: '/owner/workers',
  });

  return res.status(201).json({ correctionRequest: reqRecord });
});

export default router;
