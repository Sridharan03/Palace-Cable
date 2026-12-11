import crypto from 'crypto';
import type { Prisma } from '@prisma/client';
import { getPrisma } from '../db.ts';
import { createNotification, writeAuditLog } from '../audit.ts';
import { ACTIVE_PENDING_BASELINE_MONTH, addISTCalendarDays, formatMonthLabel, getISTParts, shiftYearMonth } from '../../shared/date.ts';

type Tx = Prisma.TransactionClient;

async function scheduleGoogleSheetsSync(payload: {
  eventType: 'CUSTOMER_UPSERT' | 'PAYMENT_UPSERT' | 'REVERSAL_UPSERT' | 'ADJUSTMENT' | 'MONTHLY_SUMMARY' | 'FULL_SYNC';
  entityType: 'Customer' | 'Payment' | 'PaymentReversal' | 'MonthlyClosing' | 'System';
  entityId: string | number;
  reason: string;
}) {
  try {
    const { enqueueGoogleSheetsSync } = await import('./googleSheetsService.ts');
    await enqueueGoogleSheetsSync(payload);
  } catch (err) {
    console.error('[GoogleSheets] Sync trigger error:', err instanceof Error ? err.message : err);
  }
}

export function computeInvoiceStatus(
  remainingDuePaise: number,
  paidAmountPaise: number,
  creditAppliedPaise: number,
  dueDate: Date,
  hasOverpaymentCredit = false
): string {
  if (hasOverpaymentCredit && remainingDuePaise === 0) {
    return 'CREDIT';
  }
  if (remainingDuePaise <= 0) {
    return 'PAID';
  }
  if (paidAmountPaise > 0 || creditAppliedPaise > 0) {
    return 'PARTIAL';
  }
  const now = new Date();
  if (now > dueDate) {
    return 'OVERDUE';
  }
  return 'UNPAID';
}

export async function ensureMonthlyInvoiceForCustomer(
  tx: Tx,
  customerId: number,
  accountingMonth: string
) {
  const existing = await tx.invoice.findUnique({
    where: { customerId_accountingMonth_serviceScope: { customerId, accountingMonth, serviceScope: 'COMBINED' } },
    include: { lines: true, allocations: true },
  });
  if (existing) return existing;

  const customer = await tx.customer.findUnique({ where: { id: customerId } });
  if (!customer || customer.isDeleted) {
    throw new Error('Customer not found');
  }

  const settings = await tx.businessSettings.findUnique({ where: { id: 1 } });
  const billingDay = Math.min(28, Math.max(1, settings?.monthlyBillingDay ?? 1));
  const dueDay = Math.min(28, Math.max(1, settings?.paymentDueDay ?? 10));

  const billingDate = new Date(`${accountingMonth}-${String(billingDay).padStart(2, '0')}T09:00:00.000+05:30`);
  const dueDate = new Date(`${accountingMonth}-${String(dueDay).padStart(2, '0')}T23:59:59.000+05:30`);

  // Cumulative billing rule: each monthly invoice tracks ONLY that month's charges.
  // Unpaid prior months stay in their own unpaid Invoice rows (never double-counted into openingBalancePaise).
  // Customer-level openingBalancePaise is applied ONLY on the customer's very first invoice (when no prior invoice exists).
  const anyPriorInvoice = await tx.invoice.findFirst({
    where: { customerId, accountingMonth: { lt: accountingMonth } },
    select: { id: true },
  });
  const openingBalancePaise = anyPriorInvoice ? 0 : customer.openingBalancePaise;

  const isActive = customer.status === 'ACTIVE';
  const cableChargePaise = isActive && customer.cableEnabled ? customer.cableChargePaise : 0;
  const internetChargePaise = isActive && customer.internetEnabled ? customer.internetChargePaise : 0;
  const currentBillPaise = cableChargePaise + internetChargePaise;
  const totalPayablePaise = openingBalancePaise + currentBillPaise;

  // Apply available CustomerCredit automatically
  let creditAppliedPaise = 0;
  if (totalPayablePaise > 0) {
    const credits = await tx.customerCredit.findMany({
      where: { customerId, remainingPaise: { gt: 0 } },
      orderBy: { createdAt: 'asc' },
    });
    let needed = totalPayablePaise;
    for (const cr of credits) {
      if (needed <= 0) break;
      const take = Math.min(needed, cr.remainingPaise);
      await tx.customerCredit.update({
        where: { id: cr.id },
        data: { remainingPaise: cr.remainingPaise - take },
      });
      creditAppliedPaise += take;
      needed -= take;
    }
  }

  const remainingDuePaise = Math.max(0, totalPayablePaise - creditAppliedPaise);
  const status = computeInvoiceStatus(remainingDuePaise, 0, creditAppliedPaise, dueDate);

  const monthTag = accountingMonth.replace('-', '');
  const countInMonth = await tx.invoice.count({ where: { accountingMonth } });
  const invoiceNumber = `INV-${monthTag}-${String(countInMonth + 1).padStart(4, '0')}-${customer.id}`;

  const linesData: Array<{ serviceType: string; description: string; amountPaise: number }> = [];
  if (openingBalancePaise > 0) {
    linesData.push({
      serviceType: 'OPENING',
      description: `Opening / Previous Balance`,
      amountPaise: openingBalancePaise,
    });
  }
  if (cableChargePaise > 0) {
    linesData.push({
      serviceType: 'CABLE',
      description: 'Monthly Cable TV Subscription',
      amountPaise: cableChargePaise,
    });
  }
  if (internetChargePaise > 0) {
    linesData.push({
      serviceType: 'INTERNET',
      description: customer.internetPlanName
        ? `Internet: ${customer.internetPlanName}${customer.internetSpeed ? ` (${customer.internetSpeed})` : ''}`
        : 'Monthly Internet Broadband',
      amountPaise: internetChargePaise,
    });
  }

  try {
    return await tx.invoice.create({
      data: {
        invoiceNumber,
        customerId,
        accountingMonth,
        billingDate,
        dueDate,
        openingBalancePaise,
        cableChargePaise,
        internetChargePaise,
        adjustmentPaise: 0,
        currentBillPaise,
        totalPayablePaise,
        paidAmountPaise: 0,
        creditAppliedPaise,
        remainingDuePaise,
        status,
        isFinalized: false,
        lines: { create: linesData },
      },
      include: { lines: true, allocations: true },
    });
  } catch (err) {
    // Handle concurrent duplicate creation attempts safely via unique (customerId, accountingMonth)
    if (err && typeof err === 'object' && 'code' in err && (err as { code?: string }).code === 'P2002') {
      const concurrentExisting = await tx.invoice.findUnique({
        where: { customerId_accountingMonth_serviceScope: { customerId, accountingMonth, serviceScope: 'COMBINED' } },
        include: { lines: true, allocations: true },
      });
      if (concurrentExisting) return concurrentExisting;
    }
    throw err;
  }
}

export async function generateMonthlyInvoicesForAllActive(accountingMonth: string) {
  const prisma = getPrisma();
  const [customers, existingInvoices] = await Promise.all([
    prisma.customer.findMany({
      where: {
        isDeleted: false,
        status: 'ACTIVE',
      },
      select: { id: true },
    }),
    prisma.invoice.findMany({
      where: { accountingMonth, serviceScope: 'COMBINED' },
      select: { customerId: true },
    }),
  ]);

  const existingSet = new Set(existingInvoices.map((i) => i.customerId));
  const missingCustomerIds = customers.map((c) => c.id).filter((id) => !existingSet.has(id));
  const skippedDuplicateCount = customers.length - missingCustomerIds.length;

  let createdCount = 0;
  const CHUNK_SIZE = 25;
  for (let start = 0; start < missingCustomerIds.length; start += CHUNK_SIZE) {
    const chunk = missingCustomerIds.slice(start, start + CHUNK_SIZE);
    await prisma.$transaction(
      async (tx) => {
        for (const customerId of chunk) {
          await ensureMonthlyInvoiceForCustomer(tx, customerId, accountingMonth);
          createdCount++;
        }
      },
      { maxWait: 15000, timeout: 60000 }
    );
  }
  return { totalChecked: customers.length, createdCount, skippedDuplicateCount };
}

export interface RecordPaymentInput {
  customerId: number;
  collectedById: number;
  collectedByRole: string;
  collectedByName: string;
  amountPaise: number;
  method: 'CASH' | 'UPI';
  upiReference?: string | null;
  paymentDate?: Date;
  remarks?: string | null;
  idempotencyKey: string;
  requiresApproval?: boolean;
  ipAddress?: string | null;
}

