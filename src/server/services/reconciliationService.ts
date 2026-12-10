import { getPrisma } from '../db.ts';
import { writeAuditLog } from '../audit.ts';
import { formatMonthLabel, getISTParts } from '../../shared/date.ts';
import { computeInvoiceStatus } from './ledgerService.ts';
import { createDatabaseBackup } from './backupService.ts';

export interface ReconciliationInconsistency {
  type:
    | 'DOUBLE_COUNTED_OPENING'
    | 'FORMULA_MISMATCH'
    | 'ALLOCATION_MISMATCH'
    | 'UNALLOCATED_CONFIRMED_PAYMENT'
    | 'DUPLICATE_INVOICE'
    | 'MISSING_CURRENT_BILL';
  severity: 'HIGH' | 'MEDIUM' | 'INFO';
  customerId: number;
  customerCode: string;
  customerName: string;
  invoiceId?: number;
  accountingMonth?: string;
  detail: string;
}

export interface BillingReconciliationReport {
  generatedAt: string;
  currentMonth: string;
  currentMonthLabel: string;
  summary: {
    totalCustomers: number;
    activeCustomers: number;
    totalInvoices: number;
    unpaidInvoices: number;
    confirmedPaymentsCount: number;
    totalHistoricalPaymentsPaise: number;
    totalBilledPaise: number;
    totalAllocatedPaidPaise: number;
    totalCumulativeOutstandingPaise: number;
    pendingBuckets: {
      m1: number;
      m2: number;
      m3: number;
      m4Plus: number;
    };
    inconsistencyCount: number;
    highSeverityCount: number;
  };
  inconsistencies: ReconciliationInconsistency[];
  safeToProceed: boolean;
}

