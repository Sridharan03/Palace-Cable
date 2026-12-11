import { Router } from 'express';
import {
  getDatabaseConnectionMessage,
  getDatabaseProviderLabel,
  getDbUnavailableHttpStatus,
  getPrisma,
  isDatabaseConnectionError,
  isUsingMockDatabase,
  markDatabaseConnected,
  markDatabaseDisconnected,
} from '../db.ts';
import { requireAuth, requireRole, type AuthedRequest } from '../auth.ts';
import { getGoogleSheetsConfigStatus } from '../services/googleSheetsService.ts';
import {
  ACTIVE_PENDING_BASELINE_MONTH,
  formatDateDDMMYYYY,
  formatMonthLabel,
  getISTParts,
  istDateRangeToUTC,
  istMonthRangeToUTC,
  shiftYearMonth,
} from '../../shared/date.ts';

const router = Router();

type ServiceFilter = 'ALL' | 'CABLE' | 'INTERNET';

function parseServiceFilter(raw: unknown): ServiceFilter {
  const s = String(raw || 'ALL').toUpperCase();
  if (s === 'CABLE' || s === 'INTERNET') return s;
  return 'ALL';
}

function matchesService(
  cust: { cableEnabled: boolean; internetEnabled: boolean },
  service: ServiceFilter
): boolean {
  if (service === 'CABLE') return Boolean(cust.cableEnabled);
  if (service === 'INTERNET') return Boolean(cust.internetEnabled);
  return true;
}

function splitAmountByService(
  amountPaise: number,
  cust: {
    cableEnabled: boolean;
    internetEnabled: boolean;
    cableChargePaise: number;
    internetChargePaise: number;
  }
): { cablePaise: number; internetPaise: number } {
  if (cust.cableEnabled && !cust.internetEnabled) {
    return { cablePaise: amountPaise, internetPaise: 0 };
  }
  if (!cust.cableEnabled && cust.internetEnabled) {
    return { cablePaise: 0, internetPaise: amountPaise };
  }
  if (cust.cableEnabled && cust.internetEnabled) {
    const total = (cust.cableChargePaise || 0) + (cust.internetChargePaise || 0);
    if (total > 0) {
      const cablePaise = Math.round((amountPaise * (cust.cableChargePaise || 0)) / total);
      return { cablePaise, internetPaise: amountPaise - cablePaise };
    }
    const half = Math.round(amountPaise / 2);
    return { cablePaise: half, internetPaise: amountPaise - half };
  }
  return { cablePaise: amountPaise, internetPaise: 0 };
}

function getPaymentAmountForService(
  amountPaise: number,
  cust: {
    cableEnabled: boolean;
    internetEnabled: boolean;
    cableChargePaise: number;
    internetChargePaise: number;
  },
  service: ServiceFilter,
  historicalServiceType?: string | null
): number {
  if (service === 'ALL') return amountPaise;
  if (historicalServiceType === 'CABLE') return service === 'CABLE' ? amountPaise : 0;
  if (historicalServiceType === 'INTERNET') return service === 'INTERNET' ? amountPaise : 0;
  const split = splitAmountByService(amountPaise, cust);
  return service === 'CABLE' ? split.cablePaise : split.internetPaise;
}

function getInvoiceMetricsForService(
  inv: {
    currentBillPaise: number;
    remainingDuePaise: number;
    cableChargePaise: number;
    internetChargePaise: number;
    serviceScope?: string;
    historicalServiceType?: string | null;
    customer: {
      cableEnabled: boolean;
      internetEnabled: boolean;
      cableChargePaise: number;
      internetChargePaise: number;
    };
  },
  service: ServiceFilter
): { billedPaise: number; remainingPaise: number } {
  if (service === 'ALL') {
    return { billedPaise: inv.currentBillPaise, remainingPaise: inv.remainingDuePaise };
  }
  const explicitSvc = inv.historicalServiceType || (inv.serviceScope !== 'COMBINED' ? inv.serviceScope : null);
  if (explicitSvc === 'CABLE') {
    return service === 'CABLE'
      ? { billedPaise: inv.currentBillPaise, remainingPaise: inv.remainingDuePaise }
      : { billedPaise: 0, remainingPaise: 0 };
  }
  if (explicitSvc === 'INTERNET') {
    return service === 'INTERNET'
      ? { billedPaise: inv.currentBillPaise, remainingPaise: inv.remainingDuePaise }
      : { billedPaise: 0, remainingPaise: 0 };
  }
  const c = inv.customer;
  if (service === 'CABLE') {
    if (!c.cableEnabled) return { billedPaise: 0, remainingPaise: 0 };
    if (!c.internetEnabled) return { billedPaise: inv.currentBillPaise, remainingPaise: inv.remainingDuePaise };
    const totalSub = inv.cableChargePaise + inv.internetChargePaise;
    const remCable =
      totalSub > 0
        ? Math.round((inv.remainingDuePaise * inv.cableChargePaise) / totalSub)
        : Math.round(inv.remainingDuePaise / 2);
    return { billedPaise: inv.cableChargePaise, remainingPaise: remCable };
  }
  // INTERNET
  if (!c.internetEnabled) return { billedPaise: 0, remainingPaise: 0 };
  if (!c.cableEnabled) return { billedPaise: inv.currentBillPaise, remainingPaise: inv.remainingDuePaise };
  const totalSub = inv.cableChargePaise + inv.internetChargePaise;
  const remCable =
    totalSub > 0
      ? Math.round((inv.remainingDuePaise * inv.cableChargePaise) / totalSub)
      : Math.round(inv.remainingDuePaise / 2);
  return { billedPaise: inv.internetChargePaise, remainingPaise: inv.remainingDuePaise - remCable };
}

function getCustomerPlanAmountForService(
  cust: {
    cableEnabled: boolean;
    internetEnabled: boolean;
    cableChargePaise: number;
    internetChargePaise: number;
  },
  service: ServiceFilter
): number {
  if (service === 'CABLE') return cust.cableEnabled ? cust.cableChargePaise : 0;
  if (service === 'INTERNET') return cust.internetEnabled ? cust.internetChargePaise : 0;
  return (cust.cableEnabled ? cust.cableChargePaise : 0) + (cust.internetEnabled ? cust.internetChargePaise : 0);
}