async function applyConfirmedPaymentAccountingTx(
  tx: Tx,
  params: {
    paymentId: number;
    receiptNumber: string;
    customer: { id: number; lastPaymentDate: Date | null };
    collectedById: number;
    amountPaise: number;
    method: 'CASH' | 'UPI';
    paymentDate: Date;
    accountingMonth: string;
    sessionDate: string;
  }
) {
  const { paymentId, receiptNumber, customer, collectedById, amountPaise, method, paymentDate, sessionDate } = params;
  const istParts = getISTParts(paymentDate);

  // Upsert CollectionSession for worker & date
  const existingSession = await tx.collectionSession.findUnique({
    where: { workerId_sessionDate: { workerId: collectedById, sessionDate } },
    select: { id: true, status: true },
  });

  const session = await tx.collectionSession.upsert({
    where: { workerId_sessionDate: { workerId: collectedById, sessionDate } },
    update: {
      cashTotalPaise: method === 'CASH' ? { increment: amountPaise } : undefined,
      upiTotalPaise: method === 'UPI' ? { increment: amountPaise } : undefined,
      transactionCount: { increment: 1 },
      ...(existingSession && existingSession.status !== 'OPEN'
        ? { status: 'OPEN', verifiedById: null, verifiedAt: null }
        : {}),
    },
    create: {
      workerId: collectedById,
      sessionDate,
      cashTotalPaise: method === 'CASH' ? amountPaise : 0,
      upiTotalPaise: method === 'UPI' ? amountPaise : 0,
      transactionCount: 1,
      status: 'OPEN',
    },
  });

  await tx.payment.update({
    where: { id: paymentId },
    data: { collectionSessionId: session.id },
  });

  // Rolling 30-day payment cycle
  const existingLastIst = customer.lastPaymentDate ? getISTParts(customer.lastPaymentDate).isoDate : null;
  const incomingIst = istParts.isoDate;
  const shouldUpdateRollingCycle =
    !customer.lastPaymentDate ||
    incomingIst > existingLastIst! ||
    (incomingIst === existingLastIst && paymentDate.getTime() >= customer.lastPaymentDate.getTime());

  if (shouldUpdateRollingCycle) {
    await tx.customer.update({
      where: { id: customer.id },
      data: {
        lastPaymentDate: paymentDate,
        nextPaymentDueDate: addISTCalendarDays(paymentDate, 30),
      },
    });
  }

  // Allocate payment FIFO across unpaid active-period invoices (from 2026-12 onward, oldest unpaid bill first)
  const openInvoices = await tx.invoice.findMany({
    where: {
      customerId: customer.id,
      ...(params.accountingMonth >= ACTIVE_PENDING_BASELINE_MONTH
        ? { accountingMonth: { gte: ACTIVE_PENDING_BASELINE_MONTH } }
        : {}),
      remainingDuePaise: { gt: 0 },
      status: { notIn: ['DEACTIVATED', 'CANCELLED'] },
      isDeactivatedInHistory: false,
    },
    orderBy: [{ accountingMonth: 'asc' }, { id: 'asc' }],
  });

  let remainingToAllocate = amountPaise;
  for (const inv of openInvoices) {
    if (remainingToAllocate <= 0) break;
    const alloc = Math.min(remainingToAllocate, inv.remainingDuePaise);
    await tx.paymentAllocation.create({
      data: {
        paymentId,
        invoiceId: inv.id,
        allocatedAmountPaise: alloc,
      },
    });
    const newPaid = inv.paidAmountPaise + alloc;
    const newRem = Math.max(0, inv.remainingDuePaise - alloc);
    const newStatus = computeInvoiceStatus(newRem, newPaid, inv.creditAppliedPaise, inv.dueDate);
    await tx.invoice.update({
      where: { id: inv.id },
      data: {
        paidAmountPaise: newPaid,
        remainingDuePaise: newRem,
        status: newStatus,
      },
    });
    remainingToAllocate -= alloc;
  }

  // Overpayment -> CustomerCredit
  if (remainingToAllocate > 0) {
    await tx.customerCredit.create({
      data: {
        customerId: customer.id,
        sourcePaymentId: paymentId,
        amountPaise: remainingToAllocate,
        remainingPaise: remainingToAllocate,
        reason: `Overpayment credit from receipt ${receiptNumber}`,
      },
    });
  }
}

async function recalculateCustomerRollingCycleTx(tx: Tx, customerId: number) {
  const latestValid = await tx.payment.findFirst({
    where: {
      customerId,
      status: { in: ['CONFIRMED', 'FLAGGED'] },
    },
    orderBy: [{ paymentDate: 'desc' }, { id: 'desc' }],
    select: { paymentDate: true },
  });

  await tx.customer.update({
    where: { id: customerId },
    data: latestValid
      ? {
          lastPaymentDate: latestValid.paymentDate,
          nextPaymentDueDate: addISTCalendarDays(latestValid.paymentDate, 30),
        }
      : {
          lastPaymentDate: null,
          nextPaymentDueDate: null,
        },
  });
}