export async function generateBillingReconciliationReport(): Promise<BillingReconciliationReport> {
  const prisma = getPrisma();
  const currMonth = getISTParts().yearMonth;

  const [customers, invoices, payments] = await Promise.all([
    prisma.customer.findMany({
      where: { isDeleted: false },
      orderBy: { customerCode: 'asc' },
    }),
    prisma.invoice.findMany({
      where: { customer: { isDeleted: false } },
      include: { allocations: true },
      orderBy: [{ customerId: 'asc' }, { accountingMonth: 'asc' }],
    }),
    prisma.payment.findMany({
      where: { status: { in: ['CONFIRMED', 'FLAGGED'] }, customer: { isDeleted: false } },
      include: { allocations: true, credits: true },
    }),
  ]);

  const invoicesByCust = new Map<number, typeof invoices>();
  for (const inv of invoices) {
    const arr = invoicesByCust.get(inv.customerId) || [];
    arr.push(inv);
    invoicesByCust.set(inv.customerId, arr);
  }

  const inconsistencies: ReconciliationInconsistency[] = [];
  let totalBilledPaise = 0;
  let totalAllocatedPaidPaise = 0;
  let totalCumulativeOutstandingPaise = 0;
  let unpaidInvoices = 0;
  const pendingBuckets = { m1: 0, m2: 0, m3: 0, m4Plus: 0 };

  for (const c of customers) {
    const custInvoices = (invoicesByCust.get(c.id) || []).sort((a, b) =>
      a.accountingMonth.localeCompare(b.accountingMonth)
    );
    const seenMonths = new Set<string>();
    let pendingMonths = 0;

    for (let idx = 0; idx < custInvoices.length; idx++) {
      const inv = custInvoices[idx];

      const invKey = `${inv.accountingMonth}:${inv.serviceScope || 'COMBINED'}`;
      if (seenMonths.has(invKey)) {
        inconsistencies.push({
          type: 'DUPLICATE_INVOICE',
          severity: 'HIGH',
          customerId: c.id,
          customerCode: c.customerCode,
          customerName: c.name,
          invoiceId: inv.id,
          accountingMonth: inv.accountingMonth,
          detail: `Duplicate invoice found for ${inv.accountingMonth} (${inv.serviceScope || 'COMBINED'} · ${inv.invoiceNumber}).`,
        });
      }
      seenMonths.add(invKey);
      seenMonths.add(inv.accountingMonth);

      // Flag if a subsequent month still carries openingBalancePaise alongside unpaid prior bills
      if (idx > 0 && inv.openingBalancePaise > 0) {
        const hasUnpaidPrior = custInvoices.slice(0, idx).some((p) => p.remainingDuePaise > 0);
        if (hasUnpaidPrior) {
          inconsistencies.push({
            type: 'DOUBLE_COUNTED_OPENING',
            severity: 'HIGH',
            customerId: c.id,
            customerCode: c.customerCode,
            customerName: c.name,
            invoiceId: inv.id,
            accountingMonth: inv.accountingMonth,
            detail: `Invoice ${inv.invoiceNumber} carries ₹${(inv.openingBalancePaise / 100).toFixed(0)} in openingBalancePaise while earlier months remain open.`,
          });
        }
      }

      const expectedCurrent = inv.cableChargePaise + inv.internetChargePaise + inv.adjustmentPaise;
      const expectedPayable = inv.openingBalancePaise + expectedCurrent;
      const expectedRemaining = Math.max(0, expectedPayable - inv.paidAmountPaise - inv.creditAppliedPaise);
      if (
        inv.currentBillPaise !== expectedCurrent ||
        inv.totalPayablePaise !== expectedPayable ||
        inv.remainingDuePaise !== expectedRemaining
      ) {
        inconsistencies.push({
          type: 'FORMULA_MISMATCH',
          severity: 'MEDIUM',
          customerId: c.id,
          customerCode: c.customerCode,
          customerName: c.name,
          invoiceId: inv.id,
          accountingMonth: inv.accountingMonth,
          detail: `Invoice ${inv.invoiceNumber} stored totals (payable ₹${(inv.totalPayablePaise / 100).toFixed(0)}, due ₹${(inv.remainingDuePaise / 100).toFixed(0)}) differ from recomputed values (payable ₹${(expectedPayable / 100).toFixed(0)}, due ₹${(expectedRemaining / 100).toFixed(0)}).`,
        });
      }

      const allocSum = inv.allocations.reduce((s, a) => s + a.allocatedAmountPaise, 0);
      if (inv.paidAmountPaise !== allocSum) {
        inconsistencies.push({
          type: 'ALLOCATION_MISMATCH',
          severity: 'HIGH',
          customerId: c.id,
          customerCode: c.customerCode,
          customerName: c.name,
          invoiceId: inv.id,
          accountingMonth: inv.accountingMonth,
          detail: `Invoice ${inv.invoiceNumber} has paidAmountPaise=${inv.paidAmountPaise} vs allocation sum=${allocSum}.`,
        });
      }

      totalBilledPaise += inv.totalPayablePaise;
      totalAllocatedPaidPaise += inv.paidAmountPaise + inv.creditAppliedPaise;
      if (inv.remainingDuePaise > 0) {
        unpaidInvoices++;
        pendingMonths++;
        totalCumulativeOutstandingPaise += inv.remainingDuePaise;
      }
    }

    if (c.status === 'ACTIVE' && !seenMonths.has(currMonth)) {
      inconsistencies.push({
        type: 'MISSING_CURRENT_BILL',
        severity: 'INFO',
        customerId: c.id,
        customerCode: c.customerCode,
        customerName: c.name,
        accountingMonth: currMonth,
        detail: `Active customer ${c.customerCode} does not yet have a ${currMonth} bill.`,
      });
    }

    if (pendingMonths === 1) pendingBuckets.m1++;
    else if (pendingMonths === 2) pendingBuckets.m2++;
    else if (pendingMonths === 3) pendingBuckets.m3++;
    else if (pendingMonths >= 4) pendingBuckets.m4Plus++;
  }

  let totalHistoricalPaymentsPaise = 0;
  for (const p of payments) {
    totalHistoricalPaymentsPaise += p.amountPaise;
    const allocTotal = p.allocations.reduce((s, a) => s + a.allocatedAmountPaise, 0);
    const creditTotal = p.credits.reduce((s, c) => s + c.amountPaise, 0);
    if (allocTotal + creditTotal < p.amountPaise) {
      const cust = customers.find((c) => c.id === p.customerId);
      inconsistencies.push({
        type: 'UNALLOCATED_CONFIRMED_PAYMENT',
        severity: 'HIGH',
        customerId: p.customerId,
        customerCode: cust?.customerCode || String(p.customerId),
        customerName: cust?.name || 'Customer',
        accountingMonth: p.accountingMonth,
        detail: `Payment ${p.receiptNumber} (₹${(p.amountPaise / 100).toFixed(0)}) has only ₹${((allocTotal + creditTotal) / 100).toFixed(0)} allocated/credited.`,
      });
    }
  }

  const highSeverityCount = inconsistencies.filter((i) => i.severity === 'HIGH').length;

  return {
    generatedAt: new Date().toISOString(),
    currentMonth: currMonth,
    currentMonthLabel: formatMonthLabel(currMonth),
    summary: {
      totalCustomers: customers.length,
      activeCustomers: customers.filter((c) => c.status === 'ACTIVE').length,
      totalInvoices: invoices.length,
      unpaidInvoices,
      confirmedPaymentsCount: payments.length,
      totalHistoricalPaymentsPaise,
      totalBilledPaise,
      totalAllocatedPaidPaise,
      totalCumulativeOutstandingPaise,
      pendingBuckets,
      inconsistencyCount: inconsistencies.length,
      highSeverityCount,
    },
    inconsistencies,
    safeToProceed: highSeverityCount === 0,
  };
}