router.get('/owner', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  try {
    const prisma = getPrisma();
    const ist = getISTParts();
    const currMonth = ist.yearMonth;
    const prevMonth = shiftYearMonth(currMonth, -1);
    const service = parseServiceFilter(req.query.service);

    const range = String(req.query.range || 'month');
    const customFrom = req.query.from ? String(req.query.from) : '';
    const customTo = req.query.to ? String(req.query.to) : '';

    let periodStart: Date;
    let periodEnd: Date;

    if (range === 'today') {
      ({ start: periodStart, end: periodEnd } = istDateRangeToUTC(ist.isoDate));
    } else if (range === 'yesterday') {
      const yDate = new Date(Date.now() - 86400000);
      ({ start: periodStart, end: periodEnd } = istDateRangeToUTC(getISTParts(yDate).isoDate));
    } else if (range === 'week') {
      const wStart = new Date(Date.now() - 6 * 86400000);
      periodStart = istDateRangeToUTC(getISTParts(wStart).isoDate).start;
      periodEnd = istDateRangeToUTC(ist.isoDate).end;
    } else if (range === 'prev_month') {
      ({ start: periodStart, end: periodEnd } = istMonthRangeToUTC(prevMonth));
    } else if (range === 'custom' && customFrom && customTo) {
      periodStart = istDateRangeToUTC(customFrom).start;
      periodEnd = istDateRangeToUTC(customTo).end;
    } else {
      ({ start: periodStart, end: periodEnd } = istMonthRangeToUTC(currMonth));
    }

    const customerSummarySelect = {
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
    } as const;

    const { start: todayStart, end: todayEnd } = istDateRangeToUTC(ist.isoDate);
    const { start: currMonthStart, end: currMonthEnd } = istMonthRangeToUTC(currMonth);
    const fourteenDaysAgoStart = istDateRangeToUTC(
      getISTParts(new Date(Date.now() - 13 * 86400000)).isoDate
    ).start;

    const [
      allCustomers,
      allCurrInvoices,
      allUnpaidInvoices,
      allLatestValidPayments,
      allPeriodPayments,
      allTodayPayments,
      allMonthPayments,
      allLast14DaysPayments,
      pendingApprovalsCount,
      allRecentRegistrations,
      workers,
      allClosings,
      submittedSessionsRaw,
      sheetsState,
      sheetsPendingCount,
      sheetsFailedCount,
      allHistoricalInvoices,
      historicalBatches,
    ] = await Promise.all([
      prisma.customer.findMany({ where: { isDeleted: false } }),
      prisma.invoice.findMany({
        where: {
          accountingMonth: currMonth,
          status: { notIn: ['DEACTIVATED', 'CANCELLED'] },
          isDeactivatedInHistory: false,
          customer: { isDeleted: false },
        },
        include: { customer: { select: customerSummarySelect } },
      }),
      prisma.invoice.findMany({
        where: {
          accountingMonth:
            currMonth >= ACTIVE_PENDING_BASELINE_MONTH
              ? { gte: ACTIVE_PENDING_BASELINE_MONTH, lte: currMonth }
              : { lte: currMonth },
          remainingDuePaise: { gt: 0 },
          status: { notIn: ['DEACTIVATED', 'CANCELLED'] },
          isDeactivatedInHistory: false,
          customer: { isDeleted: false },
        },
        include: { customer: { select: customerSummarySelect } },
        orderBy: [{ accountingMonth: 'asc' }, { id: 'asc' }],
      }),
      prisma.payment.findMany({
        where: {
          status: { in: ['CONFIRMED', 'FLAGGED'] },
          customer: { isDeleted: false },
        },
        orderBy: [{ paymentDate: 'desc' }, { id: 'desc' }],
        distinct: ['customerId'],
        select: { customerId: true, paymentDate: true },
      }),
      prisma.payment.findMany({
        where: {
          paymentDate: { gte: periodStart, lte: periodEnd },
          status: { in: ['CONFIRMED', 'FLAGGED'] },
        },
        include: {
          customer: { select: customerSummarySelect },
          collectedBy: { select: { id: true, fullName: true } },
        },
        orderBy: { paymentDate: 'desc' },
      }),
      prisma.payment.findMany({
        where: {
          paymentDate: {
            gte: todayStart,
            lte: todayEnd,
          },
          status: { in: ['CONFIRMED', 'FLAGGED'] },
        },
        include: { customer: { select: customerSummarySelect } },
      }),
      prisma.payment.findMany({
        where: {
          paymentDate: {
            gte: currMonthStart,
            lte: currMonthEnd,
          },
          status: { in: ['CONFIRMED', 'FLAGGED'] },
        },
        include: { customer: { select: customerSummarySelect } },
      }),
      prisma.payment.findMany({
        where: {
          paymentDate: {
            gte: fourteenDaysAgoStart,
            lte: todayEnd,
          },
          status: { in: ['CONFIRMED', 'FLAGGED'] },
        },
        include: { customer: { select: customerSummarySelect } },
      }),
      prisma.monthlyClosing.count({ where: { status: { in: ['DRAFT', 'READY_FOR_APPROVAL', 'APPROVED'] } } }),
      prisma.customer.findMany({
        where: { isDeleted: false },
        orderBy: { registrationDate: 'desc' },
        take: 25,
      }),
      prisma.user.findMany({
        where: { role: { name: 'WORKER' }, isActive: true },
        select: { id: true, fullName: true, username: true },
      }),
      prisma.monthlyClosing.findMany({ orderBy: { accountingMonth: 'asc' }, take: 6 }),
      prisma.collectionSession.findMany({
        where: { status: 'SUBMITTED' },
        include: { worker: { select: { id: true, fullName: true, username: true } } },
        orderBy: [{ submittedAt: 'desc' }, { sessionDate: 'desc' }],
      }),
      prisma.googleSheetSyncState.findUnique({ where: { id: 1 } }),
      prisma.googleSheetSyncJob.count({ where: { status: { in: ['PENDING', 'PROCESSING'] } } }),
      prisma.googleSheetSyncJob.count({ where: { status: 'FAILED' } }),
      prisma.invoice.findMany({
        where: {
          accountingMonth: { lt: currMonth },
          status: { not: 'CANCELLED' },
          customer: { isDeleted: false },
        },
        include: { customer: { select: customerSummarySelect } },
        orderBy: [{ accountingMonth: 'asc' }, { id: 'asc' }],
      }),
      prisma.historicalImportBatch.findMany({
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: {
          id: true,
          batchCode: true,
          sourceType: true,
          serviceType: true,
          status: true,
          totalCustomerRows: true,
          matchedCustomers: true,
          unmatchedCustomers: true,
          manualReviewCount: true,
          importedCount: true,
          totalImportedPaise: true,
          totalOutstandingPaise: true,
          createdAt: true,
          approvedAt: true,
        },
      }),
    ]);
    markDatabaseConnected();

    const nowDate = new Date();
    const in15Days = new Date(Date.now() + 15 * 86400000);
    const latestPayMap = new Map(allLatestValidPayments.map((p) => [p.customerId, p.paymentDate]));
    const customerMap = new Map(allCustomers.map((c) => [c.id, c]));

    const buildCumulativePendingList = (svc: ServiceFilter) => {
      const byCust = new Map<
        number,
        {
          customer: (typeof allUnpaidInvoices)[number]['customer'];
          pendingMonths: number;
          totalOutstandingPaise: number;
          totalPayablePaise: number;
          paidAmountPaise: number;
          oldestUnpaidMonth: string;
          hasOverdueDueDate: boolean;
          hasPartialPayment: boolean;
        }
      >();

      for (const inv of allUnpaidInvoices) {
        if (!matchesService(inv.customer, svc)) continue;
        const metrics = getInvoiceMetricsForService(inv, svc);
        if (metrics.remainingPaise <= 0) continue;

        const existing = byCust.get(inv.customerId);
        const isPastDue = nowDate > inv.dueDate;
        const isPartial = inv.paidAmountPaise > 0 || inv.creditAppliedPaise > 0;
        if (!existing) {
          byCust.set(inv.customerId, {
            customer: inv.customer,
            pendingMonths: 1,
            totalOutstandingPaise: metrics.remainingPaise,
            totalPayablePaise: inv.totalPayablePaise,
            paidAmountPaise: inv.paidAmountPaise,
            oldestUnpaidMonth: inv.accountingMonth,
            hasOverdueDueDate: isPastDue,
            hasPartialPayment: isPartial,
          });
        } else {
          existing.pendingMonths += 1;
          existing.totalOutstandingPaise += metrics.remainingPaise;
          existing.totalPayablePaise += inv.totalPayablePaise;
          existing.paidAmountPaise += inv.paidAmountPaise;
          if (inv.accountingMonth < existing.oldestUnpaidMonth) {
            existing.oldestUnpaidMonth = inv.accountingMonth;
          }
          if (isPastDue) existing.hasOverdueDueDate = true;
          if (isPartial) existing.hasPartialPayment = true;
        }
      }

      return Array.from(byCust.values()).map((entry) => {
        const fullCust = customerMap.get(entry.customer.id);
        const latestPayDt = latestPayMap.get(entry.customer.id) || fullCust?.lastPaymentDate || null;
        return {
          customerId: entry.customer.id,
          customerCode: entry.customer.customerCode,
          name: entry.customer.name,
          mobile: entry.customer.mobile,
          area: entry.customer.area,
          cableEnabled: entry.customer.cableEnabled,
          internetEnabled: entry.customer.internetEnabled,
          setTopBoxNo: entry.customer.setTopBoxNo,
          internetPlanName: entry.customer.internetPlanName,
          internetUsername: entry.customer.internetUsername,
          pendingMonths: entry.pendingMonths,
          oldestUnpaidMonth: entry.oldestUnpaidMonth,
          oldestUnpaidMonthLabel: formatMonthLabel(entry.oldestUnpaidMonth),
          latestPaymentDate: latestPayDt ? latestPayDt.toISOString() : null,
          totalPayablePaise: entry.totalPayablePaise,
          paidAmountPaise: entry.paidAmountPaise,
          remainingDuePaise: entry.totalOutstandingPaise,
          totalOutstandingPaise: entry.totalOutstandingPaise,
          status: entry.hasPartialPayment ? 'PARTIAL' : entry.hasOverdueDueDate ? 'OVERDUE' : 'UNPAID',
        };
      });
    };

    const buildServiceStats = (svc: 'CABLE' | 'INTERNET') => {
      const svcCustomers = allCustomers.filter((c) => matchesService(c, svc));
      const svcActiveCustomers = svcCustomers.filter((c) => c.status === 'ACTIVE');
      const svcInvoices = allCurrInvoices.filter((inv) => matchesService(inv.customer, svc));
      const svcPendingList = buildCumulativePendingList(svc).sort(
        (a, b) => b.totalOutstandingPaise - a.totalOutstandingPaise
      );
      const svcPeriodPayments = allPeriodPayments.filter((p) => matchesService(p.customer, svc));
      const svcTodayPayments = allTodayPayments.filter((p) => matchesService(p.customer, svc));
      const svcMonthPayments = allMonthPayments.filter((p) => matchesService(p.customer, svc));

      const totalPlanAmountPaise = svcCustomers.reduce(
        (s, c) => s + getCustomerPlanAmountForService(c, svc),
        0
      );
      const activeAmountPaise = svcActiveCustomers.reduce(
        (s, c) => s + getCustomerPlanAmountForService(c, svc),
        0
      );
      const inactiveAmountPaise = Math.max(0, totalPlanAmountPaise - activeAmountPaise);

      const billedPaise = svcInvoices.reduce(
        (s, inv) => s + getInvoiceMetricsForService(inv, svc).billedPaise,
        0
      );
      const currentMonthPendingPaise = svcInvoices.reduce(
        (s, inv) => s + getInvoiceMetricsForService(inv, svc).remainingPaise,
        0
      );
      const currentMonthPaidPaise = Math.max(0, billedPaise - currentMonthPendingPaise);
      const outstandingPaise = svcPendingList.reduce((s, r) => s + r.totalOutstandingPaise, 0);
      const priorMonthsPendingPaise = Math.max(0, outstandingPaise - currentMonthPendingPaise);
      const collectedTodayPaise = svcTodayPayments.reduce(
        (s, p) => s + getPaymentAmountForService(p.amountPaise, p.customer, svc),
        0
      );
      const collectedThisMonthPaise = svcMonthPayments.reduce(
        (s, p) => s + getPaymentAmountForService(p.amountPaise, p.customer, svc),
        0
      );
      const periodCashPaise = svcPeriodPayments
        .filter((p) => p.method === 'CASH')
        .reduce((s, p) => s + getPaymentAmountForService(p.amountPaise, p.customer, svc), 0);
      const periodUpiPaise = svcPeriodPayments
        .filter((p) => p.method === 'UPI')
        .reduce((s, p) => s + getPaymentAmountForService(p.amountPaise, p.customer, svc), 0);
      const periodTotalPaise = periodCashPaise + periodUpiPaise;

      const pendingCustomersCount = svcPendingList.length;
      const paidCustomersCount = Math.max(0, svcActiveCustomers.length - pendingCustomersCount);

      return {
        totalCustomers: svcCustomers.length,
        activeCustomers: svcActiveCustomers.length,
        inactiveCustomers: svcCustomers.length - svcActiveCustomers.length,
        totalPlanAmountPaise,
        activeAmountPaise,
        inactiveAmountPaise,
        billedPaise,
        currentMonthPaidPaise,
        currentMonthPendingPaise,
        priorMonthsPendingPaise,
        collectedThisMonthPaise,
        collectedTodayPaise,
        periodTotalPaise,
        periodCashPaise,
        periodUpiPaise,
        outstandingPaise,
        pendingCustomersCount,
        paidCustomersCount,
        recentTransactions: svcPeriodPayments.slice(0, 6).map((tx) => ({
          ...tx,
          serviceAmountPaise: getPaymentAmountForService(tx.amountPaise, tx.customer, svc),
        })),
        pendingCustomers: svcPendingList.slice(0, 8),
      };
    };

    const cableStats = buildServiceStats('CABLE');
    const internetStats = buildServiceStats('INTERNET');

    const internetUpcomingRenewalsCount = allCustomers.filter(
      (c) =>
        c.internetEnabled &&
        c.status === 'ACTIVE' &&
        c.renewalDate &&
        c.renewalDate >= nowDate &&
        c.renewalDate <= in15Days
    ).length;

    const serviceBreakdown = {
      cable: cableStats,
      internet: {
        ...internetStats,
        upcomingRenewalsCount: internetUpcomingRenewalsCount,
      },
    };

    // Apply selected service filter (ALL | CABLE | INTERNET)
    const customers = allCustomers.filter((c) => matchesService(c, service));
    const currInvoices = allCurrInvoices.filter((inv) => matchesService(inv.customer, service));
    const cumulativePendingAll = buildCumulativePendingList(service);
    const periodPayments = allPeriodPayments.filter((p) => matchesService(p.customer, service));
    const todayPayments = allTodayPayments.filter((p) => matchesService(p.customer, service));
    const monthPayments = allMonthPayments.filter((p) => matchesService(p.customer, service));

    const totalCustomers = customers.length;
    const activeCustomersList = customers.filter((c) => c.status === 'ACTIVE');
    const activeCustomers = activeCustomersList.length;
    const inactiveCustomers = totalCustomers - activeCustomers;
    const totalCableConnections =
      service === 'INTERNET' ? 0 : customers.filter((c) => c.status === 'ACTIVE' && c.cableEnabled).length;
    const totalInternetConnections =
      service === 'CABLE' ? 0 : customers.filter((c) => c.status === 'ACTIVE' && c.internetEnabled).length;

    const totalPlanAmountPaise = customers.reduce(
      (s, c) => s + getCustomerPlanAmountForService(c, service),
      0
    );
    const activeAmountPaise = activeCustomersList.reduce(
      (s, c) => s + getCustomerPlanAmountForService(c, service),
      0
    );
    const inactiveAmountPaise = Math.max(0, totalPlanAmountPaise - activeAmountPaise);

    const monthlyBillingValuePaise = currInvoices.reduce(
      (s, i) => s + getInvoiceMetricsForService(i, service).billedPaise,
      0
    );
    const currentMonthPendingPaise = currInvoices.reduce(
      (s, i) => s + getInvoiceMetricsForService(i, service).remainingPaise,
      0
    );
    const currentMonthPaidPaise = Math.max(0, monthlyBillingValuePaise - currentMonthPendingPaise);
    const totalOutstandingPaise = cumulativePendingAll.reduce((s, r) => s + r.totalOutstandingPaise, 0);
    const priorMonthsPendingPaise = Math.max(0, totalOutstandingPaise - currentMonthPendingPaise);
    const todaysCollectionsPaise = todayPayments.reduce(
      (s, p) => s + getPaymentAmountForService(p.amountPaise, p.customer, service),
      0
    );
    const thisMonthCollectionsPaise = monthPayments.reduce(
      (s, p) => s + getPaymentAmountForService(p.amountPaise, p.customer, service),
      0
    );

    const cashCollectedPaise = periodPayments
      .filter((p) => p.method === 'CASH')
      .reduce((s, p) => s + getPaymentAmountForService(p.amountPaise, p.customer, service), 0);
    const upiCollectedPaise = periodPayments
      .filter((p) => p.method === 'UPI')
      .reduce((s, p) => s + getPaymentAmountForService(p.amountPaise, p.customer, service), 0);

    const pendingCustomersCount = cumulativePendingAll.length;

    // Chart 1: Daily collections (last 14 days — spans across month boundaries using permanent payment records)
    const dailyMap = new Map<string, { date: string; label: string; cash: number; upi: number; total: number }>();
    for (let d = 13; d >= 0; d--) {
      const dt = new Date(Date.now() - d * 86400000);
      const p = getISTParts(dt);
      dailyMap.set(p.isoDate, {
        date: p.isoDate,
        label: `${String(p.day).padStart(2, '0')}/${String(p.month).padStart(2, '0')}`,
        cash: 0,
        upi: 0,
        total: 0,
      });
    }
    const last14DaysPayments = allLast14DaysPayments.filter((p) => matchesService(p.customer, service));
    for (const p of last14DaysPayments) {
      const key = getISTParts(p.paymentDate).isoDate;
      const entry = dailyMap.get(key);
      if (entry) {
        const amtRupees = Math.round(getPaymentAmountForService(p.amountPaise, p.customer, service) / 100);
        if (p.method === 'CASH') entry.cash += amtRupees;
        else entry.upi += amtRupees;
        entry.total += amtRupees;
      }
    }

    // Build Previous Monthly Accounts (Jun–Nov 2026) summary honoring active service filter
    const getHistInvService = (inv: (typeof allHistoricalInvoices)[number]): 'CABLE' | 'INTERNET' | 'COMBINED' => {
      if (inv.historicalServiceType === 'CABLE' || inv.serviceScope === 'CABLE') return 'CABLE';
      if (inv.historicalServiceType === 'INTERNET' || inv.serviceScope === 'INTERNET') return 'INTERNET';
      if (inv.cableChargePaise > 0 && inv.internetChargePaise === 0) return 'CABLE';
      if (inv.internetChargePaise > 0 && inv.cableChargePaise === 0) return 'INTERNET';
      return 'COMBINED';
    };

    const filteredHistInvoices = allHistoricalInvoices.filter((inv) => {
      if (service === 'ALL') return true;
      const svc = getHistInvService(inv);
      if (svc === 'COMBINED') {
        return service === 'CABLE' ? inv.cableChargePaise > 0 : inv.internetChargePaise > 0;
      }
      return svc === service;
    });

    const histMonthSet = new Set<string>(
      ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'].filter((m) => m < currMonth)
    );
    for (const inv of allHistoricalInvoices) {
      histMonthSet.add(inv.accountingMonth);
    }
    const orderedHistMonths = Array.from(histMonthSet).sort();

    const histMonthsBreakdown = orderedHistMonths.map((m) => {
      const mInvs = filteredHistInvoices.filter((i) => i.accountingMonth === m);
      let cableBilledPaise = 0;
      let cablePaidPaise = 0;
      let cableUnpaidPaise = 0;
      let internetBilledPaise = 0;
      let internetPaidPaise = 0;
      let internetUnpaidPaise = 0;
      let paidCount = 0;
      let unpaidCount = 0;
      let partialCount = 0;
      let deactivatedCount = 0;
      let balajiPaidPaise = 0;
      let nitheeshPaidPaise = 0;

      for (const inv of mInvs) {
        const svc = getHistInvService(inv);
        const paid = inv.paidAmountPaise + inv.creditAppliedPaise;
        const due = inv.remainingDuePaise;

        if (inv.isDeactivatedInHistory) {
          deactivatedCount += 1;
        } else if (due === 0 && paid > 0) {
          paidCount += 1;
        } else if (paid > 0 && due > 0) {
          partialCount += 1;
          unpaidCount += 1;
        } else if (due > 0) {
          unpaidCount += 1;
        }

        if (inv.collectorTag === 'B') balajiPaidPaise += paid;
        else if (inv.collectorTag === 'N') nitheeshPaidPaise += paid;

        if (svc === 'CABLE') {
          cableBilledPaise += inv.currentBillPaise;
          cablePaidPaise += paid;
          cableUnpaidPaise += due;
        } else if (svc === 'INTERNET') {
          internetBilledPaise += inv.currentBillPaise;
          internetPaidPaise += paid;
          internetUnpaidPaise += due;
        } else {
          const totSub = inv.cableChargePaise + inv.internetChargePaise;
          cableBilledPaise += inv.cableChargePaise;
          internetBilledPaise += inv.internetChargePaise;
          const cPaid = totSub > 0 ? Math.round((paid * inv.cableChargePaise) / totSub) : paid;
          const cDue = totSub > 0 ? Math.round((due * inv.cableChargePaise) / totSub) : due;
          cablePaidPaise += cPaid;
          internetPaidPaise += paid - cPaid;
          cableUnpaidPaise += cDue;
          internetUnpaidPaise += due - cDue;
        }
      }

      const lbl = formatMonthLabel(m);
      return {
        accountingMonth: m,
        monthLabel: lbl,
        shortLabel: `${lbl.split(' ')[0].slice(0, 3)} ${m.slice(2, 4)}`,
        cableAllowed: m >= '2026-08',
        cableBilledPaise,
        cablePaidPaise,
        cableUnpaidPaise,
        internetBilledPaise,
        internetPaidPaise,
        internetUnpaidPaise,
        totalBilledPaise: mInvs.reduce((s, i) => s + i.currentBillPaise, 0),
        totalPaidPaise: mInvs.reduce((s, i) => s + i.paidAmountPaise + i.creditAppliedPaise, 0),
        totalUnpaidPaise: mInvs.reduce((s, i) => s + i.remainingDuePaise, 0),
        paidCount,
        unpaidCount,
        partialCount,
        deactivatedCount,
        billsCount: mInvs.length,
        balajiPaidPaise,
        nitheeshPaidPaise,
      };
    });

    const previousMonthsSummary = {
      months: histMonthsBreakdown,
      totalBilledPaise: histMonthsBreakdown.reduce((s, m) => s + m.totalBilledPaise, 0),
      totalPaidPaise: histMonthsBreakdown.reduce((s, m) => s + m.totalPaidPaise, 0),
      totalUnpaidPaise: histMonthsBreakdown.reduce((s, m) => s + m.totalUnpaidPaise, 0),
      cablePaidPaise: histMonthsBreakdown.reduce((s, m) => s + m.cablePaidPaise, 0),
      cableUnpaidPaise: histMonthsBreakdown.reduce((s, m) => s + m.cableUnpaidPaise, 0),
      internetPaidPaise: histMonthsBreakdown.reduce((s, m) => s + m.internetPaidPaise, 0),
      internetUnpaidPaise: histMonthsBreakdown.reduce((s, m) => s + m.internetUnpaidPaise, 0),
      balajiPaidPaise: histMonthsBreakdown.reduce((s, m) => s + m.balajiPaidPaise, 0),
      nitheeshPaidPaise: histMonthsBreakdown.reduce((s, m) => s + m.nitheeshPaidPaise, 0),
      paidCount: histMonthsBreakdown.reduce((s, m) => s + m.paidCount, 0),
      unpaidCount: histMonthsBreakdown.reduce((s, m) => s + m.unpaidCount, 0),
      deactivatedCount: histMonthsBreakdown.reduce((s, m) => s + m.deactivatedCount, 0),
      importedBillsCount: filteredHistInvoices.length,
      pendingBatchesCount: historicalBatches.filter((b) => b.status === 'PREVIEWED').length,
      completedBatchesCount: historicalBatches.filter((b) => b.status === 'COMPLETED').length,
      latestPreviewBatchId: historicalBatches.find((b) => b.status === 'PREVIEWED')?.id ?? null,
      batches: historicalBatches,
    };

    // Chart 2: Monthly collections & outstanding (historical imported months + closings + current month)
    const monthlyTrend: Array<{ month: string; billed: number; collected: number; outstanding: number }> = [];
    const closingByMonth = new Map(allClosings.map((cl) => [cl.accountingMonth, cl]));
    for (const hm of histMonthsBreakdown) {
      const cl = service === 'ALL' ? closingByMonth.get(hm.accountingMonth) : undefined;
      if (cl) {
        monthlyTrend.push({
          month: hm.shortLabel,
          billed: Math.round(cl.totalMonthlyBillingPaise / 100),
          collected: Math.round(cl.totalCollectionsPaise / 100),
          outstanding: Math.round(cl.totalClosingOutstandingPaise / 100),
        });
      } else if (hm.billsCount > 0) {
        monthlyTrend.push({
          month: hm.shortLabel,
          billed: Math.round(hm.totalBilledPaise / 100),
          collected: Math.round(hm.totalPaidPaise / 100),
          outstanding: Math.round(hm.totalUnpaidPaise / 100),
        });
      }
    }
    if (service === 'ALL') {
      for (const cl of allClosings) {
        if (cl.accountingMonth !== currMonth && !histMonthSet.has(cl.accountingMonth)) {
          monthlyTrend.push({
            month: cl.monthLabel.split(' ')[0].slice(0, 3) + ' ' + cl.accountingMonth.slice(2, 4),
            billed: Math.round(cl.totalMonthlyBillingPaise / 100),
            collected: Math.round(cl.totalCollectionsPaise / 100),
            outstanding: Math.round(cl.totalClosingOutstandingPaise / 100),
          });
        }
      }
    }
    monthlyTrend.push({
      month: formatMonthLabel(currMonth).split(' ')[0].slice(0, 3) + ' ' + currMonth.slice(2, 4),
      billed: Math.round(monthlyBillingValuePaise / 100),
      collected: Math.round(thisMonthCollectionsPaise / 100),
      outstanding: Math.round(totalOutstandingPaise / 100),
    });

    // Chart 3: Cash vs UPI
    const cashVsUpi = [
      { name: 'Cash', value: Math.round(cashCollectedPaise / 100) },
      { name: 'UPI', value: Math.round(upiCollectedPaise / 100) },
    ];

    // Chart 4: Cable vs Internet revenue
    const cableVsInternet = [
      { name: 'Cable TV', value: service === 'INTERNET' ? 0 : Math.round(cableStats.billedPaise / 100) },
      { name: 'Internet', value: service === 'CABLE' ? 0 : Math.round(internetStats.billedPaise / 100) },
    ];

    // Chart 5: Cable vs Internet side-by-side comparison
    const cableVsInternetComparison = [
      {
        metric: 'Total Amount',
        cable: Math.round(cableStats.totalPlanAmountPaise / 100),
        internet: Math.round(internetStats.totalPlanAmountPaise / 100),
      },
      {
        metric: 'Active Amount',
        cable: Math.round(cableStats.activeAmountPaise / 100),
        internet: Math.round(internetStats.activeAmountPaise / 100),
      },
      {
        metric: 'Collected',
        cable: Math.round(cableStats.collectedThisMonthPaise / 100),
        internet: Math.round(internetStats.collectedThisMonthPaise / 100),
      },
      {
        metric: 'Outstanding',
        cable: Math.round(cableStats.outstandingPaise / 100),
        internet: Math.round(internetStats.outstandingPaise / 100),
      },
    ];

    // Chart 6: Customer payment status
    const statusCounts: Record<string, number> = { PAID: 0, PARTIAL: 0, UNPAID: 0, OVERDUE: 0, CREDIT: 0 };
    for (const inv of currInvoices) {
      statusCounts[inv.status] = (statusCounts[inv.status] || 0) + 1;
    }
    const paymentStatusChart = Object.entries(statusCounts)
      .filter(([, count]) => count > 0)
      .map(([status, count]) => ({ status, count }));

    // Today's worker activity with Cable vs Internet split
    const workerActivity = workers.map((w) => {
      const wToday = todayPayments.filter((p) => p.collectedById === w.id);
      const wMonth = monthPayments.filter((p) => p.collectedById === w.id);

      const wTodayAll = allTodayPayments.filter((p) => p.collectedById === w.id);
      const wMonthAll = allMonthPayments.filter((p) => p.collectedById === w.id);

      return {
        id: w.id,
        fullName: w.fullName,
        todayCount: wToday.length,
        todayTotalPaise: wToday.reduce((s, p) => s + getPaymentAmountForService(p.amountPaise, p.customer, service), 0),
        todayCashPaise: wToday
          .filter((p) => p.method === 'CASH')
          .reduce((s, p) => s + getPaymentAmountForService(p.amountPaise, p.customer, service), 0),
        todayUpiPaise: wToday
          .filter((p) => p.method === 'UPI')
          .reduce((s, p) => s + getPaymentAmountForService(p.amountPaise, p.customer, service), 0),
        monthTotalPaise: wMonth.reduce((s, p) => s + getPaymentAmountForService(p.amountPaise, p.customer, service), 0),
        cableTodayCount: wTodayAll.filter((p) => p.customer.cableEnabled).length,
        cableTodayPaise: wTodayAll.reduce((s, p) => s + getPaymentAmountForService(p.amountPaise, p.customer, 'CABLE'), 0),
        cableMonthPaise: wMonthAll.reduce((s, p) => s + getPaymentAmountForService(p.amountPaise, p.customer, 'CABLE'), 0),
        internetTodayCount: wTodayAll.filter((p) => p.customer.internetEnabled).length,
        internetTodayPaise: wTodayAll.reduce((s, p) => s + getPaymentAmountForService(p.amountPaise, p.customer, 'INTERNET'), 0),
        internetMonthPaise: wMonthAll.reduce((s, p) => s + getPaymentAmountForService(p.amountPaise, p.customer, 'INTERNET'), 0),
      };
    });

    // Pending customers top 8 (cumulative across all unpaid months)
    const pendingCustomers = [...cumulativePendingAll]
      .sort((a, b) => b.totalOutstandingPaise - a.totalOutstandingPaise)
      .slice(0, 8);

    // Overdue & Multi-Month Pending Customers dataset for Owner Dashboard filters (1 / 2 / 3 / 4+ months)
    const overdueCustomers = [...cumulativePendingAll].sort((a, b) => {
      if (b.pendingMonths !== a.pendingMonths) return b.pendingMonths - a.pendingMonths;
      if (b.totalOutstandingPaise !== a.totalOutstandingPaise) return b.totalOutstandingPaise - a.totalOutstandingPaise;
      return a.customerCode.localeCompare(b.customerCode);
    });
    const overdueSummary = {
      all: overdueCustomers.length,
      m1: overdueCustomers.filter((c) => c.pendingMonths === 1).length,
      m2: overdueCustomers.filter((c) => c.pendingMonths === 2).length,
      m3: overdueCustomers.filter((c) => c.pendingMonths === 3).length,
      m4Plus: overdueCustomers.filter((c) => c.pendingMonths >= 4).length,
      totalOutstandingPaise: overdueCustomers.reduce((s, c) => s + c.totalOutstandingPaise, 0),
    };

    // Upcoming renewals (next 15 days)
    const upcomingRenewals = customers
      .filter((c) => c.status === 'ACTIVE' && c.renewalDate && c.renewalDate >= nowDate && c.renewalDate <= in15Days)
      .sort((a, b) => a.renewalDate!.getTime() - b.renewalDate!.getTime())
      .slice(0, 6)
      .map((c) => ({
        id: c.id,
        customerCode: c.customerCode,
        name: c.name,
        planName: c.internetPlanName || 'Broadband',
        renewalDate: formatDateDDMMYYYY(c.renewalDate),
        monthlyTotalPaise: getCustomerPlanAmountForService(c, service),
      }));

    const recentRegistrations = allRecentRegistrations
      .filter((c) => matchesService(c, service))
      .slice(0, 6)
      .map((c) => ({
        id: c.id,
        customerCode: c.customerCode,
        name: c.name,
        area: c.area,
        cableEnabled: c.cableEnabled,
        internetEnabled: c.internetEnabled,
        registrationDate: formatDateDDMMYYYY(c.registrationDate),
        monthlyTotalPaise: getCustomerPlanAmountForService(c, service),
      }));

    const submittedSessions = await Promise.all(
      submittedSessionsRaw.map(async (s) => {
        const { start, end } = istDateRangeToUTC(s.sessionDate);
        const dayPayments = await prisma.payment.findMany({
          where: {
            collectedById: s.workerId,
            paymentDate: { gte: start, lte: end },
            status: { in: ['CONFIRMED', 'FLAGGED', 'PENDING_APPROVAL'] },
          },
          select: { amountPaise: true, method: true, status: true },
        });
        const confirmed = dayPayments.filter((p) => p.status === 'CONFIRMED' || p.status === 'FLAGGED');
        const pending = dayPayments.filter((p) => p.status === 'PENDING_APPROVAL');
        return {
          id: s.id,
          sessionDate: s.sessionDate,
          status: s.status,
          submittedAt: s.submittedAt,
          notes: s.notes,
          worker: s.worker,
          cashTotalPaise: confirmed.filter((p) => p.method === 'CASH').reduce((sum, p) => sum + p.amountPaise, 0),
          upiTotalPaise: confirmed.filter((p) => p.method === 'UPI').reduce((sum, p) => sum + p.amountPaise, 0),
          transactionCount: confirmed.length,
          pendingApprovalCount: pending.length,
          pendingAmountPaise: pending.reduce((sum, p) => sum + p.amountPaise, 0),
        };
      })
    );

    const sheetsCfg = getGoogleSheetsConfigStatus();

    return res.json({
      service,
      accountingMonth: currMonth,
      accountingMonthLabel: formatMonthLabel(currMonth),
      todayFormatted: formatDateDDMMYYYY(new Date()),
      connections: {
        postgres: {
          connected: !isUsingMockDatabase(),
          persistent: !isUsingMockDatabase(),
          mocked: isUsingMockDatabase(),
          provider: getDatabaseProviderLabel(),
          checkedAt: new Date().toISOString(),
        },
        googleSheets: {
          configured: sheetsCfg.configured,
          status: sheetsState?.lastSyncStatus || (sheetsCfg.configured ? 'IDLE' : 'UNCONFIGURED'),
          lastSuccessAt: sheetsState?.lastSuccessAt || null,
          lastAttemptAt: sheetsState?.lastAttemptAt || null,
          lastError: sheetsState?.lastError || null,
          maskedSpreadsheetId: sheetsCfg.maskedSpreadsheetId,
          pendingCount: sheetsPendingCount,
          failedCount: sheetsFailedCount,
        },
      },
      serviceBreakdown,
      submittedSessions,
      kpis: {
        totalCustomers,
        activeCustomers,
        inactiveCustomers,
        totalCableConnections,
        totalInternetConnections,
        totalPlanAmountPaise,
        activeAmountPaise,
        inactiveAmountPaise,
        monthlyBillingValuePaise,
        currentMonthPaidPaise,
        currentMonthPendingPaise,
        priorMonthsPendingPaise,
        todaysCollectionsPaise,
        thisMonthCollectionsPaise,
        totalOutstandingPaise,
        cashCollectedPaise,
        upiCollectedPaise,
        pendingCustomersCount,
        pendingApprovalsCount,
      },
      charts: {
        dailyCollections: Array.from(dailyMap.values()),
        monthlyTrend,
        cashVsUpi,
        cableVsInternet,
        cableVsInternetComparison,
        paymentStatusChart,
      },
      recentTransactions: periodPayments.slice(0, 10),
      workerActivity,
      pendingCustomers,
      overdueCustomers,
      overdueSummary,
      previousMonthsSummary,
      recentRegistrations,
      upcomingRenewals,
    });
  } catch (err) {
    if (isDatabaseConnectionError(err)) {
      markDatabaseDisconnected(err);
      return res.status(getDbUnavailableHttpStatus()).json({
        error: getDatabaseConnectionMessage(err),
        code: 'DATABASE_UNAVAILABLE',
        database: 'postgresql',
      });
    }
    console.error('Owner dashboard error:', err);
    return res.status(500).json({ error: 'Failed to load owner dashboard' });
  }
});