export async function recordPaymentTx(input: RecordPaymentInput) {
  const prisma = getPrisma();

  // Idempotency protection against duplicate submissions
  const existing = await prisma.payment.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
    include: {
      customer: true,
      collectedBy: { select: { id: true, fullName: true, username: true } },
    },
  });
  if (existing) {
    return { duplicate: true, payment: existing };
  }

  if (input.amountPaise <= 0) {
    throw new Error('Payment amount must be greater than ₹0');
  }

  const paymentDate = input.paymentDate || new Date();
  const istParts = getISTParts(paymentDate);
  const accountingMonth = istParts.yearMonth;
  const sessionDate = istParts.isoDate;
  const isPending = Boolean(input.requiresApproval);

  const result = await prisma.$transaction(async (tx) => {
    const customer = await tx.customer.findUnique({ where: { id: input.customerId } });
    if (!customer || customer.isDeleted) {
      throw new Error('Customer not found');
    }

    // Check if accountingMonth is closed or finalized
    const [finalizedClosing, billingPeriod] = await Promise.all([
      tx.monthlyClosing.findUnique({ where: { accountingMonth } }),
      tx.billingPeriod.findUnique({ where: { billingPeriod: accountingMonth } }),
    ]);
    if (finalizedClosing && (finalizedClosing.status === 'FINALIZED' || finalizedClosing.status === 'APPROVED')) {
      throw new Error(`Accounting month ${formatMonthLabel(accountingMonth)} is ${finalizedClosing.status.toLowerCase()}. Reopen month before recording payments for that period.`);
    }
    if (billingPeriod && billingPeriod.status === 'CLOSED') {
      throw new Error(`Accounting month ${formatMonthLabel(accountingMonth)} is closed after month-end cutoff. Reopen month to record entries in that period.`);
    }

    // Ensure invoice exists for current accounting month
    await ensureMonthlyInvoiceForCustomer(tx, customer.id, accountingMonth);

    const settings = await tx.businessSettings.findUnique({ where: { id: 1 } });
    const prefix = settings?.receiptPrefix || 'CN-RCP';
    const monthTag = accountingMonth.replace('-', '');

    const countInMonth = await tx.payment.count({ where: { accountingMonth } });
    const receiptNumber = `${prefix}-${monthTag}-${String(countInMonth + 1).padStart(4, '0')}-${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
    const transactionId = `TXN-${sessionDate.replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const payment = await tx.payment.create({
      data: {
        transactionId,
        receiptNumber,
        idempotencyKey: input.idempotencyKey,
        customerId: customer.id,
        collectedById: input.collectedById,
        collectionSessionId: null,
        accountingMonth,
        amountPaise: input.amountPaise,
        method: input.method,
        upiReference: input.method === 'UPI' ? (input.upiReference || null) : null,
        paymentDate,
        remarks: input.remarks || null,
        status: isPending ? 'PENDING_APPROVAL' : 'CONFIRMED',
        reversalStatus: isPending ? 'PENDING_APPROVAL' : 'NONE',
      },
    });

    if (!isPending) {
      await applyConfirmedPaymentAccountingTx(tx, {
        paymentId: payment.id,
        receiptNumber,
        customer,
        collectedById: input.collectedById,
        amountPaise: input.amountPaise,
        method: input.method,
        paymentDate,
        accountingMonth,
        sessionDate,
      });
    }

    await writeAuditLog(
      {
        userId: input.collectedById,
        userRole: input.collectedByRole,
        actionType: isPending ? 'PAYMENT_SUBMITTED_PENDING' : 'PAYMENT_CREATED',
        entityType: 'Payment',
        entityId: payment.id,
        newData: {
          receiptNumber,
          transactionId,
          customerCode: customer.customerCode,
          customerName: customer.name,
          amountPaise: input.amountPaise,
          method: input.method,
          status: payment.status,
        },
        ipAddress: input.ipAddress,
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );

    await createNotification(
      {
        targetRole: 'OWNER',
        title: isPending ? `Pending ${input.method} Payment Entry` : `New ${input.method} Payment Recorded`,
        message: `${input.collectedByName} ${isPending ? 'submitted for approval' : 'collected'} ₹${(input.amountPaise / 100).toFixed(0)} from ${customer.name} (${customer.customerCode}) · Receipt ${receiptNumber}`,
        category: 'PAYMENT',
        linkPath: '/owner/payments',
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );

    await createNotification(
      {
        userId: input.collectedById,
        targetRole: 'WORKER',
        title: isPending ? `Entry ${receiptNumber} Pending Approval` : `Receipt ${receiptNumber} Generated`,
        message: `₹${(input.amountPaise / 100).toFixed(0)} (${input.method}) ${isPending ? 'submitted for owner approval' : 'recorded'} for ${customer.name}.`,
        category: 'PAYMENT',
        linkPath: isPending ? '/worker/history' : `/worker/receipt/${payment.id}`,
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );

    const fullPayment = await tx.payment.findUnique({
      where: { id: payment.id },
      include: {
        customer: true,
        collectedBy: { select: { id: true, fullName: true, username: true } },
        allocations: { include: { invoice: true } },
      },
    });

    return { duplicate: false, payment: fullPayment };
  });

  if (!result.duplicate && result.payment) {
    await scheduleGoogleSheetsSync({
      eventType: 'PAYMENT_UPSERT',
      entityType: 'Payment',
      entityId: result.payment.id,
      reason: `Payment ${result.payment.receiptNumber} (${result.payment.status})`,
    });
  }

  return result;
}

export async function approvePendingPaymentTx(params: {
  paymentId: number;
  ownerId: number;
  ipAddress?: string | null;
}) {
  const prisma = getPrisma();
  const result = await prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({
      where: { id: params.paymentId },
      include: { customer: true },
    });
    if (!payment) throw new Error('Payment not found');
    if (payment.status !== 'PENDING_APPROVAL') {
      throw new Error(`Only pending entries can be approved. Current status is ${payment.status}.`);
    }

    const [closing, period] = await Promise.all([
      tx.monthlyClosing.findUnique({ where: { accountingMonth: payment.accountingMonth } }),
      tx.billingPeriod.findUnique({ where: { billingPeriod: payment.accountingMonth } }),
    ]);
    if (closing && (closing.status === 'FINALIZED' || closing.status === 'APPROVED')) {
      throw new Error('Cannot approve payment in a finalized or approved month.');
    }
    if (period && period.status === 'CLOSED') {
      throw new Error('Cannot approve payment in a closed billing period.');
    }

    await ensureMonthlyInvoiceForCustomer(tx, payment.customerId, payment.accountingMonth);

    const now = new Date();
    await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: 'CONFIRMED',
        reversalStatus: 'NONE',
        approvedById: params.ownerId,
        approvedAt: now,
      },
    });

    const ist = getISTParts(payment.paymentDate);
    await applyConfirmedPaymentAccountingTx(tx, {
      paymentId: payment.id,
      receiptNumber: payment.receiptNumber,
      customer: payment.customer,
      collectedById: payment.collectedById,
      amountPaise: payment.amountPaise,
      method: payment.method as 'CASH' | 'UPI',
      paymentDate: payment.paymentDate,
      accountingMonth: payment.accountingMonth,
      sessionDate: ist.isoDate,
    });

    await writeAuditLog(
      {
        userId: params.ownerId,
        userRole: 'OWNER',
        actionType: 'PAYMENT_APPROVED',
        entityType: 'Payment',
        entityId: payment.id,
        previousData: { status: payment.status },
        newData: { status: 'CONFIRMED', approvedById: params.ownerId },
        ipAddress: params.ipAddress,
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );

    const staleNotifs = await tx.notification.findMany({
      where: {
        OR: [
          { message: { contains: payment.receiptNumber } },
          { title: { contains: payment.receiptNumber } },
        ],
      },
      select: { id: true },
    });
    const staleIds = staleNotifs.map((n) => n.id);
    if (staleIds.length > 0) {
      await tx.notification.deleteMany({ where: { id: { in: staleIds } } });
    }

    await createNotification(
      {
        userId: payment.collectedById,
        targetRole: 'WORKER',
        title: `Payment Entry Approved`,
        message: `Your pending entry ${payment.receiptNumber} (₹${(payment.amountPaise / 100).toFixed(0)} · ${payment.customer.name}) was approved by Owner.`,
        category: 'PAYMENT',
        linkPath: `/worker/receipt/${payment.id}`,
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );

    const updated = await tx.payment.findUnique({
      where: { id: payment.id },
      include: {
        customer: true,
        collectedBy: { select: { id: true, fullName: true, username: true } },
        approvedBy: { select: { id: true, fullName: true } },
      },
    });
    return { payment: updated };
  });

  if (result.payment) {
    await scheduleGoogleSheetsSync({
      eventType: 'PAYMENT_UPSERT',
      entityType: 'Payment',
      entityId: result.payment.id,
      reason: `Pending payment ${result.payment.receiptNumber} approved`,
    });
  }
  return result;
}

export async function cancelOrRejectPendingPaymentTx(params: {
  paymentId: number;
  action: 'CANCEL' | 'REJECT';
  reason: string;
  actorId: number;
  actorRole: string;
  ipAddress?: string | null;
}) {
  if (!params.reason || params.reason.trim().length < 3) {
    throw new Error('A mandatory reason (minimum 3 characters) is required.');
  }
  if (params.action === 'REJECT' && params.actorRole !== 'OWNER') {
    throw new Error('Only the Owner can reject payment entries.');
  }

  const prisma = getPrisma();
  const result = await prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({
      where: { id: params.paymentId },
      include: { customer: true },
    });
    if (!payment) throw new Error('Payment not found');

    if (params.actorRole === 'WORKER' && payment.collectedById !== params.actorId) {
      throw new Error('Workers can only cancel their own pending entries.');
    }

    if (payment.status !== 'PENDING_APPROVAL') {
      throw new Error('Only pending approval entries can be cancelled or rejected directly. Use Reversal for approved entries.');
    }

    const nextStatus = params.action === 'CANCEL' ? 'CANCELLED' : 'REJECTED';
    const now = new Date();
    const updated = await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: nextStatus,
        reversalStatus: nextStatus,
        cancelledById: params.actorId,
        cancelledAt: now,
        cancelReason: params.reason.trim(),
      },
      include: {
        customer: true,
        collectedBy: { select: { id: true, fullName: true } },
        cancelledBy: { select: { id: true, fullName: true } },
      },
    });

    await writeAuditLog(
      {
        userId: params.actorId,
        userRole: params.actorRole,
        actionType: params.action === 'CANCEL' ? 'PAYMENT_CANCELLED' : 'PAYMENT_REJECTED',
        entityType: 'Payment',
        entityId: payment.id,
        previousData: { status: payment.status, amountPaise: payment.amountPaise },
        newData: { status: nextStatus, cancelReason: params.reason.trim() },
        reason: params.reason.trim(),
        ipAddress: params.ipAddress,
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );

    const staleNotifs = await tx.notification.findMany({
      where: {
        OR: [
          { message: { contains: payment.receiptNumber } },
          { title: { contains: payment.receiptNumber } },
        ],
      },
      select: { id: true },
    });
    const staleIds = staleNotifs.map((n) => n.id);
    if (staleIds.length > 0) {
      await tx.notification.deleteMany({ where: { id: { in: staleIds } } });
    }

    if (params.actorRole === 'OWNER' && payment.collectedById !== params.actorId) {
      await createNotification(
        {
          userId: payment.collectedById,
          targetRole: 'WORKER',
          title: `Payment Entry ${params.action === 'CANCEL' ? 'Cancelled' : 'Rejected'}`,
          message: `Entry ${payment.receiptNumber} (₹${(payment.amountPaise / 100).toFixed(0)} · ${payment.customer.name}) was ${nextStatus.toLowerCase()}: ${params.reason.trim()}`,
          category: 'CORRECTION',
          linkPath: '/worker/history',
        },
        tx as unknown as ReturnType<typeof getPrisma>
      );
    } else if (params.actorRole === 'WORKER') {
      await createNotification(
        {
          targetRole: 'OWNER',
          title: `Worker Cancelled Pending Entry`,
          message: `Pending entry ${payment.receiptNumber} (₹${(payment.amountPaise / 100).toFixed(0)} · ${payment.customer.name}) was cancelled: ${params.reason.trim()}`,
          category: 'CORRECTION',
          linkPath: '/owner/payments',
        },
        tx as unknown as ReturnType<typeof getPrisma>
      );
    }

    return { payment: updated };
  });

  await scheduleGoogleSheetsSync({
    eventType: 'REVERSAL_UPSERT',
    entityType: 'Payment',
    entityId: result.payment.id,
    reason: `Payment ${result.payment.receiptNumber} ${result.payment.status.toLowerCase()}`,
  });

  return result;
}

