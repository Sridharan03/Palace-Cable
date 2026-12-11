import crypto from 'crypto';
import { getPrisma } from '../db.ts';
import { createNotification, writeAuditLog } from '../audit.ts';
import { ACTIVE_PENDING_BASELINE_MONTH, formatMonthLabel, getISTParts } from '../../shared/date.ts';
import { generateMonthlyInvoicesForAllActive } from './ledgerService.ts';

export interface ClosingException {
  type: string;
  severity: 'WARNING' | 'CRITICAL' | 'INFO';
  title: string;
  detail: string;
  entityId?: number | string;
}

export async function prepareMonthEndClosing(accountingMonth: string, actorId: number, actorRole: string) {
  const prisma = getPrisma();
  const existing = await prisma.monthlyClosing.findUnique({ where: { accountingMonth } });
  if (existing && existing.status === 'FINALIZED') {
    throw new Error(`${formatMonthLabel(accountingMonth)} is already finalized. Reopen it first if adjustments are required.`);
  }

  // Step 1: Ensure invoices exist for all active customers ONLY for active/live billing months
  const currMonth = getISTParts().yearMonth;
  const [existingPeriod, nonHistInvCount] = await Promise.all([
    prisma.billingPeriod.findUnique({ where: { billingPeriod: accountingMonth }, select: { id: true } }),
    prisma.invoice.count({ where: { accountingMonth, isHistorical: false } }),
  ]);
  if (accountingMonth >= currMonth || existingPeriod != null || nonHistInvCount > 0) {
    await generateMonthlyInvoicesForAllActive(accountingMonth);
  }

  // Step 2: Gather customers, invoices, payments, credits, sessions, correction requests
  const customers = await prisma.customer.findMany({
    where: { isDeleted: false },
    orderBy: { customerCode: 'asc' },
  });

  const [invoices, allInvoicesUpToMonth] = await Promise.all([
    prisma.invoice.findMany({ where: { accountingMonth } }),
    prisma.invoice.findMany({
      where: { accountingMonth: { lte: accountingMonth }, customer: { isDeleted: false } },
    }),
  ]);
  const invListByCustomer = new Map<number, typeof invoices>();
  for (const inv of invoices) {
    const list = invListByCustomer.get(inv.customerId) || [];
    list.push(inv);
    invListByCustomer.set(inv.customerId, list);
  }
  const allInvByCustomer = new Map<number, typeof allInvoicesUpToMonth>();
  for (const inv of allInvoicesUpToMonth) {
    const list = allInvByCustomer.get(inv.customerId) || [];
    list.push(inv);
    allInvByCustomer.set(inv.customerId, list);
  }

  const payments = await prisma.payment.findMany({
    where: { accountingMonth, status: { in: ['CONFIRMED', 'FLAGGED'] } },
    include: {
      customer: { select: { id: true, customerCode: true, name: true } },
      collectedBy: { select: { id: true, fullName: true } },
      allocations: true,
    },
    orderBy: { paymentDate: 'asc' },
  });

  const credits = await prisma.customerCredit.groupBy({
    by: ['customerId'],
    where: { remainingPaise: { gt: 0 } },
    _sum: { remainingPaise: true },
  });
  const creditByCustomer = new Map(credits.map((c) => [c.customerId, c._sum.remainingPaise || 0]));

  const pendingCorrections = await prisma.correctionRequest.findMany({
    where: { status: 'PENDING', payment: { accountingMonth } },
    include: { payment: { include: { customer: true } } },
  });

  const pendingReversals = await prisma.paymentReversal.findMany({
    where: { status: 'PENDING', originalPayment: { accountingMonth } },
    include: { originalPayment: { include: { customer: true } } },
  });

  const pendingApprovalPayments = await prisma.payment.findMany({
    where: { accountingMonth, status: 'PENDING_APPROVAL' },
    include: { customer: true },
  });

  const unverifiedSessions = await prisma.collectionSession.findMany({
    where: {
      sessionDate: { startsWith: accountingMonth },
      status: { not: 'VERIFIED' },
      transactionCount: { gt: 0 },
    },
    include: { worker: { select: { fullName: true } } },
  });

  // Step 3 & 4: Compute cumulative totals (preserving all unpaid prior months without resetting balances)
  let totalOpeningPaise = 0;
  let totalMonthlyBillingPaise = 0;
  let totalAdjustmentsPaise = 0;
  let totalCreditPaise = 0;
  let totalClosingOutstandingPaise = 0;
  let activeCustomers = 0;
  let cableConnections = 0;
  let internetConnections = 0;
  let cumulativeOutstandingAccounts = 0;

  const exceptions: ClosingException[] = [];

  for (const c of customers) {
    if (c.status === 'ACTIVE') {
      activeCustomers++;
      if (c.cableEnabled) cableConnections++;
      if (c.internetEnabled) internetConnections++;
    }
    if (!c.mobile || c.mobile.trim().length < 10 || !c.address) {
      exceptions.push({
        type: 'MISSING_CUSTOMER_DETAILS',
        severity: 'WARNING',
        title: `Incomplete details: ${c.name} (${c.customerCode})`,
        detail: 'Missing valid 10-digit mobile or street address.',
        entityId: c.id,
      });
    }

    const custMonthInvs = invListByCustomer.get(c.id) || [];
    const inv = custMonthInvs[0];
    const custAllInv = (allInvByCustomer.get(c.id) || []).filter(
      (i) =>
        i.status !== 'DEACTIVATED' &&
        i.status !== 'CANCELLED' &&
        !i.isDeactivatedInHistory &&
        (accountingMonth >= ACTIVE_PENDING_BASELINE_MONTH ? i.accountingMonth >= ACTIVE_PENDING_BASELINE_MONTH : true)
    );
    const priorUnpaidPaise = custAllInv
      .filter((i) => i.accountingMonth < accountingMonth && i.remainingDuePaise > 0)
      .reduce((s, i) => s + i.remainingDuePaise, 0);
    const cumulativeDuePaise = custAllInv
      .filter((i) => i.remainingDuePaise > 0)
      .reduce((s, i) => s + i.remainingDuePaise, 0);

    const monthOpening = custMonthInvs.reduce((s, i) => s + i.openingBalancePaise, 0);
    totalOpeningPaise += priorUnpaidPaise + (custMonthInvs.length > 0 ? monthOpening : custAllInv.length === 0 ? c.openingBalancePaise : 0);
    if (custMonthInvs.length > 0) {
      totalMonthlyBillingPaise += custMonthInvs.reduce((s, i) => s + i.currentBillPaise, 0);
      totalAdjustmentsPaise += custMonthInvs.reduce((s, i) => s + i.adjustmentPaise, 0);
      if (custMonthInvs.some((i) => i.remainingDuePaise < 0)) {
        exceptions.push({
          type: 'NEGATIVE_BALANCE',
          severity: 'CRITICAL',
          title: `Negative balance on ${c.customerCode}`,
          detail: `Invoice ${inv.invoiceNumber} has negative due.`,
          entityId: inv.id,
        });
      }
    }
    totalClosingOutstandingPaise += cumulativeDuePaise;
    if (cumulativeDuePaise > 0) cumulativeOutstandingAccounts++;
    totalCreditPaise += creditByCustomer.get(c.id) || 0;
  }

  let totalCollectionsPaise = 0;
  let totalCashPaise = 0;
  let totalUpiPaise = 0;

  for (const p of payments) {
    totalCollectionsPaise += p.amountPaise;
    if (p.method === 'CASH') totalCashPaise += p.amountPaise;
    else totalUpiPaise += p.amountPaise;

    const allocSum = p.allocations.reduce((s, a) => s + a.allocatedAmountPaise, 0);
    if (allocSum === 0 && (creditByCustomer.get(p.customerId) || 0) === 0) {
      exceptions.push({
        type: 'UNALLOCATED_PAYMENT',
        severity: 'WARNING',
        title: `Unallocated payment ${p.receiptNumber}`,
        detail: `₹${(p.amountPaise / 100).toFixed(0)} from ${p.customer.name} has no invoice allocation.`,
        entityId: p.id,
      });
    }
    if (p.status === 'FLAGGED') {
      exceptions.push({
        type: 'FLAGGED_PAYMENT',
        severity: 'CRITICAL',
        title: `Flagged transaction ${p.receiptNumber}`,
        detail: p.flagReason || 'Flagged by owner for review.',
        entityId: p.id,
      });
    }
  }

  for (const cr of pendingCorrections) {
    exceptions.push({
      type: 'PENDING_CORRECTION',
      severity: 'CRITICAL',
      title: `Pending correction request on ${cr.payment.receiptNumber}`,
      detail: cr.reason,
      entityId: cr.id,
    });
  }

  for (const rv of pendingReversals) {
    exceptions.push({
      type: 'PENDING_REVERSAL',
      severity: 'CRITICAL',
      title: `Pending reversal request ${rv.reversalTransactionId} on ${rv.originalPayment.receiptNumber}`,
      detail: `${rv.originalPayment.customer.name}: ${rv.reason}`,
      entityId: rv.id,
    });
  }

  for (const pp of pendingApprovalPayments) {
    exceptions.push({
      type: 'PENDING_PAYMENT_APPROVAL',
      severity: 'WARNING',
      title: `Pending payment approval ${pp.receiptNumber}`,
      detail: `₹${(pp.amountPaise / 100).toFixed(0)} from ${pp.customer.name} awaiting owner approval.`,
      entityId: pp.id,
    });
  }

  for (const sess of unverifiedSessions) {
    exceptions.push({
      type: 'UNVERIFIED_SESSION',
      severity: 'INFO',
      title: `Unverified collection session (${sess.sessionDate})`,
      detail: `${sess.worker.fullName}: ₹${((sess.cashTotalPaise + sess.upiTotalPaise) / 100).toFixed(0)} (${sess.transactionCount} txns)`,
      entityId: sess.id,
    });
  }

  const outstandingCount = cumulativeOutstandingAccounts;
  if (outstandingCount > 0) {
    exceptions.push({
      type: 'OUTSTANDING_ACCOUNTS',
      severity: 'INFO',
      title: `${outstandingCount} customers carry cumulative unpaid balance`,
      detail: `Total ₹${(totalClosingOutstandingPaise / 100).toLocaleString('en-IN')} across all unpaid months remains open without reset.`,
    });
  }

  const snapshotRef = existing?.snapshotRef || `SNAP-${accountingMonth.replace('-', '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

  const closing = await prisma.monthlyClosing.upsert({
    where: { accountingMonth },
    update: {
      status: 'READY_FOR_APPROVAL',
      totalCustomers: customers.length,
      activeCustomers,
      cableConnections,
      internetConnections,
      totalOpeningPaise,
      totalMonthlyBillingPaise,
      totalAdjustmentsPaise,
      totalCollectionsPaise,
      totalCashPaise,
      totalUpiPaise,
      totalCreditPaise,
      totalClosingOutstandingPaise,
      transactionCount: payments.length,
      exceptionCount: exceptions.length,
      exceptionsJson: JSON.stringify(exceptions),
    },
    create: {
      accountingMonth,
      monthLabel: formatMonthLabel(accountingMonth),
      snapshotRef,
      status: 'READY_FOR_APPROVAL',
      totalCustomers: customers.length,
      activeCustomers,
      cableConnections,
      internetConnections,
      totalOpeningPaise,
      totalMonthlyBillingPaise,
      totalAdjustmentsPaise,
      totalCollectionsPaise,
      totalCashPaise,
      totalUpiPaise,
      totalCreditPaise,
      totalClosingOutstandingPaise,
      transactionCount: payments.length,
      exceptionCount: exceptions.length,
      exceptionsJson: JSON.stringify(exceptions),
    },
  });

  await writeAuditLog({
    userId: actorId > 0 ? actorId : null,
    userRole: actorRole,
    actionType: 'MONTHLY_PREPARED',
    entityType: 'MonthlyClosing',
    entityId: closing.snapshotRef,
    newData: { accountingMonth, transactionCount: payments.length, exceptionCount: exceptions.length },
  });

  await createNotification({
    targetRole: 'OWNER',
    title: `${closing.monthLabel} Accounts Ready for Approval`,
    message: `${payments.length} transactions reconciled. Review exceptions and approve month-end closing.`,
    category: 'CLOSING',
    linkPath: `/owner/approvals`,
  });

  return closing;
}

export async function approveMonthEndClosing(accountingMonth: string, ownerId: number, ipAddress?: string | null) {
  const prisma = getPrisma();
  const closing = await prisma.monthlyClosing.findUnique({ where: { accountingMonth } });
  if (!closing) {
    throw new Error('Please run Prepare & Reconcile first before approving.');
  }
  if (closing.status === 'FINALIZED') {
    throw new Error('Month is already finalized.');
  }

  const updated = await prisma.monthlyClosing.update({
    where: { accountingMonth },
    data: {
      status: 'APPROVED',
      approvedById: ownerId,
      approvedAt: new Date(),
    },
  });

  await writeAuditLog({
    userId: ownerId,
    userRole: 'OWNER',
    actionType: 'MONTHLY_APPROVED',
    entityType: 'MonthlyClosing',
    entityId: updated.snapshotRef,
    previousData: { status: closing.status },
    newData: { status: 'APPROVED', approvedById: ownerId },
    ipAddress,
  });

  return updated;
}

export async function finalizeMonthEndClosing(accountingMonth: string, ownerId: number, ipAddress?: string | null) {
  const prisma = getPrisma();
  const closing = await prisma.monthlyClosing.findUnique({ where: { accountingMonth } });
  if (!closing) {
    throw new Error('Monthly closing record not found.');
  }
  if (closing.status !== 'APPROVED') {
    throw new Error('Month must be explicitly approved by the Owner before finalization.');
  }

  const finalized = await prisma.$transaction(async (tx) => {
    // Clear any prior snapshot rows if this was reopened earlier
    await tx.monthlyClosingCustomerSnapshot.deleteMany({ where: { monthlyClosingId: closing.id } });
    await tx.monthlyClosingTransactionSnapshot.deleteMany({ where: { monthlyClosingId: closing.id } });

    const customers = await tx.customer.findMany({
      where: { isDeleted: false },
      orderBy: { customerCode: 'asc' },
    });
    const [invoices, allInvoicesUpToMonth] = await Promise.all([
      tx.invoice.findMany({ where: { accountingMonth } }),
      tx.invoice.findMany({
        where: { accountingMonth: { lte: accountingMonth }, customer: { isDeleted: false } },
      }),
    ]);
    const invMap = new Map(invoices.map((i) => [i.customerId, i]));
    const allInvMap = new Map<number, typeof allInvoicesUpToMonth>();
    for (const inv of allInvoicesUpToMonth) {
      const arr = allInvMap.get(inv.customerId) || [];
      arr.push(inv);
      allInvMap.set(inv.customerId, arr);
    }

    const credits = await tx.customerCredit.groupBy({
      by: ['customerId'],
      where: { remainingPaise: { gt: 0 } },
      _sum: { remainingPaise: true },
    });
    const creditMap = new Map(credits.map((c) => [c.customerId, c._sum.remainingPaise || 0]));

    const custSnapshots = customers.map((c) => {
      const inv = invMap.get(c.id);
      const custAll = (allInvMap.get(c.id) || []).filter(
        (i) =>
          i.status !== 'DEACTIVATED' &&
          i.status !== 'CANCELLED' &&
          !i.isDeactivatedInHistory &&
          (accountingMonth >= ACTIVE_PENDING_BASELINE_MONTH ? i.accountingMonth >= ACTIVE_PENDING_BASELINE_MONTH : true)
      );
      const priorUnpaidPaise = custAll
        .filter((i) => i.accountingMonth < accountingMonth && i.remainingDuePaise > 0)
        .reduce((s, i) => s + i.remainingDuePaise, 0);
      const cumulativeDuePaise = custAll
        .filter((i) => i.remainingDuePaise > 0)
        .reduce((s, i) => s + i.remainingDuePaise, 0);

      const openingBalancePaise =
        priorUnpaidPaise + (inv ? inv.openingBalancePaise : custAll.length === 0 ? c.openingBalancePaise : 0);
      const currentMonthlyBillPaise = inv?.currentBillPaise ?? 0;

      return {
        monthlyClosingId: closing.id,
        customerId: c.id,
        customerCode: c.customerCode,
        customerName: c.name,
        phone: c.mobile,
        address: c.address,
        area: c.area,
        customerStatus: c.status,
        openingBalancePaise,
        cableChargePaise: inv?.cableChargePaise ?? 0,
        internetChargePaise: inv?.internetChargePaise ?? 0,
        adjustmentsPaise: inv?.adjustmentPaise ?? 0,
        currentMonthlyBillPaise,
        totalPayablePaise: openingBalancePaise + currentMonthlyBillPaise,
        totalPaidPaise: inv ? inv.paidAmountPaise + inv.creditAppliedPaise : 0,
        creditBalancePaise: creditMap.get(c.id) ?? 0,
        closingOutstandingPaise: custAll.length === 0 ? c.openingBalancePaise : cumulativeDuePaise,
      };
    });

    if (custSnapshots.length > 0) {
      await tx.monthlyClosingCustomerSnapshot.createMany({ data: custSnapshots });
    }

    const payments = await tx.payment.findMany({
      where: { accountingMonth, status: { in: ['CONFIRMED', 'FLAGGED'] } },
      include: {
        customer: { select: { customerCode: true, name: true } },
        collectedBy: { select: { fullName: true } },
      },
      orderBy: { paymentDate: 'asc' },
    });

    const txSnapshots = payments.map((p) => ({
      monthlyClosingId: closing.id,
      paymentId: p.id,
      transactionId: p.transactionId,
      receiptNumber: p.receiptNumber,
      customerId: p.customerId,
      customerCode: p.customer.customerCode,
      customerName: p.customer.name,
      workerId: p.collectedById,
      workerName: p.collectedBy.fullName,
      amountPaise: p.amountPaise,
      method: p.method,
      upiReference: p.upiReference,
      paymentDate: p.paymentDate,
      status: p.status,
      remarks: p.remarks,
    }));

    if (txSnapshots.length > 0) {
      await tx.monthlyClosingTransactionSnapshot.createMany({ data: txSnapshots });
    }

    // Lock invoices for this month
    await tx.invoice.updateMany({
      where: { accountingMonth },
      data: { isFinalized: true },
    });

    const result = await tx.monthlyClosing.update({
      where: { id: closing.id },
      data: {
        status: 'FINALIZED',
        finalizedAt: new Date(),
      },
    });

    await tx.billingPeriod.upsert({
      where: { billingPeriod: accountingMonth },
      update: { status: 'CLOSED', closedAt: new Date() },
      create: {
        billingPeriod: accountingMonth,
        monthLabel: result.monthLabel,
        status: 'CLOSED',
        closedAt: new Date(),
        reportGeneratedAt: new Date(),
      },
    });

    await writeAuditLog(
      {
        userId: ownerId,
        userRole: 'OWNER',
        actionType: 'MONTHLY_FINALIZED',
        entityType: 'MonthlyClosing',
        entityId: result.snapshotRef,
        newData: {
          accountingMonth,
          customerSnapshots: custSnapshots.length,
          transactionSnapshots: txSnapshots.length,
        },
        reason: 'Immutable monthly snapshot finalized',
        ipAddress,
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );

    await createNotification(
      {
        targetRole: 'OWNER',
        title: `${result.monthLabel} Finalized & Ready for Export`,
        message: `Immutable snapshot ${result.snapshotRef} created. Official Excel workbook is ready to download.`,
        category: 'CLOSING',
        linkPath: `/owner/reports`,
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );

    return result;
  }, { maxWait: 10000, timeout: 60000 });

  try {
    const { enqueueGoogleSheetsSync } = await import('./googleSheetsService.ts');
    await enqueueGoogleSheetsSync({
      eventType: 'MONTHLY_SUMMARY',
      entityType: 'MonthlyClosing',
      entityId: accountingMonth,
      reason: `Monthly closing finalized for ${finalized.monthLabel}`,
    });
  } catch (err) {
    console.error('[GoogleSheets] Finalize sync trigger error:', err instanceof Error ? err.message : err);
  }

  return finalized;
}

export async function reopenMonthEndClosing(accountingMonth: string, ownerId: number, reason: string, ipAddress?: string | null) {
  const prisma = getPrisma();
  const closing = await prisma.monthlyClosing.findUnique({ where: { accountingMonth } });
  if (!closing) throw new Error('Monthly closing not found');
  if (!reason || reason.trim().length < 5) throw new Error('A detailed reason is required to reopen a closed month.');

  const updated = await prisma.$transaction(async (tx) => {
    await tx.invoice.updateMany({
      where: { accountingMonth },
      data: { isFinalized: false },
    });
    const res = await tx.monthlyClosing.update({
      where: { id: closing.id },
      data: {
        status: 'REOPENED',
        reopenReason: reason,
      },
    });
    await tx.billingPeriod.upsert({
      where: { billingPeriod: accountingMonth },
      update: { status: 'REOPENED', notes: `Reopened: ${reason}` },
      create: {
        billingPeriod: accountingMonth,
        monthLabel: closing.monthLabel,
        status: 'REOPENED',
        notes: `Reopened: ${reason}`,
      },
    });
    await writeAuditLog(
      {
        userId: ownerId,
        userRole: 'OWNER',
        actionType: 'MONTHLY_REOPENED',
        entityType: 'MonthlyClosing',
        entityId: closing.snapshotRef,
        previousData: { status: closing.status },
        newData: { status: 'REOPENED' },
        reason,
        ipAddress,
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );
    return res;
  });

  return updated;
}