router.get('/worker', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const prisma = getPrisma();
    const ist = getISTParts();
    const currMonth = ist.yearMonth;
    const { start: todayStart, end: todayEnd } = istDateRangeToUTC(ist.isoDate);
    const { start: currMonthStart, end: currMonthEnd } = istMonthRangeToUTC(currMonth);
    const workerId = req.authUser!.id;
    const service = parseServiceFilter(req.query.service);

    const custSelect = {
      id: true,
      customerCode: true,
      name: true,
      area: true,
      cableEnabled: true,
      internetEnabled: true,
      cableChargePaise: true,
      internetChargePaise: true,
      setTopBoxNo: true,
      internetPlanName: true,
      internetUsername: true,
    } as const;

    const [allCustomers, allTodayAllStatusPayments, allMonthPayments, pendingInvoices, session] = await Promise.all([
      prisma.customer.findMany({
        where: { isDeleted: false },
        select: {
          id: true,
          status: true,
          cableEnabled: true,
          internetEnabled: true,
          cableChargePaise: true,
          internetChargePaise: true,
        },
      }),
      prisma.payment.findMany({
        where: {
          collectedById: workerId,
          paymentDate: { gte: todayStart, lte: todayEnd },
          status: { in: ['CONFIRMED', 'FLAGGED', 'PENDING_APPROVAL'] },
        },
        include: { customer: { select: custSelect } },
        orderBy: { paymentDate: 'desc' },
      }),
      prisma.payment.findMany({
        where: {
          collectedById: workerId,
          paymentDate: { gte: currMonthStart, lte: currMonthEnd },
          status: { in: ['CONFIRMED', 'FLAGGED'] },
        },
        include: { customer: { select: custSelect } },
        orderBy: [{ paymentDate: 'desc' }, { id: 'desc' }],
      }),
      prisma.invoice.findMany({
        where: {
          accountingMonth:
            currMonth >= ACTIVE_PENDING_BASELINE_MONTH
              ? { gte: ACTIVE_PENDING_BASELINE_MONTH, lte: currMonth }
              : { lte: currMonth },
          remainingDuePaise: { gt: 0 },
          status: { notIn: ['DEACTIVATED', 'CANCELLED'] },
          isDeactivatedInHistory: false,
          customer: { isDeleted: false },
        },
        select: {
          customerId: true,
          currentBillPaise: true,
          remainingDuePaise: true,
          cableChargePaise: true,
          internetChargePaise: true,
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
      prisma.collectionSession.findUnique({
        where: { workerId_sessionDate: { workerId, sessionDate: ist.isoDate } },
        include: { verifiedBy: { select: { id: true, fullName: true } } },
      }),
    ]);

    const allTodayPayments = allTodayAllStatusPayments.filter(
      (p) => p.status === 'CONFIRMED' || p.status === 'FLAGGED'
    );
    const allTodayPendingPayments = allTodayAllStatusPayments.filter((p) => p.status === 'PENDING_APPROVAL');

    const calcBreakdown = (svc: 'CABLE' | 'INTERNET') => {
      const svcCusts = allCustomers.filter((c) => matchesService(c, svc));
      const svcActive = svcCusts.filter((c) => c.status === 'ACTIVE');
      const totalPlanAmountPaise = svcCusts.reduce((s, c) => s + getCustomerPlanAmountForService(c, svc), 0);
      const activeAmountPaise = svcActive.reduce((s, c) => s + getCustomerPlanAmountForService(c, svc), 0);
      const inactiveAmountPaise = Math.max(0, totalPlanAmountPaise - activeAmountPaise);

      const tFiltered = allTodayPayments.filter((p) => matchesService(p.customer, svc));
      const mFiltered = allMonthPayments.filter((p) => matchesService(p.customer, svc));
      const pendingList = pendingInvoices.filter((inv) => matchesService(inv.customer, svc));
      const outstandingPaise = pendingList.reduce(
        (s, inv) => s + getInvoiceMetricsForService(inv, svc).remainingPaise,
        0
      );
      const pendingCustIds = new Set(
        pendingList
          .filter((inv) => getInvoiceMetricsForService(inv, svc).remainingPaise > 0)
          .map((inv) => inv.customerId)
      );

      return {
        totalCustomers: svcCusts.length,
        activeCustomers: svcActive.length,
        inactiveCustomers: svcCusts.length - svcActive.length,
        totalPlanAmountPaise,
        activeAmountPaise,
        inactiveAmountPaise,
        outstandingPaise,
        todayTotalPaise: tFiltered.reduce((s, p) => s + getPaymentAmountForService(p.amountPaise, p.customer, svc), 0),
        todayCashPaise: tFiltered
          .filter((p) => p.method === 'CASH')
          .reduce((s, p) => s + getPaymentAmountForService(p.amountPaise, p.customer, svc), 0),
        todayUpiPaise: tFiltered
          .filter((p) => p.method === 'UPI')
          .reduce((s, p) => s + getPaymentAmountForService(p.amountPaise, p.customer, svc), 0),
        todayTransactionsCount: tFiltered.length,
        monthTotalPaise: mFiltered.reduce((s, p) => s + getPaymentAmountForService(p.amountPaise, p.customer, svc), 0),
        pendingCount: pendingCustIds.size,
        recentCollections: tFiltered.slice(0, 6),
      };
    };

    const serviceBreakdown = {
      cable: calcBreakdown('CABLE'),
      internet: calcBreakdown('INTERNET'),
    };

    const svcCustomers = allCustomers.filter((c) => matchesService(c, service));
    const svcActive = svcCustomers.filter((c) => c.status === 'ACTIVE');
    const todayPayments = allTodayPayments.filter((p) => matchesService(p.customer, service));
    const monthPayments = allMonthPayments.filter((p) => matchesService(p.customer, service));
    const pendingList = pendingInvoices.filter((inv) => matchesService(inv.customer, service));

    const todayTotalPaise = todayPayments.reduce(
      (s, p) => s + getPaymentAmountForService(p.amountPaise, p.customer, service),
      0
    );
    const todayCashPaise = todayPayments
      .filter((p) => p.method === 'CASH')
      .reduce((s, p) => s + getPaymentAmountForService(p.amountPaise, p.customer, service), 0);
    const todayUpiPaise = todayPayments
      .filter((p) => p.method === 'UPI')
      .reduce((s, p) => s + getPaymentAmountForService(p.amountPaise, p.customer, service), 0);
    const monthTotalPaise = monthPayments.reduce(
      (s, p) => s + getPaymentAmountForService(p.amountPaise, p.customer, service),
      0
    );
    const totalOutstandingPaise = pendingList.reduce(
      (s, inv) => s + getInvoiceMetricsForService(inv, service).remainingPaise,
      0
    );
    const totalPlanAmountPaise = svcCustomers.reduce(
      (s, c) => s + getCustomerPlanAmountForService(c, service),
      0
    );
    const activeAmountPaise = svcActive.reduce(
      (s, c) => s + getCustomerPlanAmountForService(c, service),
      0
    );

    const remainingAssignedCustomerIds = new Set(
      pendingList
        .filter((inv) => getInvoiceMetricsForService(inv, service).remainingPaise > 0)
        .map((inv) => inv.customerId)
    );

    const todayCashAllPaise = allTodayPayments
      .filter((p) => p.method === 'CASH')
      .reduce((s, p) => s + p.amountPaise, 0);
    const todayUpiAllPaise = allTodayPayments
      .filter((p) => p.method === 'UPI')
      .reduce((s, p) => s + p.amountPaise, 0);
    const pendingApprovalAmountPaise = allTodayPendingPayments.reduce((s, p) => s + p.amountPaise, 0);

    markDatabaseConnected();
    return res.json({
      service,
      accountingMonth: currMonth,
      accountingMonthLabel: formatMonthLabel(currMonth),
      todayFormatted: formatDateDDMMYYYY(new Date()),
      connections: {
        postgres: {
          connected: !isUsingMockDatabase(),
          persistent: !isUsingMockDatabase(),
          mocked: isUsingMockDatabase(),
          provider: getDatabaseProviderLabel(),
          checkedAt: new Date().toISOString(),
        },
      },
      serviceBreakdown,
      kpis: {
        totalCustomers: svcCustomers.length,
        activeCustomers: svcActive.length,
        totalCableConnections: allCustomers.filter((c) => c.cableEnabled).length,
        totalInternetConnections: allCustomers.filter((c) => c.internetEnabled).length,
        totalPlanAmountPaise,
        activeAmountPaise,
        totalOutstandingPaise,
        todayTotalPaise,
        todayCashPaise,
        todayUpiPaise,
        todayTransactionsCount: todayPayments.length,
        remainingAssignedCustomers: remainingAssignedCustomerIds.size,
        monthTotalPaise,
      },
      sessionStatus: session?.status || 'OPEN',
      todaySession: {
        id: session?.id || null,
        sessionDate: ist.isoDate,
        status: session?.status || 'OPEN',
        cashTotalPaise: todayCashAllPaise,
        upiTotalPaise: todayUpiAllPaise,
        transactionCount: allTodayPayments.length,
        pendingApprovalCount: allTodayPendingPayments.length,
        pendingApprovalAmountPaise,
        totalEnteredCount: allTodayAllStatusPayments.length,
        totalEnteredPaise: todayCashAllPaise + todayUpiAllPaise + pendingApprovalAmountPaise,
        submittedAt: session?.submittedAt || null,
        verifiedAt: session?.verifiedAt || null,
        verifiedBy: session?.verifiedBy || null,
        notes: session?.notes || null,
      },
      recentCollections: (todayPayments.length > 0 ? todayPayments : monthPayments).slice(0, 12),
    });
  } catch (err) {
    if (isDatabaseConnectionError(err)) {
      markDatabaseDisconnected(err);
      return res.status(getDbUnavailableHttpStatus()).json({
        error: getDatabaseConnectionMessage(err),
        code: 'DATABASE_UNAVAILABLE',
        database: 'postgresql',
      });
    }
    console.error('Worker dashboard error:', err);
    return res.status(500).json({ error: 'Failed to load worker dashboard' });
  }
});

export default router;