export async function requestPaymentReversalTx(params: {
  paymentId: number;
  reasonCategory?: string | null;
  reason: string;
  actorId: number;
  actorRole: string;
  actorName: string;
  ipAddress?: string | null;
}) {
  if (!params.reason || params.reason.trim().length < 3) {
    throw new Error('A clear reason is required to request a payment reversal.');
  }

  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({
      where: { id: params.paymentId },
      include: { customer: true, reversals: true },
    });
    if (!payment) throw new Error('Payment not found');

    if (params.actorRole === 'WORKER' && payment.collectedById !== params.actorId) {
      throw new Error('Workers can only request reversal for their own payment entries.');
    }

    if (payment.status !== 'CONFIRMED' && payment.status !== 'FLAGGED') {
      throw new Error(`Cannot request reversal for a payment with status ${payment.status}.`);
    }

    const existingActive = payment.reversals.find((r) => r.status === 'PENDING' || r.status === 'APPROVED');
    if (existingActive) {
      throw new Error(
        existingActive.status === 'APPROVED'
          ? 'This payment has already been reversed.'
          : 'A reversal request is already pending owner review for this entry.'
      );
    }

    const [closing, period] = await Promise.all([
      tx.monthlyClosing.findUnique({ where: { accountingMonth: payment.accountingMonth } }),
      tx.billingPeriod.findUnique({ where: { billingPeriod: payment.accountingMonth } }),
    ]);
    if (closing && (closing.status === 'FINALIZED' || closing.status === 'APPROVED')) {
      throw new Error(`Month ${formatMonthLabel(payment.accountingMonth)} is ${closing.status.toLowerCase()}. Owner must reopen month first.`);
    }
    if (period && period.status === 'CLOSED') {
      throw new Error(`Billing period ${formatMonthLabel(payment.accountingMonth)} is closed. Owner must reopen it first.`);
    }

    const reversalTransactionId = `REV-${getISTParts().isoDate.replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const reversal = await tx.paymentReversal.create({
      data: {
        reversalTransactionId,
        originalPaymentId: payment.id,
        originalTransactionId: payment.transactionId,
        customerId: payment.customerId,
        amountPaise: payment.amountPaise,
        method: payment.method,
        requestType: 'REVERSAL',
        status: 'PENDING',
        reasonCategory: params.reasonCategory || 'OTHER',
        reason: params.reason.trim(),
        initiatedById: params.actorId,
        initiatedByRole: params.actorRole,
      },
      include: {
        initiatedBy: { select: { id: true, fullName: true } },
      },
    });

    await tx.payment.update({
      where: { id: payment.id },
      data: { reversalStatus: 'REVERSAL_REQUESTED' },
    });

    await writeAuditLog(
      {
        userId: params.actorId,
        userRole: params.actorRole,
        actionType: 'REVERSAL_REQUESTED',
        entityType: 'PaymentReversal',
        entityId: reversal.id,
        newData: {
          reversalTransactionId,
          originalPaymentId: payment.id,
          receiptNumber: payment.receiptNumber,
          originalTransactionId: payment.transactionId,
          amountPaise: payment.amountPaise,
          reasonCategory: reversal.reasonCategory,
          reason: reversal.reason,
        },
        reason: reversal.reason,
        ipAddress: params.ipAddress,
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );

    await createNotification(
      {
        targetRole: 'OWNER',
        title: `Payment Reversal Requested`,
        message: `${params.actorName} requested reversal of ${payment.receiptNumber} (₹${(payment.amountPaise / 100).toFixed(0)} · ${payment.customer.name}): ${reversal.reason}`,
        category: 'CORRECTION',
        linkPath: '/owner/payments',
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );

    return { reversal };
  });
}

export async function executeOrApproveReversalTx(params: {
  paymentId?: number;
  reversalId?: number;
  reasonCategory?: string | null;
  reason?: string;
  reviewNote?: string | null;
  ownerId: number;
  ipAddress?: string | null;
}) {
  const prisma = getPrisma();
  const result = await prisma.$transaction(async (tx) => {
    let targetReversal = params.reversalId
      ? await tx.paymentReversal.findUnique({ where: { id: params.reversalId } })
      : null;

    if (params.reversalId && !targetReversal) {
      throw new Error('Reversal request not found');
    }
    if (targetReversal && targetReversal.status !== 'PENDING') {
      throw new Error(`Reversal request is already ${targetReversal.status}.`);
    }

    const paymentId = targetReversal ? targetReversal.originalPaymentId : params.paymentId;
    if (!paymentId) throw new Error('Payment ID or Reversal ID is required');

    const payment = await tx.payment.findUnique({
      where: { id: paymentId },
      include: {
        allocations: { include: { invoice: true } },
        credits: true,
        customer: true,
        reversals: true,
      },
    });
    if (!payment) throw new Error('Payment not found');

    if (payment.status !== 'CONFIRMED' && payment.status !== 'FLAGGED') {
      throw new Error(`Cannot reverse payment with status ${payment.status}.`);
    }

    const alreadyApproved = payment.reversals.find((r) => r.status === 'APPROVED');
    if (alreadyApproved) {
      throw new Error('This payment has already been reversed.');
    }

    if (!targetReversal) {
      targetReversal = payment.reversals.find((r) => r.status === 'PENDING') || null;
    }

    const finalReason = (params.reason || targetReversal?.reason || '').trim();
    if (finalReason.length < 3) {
      throw new Error('A mandatory reason (minimum 3 characters) is required for payment reversal.');
    }

    const [closing, period] = await Promise.all([
      tx.monthlyClosing.findUnique({ where: { accountingMonth: payment.accountingMonth } }),
      tx.billingPeriod.findUnique({ where: { billingPeriod: payment.accountingMonth } }),
    ]);
    if (closing && (closing.status === 'FINALIZED' || closing.status === 'APPROVED')) {
      throw new Error(`Cannot reverse payment in ${closing.status.toLowerCase()} month ${formatMonthLabel(payment.accountingMonth)}. Reopen month first.`);
    }
    if (period && period.status === 'CLOSED') {
      throw new Error(`Cannot reverse payment in closed billing period ${formatMonthLabel(payment.accountingMonth)}. Reopen month first.`);
    }

    // Verify any overpayment credit created by this payment hasn't already been consumed
    for (const cr of payment.credits) {
      if (cr.remainingPaise < cr.amountPaise) {
        throw new Error(
          'Overpayment credit from this receipt was already applied to a subsequent monthly bill. Apply a ledger adjustment before reversing.'
        );
      }
    }
    if (payment.credits.length > 0) {
      await tx.customerCredit.updateMany({
        where: { sourcePaymentId: payment.id },
        data: { remainingPaise: 0 },
      });
    }

    // Reverse allocations on invoices
    for (const alloc of payment.allocations) {
      const inv = alloc.invoice;
      const newPaid = Math.max(0, inv.paidAmountPaise - alloc.allocatedAmountPaise);
      const newRem = Math.max(0, inv.totalPayablePaise - newPaid - inv.creditAppliedPaise);
      const newStatus = computeInvoiceStatus(newRem, newPaid, inv.creditAppliedPaise, inv.dueDate);
      await tx.invoice.update({
        where: { id: inv.id },
        data: {
          paidAmountPaise: newPaid,
          remainingDuePaise: newRem,
          status: newStatus,
        },
      });
    }
    await tx.paymentAllocation.deleteMany({ where: { paymentId: payment.id } });

    // Safely decrement CollectionSession
    if (payment.collectionSessionId) {
      const sess = await tx.collectionSession.findUnique({ where: { id: payment.collectionSessionId } });
      if (sess) {
        await tx.collectionSession.update({
          where: { id: sess.id },
          data: {
            cashTotalPaise: payment.method === 'CASH' ? Math.max(0, sess.cashTotalPaise - payment.amountPaise) : sess.cashTotalPaise,
            upiTotalPaise: payment.method === 'UPI' ? Math.max(0, sess.upiTotalPaise - payment.amountPaise) : sess.upiTotalPaise,
            transactionCount: Math.max(0, sess.transactionCount - 1),
          },
        });
      }
    }

    const now = new Date();
    let savedReversal;
    if (targetReversal) {
      savedReversal = await tx.paymentReversal.update({
        where: { id: targetReversal.id },
        data: {
          status: 'APPROVED',
          reviewedById: params.ownerId,
          reviewedAt: now,
          reviewNote: params.reviewNote?.trim() || 'Approved by owner',
        },
        include: {
          initiatedBy: { select: { id: true, fullName: true } },
          reviewedBy: { select: { id: true, fullName: true } },
        },
      });
    } else {
      const reversalTransactionId = `REV-${getISTParts().isoDate.replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      savedReversal = await tx.paymentReversal.create({
        data: {
          reversalTransactionId,
          originalPaymentId: payment.id,
          originalTransactionId: payment.transactionId,
          customerId: payment.customerId,
          amountPaise: payment.amountPaise,
          method: payment.method,
          requestType: 'REVERSAL',
          status: 'APPROVED',
          reasonCategory: params.reasonCategory || 'OTHER',
          reason: finalReason,
          reviewNote: params.reviewNote?.trim() || 'Direct owner reversal',
          initiatedById: params.ownerId,
          initiatedByRole: 'OWNER',
          reviewedById: params.ownerId,
          reviewedAt: now,
        },
        include: {
          initiatedBy: { select: { id: true, fullName: true } },
          reviewedBy: { select: { id: true, fullName: true } },
        },
      });
    }

    const updatedPayment = await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: 'REVERSED',
        reversalStatus: 'REVERSED',
        reversedById: params.ownerId,
        reversedAt: now,
        reversalReason: finalReason,
        reversalTransactionId: savedReversal.reversalTransactionId,
      },
      include: {
        customer: true,
        collectedBy: { select: { id: true, fullName: true } },
        reversedBy: { select: { id: true, fullName: true } },
      },
    });

    // Recalculate customer's rolling 30-day cycle after removing this payment
    await recalculateCustomerRollingCycleTx(tx, payment.customerId);

    await writeAuditLog(
      {
        userId: params.ownerId,
        userRole: 'OWNER',
        actionType: 'PAYMENT_REVERSED',
        entityType: 'Payment',
        entityId: payment.id,
        previousData: {
          status: payment.status,
          amountPaise: payment.amountPaise,
          method: payment.method,
          transactionId: payment.transactionId,
          receiptNumber: payment.receiptNumber,
        },
        newData: {
          status: 'REVERSED',
          reversalTransactionId: savedReversal.reversalTransactionId,
          reversalId: savedReversal.id,
          reversalReason: finalReason,
        },
        reason: finalReason,
        ipAddress: params.ipAddress,
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );

    // Notify worker who collected or initiated reversal
    const notifyUsers = new Set<number>([payment.collectedById]);
    if (savedReversal.initiatedById !== params.ownerId) {
      notifyUsers.add(savedReversal.initiatedById);
    }
    for (const uid of notifyUsers) {
      if (uid === params.ownerId) continue;
      await createNotification(
        {
          userId: uid,
          targetRole: 'WORKER',
          title: `Payment Reversed (${savedReversal.reversalTransactionId})`,
          message: `Receipt ${payment.receiptNumber} (₹${(payment.amountPaise / 100).toFixed(0)} · ${payment.customer.name}) was reversed. Reason: ${finalReason}`,
          category: 'CORRECTION',
          linkPath: '/worker/history',
        },
        tx as unknown as ReturnType<typeof getPrisma>
      );
    }

    return { payment: updatedPayment, reversal: savedReversal };
  });

  await scheduleGoogleSheetsSync({
    eventType: 'REVERSAL_UPSERT',
    entityType: 'Payment',
    entityId: result.payment.id,
    reason: `Payment ${result.payment.receiptNumber} reversed (${result.reversal.reversalTransactionId})`,
  });

  return result;
}

