import { Router } from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { getPrisma } from '../db.ts';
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
import { triggerPaymentReceiptWhatsApp } from '../services/whatsappService.ts';

const router = Router();

const createPaymentSchema = z.object({
  customerId: z.number().int().positive(),
  amountRupees: z.number().positive('Amount must be greater than ₹0'),
  method: z.enum(['CASH', 'UPI']),
  upiReference: z.string().trim().optional().nullable(),
  paymentDate: z.string().optional(),
  remarks: z.string().trim().optional().nullable(),
  idempotencyKey: z.string().min(8),
  requiresApproval: z.boolean().optional(),
});

router.get('/sessions/today', requireAuth, async (req: AuthedRequest, res) => {
  const prisma = getPrisma();
  const dateStr = String(req.query.date || getISTParts().isoDate);
  const where: Record<string, unknown> = { sessionDate: dateStr };
  if (req.authUser!.role === 'WORKER') {
    where.workerId = req.authUser!.id;
  }

  const sessions = await prisma.collectionSession.findMany({
    where,
    include: {
      worker: { select: { id: true, fullName: true, username: true, phone: true } },
      verifiedBy: { select: { id: true, fullName: true } },
    },
    orderBy: { createdAt: 'desc' },
  });
  return res.json({ sessions, date: dateStr });
});

router.post('/sessions/:id/submit', requireAuth, async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const prisma = getPrisma();
  const session = await prisma.collectionSession.findUnique({ where: { id } });
  if (!session) return res.status(404).json({ error: 'Collection session not found' });
  if (req.authUser!.role === 'WORKER' && session.workerId !== req.authUser!.id) {
    return res.status(403).json({ error: 'Cannot submit another worker session' });
  }

  const updated = await prisma.collectionSession.update({
    where: { id },
    data: { status: 'SUBMITTED', submittedAt: new Date(), notes: req.body?.notes || session.notes },
  });

  await createNotification({
    targetRole: 'OWNER',
    title: 'Worker Collection Submitted',
    message: `${req.authUser!.fullName} submitted daily collection for ${session.sessionDate}: ₹${((session.cashTotalPaise + session.upiTotalPaise) / 100).toFixed(0)}`,
    category: 'PAYMENT',
    linkPath: '/owner/workers',
  });

  return res.json({ session: updated });
});

router.get('/', requireAuth, async (req: AuthedRequest, res) => {
  const prisma = getPrisma();
  const search = String(req.query.search || '').trim();
  const method = String(req.query.method || 'ALL');
  const status = String(req.query.status || 'ALL');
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
    where.OR = [
      { receiptNumber: { contains: search } },
      { transactionId: { contains: search } },
      { reversalTransactionId: { contains: search } },
      { upiReference: { contains: search } },
      { customer: { name: { contains: search } } },
      { customer: { customerCode: { contains: search } } },
      { customer: { mobile: { contains: search } } },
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
        customer: { select: { id: true, customerCode: true, name: true, mobile: true, area: true } },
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
      select: { amountPaise: true, method: true },
    }),
    prisma.payment.count({ where: { ...baseWhere, status: 'PENDING_APPROVAL' } }),
    prisma.payment.count({
      where: { ...baseWhere, reversalStatus: 'REVERSAL_REQUESTED', status: { in: ['CONFIRMED', 'FLAGGED'] } },
    }),
  ]);

  const cashTotalPaise = aggregates.filter((p) => p.method === 'CASH').reduce((s, p) => s + p.amountPaise, 0);
  const upiTotalPaise = aggregates.filter((p) => p.method === 'UPI').reduce((s, p) => s + p.amountPaise, 0);

  return res.json({
    payments,
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
    summary: {
      cashTotalPaise,
      upiTotalPaise,
      totalCollectedPaise: cashTotalPaise + upiTotalPaise,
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

    const result = await recordPaymentTx({
      customerId: d.customerId,
      collectedById: req.authUser!.id,
      collectedByRole: req.authUser!.role,
      collectedByName: req.authUser!.fullName,
      amountPaise: rupeesToPaise(d.amountRupees),
      method: d.method,
      upiReference: d.upiReference,
      paymentDate: parsedDate,
      remarks: d.remarks,
      idempotencyKey: d.idempotencyKey,
      requiresApproval: Boolean(d.requiresApproval),
      ipAddress: req.ip,
    });

    if (!result.duplicate && result.payment?.id && result.payment.status === 'CONFIRMED') {
      void triggerPaymentReceiptWhatsApp(result.payment.id, req.authUser!.id);
    }

    return res.status(result.duplicate ? 200 : 201).json(result);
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
    if (result.payment?.id) {
      void triggerPaymentReceiptWhatsApp(result.payment.id, req.authUser!.id);
    }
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
