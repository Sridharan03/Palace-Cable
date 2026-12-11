import { Router } from 'express';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import { z } from 'zod';
import { getPrisma } from '../db.ts';
import {
  BCRYPT_ROUNDS,
  requireAuth,
  requireRole,
  validatePasswordStrength,
  type AuthedRequest,
} from '../auth.ts';
import { createNotification, writeAuditLog } from '../audit.ts';
import { getISTParts, istDateRangeToUTC, istMonthRangeToUTC, rupeesToPaise } from '../../shared/date.ts';
import { approvePendingPaymentTx, flagOrCorrectOrVoidPaymentTx } from '../services/ledgerService.ts';
import {
  createDatabaseBackup,
  exportAllTablesSnapshot,
  getBackupPayloadByFilename,
  getExternalBackupStorageStatus,
  previewBackupSnapshotJson,
  restoreFromBackupBuffer,
  restoreFromBackupJson,
} from '../services/backupService.ts';
import {
  inspectDatabaseIntegrity,
  safeMigrateMissingRecords,
} from '../services/dataIntegrityService.ts';

const router = Router();
const backupUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 },
});

// Notifications accessible to authenticated Owner or Worker (scoped by role/userId)
router.get('/notifications', requireAuth, async (req: AuthedRequest, res) => {
  const prisma = getPrisma();
  const role = req.authUser!.role;
  const userId = req.authUser!.id;

  const notifications = await prisma.notification.findMany({
    where:
      role === 'OWNER'
        ? { OR: [{ targetRole: 'OWNER' }, { targetRole: 'ALL' }, { userId }] }
        : { OR: [{ userId }, { targetRole: 'ALL' }, { AND: [{ targetRole: 'WORKER' }, { userId: null }] }] },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });

  const unreadCount = notifications.filter((n) => !n.isRead).length;
  return res.json({ notifications, unreadCount });
});

router.post('/notifications/:id/read', requireAuth, async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const prisma = getPrisma();
  const role = req.authUser!.role;
  const userId = req.authUser!.id;
  await prisma.notification
    .updateMany({
      where: {
        id,
        ...(role === 'OWNER'
          ? { OR: [{ targetRole: 'OWNER' }, { targetRole: 'ALL' }, { userId }] }
          : { OR: [{ userId }, { targetRole: 'ALL' }, { AND: [{ targetRole: 'WORKER' }, { userId: null }] }] }),
      },
      data: { isRead: true },
    })
    .catch(() => {});
  return res.json({ ok: true });
});

router.post('/notifications/read-all', requireAuth, async (req: AuthedRequest, res) => {
  const prisma = getPrisma();
  const role = req.authUser!.role;
  const userId = req.authUser!.id;
  await prisma.notification.updateMany({
    where: role === 'OWNER' ? { OR: [{ targetRole: 'OWNER' }, { userId }] } : { OR: [{ userId }, { targetRole: 'WORKER' }] },
    data: { isRead: true },
  });
  return res.json({ ok: true });
});

router.delete('/notifications/:id', requireAuth, async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Invalid notification ID' });
  }
  const prisma = getPrisma();
  const role = req.authUser!.role;
  const userId = req.authUser!.id;

  const existing = await prisma.notification.findFirst({
    where: {
      id,
      ...(role === 'OWNER'
        ? { OR: [{ targetRole: 'OWNER' }, { targetRole: 'ALL' }, { userId }] }
        : { OR: [{ userId }, { targetRole: 'ALL' }, { AND: [{ targetRole: 'WORKER' }, { userId: null }] }] }),
    },
    select: { id: true },
  });
  if (!existing) {
    return res.status(404).json({ error: 'Notification not found' });
  }

  await prisma.notification.delete({ where: { id: existing.id } });
  return res.json({ ok: true, deletedId: existing.id });
});

router.delete('/notifications', requireAuth, async (req: AuthedRequest, res) => {
  const prisma = getPrisma();
  const role = req.authUser!.role;
  const userId = req.authUser!.id;

  const visible = await prisma.notification.findMany({
    where:
      role === 'OWNER'
        ? { OR: [{ targetRole: 'OWNER' }, { targetRole: 'ALL' }, { userId }] }
        : { OR: [{ userId }, { targetRole: 'ALL' }, { AND: [{ targetRole: 'WORKER' }, { userId: null }] }] },
    select: { id: true },
  });
  const ids = visible.map((n) => n.id);
  if (ids.length > 0) {
    await prisma.notification.deleteMany({ where: { id: { in: ids } } });
  }
  return res.json({ ok: true, deletedCount: ids.length });
});