export async function rejectPaymentReversalTx(params: {
  reversalId: number;
  reviewNote: string;
  ownerId: number;
  ipAddress?: string | null;
}) {
  if (!params.reviewNote || params.reviewNote.trim().length < 3) {
    throw new Error('A mandatory reason is required to reject a reversal request.');
  }

  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const rev = await tx.paymentReversal.findUnique({
      where: { id: params.reversalId },
      include: { originalPayment: { include: { customer: true } } },
    });
    if (!rev) throw new Error('Reversal request not found');
    if (rev.status !== 'PENDING') {
      throw new Error(`Reversal request is already ${rev.status}.`);
    }

    const now = new Date();
    const updatedRev = await tx.paymentReversal.update({
      where: { id: rev.id },
      data: {
        status: 'REJECTED',
        reviewedById: params.ownerId,
        reviewedAt: now,
        reviewNote: params.reviewNote.trim(),
      },
      include: {
        initiatedBy: { select: { id: true, fullName: true } },
        reviewedBy: { select: { id: true, fullName: true } },
      },
    });

    await tx.payment.update({
      where: { id: rev.originalPaymentId },
      data: { reversalStatus: 'REVERSAL_REJECTED' },
    });

    await writeAuditLog(
      {
        userId: params.ownerId,
        userRole: 'OWNER',
        actionType: 'REVERSAL_REJECTED',
        entityType: 'PaymentReversal',
        entityId: rev.id,
        previousData: { status: 'PENDING', originalPaymentId: rev.originalPaymentId },
        newData: { status: 'REJECTED', reviewNote: params.reviewNote.trim() },
        reason: params.reviewNote.trim(),
        ipAddress: params.ipAddress,
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );

    await createNotification(
      {
        userId: rev.initiatedById,
        targetRole: 'WORKER',
        title: `Reversal Request Rejected`,
        message: `Reversal request ${rev.reversalTransactionId} for ${rev.originalPayment.receiptNumber} (${rev.originalPayment.customer.name}) was rejected: ${params.reviewNote.trim()}`,
        category: 'CORRECTION',
        linkPath: '/worker/history',
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );

    return { reversal: updatedRev };
  });
}