/**
 * Safely normalizes legacy double-counted openingBalancePaise on subsequent monthly invoices
 * WITHOUT fabricating payments, deleting bills, or altering customer IDs / payment history.
 * Always creates a full PostgreSQL snapshot backup first.
 */
export async function runSafeCumulativeReconciliation(actorId: number | null) {
  const prisma = getPrisma();
  const backup = await createDatabaseBackup(
    actorId,
    'Pre-reconciliation safety backup before cumulative billing normalization'
  );

  const beforeReport = await generateBillingReconciliationReport();
  let fixedDoubleCountedInvoices = 0;

  await prisma.$transaction(async (tx) => {
    const customers = await tx.customer.findMany({
      where: { isDeleted: false },
      select: { id: true },
    });

    for (const c of customers) {
      const custInvoices = await tx.invoice.findMany({
        where: { customerId: c.id },
        orderBy: { accountingMonth: 'asc' },
      });
      if (custInvoices.length <= 1) continue;

      for (let i = 1; i < custInvoices.length; i++) {
        const inv = custInvoices[i];
        if (inv.openingBalancePaise <= 0) continue;

        const hasPriorInvoices = true; // i >= 1
        if (hasPriorInvoices) {
          const newOpening = 0;
          const newTotalPayable = inv.currentBillPaise;
          const newRemaining = Math.max(0, newTotalPayable - inv.paidAmountPaise - inv.creditAppliedPaise);
          const newStatus = computeInvoiceStatus(
            newRemaining,
            inv.paidAmountPaise,
            inv.creditAppliedPaise,
            inv.dueDate
          );

          await tx.invoice.update({
            where: { id: inv.id },
            data: {
              openingBalancePaise: newOpening,
              totalPayablePaise: newTotalPayable,
              remainingDuePaise: newRemaining,
              status: newStatus,
            },
          });
          await tx.invoiceLine.deleteMany({
            where: { invoiceId: inv.id, serviceType: 'OPENING' },
          });
          fixedDoubleCountedInvoices++;
        }
      }
    }

    await writeAuditLog(
      {
        userId: actorId,
        userRole: actorId ? 'OWNER' : 'SYSTEM',
        actionType: 'CUMULATIVE_RECONCILIATION_RUN',
        entityType: 'System',
        entityId: backup.filename,
        newData: {
          backupId: backup.id,
          fixedDoubleCountedInvoices,
          beforeInconsistencies: beforeReport.summary.inconsistencyCount,
        },
        reason: 'Normalized carried-forward invoice opening balances to standalone monthly bills',
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );
  });

  const afterReport = await generateBillingReconciliationReport();
  return {
    backup: {
      id: backup.id,
      filename: backup.filename,
      checksum: backup.checksum,
      sizeBytes: backup.sizeBytes,
    },
    fixedDoubleCountedInvoices,
    beforeReport,
    afterReport,
  };
}