// Worker Monitoring (OWNER ONLY)
router.get('/workers', requireAuth, requireRole('OWNER'), async (_req, res) => {
  const prisma = getPrisma();
  const ist = getISTParts();
  const { start: todayStart, end: todayEnd } = istDateRangeToUTC(ist.isoDate);
  const { start: monthStart, end: monthEnd } = istMonthRangeToUTC(ist.yearMonth);
  const weekStart = istDateRangeToUTC(getISTParts(new Date(Date.now() - 6 * 86400000)).isoDate).start;
  const earliestNeeded = weekStart < monthStart ? weekStart : monthStart;

  const [workers, sessions, correctionRequests, reversalRequests, recentPayments] = await Promise.all([
    prisma.user.findMany({
      where: { role: { name: 'WORKER' } },
      select: { id: true, username: true, email: true, fullName: true, phone: true, isActive: true, lastLoginAt: true },
      orderBy: { fullName: 'asc' },
    }),
    prisma.collectionSession.findMany({
      include: {
        worker: { select: { id: true, fullName: true } },
        verifiedBy: { select: { id: true, fullName: true } },
      },
      orderBy: { sessionDate: 'desc' },
      take: 60,
    }),
    prisma.correctionRequest.findMany({
      include: {
        payment: { include: { customer: { select: { customerCode: true, name: true } } } },
        requestedBy: { select: { fullName: true } },
        reviewedBy: { select: { fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 30,
    }),
    prisma.paymentReversal.findMany({
      include: {
        originalPayment: {
          include: {
            customer: { select: { id: true, customerCode: true, name: true } },
            collectedBy: { select: { id: true, fullName: true } },
          },
        },
        initiatedBy: { select: { id: true, fullName: true } },
        reviewedBy: { select: { id: true, fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 30,
    }),
    prisma.payment.findMany({
      where: {
        paymentDate: { gte: earliestNeeded, lte: monthEnd },
        status: { in: ['CONFIRMED', 'FLAGGED'] },
      },
      select: { collectedById: true, amountPaise: true, method: true, paymentDate: true, customerId: true },
    }),
  ]);

  const workerStats = workers.map((w) => {
    const wRecent = recentPayments.filter((p) => p.collectedById === w.id);
    const wMonth = wRecent.filter((p) => p.paymentDate >= monthStart && p.paymentDate <= monthEnd);
    const wToday = wRecent.filter((p) => p.paymentDate >= todayStart && p.paymentDate <= todayEnd);
    const wWeek = wRecent.filter((p) => p.paymentDate >= weekStart && p.paymentDate <= todayEnd);
    const uniqueCustomersMonth = new Set(wMonth.map((p) => p.customerId)).size;

    return {
      ...w,
      todayCashPaise: wToday.filter((p) => p.method === 'CASH').reduce((s, p) => s + p.amountPaise, 0),
      todayUpiPaise: wToday.filter((p) => p.method === 'UPI').reduce((s, p) => s + p.amountPaise, 0),
      todayTotalPaise: wToday.reduce((s, p) => s + p.amountPaise, 0),
      todayCount: wToday.length,
      weekTotalPaise: wWeek.reduce((s, p) => s + p.amountPaise, 0),
      monthCashPaise: wMonth.filter((p) => p.method === 'CASH').reduce((s, p) => s + p.amountPaise, 0),
      monthUpiPaise: wMonth.filter((p) => p.method === 'UPI').reduce((s, p) => s + p.amountPaise, 0),
      monthTotalPaise: wMonth.reduce((s, p) => s + p.amountPaise, 0),
      monthCount: wMonth.length,
      uniqueCustomersMonth,
    };
  });

  const enrichedSessions = await Promise.all(
    sessions.map(async (s) => {
      const { start, end } = istDateRangeToUTC(s.sessionDate);
      const dayPayments = await prisma.payment.findMany({
        where: {
          collectedById: s.workerId,
          paymentDate: { gte: start, lte: end },
          status: { in: ['CONFIRMED', 'FLAGGED', 'PENDING_APPROVAL'] },
        },
        select: {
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
      const cashTotalPaise = confirmed.filter((p) => p.method === 'CASH').reduce((sum, p) => sum + p.amountPaise, 0);
      const upiTotalPaise = confirmed.filter((p) => p.method === 'UPI').reduce((sum, p) => sum + p.amountPaise, 0);
      const pendingAmountPaise = pending.reduce((sum, p) => sum + p.amountPaise, 0);
      let cableTotalPaise = 0;
      let internetTotalPaise = 0;
      for (const p of dayPayments) {
        const c = p.customer;
        if (c.cableEnabled && !c.internetEnabled) cableTotalPaise += p.amountPaise;
        else if (!c.cableEnabled && c.internetEnabled) internetTotalPaise += p.amountPaise;
        else if (c.cableEnabled && c.internetEnabled) {
          const tot = (c.cableChargePaise || 0) + (c.internetChargePaise || 0);
          const part = tot > 0 ? Math.round((p.amountPaise * (c.cableChargePaise || 0)) / tot) : Math.round(p.amountPaise / 2);
          cableTotalPaise += part;
          internetTotalPaise += p.amountPaise - part;
        }
      }
      return {
        ...s,
        cashTotalPaise,
        upiTotalPaise,
        transactionCount: confirmed.length,
        pendingApprovalCount: pending.length,
        pendingAmountPaise,
        cableTotalPaise,
        internetTotalPaise,
      };
    })
  );

  return res.json({ workerStats, sessions: enrichedSessions, correctionRequests, reversalRequests });
});

router.post('/sessions/:id/verify', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const prisma = getPrisma();
  const existing = await prisma.collectionSession.findUnique({
    where: { id },
    include: { worker: { select: { id: true, fullName: true } } },
  });
  if (!existing) return res.status(404).json({ error: 'Collection session not found' });

  const { start, end } = istDateRangeToUTC(existing.sessionDate);
  if (req.body?.approvePending !== false) {
    const pendingPayments = await prisma.payment.findMany({
      where: {
        collectedById: existing.workerId,
        paymentDate: { gte: start, lte: end },
        status: 'PENDING_APPROVAL',
      },
      select: { id: true },
    });
    for (const pp of pendingPayments) {
      await approvePendingPaymentTx({
        paymentId: pp.id,
        ownerId: req.authUser!.id,
        ipAddress: req.ip,
      });
    }
  }

  const confirmedPayments = await prisma.payment.findMany({
    where: {
      collectedById: existing.workerId,
      paymentDate: { gte: start, lte: end },
      status: { in: ['CONFIRMED', 'FLAGGED'] },
    },
    select: { amountPaise: true, method: true },
  });

  const cashTotalPaise = confirmedPayments.filter((p) => p.method === 'CASH').reduce((s, p) => s + p.amountPaise, 0);
  const upiTotalPaise = confirmedPayments.filter((p) => p.method === 'UPI').reduce((s, p) => s + p.amountPaise, 0);

  const updated = await prisma.collectionSession.update({
    where: { id },
    data: {
      status: 'VERIFIED',
      cashTotalPaise,
      upiTotalPaise,
      transactionCount: confirmedPayments.length,
      verifiedById: req.authUser!.id,
      verifiedAt: new Date(),
      notes: req.body?.notes ? String(req.body.notes).trim() : existing.notes,
    },
    include: {
      worker: { select: { id: true, fullName: true } },
      verifiedBy: { select: { id: true, fullName: true } },
    },
  });

  await writeAuditLog({
    userId: req.authUser!.id,
    userRole: 'OWNER',
    actionType: 'SESSION_VERIFIED',
    entityType: 'CollectionSession',
    entityId: id,
    newData: {
      status: 'VERIFIED',
      cashTotalPaise,
      upiTotalPaise,
      transactionCount: confirmedPayments.length,
    },
    ipAddress: req.ip,
  });

  // Remove stale Owner approval alerts for this submitted collection session
  const staleOwnerNotifs = await prisma.notification.findMany({
    where: { targetRole: 'OWNER', title: 'Daily Collection Submitted for Acceptance' },
    select: { id: true, message: true },
  });
  const staleIds = staleOwnerNotifs
    .filter((n) => n.message.includes(existing.sessionDate) && n.message.includes(existing.worker.fullName))
    .map((n) => n.id);
  if (staleIds.length > 0) {
    await prisma.notification.deleteMany({ where: { id: { in: staleIds } } });
  }

  await createNotification({
    userId: existing.workerId,
    targetRole: 'WORKER',
    title: 'Daily Collection Accepted by Owner',
    message: `Your collection for ${existing.sessionDate} (₹${((cashTotalPaise + upiTotalPaise) / 100).toFixed(0)} · ${confirmedPayments.length} entries) was accepted & verified by ${req.authUser!.fullName}.`,
    category: 'PAYMENT',
    linkPath: '/worker/today',
  });

  return res.json({ session: updated });
});

router.post('/sessions/:id/return', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const reason = String(req.body?.notes || req.body?.reason || '').trim();
  if (reason.length < 3) {
    return res.status(400).json({ error: 'Please enter a short reason to return this collection to the worker.' });
  }
  const prisma = getPrisma();
  const existing = await prisma.collectionSession.findUnique({
    where: { id },
    include: { worker: { select: { id: true, fullName: true } } },
  });
  if (!existing) return res.status(404).json({ error: 'Collection session not found' });

  const updated = await prisma.collectionSession.update({
    where: { id },
    data: {
      status: 'OPEN',
      verifiedById: null,
      verifiedAt: null,
      notes: reason,
    },
  });

  await writeAuditLog({
    userId: req.authUser!.id,
    userRole: 'OWNER',
    actionType: 'SESSION_RETURNED',
    entityType: 'CollectionSession',
    entityId: id,
    reason,
    newData: { status: 'OPEN' },
    ipAddress: req.ip,
  });

  const staleOwnerNotifs = await prisma.notification.findMany({
    where: { targetRole: 'OWNER', title: 'Daily Collection Submitted for Acceptance' },
    select: { id: true, message: true },
  });
  const staleIds = staleOwnerNotifs
    .filter((n) => n.message.includes(existing.sessionDate) && n.message.includes(existing.worker.fullName))
    .map((n) => n.id);
  if (staleIds.length > 0) {
    await prisma.notification.deleteMany({ where: { id: { in: staleIds } } });
  }

  await createNotification({
    userId: existing.workerId,
    targetRole: 'WORKER',
    title: 'Daily Collection Returned for Review',
    message: `Owner returned your ${existing.sessionDate} collection for review: "${reason}". Please check and re-submit.`,
    category: 'PAYMENT',
    linkPath: '/worker/today',
  });

  return res.json({ session: updated });
});

router.post('/correction-requests/:id/resolve', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const schema = z.object({
    decision: z.enum(['APPROVE', 'REJECT']),
    reviewNote: z.string().trim().min(2),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Review note is required' });

  const prisma = getPrisma();
  const cr = await prisma.correctionRequest.findUnique({ where: { id }, include: { payment: true } });
  if (!cr || cr.status !== 'PENDING') return res.status(404).json({ error: 'Pending correction request not found' });

  if (parsed.data.decision === 'APPROVE') {
    await flagOrCorrectOrVoidPaymentTx({
      paymentId: cr.paymentId,
      action: 'CORRECT',
      reason: `Worker request #${cr.id} approved: ${parsed.data.reviewNote}`,
      newAmountPaise: cr.requestedAmountPaise ?? cr.payment.amountPaise,
      newMethod: (cr.requestedMethod as 'CASH' | 'UPI') ?? (cr.payment.method as 'CASH' | 'UPI'),
      actorId: req.authUser!.id,
      actorRole: 'OWNER',
      ipAddress: req.ip,
    });
  }

  const updated = await prisma.correctionRequest.update({
    where: { id },
    data: {
      status: parsed.data.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
      reviewedById: req.authUser!.id,
      reviewNote: parsed.data.reviewNote,
      reviewedAt: new Date(),
    },
  });

  await createNotification({
    userId: cr.requestedById,
    targetRole: 'WORKER',
    title: `Correction Request ${updated.status}`,
    message: `Your correction request on ${cr.payment.receiptNumber} was ${updated.status.toLowerCase()}: ${parsed.data.reviewNote}`,
    category: 'CORRECTION',
    linkPath: '/worker/history',
  });

  return res.json({ correctionRequest: updated });
});

router.post('/announcements', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const schema = z.object({ title: z.string().trim().min(2), message: z.string().trim().min(3) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Title and message required' });

  const notif = await createNotification({
    targetRole: 'WORKER',
    title: parsed.data.title,
    message: parsed.data.message,
    category: 'ANNOUNCEMENT',
    linkPath: '/worker',
  });
  return res.status(201).json({ notification: notif });
});

// Audit Logs (OWNER ONLY)
router.get('/audit-logs', requireAuth, requireRole('OWNER'), async (req, res) => {
  const prisma = getPrisma();
  const actionType = String(req.query.actionType || 'ALL');
  const entityType = String(req.query.entityType || 'ALL');
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(100, Math.max(10, Number(req.query.pageSize || 40)));

  const where: Record<string, unknown> = {};
  if (actionType !== 'ALL') where.actionType = actionType;
  if (entityType !== 'ALL') where.entityType = entityType;

  const [total, logs] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      include: { user: { select: { id: true, fullName: true, username: true } } },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  return res.json({ logs, total, page, pageSize, totalPages: Math.ceil(total / pageSize) });
});

// Business Settings (OWNER ONLY)
router.get('/settings', requireAuth, requireRole('OWNER'), async (_req, res) => {
  const prisma = getPrisma();
  const settings = await prisma.businessSettings.findUnique({ where: { id: 1 } });
  return res.json({ settings });
});

router.put('/settings', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const schema = z.object({
    businessName: z.string().trim().min(2),
    businessAddress: z.string().trim().min(3),
    contactNumber: z.string().trim().min(6),
    whatsappBusinessNumber: z.union([z.literal(''), z.string().trim().min(8).max(25)]).optional(),
    financialYear: z.string().trim().min(4),
    monthlyBillingDay: z.number().int().min(1).max(28),
    paymentDueDay: z.number().int().min(1).max(28),
    defaultCableChargeRupees: z.number().min(0),
    defaultInternetChargeRupees: z.number().min(0),
    receiptPrefix: z.string().trim().min(2),
    customerIdPrefix: z.string().trim().min(1),
    autoBackupSchedule: z.enum(['MANUAL', 'DAILY', 'WEEKLY']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid settings' });

  const prisma = getPrisma();
  const prev = await prisma.businessSettings.findUnique({ where: { id: 1 } });
  const d = parsed.data;
  const updated = await prisma.businessSettings.update({
    where: { id: 1 },
    data: {
      businessName: d.businessName,
      businessAddress: d.businessAddress,
      contactNumber: d.contactNumber,
      ...(d.whatsappBusinessNumber !== undefined ? { whatsappBusinessNumber: d.whatsappBusinessNumber } : {}),
      financialYear: d.financialYear,
      monthlyBillingDay: d.monthlyBillingDay,
      paymentDueDay: d.paymentDueDay,
      defaultCableChargePaise: rupeesToPaise(d.defaultCableChargeRupees),
      defaultInternetChargePaise: rupeesToPaise(d.defaultInternetChargeRupees),
      receiptPrefix: d.receiptPrefix,
      customerIdPrefix: d.customerIdPrefix,
      autoBackupSchedule: d.autoBackupSchedule,
    },
  });

  await writeAuditLog({
    userId: req.authUser!.id,
    userRole: 'OWNER',
    actionType: 'SETTINGS_UPDATED',
    entityType: 'BusinessSettings',
    entityId: 1,
    previousData: prev,
    newData: updated,
    ipAddress: req.ip,
  });

  return res.json({ settings: updated });
});

// User Management (OWNER ONLY)
router.get('/users', requireAuth, requireRole('OWNER'), async (_req, res) => {
  const prisma = getPrisma();
  const users = await prisma.user.findMany({
    select: {
      id: true,
      username: true,
      email: true,
      fullName: true,
      phone: true,
      isActive: true,
      failedLoginAttempts: true,
      lockedUntil: true,
      lastLoginAt: true,
      createdAt: true,
      role: { select: { name: true } },
    },
    orderBy: { createdAt: 'asc' },
  });
  return res.json({ users: users.map((u) => ({ ...u, role: u.role.name })) });
});

router.post('/users', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const schema = z.object({
    username: z
      .string()
      .trim()
      .min(3)
      .max(40)
      .regex(/^[a-zA-Z0-9._-]+$/, 'Username may only contain letters, numbers, dots, underscores, and hyphens'),
    email: z.string().trim().email(),
    fullName: z.string().trim().min(2),
    phone: z.string().trim().optional().nullable(),
    role: z.enum(['OWNER', 'WORKER']),
    password: z.string().min(8, 'Password must be at least 8 characters'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid user data' });

  const strength = validatePasswordStrength(parsed.data.password);
  if (!strength.ok) return res.status(400).json({ error: strength.error });

  const prisma = getPrisma();
  const d = parsed.data;
  const dup = await prisma.user.findFirst({
    where: { OR: [{ email: d.email.toLowerCase() }, { username: d.username.toLowerCase() }] },
  });
  if (dup) return res.status(409).json({ error: 'Username or email already exists.' });

  const roleRow = await prisma.role.findUnique({ where: { name: d.role } });
  if (!roleRow) return res.status(400).json({ error: 'Invalid role' });

  const passwordHash = await bcrypt.hash(d.password, BCRYPT_ROUNDS);
  const created = await prisma.user.create({
    data: {
      username: d.username.toLowerCase(),
      email: d.email.toLowerCase(),
      fullName: d.fullName,
      phone: d.phone || null,
      passwordHash,
      roleId: roleRow.id,
      isActive: true,
    },
  });

  await writeAuditLog({
    userId: req.authUser!.id,
    userRole: 'OWNER',
    actionType: 'USER_CREATED',
    entityType: 'User',
    entityId: created.id,
    newData: { username: created.username, email: created.email, role: d.role },
    ipAddress: req.ip,
  });

  return res.status(201).json({
    user: {
      id: created.id,
      username: created.username,
      email: created.email,
      fullName: created.fullName,
      phone: created.phone,
      isActive: created.isActive,
      role: d.role,
    },
  });
});

router.put('/users/:id', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const schema = z.object({
    fullName: z.string().trim().min(2),
    phone: z.string().trim().optional().nullable(),
    isActive: z.boolean(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid update payload' });
  if (id === req.authUser!.id && !parsed.data.isActive) {
    return res.status(400).json({ error: 'You cannot deactivate your own active Owner account.' });
  }

  const prisma = getPrisma();
  const updated = await prisma.user.update({
    where: { id },
    data: { fullName: parsed.data.fullName, phone: parsed.data.phone || null, isActive: parsed.data.isActive },
    select: {
      id: true,
      username: true,
      email: true,
      fullName: true,
      phone: true,
      isActive: true,
      failedLoginAttempts: true,
      lockedUntil: true,
      lastLoginAt: true,
      createdAt: true,
      role: { select: { name: true } },
    },
  });

  // Immediately revoke all active sessions if user was deactivated
  if (!parsed.data.isActive) {
    await prisma.session.deleteMany({ where: { userId: id } });
  }

  await writeAuditLog({
    userId: req.authUser!.id,
    userRole: 'OWNER',
    actionType: 'USER_UPDATED',
    entityType: 'User',
    entityId: id,
    newData: parsed.data,
    ipAddress: req.ip,
  });

  return res.json({ user: { ...updated, role: updated.role.name } });
});

router.post('/users/:id/reset-password', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const schema = z.object({ newPassword: z.string().min(8) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Password must be at least 8 characters.' });

  const strength = validatePasswordStrength(parsed.data.newPassword);
  if (!strength.ok) return res.status(400).json({ error: strength.error });

  const prisma = getPrisma();
  const hash = await bcrypt.hash(parsed.data.newPassword, BCRYPT_ROUNDS);
  await prisma.$transaction([
    prisma.user.update({ where: { id }, data: { passwordHash: hash, failedLoginAttempts: 0, lockedUntil: null } }),
    prisma.session.deleteMany({ where: { userId: id } }),
  ]);

  await writeAuditLog({
    userId: req.authUser!.id,
    userRole: 'OWNER',
    actionType: 'USER_PASSWORD_RESET_BY_OWNER',
    entityType: 'User',
    entityId: id,
    ipAddress: req.ip,
  });

  return res.json({ message: 'User password updated and active sessions signed out.' });
});

router.post('/users/:id/revoke-sessions', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const prisma = getPrisma();
  await prisma.$transaction([
    prisma.session.deleteMany({
      where: id === req.authUser!.id ? { userId: id, id: { not: req.authUser!.sessionId } } : { userId: id },
    }),
    prisma.user.update({ where: { id }, data: { failedLoginAttempts: 0, lockedUntil: null } }),
  ]);

  await writeAuditLog({
    userId: req.authUser!.id,
    userRole: 'OWNER',
    actionType: 'USER_SESSIONS_REVOKED',
    entityType: 'User',
    entityId: id,
    ipAddress: req.ip,
  });

  return res.json({ message: 'Sessions revoked and account lock cleared.' });
});

// Neon Data Integrity & Safe Additive Migration (OWNER ONLY)
router.get('/data-integrity', requireAuth, requireRole('OWNER'), async (_req, res) => {
  try {
    const report = await inspectDatabaseIntegrity();
    return res.json({ report });
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : 'Integrity check failed' });
  }
});

router.post('/data-integrity/migrate-missing', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  try {
    const result = await safeMigrateMissingRecords(req.authUser!.id, req.ip);
    return res.json(result);
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : 'Migration failed' });
  }
});

// Backup & Restore (OWNER ONLY)
router.get('/backups', requireAuth, requireRole('OWNER'), async (_req, res) => {
  const prisma = getPrisma();
  const [backupsRaw, settings] = await Promise.all([
    prisma.backupRecord.findMany({
      select: {
        id: true,
        filename: true,
        sizeBytes: true,
        checksum: true,
        status: true,
        notes: true,
        createdAt: true,
        snapshotData: true,
        createdBy: { select: { fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    }),
    prisma.businessSettings.findUnique({
      where: { id: 1 },
      select: { autoBackupSchedule: true },
    }),
  ]);

  const backups = backupsRaw.map((b) => ({
    id: b.id,
    filename: b.filename,
    sizeBytes: b.sizeBytes,
    checksum: b.checksum,
    status: b.status,
    notes: b.notes,
    createdAt: b.createdAt,
    createdBy: b.createdBy,
    hasStoredPayload: Boolean(b.snapshotData),
  }));

  return res.json({
    backups,
    autoBackupSchedule: settings?.autoBackupSchedule || 'DAILY',
    storageStatus: getExternalBackupStorageStatus(),
  });
});

router.get('/backups/export-live', requireAuth, requireRole('OWNER'), async (_req, res) => {
  try {
    const snapshot = await exportAllTablesSnapshot();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `cablenet-pg-live-${stamp}.json`;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(JSON.stringify(snapshot, null, 2));
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : 'Live snapshot export failed' });
  }
});

router.post('/backups', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  try {
    const record = await createDatabaseBackup(req.authUser!.id, req.body?.notes || 'Manual owner backup', {
      triggerSheetsSync: true,
    });
    return res.status(201).json({ backup: record });
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : 'Backup failed' });
  }
});

router.get('/backups/:filename/download', requireAuth, requireRole('OWNER'), async (req, res) => {
  try {
    const found = await getBackupPayloadByFilename(String(req.params.filename));
    if (!found) {
      return res.status(404).json({
        error: 'This older backup payload is no longer stored. Click "Create Backup Now" or "Download Live Snapshot" for a fresh full export.',
      });
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${found.filename}"`);
    return res.send(found.payload);
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid backup path' });
  }
});

router.post('/backups/:filename/restore', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  try {
    const filename = String(req.params.filename);
    const found = await getBackupPayloadByFilename(filename);
    if (!found) {
      return res.status(404).json({
        error: 'Backup snapshot payload not found. Upload a downloaded .json snapshot file to restore.',
      });
    }
    const result = await restoreFromBackupJson(found.payload, req.authUser!.id, found.filename);
    return res.json(result);
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Restore failed' });
  }
});

router.post('/backups/preview-restore', requireAuth, requireRole('OWNER'), backupUpload.single('file'), async (req: AuthedRequest, res) => {
  try {
    const rawJson = req.file ? req.file.buffer.toString('utf8') : typeof req.body?.rawJson === 'string' ? req.body.rawJson : '';
    if (!rawJson) return res.status(400).json({ error: 'Please upload a valid .json snapshot backup file.' });
    const preview = await previewBackupSnapshotJson(rawJson);
    return res.json({ preview });
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Snapshot validation failed' });
  }
});

router.post('/backups/upload-restore', requireAuth, requireRole('OWNER'), backupUpload.single('file'), async (req: AuthedRequest, res) => {
  if (!req.file) return res.status(400).json({ error: 'Please upload a valid .json snapshot backup file' });
  try {
    const result = await restoreFromBackupBuffer(req.file.buffer, req.authUser!.id, req.file.originalname);
    return res.json(result);
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Restore failed' });
  }
});

export default router;