export async function applyAccountAdjustmentTx(params: {
  customerId: number;
  accountingMonth: string;
  adjustmentType: 'CHARGE' | 'DISCOUNT' | 'CREDIT' | 'CORRECTION';
  amountPaise: number;
  reason: string;
  createdById: number;
  createdByRole: string;
  ipAddress?: string | null;
}) {
  const prisma = getPrisma();
  const result = await prisma.$transaction(async (tx) => {
    const [closing, billingPeriod] = await Promise.all([
      tx.monthlyClosing.findUnique({ where: { accountingMonth: params.accountingMonth } }),
      tx.billingPeriod.findUnique({ where: { billingPeriod: params.accountingMonth } }),
    ]);
    if (closing && (closing.status === 'FINALIZED' || closing.status === 'APPROVED')) {
      throw new Error('Cannot apply adjustment to an approved or finalized month without reopening.');
    }
    if (billingPeriod && billingPeriod.status === 'CLOSED') {
      throw new Error('Cannot apply adjustment to a closed month without reopening.');
    }

    const inv = await ensureMonthlyInvoiceForCustomer(tx, params.customerId, params.accountingMonth);
    if (inv.isFinalized) {
      throw new Error('Invoice is finalized and immutable.');
    }

    // For DISCOUNT/CREDIT, signed delta reduces payable; for CHARGE it increases; for CORRECTION signed as given
    const signedDelta =
      params.adjustmentType === 'DISCOUNT' || params.adjustmentType === 'CREDIT'
        ? -Math.abs(params.amountPaise)
        : params.adjustmentType === 'CHARGE'
        ? Math.abs(params.amountPaise)
        : params.amountPaise;

    const adj = await tx.accountAdjustment.create({
      data: {
        customerId: params.customerId,
        invoiceId: inv.id,
        accountingMonth: params.accountingMonth,
        adjustmentType: params.adjustmentType,
        amountPaise: signedDelta,
        reason: params.reason,
        createdById: params.createdById,
      },
    });

    await tx.invoiceLine.create({
      data: {
        invoiceId: inv.id,
        serviceType: 'ADJUSTMENT',
        description: `${params.adjustmentType}: ${params.reason}`,
        amountPaise: signedDelta,
      },
    });

    const newAdjustment = inv.adjustmentPaise + signedDelta;
    const newCurrentBill = inv.cableChargePaise + inv.internetChargePaise + newAdjustment;
    const newTotalPayable = inv.openingBalancePaise + newCurrentBill;
    const newRemaining = Math.max(0, newTotalPayable - inv.paidAmountPaise - inv.creditAppliedPaise);
    const newStatus = computeInvoiceStatus(newRemaining, inv.paidAmountPaise, inv.creditAppliedPaise, inv.dueDate);

    const updatedInv = await tx.invoice.update({
      where: { id: inv.id },
      data: {
        adjustmentPaise: newAdjustment,
        currentBillPaise: newCurrentBill,
        totalPayablePaise: newTotalPayable,
        remainingDuePaise: newRemaining,
        status: newStatus,
      },
    });

    await writeAuditLog(
      {
        userId: params.createdById,
        userRole: params.createdByRole,
        actionType: 'ADJUSTMENT_CREATED',
        entityType: 'Invoice',
        entityId: inv.id,
        previousData: { adjustmentPaise: inv.adjustmentPaise, totalPayablePaise: inv.totalPayablePaise, remainingDuePaise: inv.remainingDuePaise },
        newData: { adjustmentPaise: newAdjustment, totalPayablePaise: newTotalPayable, remainingDuePaise: newRemaining },
        reason: params.reason,
        ipAddress: params.ipAddress,
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );

    return { adjustment: adj, invoice: updatedInv };
  });

  await scheduleGoogleSheetsSync({
    eventType: 'ADJUSTMENT',
    entityType: 'Customer',
    entityId: `${params.customerId}:${params.accountingMonth}`,
    reason: `Account adjustment (${params.adjustmentType}) recorded`,
  });

  return result;
}

export async function flagOrCorrectOrVoidPaymentTx(params: {
  paymentId: number;
  action: 'FLAG' | 'UNFLAG' | 'VOID' | 'CORRECT';
  reason: string;
  newAmountPaise?: number;
  newMethod?: 'CASH' | 'UPI';
  newUpiReference?: string | null;
  actorId: number;
  actorRole: string;
  ipAddress?: string | null;
}) {
  const prisma = getPrisma();
  const result = await prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({
      where: { id: params.paymentId },
      include: { allocations: { include: { invoice: true } }, credits: true, customer: true },
    });
    if (!payment) throw new Error('Payment not found');

    const closing = await tx.monthlyClosing.findUnique({ where: { accountingMonth: payment.accountingMonth } });
    if (closing && closing.status === 'FINALIZED' && params.action !== 'FLAG' && params.action !== 'UNFLAG') {
      throw new Error('Cannot modify payments in a finalized month. Reopen month first.');
    }

    if (params.action === 'FLAG') {
      const updated = await tx.payment.update({
        where: { id: payment.id },
        data: { status: 'FLAGGED', flagReason: params.reason },
      });
      await writeAuditLog({
        userId: params.actorId,
        userRole: params.actorRole,
        actionType: 'PAYMENT_FLAGGED',
        entityType: 'Payment',
        entityId: payment.id,
        previousData: { status: payment.status },
        newData: { status: 'FLAGGED', flagReason: params.reason },
        reason: params.reason,
        ipAddress: params.ipAddress,
      }, tx as unknown as ReturnType<typeof getPrisma>);
      return { payment: updated };
    }

    if (params.action === 'UNFLAG') {
      const updated = await tx.payment.update({
        where: { id: payment.id },
        data: { status: 'CONFIRMED', flagReason: null },
      });
      await writeAuditLog({
        userId: params.actorId,
        userRole: params.actorRole,
        actionType: 'PAYMENT_UNFLAGGED',
        entityType: 'Payment',
        entityId: payment.id,
        previousData: { status: payment.status },
        newData: { status: 'CONFIRMED' },
        reason: params.reason,
        ipAddress: params.ipAddress,
      }, tx as unknown as ReturnType<typeof getPrisma>);
      return { payment: updated };
    }

    if (['VOIDED', 'CORRECTED', 'REVERSED', 'CANCELLED', 'REJECTED', 'PENDING_APPROVAL'].includes(payment.status)) {
      throw new Error(`Payment cannot be modified with status ${payment.status}`);
    }

    // Reverse allocations on invoices
    for (const alloc of payment.allocations) {
      const inv = alloc.invoice;
      const newPaid = Math.max(0, inv.paidAmountPaise - alloc.allocatedAmountPaise);
      const newRem = Math.max(0, inv.totalPayablePaise - newPaid - inv.creditAppliedPaise);
      const newStatus = computeInvoiceStatus(newRem, newPaid, inv.creditAppliedPaise, inv.dueDate);
      await tx.invoice.update({
        where: { id: inv.id },
        data: { paidAmountPaise: newPaid, remainingDuePaise: newRem, status: newStatus },
      });
    }
    await tx.paymentAllocation.deleteMany({ where: { paymentId: payment.id } });

    // Zero out unused credit from this payment
    await tx.customerCredit.updateMany({
      where: { sourcePaymentId: payment.id },
      data: { remainingPaise: 0 },
    });

    // Update CollectionSession
    if (payment.collectionSessionId) {
      await tx.collectionSession.update({
        where: { id: payment.collectionSessionId },
        data: {
          cashTotalPaise: payment.method === 'CASH' ? { decrement: payment.amountPaise } : undefined,
          upiTotalPaise: payment.method === 'UPI' ? { decrement: payment.amountPaise } : undefined,
          transactionCount: { decrement: 1 },
        },
      });
    }

    if (params.action === 'VOID') {
      const voided = await tx.payment.update({
        where: { id: payment.id },
        data: { status: 'VOIDED', flagReason: params.reason },
      });
      await recalculateCustomerRollingCycleTx(tx, payment.customerId);
      await writeAuditLog({
        userId: params.actorId,
        userRole: params.actorRole,
        actionType: 'PAYMENT_VOIDED',
        entityType: 'Payment',
        entityId: payment.id,
        previousData: { amountPaise: payment.amountPaise, method: payment.method, status: payment.status },
        newData: { status: 'VOIDED' },
        reason: params.reason,
        ipAddress: params.ipAddress,
      }, tx as unknown as ReturnType<typeof getPrisma>);
      return { payment: voided };
    }

    // CORRECT action
    const newAmt = params.newAmountPaise ?? payment.amountPaise;
    const newMethod = params.newMethod ?? (payment.method as 'CASH' | 'UPI');
    if (newAmt <= 0) throw new Error('Corrected amount must be greater than ₹0');

    await tx.payment.update({
      where: { id: payment.id },
      data: { status: 'CORRECTED', flagReason: params.reason },
    });

    const settings = await tx.businessSettings.findUnique({ where: { id: 1 } });
    const prefix = settings?.receiptPrefix || 'CN-RCP';
    const monthTag = payment.accountingMonth.replace('-', '');
    const receiptNumber = `${prefix}-${monthTag}-C${payment.id}-${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
    const transactionId = `TXN-CORR-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const newPayment = await tx.payment.create({
      data: {
        transactionId,
        receiptNumber,
        idempotencyKey: `corr-${payment.id}-${Date.now()}`,
        customerId: payment.customerId,
        collectedById: payment.collectedById,
        collectionSessionId: payment.collectionSessionId,
        accountingMonth: payment.accountingMonth,
        amountPaise: newAmt,
        method: newMethod,
        upiReference: newMethod === 'UPI' ? (params.newUpiReference ?? payment.upiReference) : null,
        paymentDate: payment.paymentDate,
        remarks: `Corrected from ${payment.receiptNumber}: ${params.reason}`,
        status: 'CONFIRMED',
        correctedFromPaymentId: payment.id,
      },
    });

    if (payment.collectionSessionId) {
      await tx.collectionSession.update({
        where: { id: payment.collectionSessionId },
        data: {
          cashTotalPaise: newMethod === 'CASH' ? { increment: newAmt } : undefined,
          upiTotalPaise: newMethod === 'UPI' ? { increment: newAmt } : undefined,
          transactionCount: { increment: 1 },
        },
      });
    }

    // Allocate new corrected payment FIFO across ALL unpaid bills
    const openInvoices = await tx.invoice.findMany({
      where: { customerId: payment.customerId, remainingDuePaise: { gt: 0 } },
      orderBy: [{ accountingMonth: 'asc' }, { id: 'asc' }],
    });
    let remToAlloc = newAmt;
    for (const inv of openInvoices) {
      if (remToAlloc <= 0) break;
      const alloc = Math.min(remToAlloc, inv.remainingDuePaise);
      await tx.paymentAllocation.create({
        data: { paymentId: newPayment.id, invoiceId: inv.id, allocatedAmountPaise: alloc },
      });
      const newPaid = inv.paidAmountPaise + alloc;
      const newRem = Math.max(0, inv.remainingDuePaise - alloc);
      const newStatus = computeInvoiceStatus(newRem, newPaid, inv.creditAppliedPaise, inv.dueDate);
      await tx.invoice.update({
        where: { id: inv.id },
        data: { paidAmountPaise: newPaid, remainingDuePaise: newRem, status: newStatus },
      });
      remToAlloc -= alloc;
    }

    if (remToAlloc > 0) {
      await tx.customerCredit.create({
        data: {
          customerId: payment.customerId,
          sourcePaymentId: newPayment.id,
          amountPaise: remToAlloc,
          remainingPaise: remToAlloc,
          reason: `Overpayment credit from corrected receipt ${receiptNumber}`,
        },
      });
    }

    await writeAuditLog({
      userId: params.actorId,
      userRole: params.actorRole,
      actionType: 'PAYMENT_CORRECTED',
      entityType: 'Payment',
      entityId: payment.id,
      previousData: { receiptNumber: payment.receiptNumber, amountPaise: payment.amountPaise, method: payment.method },
      newData: { newPaymentId: newPayment.id, receiptNumber: newPayment.receiptNumber, amountPaise: newAmt, method: newMethod },
      reason: params.reason,
      ipAddress: params.ipAddress,
    }, tx as unknown as ReturnType<typeof getPrisma>);

    return { payment: newPayment, correctedOriginalId: payment.id };
  });

  if (result && 'correctedOriginalId' in result) {
    await scheduleGoogleSheetsSync({
      eventType: 'REVERSAL_UPSERT',
      entityType: 'Payment',
      entityId: params.paymentId,
      reason: `Payment corrected (${params.reason})`,
    });
    if (result.payment) {
      await scheduleGoogleSheetsSync({
        eventType: 'PAYMENT_UPSERT',
        entityType: 'Payment',
        entityId: result.payment.id,
        reason: `Corrected replacement receipt ${result.payment.receiptNumber}`,
      });
    }
  } else if (result?.payment) {
    await scheduleGoogleSheetsSync({
      eventType: params.action === 'VOID' ? 'REVERSAL_UPSERT' : 'PAYMENT_UPSERT',
      entityType: 'Payment',
      entityId: result.payment.id,
      reason: `Payment ${params.action}`,
    });
  }

  return result;
}

