import { getPrisma } from '../db.ts';
import { writeAuditLog } from '../audit.ts';
import { ACTIVE_PENDING_BASELINE_MONTH, formatMonthLabel, getISTParts } from '../../shared/date.ts';
import { computeInvoiceStatus } from './ledgerService.ts';
import { createDatabaseBackup } from './backupService.ts';

export interface ReconciliationInconsistency {
  type:
    | 'DOUBLE_COUNTED_OPENING'
    | 'FORMULA_MISMATCH'
    | 'ALLOCATION_MISMATCH'
    | 'UNALLOCATED_CONFIRMED_PAYMENT'
    | 'DUPLICATE_INVOICE'
    | 'MISSING_CURRENT_BILL'
    | 'DISCONNECTED_CUSTOMER_UNPAID_BILL'
    | 'SPARSE_HISTORICAL_PHANTOM_DUE'
    | 'HISTORICAL_RATE_CHANGE_PHANTOM_DUE'
    | 'CURRENT_BILL_CHARGE_DRIFT';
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

const SPARSE_MONTH_FILL_THRESHOLD = 0.25;

async function findSparseHistoricalBatchMonths(
  prisma: ReturnType<typeof getPrisma>
): Promise<Set<string>> {
  const entries = await prisma.historicalImportEntry.findMany({
    select: {
      batchId: true,
      accountingMonth: true,
      rawMonthValue: true,
    },
  });

  const stats = new Map<string, { total: number; filled: number }>();
  for (const e of entries) {
    const key = `${e.batchId}:${e.accountingMonth}`;
    const cur = stats.get(key) || { total: 0, filled: 0 };
    cur.total += 1;
    if (String(e.rawMonthValue || '').trim().length > 0) cur.filled += 1;
    stats.set(key, cur);
  }

  const sparse = new Set<string>();
  for (const [key, st] of stats.entries()) {
    if (st.total >= 5 && st.filled / st.total < SPARSE_MONTH_FILL_THRESHOLD) {
      sparse.add(key);
    }
  }
  return sparse;
}

export async function generateBillingReconciliationReport(): Promise<BillingReconciliationReport> {
  const prisma = getPrisma();
  const currMonth = getISTParts().yearMonth;

  const [customers, invoices, payments, sparseBatchMonths] = await Promise.all([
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
    findSparseHistoricalBatchMonths(prisma),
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
    const isInactiveCust = c.status === 'DISCONNECTED' || c.status === 'INACTIVE';

    for (let idx = 0; idx < custInvoices.length; idx++) {
      const inv = custInvoices[idx];
      const isCancelledOrDeactivated =
        inv.status === 'DEACTIVATED' || inv.status === 'CANCELLED' || inv.isDeactivatedInHistory;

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

      if (isCancelledOrDeactivated) {
        if (inv.remainingDuePaise > 0) {
          inconsistencies.push({
            type: 'FORMULA_MISMATCH',
            severity: 'HIGH',
            customerId: c.id,
            customerCode: c.customerCode,
            customerName: c.name,
            invoiceId: inv.id,
            accountingMonth: inv.accountingMonth,
            detail: `Deactivated/cancelled invoice ${inv.invoiceNumber} still carries ₹${(inv.remainingDuePaise / 100).toFixed(0)} remaining due.`,
          });
        }
        continue;
      }

      // Flag unpaid zero-payment bills on already DISCONNECTED / INACTIVE customers
      if (
        isInactiveCust &&
        inv.remainingDuePaise > 0 &&
        inv.paidAmountPaise === 0 &&
        inv.creditAppliedPaise === 0 &&
        inv.allocations.length === 0
      ) {
        inconsistencies.push({
          type: 'DISCONNECTED_CUSTOMER_UNPAID_BILL',
          severity: 'HIGH',
          customerId: c.id,
          customerCode: c.customerCode,
          customerName: c.name,
          invoiceId: inv.id,
          accountingMonth: inv.accountingMonth,
          detail: `${c.status} customer ${c.customerCode} has unallocated unpaid invoice ${inv.invoiceNumber} (₹${(inv.remainingDuePaise / 100).toFixed(0)}).`,
        });
      }

      // Flag blank-cell unpaid historical invoices generated from sparse/unentered spreadsheet months (<25% populated)
      if (
        inv.isHistorical &&
        inv.historicalBatchId &&
        inv.remainingDuePaise > 0 &&
        inv.paidAmountPaise === 0 &&
        inv.creditAppliedPaise === 0 &&
        inv.allocations.length === 0 &&
        sparseBatchMonths.has(`${inv.historicalBatchId}:${inv.accountingMonth}`)
      ) {
        inconsistencies.push({
          type: 'SPARSE_HISTORICAL_PHANTOM_DUE',
          severity: 'HIGH',
          customerId: c.id,
          customerCode: c.customerCode,
          customerName: c.name,
          invoiceId: inv.id,
          accountingMonth: inv.accountingMonth,
          detail: `Historical invoice ${inv.invoiceNumber} (${inv.accountingMonth}) added ₹${(inv.remainingDuePaise / 100).toFixed(0)} unpaid due from a blank cell in an unentered/sparse month column.`,
        });
      }

      // Flag historical rate-revision false partial balance (e.g. paid ₹300 matching customer's current ₹300 rate while sheet Amount col still showed old ₹320)
      if (
        inv.isHistorical &&
        inv.paidAmountPaise > 0 &&
        inv.remainingDuePaise > 0 &&
        inv.openingBalancePaise === 0 &&
        inv.adjustmentPaise === 0
      ) {
        const expectedServiceRate =
          inv.serviceScope === 'CABLE'
            ? c.cableChargePaise
            : inv.serviceScope === 'INTERNET'
            ? c.internetChargePaise
            : (c.cableEnabled ? c.cableChargePaise : 0) + (c.internetEnabled ? c.internetChargePaise : 0);
        if (expectedServiceRate > 0 && inv.paidAmountPaise === expectedServiceRate) {
          inconsistencies.push({
            type: 'HISTORICAL_RATE_CHANGE_PHANTOM_DUE',
            severity: 'MEDIUM',
            customerId: c.id,
            customerCode: c.customerCode,
            customerName: c.name,
            invoiceId: inv.id,
            accountingMonth: inv.accountingMonth,
            detail: `Historical invoice ${inv.invoiceNumber} was paid ₹${(inv.paidAmountPaise / 100).toFixed(0)} (matching customer's ₹${(expectedServiceRate / 100).toFixed(0)} monthly rate) but retained ₹${(inv.remainingDuePaise / 100).toFixed(0)} phantom due.`,
          });
        }
      }

      // Flag unfinalized current-month COMBINED invoice whose service charges drifted from customer master rate (unpaid only)
      if (
        inv.accountingMonth === currMonth &&
        inv.serviceScope === 'COMBINED' &&
        !inv.isFinalized &&
        c.status === 'ACTIVE' &&
        inv.paidAmountPaise === 0 &&
        inv.creditAppliedPaise === 0 &&
        inv.allocations.length === 0
      ) {
        const expectedCable = c.cableEnabled ? c.cableChargePaise : 0;
        const expectedInternet = c.internetEnabled ? c.internetChargePaise : 0;
        if (inv.cableChargePaise !== expectedCable || inv.internetChargePaise !== expectedInternet) {
          inconsistencies.push({
            type: 'CURRENT_BILL_CHARGE_DRIFT',
            severity: 'MEDIUM',
            customerId: c.id,
            customerCode: c.customerCode,
            customerName: c.name,
            invoiceId: inv.id,
            accountingMonth: inv.accountingMonth,
            detail: `Current bill ${inv.invoiceNumber} charges (₹${((inv.cableChargePaise + inv.internetChargePaise) / 100).toFixed(0)}) differ from customer monthly rate (₹${((expectedCable + expectedInternet) / 100).toFixed(0)}).`,
          });
        }
      }

      // Flag if a subsequent month still carries openingBalancePaise alongside unpaid prior bills
      if (idx > 0 && inv.openingBalancePaise > 0) {
        const hasUnpaidPrior = custInvoices
          .slice(0, idx)
          .some((p) => p.remainingDuePaise > 0 && p.status !== 'DEACTIVATED' && p.status !== 'CANCELLED');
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
 * Safely reconciles billing anomalies (double-counted opening balances, phantom sparse-month historical dues,
 * disconnected-customer unpaid zero-payment bills, rate-change phantom balances, current-month unallocated charge drift,
 * and invoice formula mismatches) WITHOUT deleting or altering any real payment transaction or legitimate customer edit.
 * Always creates a full PostgreSQL snapshot backup first.
 */
export async function runSafeCumulativeReconciliation(actorId: number | null) {
  const prisma = getPrisma();
  const currMonth = getISTParts().yearMonth;
  const backup = await createDatabaseBackup(
    actorId,
    'Pre-reconciliation safety backup before cumulative billing & historical pending normalization'
  );

  const [beforeReport, sparseBatchMonths, customers, allInvoices] = await Promise.all([
    generateBillingReconciliationReport(),
    findSparseHistoricalBatchMonths(prisma),
    prisma.customer.findMany({
      where: { isDeleted: false },
      select: {
        id: true,
        status: true,
        cableEnabled: true,
        cableChargePaise: true,
        internetEnabled: true,
        internetChargePaise: true,
        internetPlanName: true,
        internetSpeed: true,
      },
    }),
    prisma.invoice.findMany({
      where: { customer: { isDeleted: false } },
      include: { allocations: { select: { id: true } } },
      orderBy: [{ customerId: 'asc' }, { accountingMonth: 'asc' }],
    }),
  ]);

  const invoicesByCust = new Map<number, typeof allInvoices>();
  for (const inv of allInvoices) {
    const arr = invoicesByCust.get(inv.customerId) || [];
    arr.push(inv);
    invoicesByCust.set(inv.customerId, arr);
  }

  let fixedDoubleCountedInvoices = 0;
  let fixedDisconnectedUnpaidInvoices = 0;
  let fixedSparseHistoricalInvoices = 0;
  let fixedRateChangePhantomInvoices = 0;
  let fixedChargeDriftInvoices = 0;
  let fixedFormulaInvoices = 0;
  let removedInflatedPendingPaise = 0;

  const staleCancelledIds: number[] = [];
  const disconnectedHistIds: number[] = [];
  const disconnectedLiveIds: number[] = [];
  const sparseHistIds: number[] = [];
  const clearAllLinesInvoiceIds: number[] = [];
  const clearOpeningLineInvoiceIds: number[] = [];
  const clearServiceLinesInvoiceIds: number[] = [];
  const newInvoiceLines: Array<{
    invoiceId: number;
    serviceType: string;
    description: string;
    amountPaise: number;
  }> = [];
  const individualUpdates: Array<{
    id: number;
    data: {
      openingBalancePaise?: number;
      cableChargePaise?: number;
      internetChargePaise?: number;
      currentBillPaise: number;
      totalPayablePaise: number;
      remainingDuePaise: number;
      status: string;
    };
  }> = [];

  const affectedBatchIds = new Set<number>();
  const disconnectedEntriesByBatchMonth = new Map<string, { batchId: number; month: string; customerIds: number[] }>();
  const sparseEntriesByBatchMonth = new Map<string, { batchId: number; month: string; customerIds: number[] }>();

  for (const c of customers) {
    const custInvoices = (invoicesByCust.get(c.id) || []).sort((a, b) =>
      a.accountingMonth.localeCompare(b.accountingMonth)
    );
    const isInactiveCust = c.status === 'DISCONNECTED' || c.status === 'INACTIVE';

    for (let i = 0; i < custInvoices.length; i++) {
      const inv = custInvoices[i];
      const hasNoPayments =
        inv.paidAmountPaise === 0 && inv.creditAppliedPaise === 0 && inv.allocations.length === 0;

      // 1. Deactivated/cancelled invoices with stale remaining due
      if (
        (inv.status === 'DEACTIVATED' || inv.status === 'CANCELLED' || inv.isDeactivatedInHistory) &&
        inv.remainingDuePaise > 0 &&
        hasNoPayments
      ) {
        removedInflatedPendingPaise += inv.remainingDuePaise;
        staleCancelledIds.push(inv.id);
        fixedFormulaInvoices++;
        continue;
      }

      if (inv.status === 'DEACTIVATED' || inv.status === 'CANCELLED' || inv.isDeactivatedInHistory) {
        continue;
      }

      // 2. Unallocated unpaid invoices on already DISCONNECTED / INACTIVE customers
      if (isInactiveCust && inv.remainingDuePaise > 0 && hasNoPayments) {
        removedInflatedPendingPaise += inv.remainingDuePaise;
        if (inv.isHistorical) disconnectedHistIds.push(inv.id);
        else disconnectedLiveIds.push(inv.id);
        clearAllLinesInvoiceIds.push(inv.id);
        if (inv.historicalBatchId) {
          affectedBatchIds.add(inv.historicalBatchId);
          const key = `${inv.historicalBatchId}:${inv.accountingMonth}`;
          const bucket = disconnectedEntriesByBatchMonth.get(key) || {
            batchId: inv.historicalBatchId,
            month: inv.accountingMonth,
            customerIds: [],
          };
          bucket.customerIds.push(c.id);
          disconnectedEntriesByBatchMonth.set(key, bucket);
        }
        fixedDisconnectedUnpaidInvoices++;
        continue;
      }

      // 3. Phantom unpaid historical invoices from sparse/unentered spreadsheet months (<25% populated)
      if (
        inv.isHistorical &&
        inv.historicalBatchId &&
        inv.remainingDuePaise > 0 &&
        hasNoPayments &&
        sparseBatchMonths.has(`${inv.historicalBatchId}:${inv.accountingMonth}`)
      ) {
        removedInflatedPendingPaise += inv.remainingDuePaise;
        sparseHistIds.push(inv.id);
        clearAllLinesInvoiceIds.push(inv.id);
        affectedBatchIds.add(inv.historicalBatchId);
        const key = `${inv.historicalBatchId}:${inv.accountingMonth}`;
        const bucket = sparseEntriesByBatchMonth.get(key) || {
          batchId: inv.historicalBatchId,
          month: inv.accountingMonth,
          customerIds: [],
        };
        bucket.customerIds.push(c.id);
        sparseEntriesByBatchMonth.set(key, bucket);
        fixedSparseHistoricalInvoices++;
        continue;
      }

      // 4. Historical rate-change phantom partial due (paid matches customer's current monthly rate)
      if (
        inv.isHistorical &&
        inv.paidAmountPaise > 0 &&
        inv.remainingDuePaise > 0 &&
        inv.openingBalancePaise === 0 &&
        inv.adjustmentPaise === 0
      ) {
        const expectedServiceRate =
          inv.serviceScope === 'CABLE'
            ? c.cableChargePaise
            : inv.serviceScope === 'INTERNET'
            ? c.internetChargePaise
            : (c.cableEnabled ? c.cableChargePaise : 0) + (c.internetEnabled ? c.internetChargePaise : 0);

        if (expectedServiceRate > 0 && inv.paidAmountPaise === expectedServiceRate) {
          removedInflatedPendingPaise += inv.remainingDuePaise;
          const nextCable = inv.serviceScope === 'INTERNET' ? 0 : inv.paidAmountPaise;
          const nextNet = inv.serviceScope === 'INTERNET' ? inv.paidAmountPaise : 0;
          individualUpdates.push({
            id: inv.id,
            data: {
              cableChargePaise: inv.serviceScope === 'COMBINED' ? inv.cableChargePaise : nextCable,
              internetChargePaise: inv.serviceScope === 'COMBINED' ? inv.internetChargePaise : nextNet,
              currentBillPaise: inv.paidAmountPaise,
              totalPayablePaise: inv.paidAmountPaise,
              remainingDuePaise: 0,
              status: 'PAID',
            },
          });
          fixedRateChangePhantomInvoices++;
          continue;
        }
      }

      // 5. Double-counted opening balance on subsequent monthly invoices
      let opening = inv.openingBalancePaise;
      let cable = inv.cableChargePaise;
      let internet = inv.internetChargePaise;
      let changed = false;

      if (i > 0 && opening > 0) {
        removedInflatedPendingPaise += Math.min(opening, inv.remainingDuePaise);
        opening = 0;
        changed = true;
        fixedDoubleCountedInvoices++;
        clearOpeningLineInvoiceIds.push(inv.id);
      }

      // 6. Unfinalized current-month COMBINED invoice with drifted service charges (only when unpaid)
      if (
        inv.accountingMonth === currMonth &&
        inv.serviceScope === 'COMBINED' &&
        !inv.isFinalized &&
        c.status === 'ACTIVE' &&
        hasNoPayments
      ) {
        const expectedCable = c.cableEnabled ? c.cableChargePaise : 0;
        const expectedInternet = c.internetEnabled ? c.internetChargePaise : 0;
        if (cable !== expectedCable || internet !== expectedInternet) {
          cable = expectedCable;
          internet = expectedInternet;
          changed = true;
          fixedChargeDriftInvoices++;
          clearServiceLinesInvoiceIds.push(inv.id);
          if (cable > 0) {
            newInvoiceLines.push({
              invoiceId: inv.id,
              serviceType: 'CABLE',
              description: 'Monthly Cable TV Subscription',
              amountPaise: cable,
            });
          }
          if (internet > 0) {
            newInvoiceLines.push({
              invoiceId: inv.id,
              serviceType: 'INTERNET',
              description: c.internetPlanName
                ? `Internet: ${c.internetPlanName}${c.internetSpeed ? ` (${c.internetSpeed})` : ''}`
                : 'Monthly Internet Broadband',
              amountPaise: internet,
            });
          }
        }
      }

      // 7. Formula consistency check
      const expectedCurrent = cable + internet + inv.adjustmentPaise;
      const expectedPayable = opening + expectedCurrent;
      const expectedRemaining = Math.max(0, expectedPayable - inv.paidAmountPaise - inv.creditAppliedPaise);
      if (
        changed ||
        inv.currentBillPaise !== expectedCurrent ||
        inv.totalPayablePaise !== expectedPayable ||
        inv.remainingDuePaise !== expectedRemaining
      ) {
        const newStatus = computeInvoiceStatus(
          expectedRemaining,
          inv.paidAmountPaise,
          inv.creditAppliedPaise,
          inv.dueDate
        );
        individualUpdates.push({
          id: inv.id,
          data: {
            openingBalancePaise: opening,
            cableChargePaise: cable,
            internetChargePaise: internet,
            currentBillPaise: expectedCurrent,
            totalPayablePaise: expectedPayable,
            remainingDuePaise: expectedRemaining,
            status: newStatus,
          },
        });
        if (!changed) fixedFormulaInvoices++;
      }
    }
  }

  await prisma.$transaction(
    async (tx) => {
      if (staleCancelledIds.length > 0) {
        await tx.invoice.updateMany({
          where: { id: { in: staleCancelledIds } },
          data: {
            openingBalancePaise: 0,
            cableChargePaise: 0,
            internetChargePaise: 0,
            currentBillPaise: 0,
            totalPayablePaise: 0,
            remainingDuePaise: 0,
          },
        });
      }

      if (disconnectedHistIds.length > 0) {
        await tx.invoice.updateMany({
          where: { id: { in: disconnectedHistIds } },
          data: {
            openingBalancePaise: 0,
            cableChargePaise: 0,
            internetChargePaise: 0,
            currentBillPaise: 0,
            totalPayablePaise: 0,
            remainingDuePaise: 0,
            status: 'DEACTIVATED',
            isDeactivatedInHistory: true,
          },
        });
      }

      if (disconnectedLiveIds.length > 0) {
        await tx.invoice.updateMany({
          where: { id: { in: disconnectedLiveIds } },
          data: {
            openingBalancePaise: 0,
            cableChargePaise: 0,
            internetChargePaise: 0,
            currentBillPaise: 0,
            totalPayablePaise: 0,
            remainingDuePaise: 0,
            status: 'DEACTIVATED',
          },
        });
      }

      if (sparseHistIds.length > 0) {
        await tx.invoice.updateMany({
          where: { id: { in: sparseHistIds } },
          data: {
            openingBalancePaise: 0,
            cableChargePaise: 0,
            internetChargePaise: 0,
            currentBillPaise: 0,
            totalPayablePaise: 0,
            remainingDuePaise: 0,
            status: 'CANCELLED',
          },
        });
      }

      if (clearAllLinesInvoiceIds.length > 0) {
        await tx.invoiceLine.deleteMany({
          where: {
            invoiceId: { in: clearAllLinesInvoiceIds },
            serviceType: { in: ['OPENING', 'CABLE', 'INTERNET'] },
          },
        });
      }

      if (clearOpeningLineInvoiceIds.length > 0) {
        await tx.invoiceLine.deleteMany({
          where: {
            invoiceId: { in: clearOpeningLineInvoiceIds },
            serviceType: 'OPENING',
          },
        });
      }

      if (clearServiceLinesInvoiceIds.length > 0) {
        await tx.invoiceLine.deleteMany({
          where: {
            invoiceId: { in: clearServiceLinesInvoiceIds },
            serviceType: { in: ['CABLE', 'INTERNET'] },
          },
        });
      }

      if (newInvoiceLines.length > 0) {
        await tx.invoiceLine.createMany({ data: newInvoiceLines });
      }

      for (const bucket of disconnectedEntriesByBatchMonth.values()) {
        await tx.historicalImportEntry.updateMany({
          where: {
            batchId: bucket.batchId,
            accountingMonth: bucket.month,
            matchedCustomerId: { in: bucket.customerIds },
            paidAmountPaise: 0,
          },
          data: {
            interpretedStatus: 'DEACTIVATED',
            isDeactivated: true,
            originalBillPaise: 0,
            remainingDuePaise: 0,
            importOutcome: 'RECONCILED_DEACTIVATED',
            notes: 'Reconciled: inactive/disconnected customer should not carry blank-cell unpaid debt',
          },
        });
      }

      for (const bucket of sparseEntriesByBatchMonth.values()) {
        await tx.historicalImportEntry.updateMany({
          where: {
            batchId: bucket.batchId,
            accountingMonth: bucket.month,
            matchedCustomerId: { in: bucket.customerIds },
            paidAmountPaise: 0,
          },
          data: {
            skipImport: true,
            originalBillPaise: 0,
            remainingDuePaise: 0,
            amountSource: 'SPARSE_MONTH_BLANK_SKIPPED',
            importOutcome: 'SKIPPED_SPARSE_MONTH',
            notes: 'Reconciled: blank cell in unentered/sparse historical month (<25% recorded) — cancelled false pending due',
          },
        });
      }

      for (const upd of individualUpdates) {
        await tx.invoice.update({
          where: { id: upd.id },
          data: upd.data,
        });
      }

      // Refresh affected historical batch counters so historical summary matches repaired invoices
      for (const batchId of affectedBatchIds) {
        const entries = await tx.historicalImportEntry.findMany({
          where: { batchId },
          select: { skipImport: true, interpretedStatus: true, remainingDuePaise: true },
        });
        let unpaidCellsCount = 0;
        let deactivatedCount = 0;
        let totalOutstandingPaise = 0;
        for (const e of entries) {
          if (e.skipImport) continue;
          if (e.interpretedStatus === 'UNPAID') unpaidCellsCount++;
          else if (e.interpretedStatus === 'DEACTIVATED') deactivatedCount++;
          totalOutstandingPaise += e.remainingDuePaise;
        }
        await tx.historicalImportBatch.update({
          where: { id: batchId },
          data: { unpaidCellsCount, deactivatedCount, totalOutstandingPaise },
        });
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
            fixedDisconnectedUnpaidInvoices,
            fixedSparseHistoricalInvoices,
            fixedRateChangePhantomInvoices,
            fixedChargeDriftInvoices,
            fixedFormulaInvoices,
            removedInflatedPendingPaise,
            beforeInconsistencies: beforeReport.summary.inconsistencyCount,
          },
          reason:
            'Reconciled billing anomalies, cancelled unallocated blank-cell sparse historical dues, and zeroed inactive/disconnected unpaid phantom bills without altering real payments',
        },
        tx as unknown as ReturnType<typeof getPrisma>
      );
    },
    { maxWait: 20000, timeout: 60000 }
  );

  const afterReport = await generateBillingReconciliationReport();
  return {
    backup: {
      id: backup.id,
      filename: backup.filename,
      checksum: backup.checksum,
      sizeBytes: backup.sizeBytes,
    },
    fixedDoubleCountedInvoices,
    fixedDisconnectedUnpaidInvoices,
    fixedSparseHistoricalInvoices,
    fixedRateChangePhantomInvoices,
    fixedChargeDriftInvoices,
    fixedFormulaInvoices,
    removedInflatedPendingPaise,
    beforeReport,
    afterReport,
  };
}

const AUTO_REPAIRABLE_TYPES = new Set<ReconciliationInconsistency['type']>([
  'DOUBLE_COUNTED_OPENING',
  'DISCONNECTED_CUSTOMER_UNPAID_BILL',
  'SPARSE_HISTORICAL_PHANTOM_DUE',
  'HISTORICAL_RATE_CHANGE_PHANTOM_DUE',
  'CURRENT_BILL_CHARGE_DRIFT',
  'FORMULA_MISMATCH',
]);

/**
 * Idempotent startup check: scans for auto-repairable billing/historical-pending anomalies
 * and runs safe audited reconciliation ONLY when needed.
 */
export async function runStartupSafeBillingReconciliation() {
  const report = await generateBillingReconciliationReport();
  const repairable = report.inconsistencies.filter((i) => AUTO_REPAIRABLE_TYPES.has(i.type));
  if (repairable.length === 0) {
    return { ran: false, repairableCount: 0 };
  }
  const result = await runSafeCumulativeReconciliation(null);
  console.log(
    `[Billing Reconciliation] Repaired ${repairable.length} anomalies (sparse historical: ${result.fixedSparseHistoricalInvoices}, disconnected: ${result.fixedDisconnectedUnpaidInvoices}, rate-change: ${result.fixedRateChangePhantomInvoices}, charge-drift: ${result.fixedChargeDriftInvoices}, double-opening: ${result.fixedDoubleCountedInvoices}, formula: ${result.fixedFormulaInvoices}; removed ₹${(result.removedInflatedPendingPaise / 100).toFixed(0)} inflated pending).`
  );
  return { ran: true, repairableCount: repairable.length, result };
}

/**
 * Clears unpaid pending dues from previous/historical months (< ACTIVE_PENDING_BASELINE_MONTH = '2026-12')
 * and carried opening balances from previous data so only the current month (2026-12) and future months
 * carry pending balances continuously for both Owner and Worker portals.
 */
export async function clearPreviousDataPendingBalances() {
  const prisma = getPrisma();
  const [
    alreadyClearedMarker,
    preBaselineInvoices,
    baselineOpeningInvoices,
    custWithOpening,
    dirtyHistEntries,
    dirtyBatches,
  ] = await Promise.all([
    prisma.auditLog.findFirst({
      where: { actionType: 'PREVIOUS_PENDING_CLEARED_2026_12' },
      select: { id: true },
    }),
    prisma.invoice.findMany({
      where: {
        accountingMonth: { lt: ACTIVE_PENDING_BASELINE_MONTH },
        remainingDuePaise: { gt: 0 },
      },
    }),
    prisma.invoice.findMany({
      where: {
        accountingMonth: ACTIVE_PENDING_BASELINE_MONTH,
        openingBalancePaise: { gt: 0 },
        isFinalized: false,
      },
    }),
    prisma.customer.findMany({
      where: { openingBalancePaise: { gt: 0 } },
      select: { id: true },
    }),
    prisma.historicalImportEntry.findMany({
      where: {
        accountingMonth: { lt: ACTIVE_PENDING_BASELINE_MONTH },
        remainingDuePaise: { gt: 0 },
      },
      select: { id: true, paidAmountPaise: true },
    }),
    prisma.historicalImportBatch.findMany({
      where: {
        OR: [{ totalOutstandingPaise: { gt: 0 } }, { unpaidCellsCount: { gt: 0 } }],
      },
      select: { id: true },
    }),
  ]);

  const shouldClearOpening = !alreadyClearedMarker;
  const needCustOpeningClear = shouldClearOpening && custWithOpening.length > 0;
  const needBaselineOpeningClear = shouldClearOpening && baselineOpeningInvoices.length > 0;

  if (
    preBaselineInvoices.length === 0 &&
    !needCustOpeningClear &&
    !needBaselineOpeningClear &&
    dirtyHistEntries.length === 0 &&
    dirtyBatches.length === 0
  ) {
    return { ran: false, clearedInvoices: 0, clearedPendingPaise: 0 };
  }

  let clearedInvoices = 0;
  let clearedPendingPaise = 0;
  const zeroOutInvoiceIds: number[] = [];
  const partialCapUpdates: Array<{
    id: number;
    cableChargePaise: number;
    internetChargePaise: number;
    currentBillPaise: number;
    totalPayablePaise: number;
  }> = [];

  for (const inv of preBaselineInvoices) {
    clearedPendingPaise += inv.remainingDuePaise;
    clearedInvoices++;
    const paidTotal = inv.paidAmountPaise + inv.creditAppliedPaise;
    if (paidTotal <= 0) {
      zeroOutInvoiceIds.push(inv.id);
    } else {
      let cable = 0;
      let internet = 0;
      if (inv.serviceScope === 'INTERNET') {
        internet = paidTotal;
      } else if (inv.serviceScope === 'CABLE') {
        cable = paidTotal;
      } else {
        const sub = inv.cableChargePaise + inv.internetChargePaise;
        cable = sub > 0 ? Math.round((paidTotal * inv.cableChargePaise) / sub) : paidTotal;
        internet = paidTotal - cable;
      }
      partialCapUpdates.push({
        id: inv.id,
        cableChargePaise: cable,
        internetChargePaise: internet,
        currentBillPaise: paidTotal,
        totalPayablePaise: paidTotal,
      });
    }
  }

  const baselineUpdates: Array<{
    id: number;
    currentBillPaise: number;
    totalPayablePaise: number;
    remainingDuePaise: number;
    status: string;
  }> = [];
  const baselineOpeningIds: number[] = [];

  if (needBaselineOpeningClear) {
    for (const inv of baselineOpeningInvoices) {
      clearedPendingPaise += Math.min(inv.openingBalancePaise, inv.remainingDuePaise);
      clearedInvoices++;
      baselineOpeningIds.push(inv.id);
      const newCurrent = inv.cableChargePaise + inv.internetChargePaise + inv.adjustmentPaise;
      const newPayable = newCurrent;
      const newRem = Math.max(0, newPayable - inv.paidAmountPaise - inv.creditAppliedPaise);
      const newStatus = computeInvoiceStatus(
        newRem,
        inv.paidAmountPaise,
        inv.creditAppliedPaise,
        inv.dueDate
      );
      baselineUpdates.push({
        id: inv.id,
        currentBillPaise: newCurrent,
        totalPayablePaise: newPayable,
        remainingDuePaise: newRem,
        status: newStatus,
      });
    }
  }

  const histZeroIds = dirtyHistEntries.filter((e) => e.paidAmountPaise <= 0).map((e) => e.id);
  const histPartialEntries = dirtyHistEntries.filter((e) => e.paidAmountPaise > 0);

  await prisma.$transaction(
    async (tx) => {
      if (zeroOutInvoiceIds.length > 0) {
        await tx.invoice.updateMany({
          where: { id: { in: zeroOutInvoiceIds } },
          data: {
            openingBalancePaise: 0,
            cableChargePaise: 0,
            internetChargePaise: 0,
            adjustmentPaise: 0,
            currentBillPaise: 0,
            totalPayablePaise: 0,
            remainingDuePaise: 0,
            status: 'CANCELLED',
          },
        });
        await tx.invoiceLine.deleteMany({
          where: {
            invoiceId: { in: zeroOutInvoiceIds },
            serviceType: { in: ['OPENING', 'CABLE', 'INTERNET', 'ADJUSTMENT'] },
          },
        });
      }

      for (const upd of partialCapUpdates) {
        await tx.invoice.update({
          where: { id: upd.id },
          data: {
            openingBalancePaise: 0,
            cableChargePaise: upd.cableChargePaise,
            internetChargePaise: upd.internetChargePaise,
            adjustmentPaise: 0,
            currentBillPaise: upd.currentBillPaise,
            totalPayablePaise: upd.totalPayablePaise,
            remainingDuePaise: 0,
            status: 'PAID',
          },
        });
      }
      if (partialCapUpdates.length > 0) {
        await tx.invoiceLine.deleteMany({
          where: {
            invoiceId: { in: partialCapUpdates.map((u) => u.id) },
            serviceType: { in: ['OPENING', 'ADJUSTMENT'] },
          },
        });
      }

      for (const bUpd of baselineUpdates) {
        await tx.invoice.update({
          where: { id: bUpd.id },
          data: {
            openingBalancePaise: 0,
            currentBillPaise: bUpd.currentBillPaise,
            totalPayablePaise: bUpd.totalPayablePaise,
            remainingDuePaise: bUpd.remainingDuePaise,
            status: bUpd.status,
          },
        });
      }
      if (baselineOpeningIds.length > 0) {
        await tx.invoiceLine.deleteMany({
          where: {
            invoiceId: { in: baselineOpeningIds },
            serviceType: 'OPENING',
          },
        });
      }

      if (needCustOpeningClear) {
        await tx.customer.updateMany({
          where: { id: { in: custWithOpening.map((c) => c.id) } },
          data: { openingBalancePaise: 0 },
        });
      }

      if (histZeroIds.length > 0) {
        await tx.historicalImportEntry.updateMany({
          where: { id: { in: histZeroIds } },
          data: {
            originalBillPaise: 0,
            remainingDuePaise: 0,
            interpretedStatus: 'SKIPPED',
            skipImport: true,
          },
        });
      }
      for (const he of histPartialEntries) {
        await tx.historicalImportEntry.update({
          where: { id: he.id },
          data: {
            originalBillPaise: he.paidAmountPaise,
            remainingDuePaise: 0,
            interpretedStatus: 'PAID',
          },
        });
      }
      if (dirtyBatches.length > 0) {
        await tx.historicalImportBatch.updateMany({
          where: { id: { in: dirtyBatches.map((b) => b.id) } },
          data: { unpaidCellsCount: 0, totalOutstandingPaise: 0 },
        });
      }

      if (!alreadyClearedMarker) {
        await writeAuditLog(
          {
            userId: null,
            userRole: 'SYSTEM',
            actionType: 'PREVIOUS_PENDING_CLEARED_2026_12',
            entityType: 'System',
            entityId: ACTIVE_PENDING_BASELINE_MONTH,
            newData: {
              baselineMonth: ACTIVE_PENDING_BASELINE_MONTH,
              clearedInvoices,
              clearedPendingPaise,
              clearedCustomerOpenings: needCustOpeningClear ? custWithOpening.length : 0,
            },
            reason: `Removed previous-data pending dues before ${ACTIVE_PENDING_BASELINE_MONTH}; current and future months carry forward continuously`,
          },
          tx as unknown as ReturnType<typeof getPrisma>
        );
      }
    },
    { maxWait: 20000, timeout: 60000 }
  );

  console.log(
    `[Billing Baseline] Cleared previous-data pending dues (${clearedInvoices} invoices, ₹${(clearedPendingPaise / 100).toFixed(0)}); active pending starts at ${ACTIVE_PENDING_BASELINE_MONTH}.`
  );
  return { ran: true, clearedInvoices, clearedPendingPaise };
}