export interface PendingMonthBreakdown {
  accountingMonth: string;
  monthLabel: string;
  totalPayablePaise: number;
  paidAmountPaise: number;
  remainingDuePaise: number;
  status: string;
}

export interface CustomerCumulativeSummary {
  accountingMonth: string;
  openingBalancePaise: number;
  priorUnpaidPaise: number;
  cableChargePaise: number;
  internetChargePaise: number;
  adjustmentPaise: number;
  currentBillPaise: number;
  totalPayablePaise: number;
  paidAmountPaise: number;
  creditAppliedPaise: number;
  remainingDuePaise: number;
  cumulativeOutstandingPaise: number;
  pendingMonthsCount: number;
  pendingMonthsList: PendingMonthBreakdown[];
  oldestUnpaidMonth: string | null;
  latestPaymentDate: string | null;
  totalBilledAllMonthsPaise: number;
  totalPaidAllMonthsPaise: number;
  creditBalancePaise: number;
  status: string;
}

export function buildPendingMonthsList(
  unpaidInvoices: Array<{
    accountingMonth: string;
    openingBalancePaise?: number;
    currentBillPaise?: number;
    totalPayablePaise: number;
    paidAmountPaise: number;
    creditAppliedPaise: number;
    remainingDuePaise: number;
    status: string;
  }>,
  options?: {
    monthlyBillPaise?: number;
    fallbackMonth?: string;
    totalRemainingDuePaise?: number;
  }
): PendingMonthBreakdown[] {
  const byMonth = new Map<
    string,
    PendingMonthBreakdown & { openingBalancePaise: number; currentBillPaise: number }
  >();

  for (const u of unpaidInvoices) {
    if (u.remainingDuePaise <= 0 || u.status === 'DEACTIVATED' || u.status === 'CANCELLED') continue;
    const existing = byMonth.get(u.accountingMonth);
    if (existing) {
      existing.openingBalancePaise += u.openingBalancePaise ?? 0;
      existing.currentBillPaise += u.currentBillPaise ?? 0;
      existing.totalPayablePaise += u.totalPayablePaise;
      existing.paidAmountPaise += u.paidAmountPaise + u.creditAppliedPaise;
      existing.remainingDuePaise += u.remainingDuePaise;
      if (u.status === 'OVERDUE') existing.status = 'OVERDUE';
      else if (u.status === 'PARTIAL' && existing.status !== 'OVERDUE') existing.status = 'PARTIAL';
    } else {
      byMonth.set(u.accountingMonth, {
        accountingMonth: u.accountingMonth,
        monthLabel: formatMonthLabel(u.accountingMonth),
        openingBalancePaise: u.openingBalancePaise ?? 0,
        currentBillPaise: u.currentBillPaise ?? 0,
        totalPayablePaise: u.totalPayablePaise,
        paidAmountPaise: u.paidAmountPaise + u.creditAppliedPaise,
        remainingDuePaise: u.remainingDuePaise,
        status: u.status,
      });
    }
  }

  let items = Array.from(byMonth.values()).sort((a, b) =>
    a.accountingMonth.localeCompare(b.accountingMonth)
  );

  // If no unpaid invoices exist yet (e.g. unbilled new customer with opening balance + current bill)
  if (
    items.length === 0 &&
    options?.fallbackMonth &&
    options.totalRemainingDuePaise &&
    options.totalRemainingDuePaise > 0
  ) {
    const rate = options.monthlyBillPaise && options.monthlyBillPaise > 0 ? options.monthlyBillPaise : 0;
    const excess = rate > 0 ? Math.max(0, options.totalRemainingDuePaise - rate) : 0;
    items = [
      {
        accountingMonth: options.fallbackMonth,
        monthLabel: formatMonthLabel(options.fallbackMonth),
        openingBalancePaise: excess,
        currentBillPaise: rate > 0 ? Math.min(rate, options.totalRemainingDuePaise) : options.totalRemainingDuePaise,
        totalPayablePaise: options.totalRemainingDuePaise,
        paidAmountPaise: 0,
        remainingDuePaise: options.totalRemainingDuePaise,
        status: 'UNPAID',
      },
    ];
  }

  // If the oldest unpaid invoice carries unpaid prior opening balance across multiple months,
  // expand that prior balance into month-by-month entries backwards so pending month count & quick-select options are exact.
  const monthlyRate =
    options?.monthlyBillPaise && options.monthlyBillPaise > 0
      ? options.monthlyBillPaise
      : items[0]?.currentBillPaise && items[0].currentBillPaise > 0
      ? items[0].currentBillPaise
      : 0;

  if (items.length > 0 && monthlyRate > 0) {
    const oldest = items[0];
    const baseMonthPortion =
      oldest.currentBillPaise > 0 ? oldest.currentBillPaise : monthlyRate;
    const carriesPriorBalance =
      oldest.openingBalancePaise > 0 || oldest.remainingDuePaise > baseMonthPortion;

    if (carriesPriorBalance && oldest.remainingDuePaise > baseMonthPortion) {
      const priorExcessPaise = oldest.remainingDuePaise - baseMonthPortion;
      const priorMonthsNeeded = Math.min(24, Math.ceil(priorExcessPaise / monthlyRate));

      if (priorMonthsNeeded > 0) {
        const expandedPrior: Array<
          PendingMonthBreakdown & { openingBalancePaise: number; currentBillPaise: number }
        > = [];
        let remainingPrior = priorExcessPaise;

        for (let offset = 1; offset <= priorMonthsNeeded && remainingPrior > 0; offset++) {
          const targetMonth = shiftYearMonth(oldest.accountingMonth, -offset);
          const slicePaise =
            offset === priorMonthsNeeded ? remainingPrior : Math.min(monthlyRate, remainingPrior);
          remainingPrior -= slicePaise;
          expandedPrior.unshift({
            accountingMonth: targetMonth,
            monthLabel: formatMonthLabel(targetMonth),
            openingBalancePaise: 0,
            currentBillPaise: slicePaise,
            totalPayablePaise: slicePaise,
            paidAmountPaise: 0,
            remainingDuePaise: slicePaise,
            status: 'OVERDUE',
          });
        }

        const adjustedOldest = {
          ...oldest,
          openingBalancePaise: 0,
          totalPayablePaise: Math.max(baseMonthPortion, oldest.totalPayablePaise - priorExcessPaise),
          remainingDuePaise: baseMonthPortion,
        };

        items = [...expandedPrior, adjustedOldest, ...items.slice(1)];
      }
    }
  }

  return items.map(({ accountingMonth, monthLabel, totalPayablePaise, paidAmountPaise, remainingDuePaise, status }) => ({
    accountingMonth,
    monthLabel,
    totalPayablePaise,
    paidAmountPaise,
    remainingDuePaise,
    status,
  }));
}

export async function getCustomerCurrentBalance(
  customerId: number,
  accountingMonth?: string
): Promise<CustomerCumulativeSummary | null> {
  const prisma = getPrisma();
  const month = accountingMonth || getISTParts().yearMonth;
  const [cust, allInvoices, credits, latestPayment] = await Promise.all([
    prisma.customer.findUnique({ where: { id: customerId } }),
    prisma.invoice.findMany({
      where: { customerId, accountingMonth: { lte: month } },
      orderBy: { accountingMonth: 'asc' },
    }),
    prisma.customerCredit.aggregate({
      where: { customerId, remainingPaise: { gt: 0 } },
      _sum: { remainingPaise: true },
    }),
    prisma.payment.findFirst({
      where: { customerId, status: { in: ['CONFIRMED', 'FLAGGED'] } },
      orderBy: [{ paymentDate: 'desc' }, { id: 'desc' }],
      select: { paymentDate: true },
    }),
  ]);
  if (!cust) return null;

  const monthlyRatePaise =
    (cust.cableEnabled ? cust.cableChargePaise : 0) +
    (cust.internetEnabled ? cust.internetChargePaise : 0);

  const activeInvoices = allInvoices.filter(
    (i) => i.status !== 'DEACTIVATED' && i.status !== 'CANCELLED' && !i.isDeactivatedInHistory
  );
  const effectiveActiveInvoices =
    month >= ACTIVE_PENDING_BASELINE_MONTH
      ? activeInvoices.filter((i) => i.accountingMonth >= ACTIVE_PENDING_BASELINE_MONTH)
      : activeInvoices;
  const creditBalancePaise = credits._sum.remainingPaise || 0;
  const currMonthInvoices = activeInvoices.filter((i) => i.accountingMonth === month);
  const inv = currMonthInvoices.find((i) => i.serviceScope === 'COMBINED') || currMonthInvoices[0];
  const priorUnpaidInvoices = effectiveActiveInvoices.filter((i) => i.accountingMonth < month && i.remainingDuePaise > 0);
  const priorUnpaidPaise = priorUnpaidInvoices.reduce((s, i) => s + i.remainingDuePaise, 0);
  const unpaidInvoices = effectiveActiveInvoices.filter((i) => i.remainingDuePaise > 0);
  const pendingMonthsList = buildPendingMonthsList(unpaidInvoices, {
    monthlyBillPaise: monthlyRatePaise,
  });

  const totalBilledAllMonthsPaise = activeInvoices.reduce((s, i) => s + i.totalPayablePaise, 0);
  const totalPaidAllMonthsPaise = activeInvoices.reduce((s, i) => s + i.paidAmountPaise + i.creditAppliedPaise, 0);

  if (inv) {
    const cumulativeOutstandingPaise = unpaidInvoices.reduce((s, i) => s + i.remainingDuePaise, 0);
    const aggOpening = currMonthInvoices.reduce((s, i) => s + i.openingBalancePaise, 0);
    const aggCable = currMonthInvoices.reduce((s, i) => s + i.cableChargePaise, 0);
    const aggInternet = currMonthInvoices.reduce((s, i) => s + i.internetChargePaise, 0);
    const aggAdj = currMonthInvoices.reduce((s, i) => s + i.adjustmentPaise, 0);
    const aggBill = currMonthInvoices.reduce((s, i) => s + i.currentBillPaise, 0);
    const aggPayable = currMonthInvoices.reduce((s, i) => s + i.totalPayablePaise, 0);
    const aggPaid = currMonthInvoices.reduce((s, i) => s + i.paidAmountPaise, 0);
    const aggCredit = currMonthInvoices.reduce((s, i) => s + i.creditAppliedPaise, 0);
    const aggRemaining = currMonthInvoices.reduce((s, i) => s + i.remainingDuePaise, 0);

    return {
      accountingMonth: month,
      openingBalancePaise: aggOpening,
      priorUnpaidPaise,
      cableChargePaise: aggCable,
      internetChargePaise: aggInternet,
      adjustmentPaise: aggAdj,
      currentBillPaise: aggBill,
      totalPayablePaise: aggPayable,
      paidAmountPaise: aggPaid,
      creditAppliedPaise: aggCredit,
      remainingDuePaise: cumulativeOutstandingPaise,
      cumulativeOutstandingPaise,
      pendingMonthsCount: pendingMonthsList.length,
      pendingMonthsList,
      oldestUnpaidMonth: pendingMonthsList[0]?.accountingMonth ?? null,
      latestPaymentDate: (latestPayment?.paymentDate || cust.lastPaymentDate)?.toISOString() ?? null,
      totalBilledAllMonthsPaise,
      totalPaidAllMonthsPaise,
      creditBalancePaise,
      status: computeInvoiceStatus(
        aggRemaining,
        aggPaid,
        aggCredit,
        inv.dueDate,
        creditBalancePaise > 0
      ),
    };
  }

  const cable = cust.status === 'ACTIVE' && cust.cableEnabled ? cust.cableChargePaise : 0;
  const internet = cust.status === 'ACTIVE' && cust.internetEnabled ? cust.internetChargePaise : 0;
  const currentBill = cable + internet;
  const unbilledOpening = allInvoices.length === 0 ? cust.openingBalancePaise : 0;
  const totalPayable = unbilledOpening + currentBill;
  const cumulativeOutstandingPaise = priorUnpaidPaise + totalPayable;
  const effectivePendingList =
    totalPayable > 0
      ? [
          ...pendingMonthsList,
          ...buildPendingMonthsList([], {
            monthlyBillPaise: currentBill || monthlyRatePaise,
            fallbackMonth: month,
            totalRemainingDuePaise: totalPayable,
          }),
        ]
      : pendingMonthsList;

  return {
    accountingMonth: month,
    openingBalancePaise: unbilledOpening,
    priorUnpaidPaise,
    cableChargePaise: cable,
    internetChargePaise: internet,
    adjustmentPaise: 0,
    currentBillPaise: currentBill,
    totalPayablePaise: totalPayable,
    paidAmountPaise: 0,
    creditAppliedPaise: 0,
    remainingDuePaise: cumulativeOutstandingPaise,
    cumulativeOutstandingPaise,
    pendingMonthsCount: effectivePendingList.length,
    pendingMonthsList: effectivePendingList,
    oldestUnpaidMonth: effectivePendingList[0]?.accountingMonth ?? null,
    latestPaymentDate: (latestPayment?.paymentDate || cust.lastPaymentDate)?.toISOString() ?? null,
    totalBilledAllMonthsPaise: totalBilledAllMonthsPaise + totalPayable,
    totalPaidAllMonthsPaise,
    creditBalancePaise,
    status: cumulativeOutstandingPaise === 0 ? 'PAID' : 'UNPAID',
  };
}
