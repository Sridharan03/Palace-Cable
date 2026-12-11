import { Router } from 'express';
import { z } from 'zod';
import { getPrisma } from '../db.ts';
import { requireAuth, requireRole, type AuthedRequest } from '../auth.ts';
import {
  ACTIVE_PENDING_BASELINE_MONTH,
  formatDateDDMMYYYY,
  formatMonthLabel,
  getISTParts,
  rupeesToPaise,
} from '../../shared/date.ts';
import {
  applyAccountAdjustmentTx,
  buildPendingMonthsList,
  computeInvoiceStatus,
  ensureMonthlyInvoiceForCustomer,
  generateMonthlyInvoicesForAllActive,
} from '../services/ledgerService.ts';
import { generateMonthlyInvoicePdf } from '../services/pdfInvoiceService.ts';
import {
  generateBillingReconciliationReport,
  runSafeCumulativeReconciliation,
} from '../services/reconciliationService.ts';

const router = Router();

router.get('/monthly', requireAuth, requireRole('OWNER'), async (req, res) => {
  const prisma = getPrisma();
  const month = String(req.query.month || getISTParts().yearMonth);
  const search = String(req.query.search || '').trim().toLowerCase();
  const statusFilter = String(req.query.status || 'ALL');
  const serviceRaw = String(req.query.service || 'ALL').toUpperCase();
  const service = serviceRaw === 'CABLE' || serviceRaw === 'INTERNET' ? serviceRaw : 'ALL';

  const currentIstMonth = getISTParts().yearMonth;
  const isPastMonth = month < currentIstMonth;

  const [customers, invoices, allInvoicesUpToMonth, currentMonthInvoices, credits] = await Promise.all([
    prisma.customer.findMany({
      where: { isDeleted: false },
      orderBy: { customerCode: 'asc' },
    }),
    prisma.invoice.findMany({ where: { accountingMonth: month } }),
    prisma.invoice.findMany({
      where: { accountingMonth: { lte: month }, customer: { isDeleted: false } },
      orderBy: { accountingMonth: 'asc' },
    }),
    month === currentIstMonth
      ? Promise.resolve([] as Awaited<ReturnType<typeof prisma.invoice.findMany>>)
      : prisma.invoice.findMany({ where: { accountingMonth: currentIstMonth } }),
    prisma.customerCredit.groupBy({
      by: ['customerId'],
      where: { remainingPaise: { gt: 0 } },
      _sum: { remainingPaise: true },
    }),
  ]);

  const invListMap = new Map<number, typeof invoices>();
  for (const inv of invoices) {
    const arr = invListMap.get(inv.customerId) || [];
    arr.push(inv);
    invListMap.set(inv.customerId, arr);
  }
  const currIstInvMap = new Map<number, typeof invoices>();
  for (const inv of month === currentIstMonth ? invoices : currentMonthInvoices) {
    const arr = currIstInvMap.get(inv.customerId) || [];
    arr.push(inv);
    currIstInvMap.set(inv.customerId, arr);
  }
  const allInvMap = new Map<number, typeof allInvoicesUpToMonth>();
  for (const i of allInvoicesUpToMonth) {
    const arr = allInvMap.get(i.customerId) || [];
    arr.push(i);
    allInvMap.set(i.customerId, arr);
  }
  const creditMap = new Map(credits.map((c) => [c.customerId, c._sum.remainingPaise || 0]));

  const matchesInvoiceScope = (inv: (typeof invoices)[number], svc: 'ALL' | 'CABLE' | 'INTERNET') => {
    if (svc === 'ALL') return true;
    const explicit = inv.historicalServiceType || (inv.serviceScope !== 'COMBINED' ? inv.serviceScope : null);
    if (explicit) return explicit === svc;
    return true;
  };

  let rows = customers.map((c) => {
    const custMonthAll = invListMap.get(c.id) || [];
    const custMonthScoped = custMonthAll.filter((inv) => matchesInvoiceScope(inv, service));
    const custAllRaw = allInvMap.get(c.id) || [];
    const custAll = custAllRaw.filter(
      (inv) =>
        matchesInvoiceScope(inv, service) &&
        inv.status !== 'DEACTIVATED' &&
        inv.status !== 'CANCELLED' &&
        !inv.isDeactivatedInHistory
    );
    const activeMonthScoped = custMonthScoped.filter(
      (inv) => inv.status !== 'DEACTIVATED' && inv.status !== 'CANCELLED' && !inv.isDeactivatedInHistory
    );
    const hasMonthInv = activeMonthScoped.length > 0;
    const primaryInv = activeMonthScoped[0] || custMonthScoped[0];

    const activeCycleInvoices =
      month >= ACTIVE_PENDING_BASELINE_MONTH
        ? custAll.filter((i) => i.accountingMonth >= ACTIVE_PENDING_BASELINE_MONTH)
        : custAll;

    const priorUnpaidPaise = activeCycleInvoices
      .filter((i) => i.accountingMonth < month && i.remainingDuePaise > 0)
      .reduce((s, i) => s + i.remainingDuePaise, 0);
    const cumulativeDuePaise = activeCycleInvoices
      .filter((i) => i.remainingDuePaise > 0)
      .reduce((s, i) => s + i.remainingDuePaise, 0);
    const creditBalancePaise = creditMap.get(c.id) || 0;

    const allDeactivated =
      custMonthScoped.length > 0 &&
      custMonthScoped.every((i) => i.isDeactivatedInHistory || i.status === 'DEACTIVATED');
    const allCancelled =
      custMonthScoped.length > 0 && custMonthScoped.every((i) => i.status === 'CANCELLED');
    const totalPaid = hasMonthInv
      ? activeMonthScoped.reduce((s, i) => s + i.paidAmountPaise + i.creditAppliedPaise, 0)
      : 0;
    const totalCreditApplied = hasMonthInv
      ? activeMonthScoped.reduce((s, i) => s + i.creditAppliedPaise, 0)
      : 0;

    const cable = hasMonthInv
      ? activeMonthScoped.reduce((s, i) => s + i.cableChargePaise, 0)
      : !isPastMonth && !allDeactivated && !allCancelled && c.status === 'ACTIVE' && c.cableEnabled && service !== 'INTERNET'
      ? c.cableChargePaise
      : 0;

    const internet = hasMonthInv
      ? activeMonthScoped.reduce((s, i) => s + i.internetChargePaise, 0)
      : !isPastMonth && !allDeactivated && !allCancelled && c.status === 'ACTIVE' && c.internetEnabled && service !== 'CABLE'
      ? c.internetChargePaise
      : 0;
    const opening =
      priorUnpaidPaise +
      (hasMonthInv
        ? activeMonthScoped.reduce((s, i) => s + i.openingBalancePaise, 0)
        : !isPastMonth && custAll.length === 0 && c.status === 'ACTIVE'
        ? c.openingBalancePaise
        : 0);
    const adj = hasMonthInv ? activeMonthScoped.reduce((s, i) => s + i.adjustmentPaise, 0) : 0;
    const currentBill = hasMonthInv
      ? activeMonthScoped.reduce((s, i) => s + i.currentBillPaise, 0)
      : cable + internet + adj;
    const totalPayable = opening + currentBill;
    const currentMonthDue = hasMonthInv
      ? activeMonthScoped.reduce((s, i) => s + i.remainingDuePaise, 0)
      : currentBill;
    const remainingDue =
      hasMonthInv || custAll.length > 0 || isPastMonth || allDeactivated || allCancelled
        ? cumulativeDuePaise
        : totalPayable;

    const status = allDeactivated
      ? 'DEACTIVATED'
      : allCancelled
      ? 'PAID'
      : hasMonthInv
      ? computeInvoiceStatus(remainingDue, totalPaid, totalCreditApplied, primaryInv.dueDate, creditBalancePaise > 0)
      : remainingDue === 0
      ? 'PAID'
      : 'UNPAID';

    return {
      customerId: c.id,
      customerCode: c.customerCode,
      customerName: c.name,
      mobile: c.mobile,
      area: c.area,
      customerStatus: c.status,
      cableEnabled: c.cableEnabled,
      internetEnabled: c.internetEnabled,
      setTopBoxNo: c.setTopBoxNo,
      internetPlanName: c.internetPlanName,
      internetUsername: c.internetUsername,
      invoiceId: primaryInv?.id ?? null,
      invoiceNumber:
        activeMonthScoped.length > 1
          ? activeMonthScoped.map((i) => i.invoiceNumber).join(' + ')
          : primaryInv?.invoiceNumber ?? null,
      openingBalancePaise: opening,
      priorUnpaidPaise,
      cableChargePaise: cable,
      internetChargePaise: internet,
      adjustmentPaise: adj,
      currentBillPaise: currentBill,
      totalPayablePaise: totalPayable,
      totalPaidPaise: totalPaid,
      currentMonthDuePaise: currentMonthDue,
      remainingDuePaise: remainingDue,
      pendingMonthsCount: custAll.filter((i) => i.remainingDuePaise > 0).length,
      creditBalancePaise,
      status,
      isFinalized: hasMonthInv && activeMonthScoped.every((i) => i.isFinalized),
    };
  });

  if (search) {
    rows = rows.filter(
      (r) =>
        r.customerName.toLowerCase().includes(search) ||
        r.customerCode.toLowerCase().includes(search) ||
        r.mobile.includes(search) ||
        r.area.toLowerCase().includes(search) ||
        (r.setTopBoxNo || '').toLowerCase().includes(search) ||
        (r.internetUsername || '').toLowerCase().includes(search)
    );
  }
  if (statusFilter !== 'ALL') {
    rows = rows.filter((r) => r.status === statusFilter);
  }

  const counts = {
    all: rows.length,
    cable: rows.filter((r) => r.cableEnabled || r.cableChargePaise > 0).length,
    internet: rows.filter((r) => r.internetEnabled || r.internetChargePaise > 0).length,
  };

  if (service === 'CABLE') {
    rows = rows.filter((r) => r.cableEnabled || r.cableChargePaise > 0);
  } else if (service === 'INTERNET') {
    rows = rows.filter((r) => r.internetEnabled || r.internetChargePaise > 0);
  }

  return res.json({
    service,
    accountingMonth: month,
    monthLabel: formatMonthLabel(month),
    rows,
    counts,
    totals: {
      openingPaise: rows.reduce((s, r) => s + r.openingBalancePaise, 0),
      billedPaise: rows.reduce((s, r) => s + r.currentBillPaise, 0),
      cableTotalPaise: rows.reduce((s, r) => s + r.cableChargePaise, 0),
      internetTotalPaise: rows.reduce((s, r) => s + r.internetChargePaise, 0),
      payablePaise: rows.reduce((s, r) => s + r.totalPayablePaise, 0),
      paidPaise: rows.reduce((s, r) => s + r.totalPaidPaise, 0),
      remainingPaise: rows.reduce((s, r) => s + r.remainingDuePaise, 0),
      creditPaise: rows.reduce((s, r) => s + r.creditBalancePaise, 0),
    },
  });
});

router.get('/previous-months', requireAuth, requireRole('OWNER'), async (req, res) => {
  const prisma = getPrisma();
  const currMonth = getISTParts().yearMonth;
  const monthFilter = String(req.query.month || 'ALL').trim();
  const serviceRaw = String(req.query.service || 'ALL').toUpperCase();
  const service = serviceRaw === 'CABLE' || serviceRaw === 'INTERNET' ? serviceRaw : 'ALL';
  const statusFilter = String(req.query.status || 'ALL').toUpperCase();
  const collectorFilter = String(req.query.collector || 'ALL').toUpperCase();
  const search = String(req.query.search || '').trim().toLowerCase();

  const [invoices, batches] = await Promise.all([
    prisma.invoice.findMany({
      where: {
        accountingMonth: { lt: currMonth },
        status: { not: 'CANCELLED' },
        customer: { isDeleted: false },
      },
      include: {
        customer: {
          select: {
            id: true,
            customerCode: true,
            name: true,
            mobile: true,
            area: true,
            status: true,
            cableEnabled: true,
            internetEnabled: true,
            setTopBoxNo: true,
            internetPlanName: true,
            internetUsername: true,
          },
        },
        historicalBatch: {
          select: {
            id: true,
            batchCode: true,
            sourceType: true,
          },
        },
      },
      orderBy: [{ accountingMonth: 'asc' }, { customer: { customerCode: 'asc' } }],
    }),
    prisma.historicalImportBatch.findMany({
      orderBy: { createdAt: 'desc' },
      take: 20,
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

  const DEFAULT_PREV_MONTHS = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];
  const monthSet = new Set<string>(DEFAULT_PREV_MONTHS.filter((m) => m < currMonth));
  for (const inv of invoices) {
    monthSet.add(inv.accountingMonth);
  }
  const orderedMonths = Array.from(monthSet).sort();

  const getInvServiceType = (inv: (typeof invoices)[number]): 'CABLE' | 'INTERNET' | 'COMBINED' => {
    if (inv.historicalServiceType === 'CABLE' || inv.serviceScope === 'CABLE') return 'CABLE';
    if (inv.historicalServiceType === 'INTERNET' || inv.serviceScope === 'INTERNET') return 'INTERNET';
    if (inv.cableChargePaise > 0 && inv.internetChargePaise === 0) return 'CABLE';
    if (inv.internetChargePaise > 0 && inv.cableChargePaise === 0) return 'INTERNET';
    return 'COMBINED';
  };

  const monthsSummary = orderedMonths.map((m) => {
    const mInvs = invoices.filter((i) => i.accountingMonth === m);
    let cablePaidPaise = 0;
    let cableUnpaidPaise = 0;
    let cableBilledPaise = 0;
    let cablePaidCount = 0;
    let cableUnpaidCount = 0;
    let internetPaidPaise = 0;
    let internetUnpaidPaise = 0;
    let internetBilledPaise = 0;
    let internetPaidCount = 0;
    let internetUnpaidCount = 0;
    let paidCount = 0;
    let unpaidCount = 0;
    let partialCount = 0;
    let deactivatedCount = 0;
    let balajiPaidPaise = 0;
    let nitheeshPaidPaise = 0;

    for (const inv of mInvs) {
      const svc = getInvServiceType(inv);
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
        if (!inv.isDeactivatedInHistory) {
          if (due === 0 && paid > 0) cablePaidCount += 1;
          else if (due > 0) cableUnpaidCount += 1;
        }
      } else if (svc === 'INTERNET') {
        internetBilledPaise += inv.currentBillPaise;
        internetPaidPaise += paid;
        internetUnpaidPaise += due;
        if (!inv.isDeactivatedInHistory) {
          if (due === 0 && paid > 0) internetPaidCount += 1;
          else if (due > 0) internetUnpaidCount += 1;
        }
      } else {
        // COMBINED fallback split proportionally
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

    const totalBilledPaise = mInvs.reduce((s, i) => s + i.currentBillPaise, 0);
    const totalPaidPaise = mInvs.reduce((s, i) => s + i.paidAmountPaise + i.creditAppliedPaise, 0);
    const totalUnpaidPaise = mInvs.reduce((s, i) => s + i.remainingDuePaise, 0);
    const lbl = formatMonthLabel(m);

    return {
      accountingMonth: m,
      monthLabel: lbl,
      shortLabel: `${lbl.split(' ')[0].slice(0, 3)} ${m.slice(0, 4)}`,
      cableAllowed: m >= '2026-08',
      cableBilledPaise,
      cablePaidPaise,
      cableUnpaidPaise,
      cablePaidCount,
      cableUnpaidCount,
      internetBilledPaise,
      internetPaidPaise,
      internetUnpaidPaise,
      internetPaidCount,
      internetUnpaidCount,
      totalBilledPaise,
      totalPaidPaise,
      totalUnpaidPaise,
      paidCount,
      unpaidCount,
      partialCount,
      deactivatedCount,
      billCount: mInvs.length,
      balajiPaidPaise,
      nitheeshPaidPaise,
    };
  });

  let filtered = invoices.map((inv) => {
    const svcType = getInvServiceType(inv);
    const paidTotal = inv.paidAmountPaise + inv.creditAppliedPaise;
    const computedStatus = inv.isDeactivatedInHistory
      ? 'DEACTIVATED'
      : inv.remainingDuePaise === 0 && paidTotal > 0
      ? 'PAID'
      : paidTotal > 0 && inv.remainingDuePaise > 0
      ? 'PARTIAL'
      : inv.remainingDuePaise > 0
      ? 'UNPAID'
      : inv.status;

    return {
      invoiceId: inv.id,
      invoiceNumber: inv.invoiceNumber,
      customerId: inv.customerId,
      customerCode: inv.customer.customerCode,
      customerName: inv.customer.name,
      mobile: inv.customer.mobile,
      area: inv.customer.area,
      setTopBoxNo: inv.customer.setTopBoxNo,
      internetPlanName: inv.customer.internetPlanName,
      internetUsername: inv.customer.internetUsername,
      accountingMonth: inv.accountingMonth,
      monthLabel: formatMonthLabel(inv.accountingMonth),
      serviceType: svcType,
      cableChargePaise: inv.cableChargePaise,
      internetChargePaise: inv.internetChargePaise,
      currentBillPaise: inv.currentBillPaise,
      paidAmountPaise: paidTotal,
      remainingDuePaise: inv.remainingDuePaise,
      status: computedStatus,
      isHistorical: inv.isHistorical,
      isDeactivatedInHistory: inv.isDeactivatedInHistory,
      collectorTag: inv.collectorTag,
      collectorName: inv.collectorName,
      amountSource: inv.amountSource,
      historicalSource: inv.historicalSource,
      batchCode: inv.historicalBatch?.batchCode ?? null,
      historicalImportedAt: inv.historicalImportedAt,
    };
  });

  if (monthFilter !== 'ALL' && /^\d{4}-\d{2}$/.test(monthFilter)) {
    filtered = filtered.filter((r) => r.accountingMonth === monthFilter);
  }
  if (service !== 'ALL') {
    filtered = filtered.filter((r) => r.serviceType === service || (r.serviceType === 'COMBINED' && (service === 'CABLE' ? r.cableChargePaise > 0 : r.internetChargePaise > 0)));
  }
  if (statusFilter !== 'ALL') {
    filtered = filtered.filter((r) => r.status === statusFilter);
  }
  if (collectorFilter === 'B' || collectorFilter === 'N') {
    filtered = filtered.filter((r) => r.collectorTag === collectorFilter);
  } else if (collectorFilter === 'UNASSIGNED') {
    filtered = filtered.filter((r) => !r.collectorTag);
  }
  if (search) {
    filtered = filtered.filter(
      (r) =>
        r.customerName.toLowerCase().includes(search) ||
        r.customerCode.toLowerCase().includes(search) ||
        r.mobile.includes(search) ||
        r.area.toLowerCase().includes(search) ||
        r.invoiceNumber.toLowerCase().includes(search) ||
        (r.setTopBoxNo || '').toLowerCase().includes(search) ||
        (r.internetUsername || '').toLowerCase().includes(search)
    );
  }

  const totals = {
    rowCount: filtered.length,
    billedPaise: filtered.reduce((s, r) => s + r.currentBillPaise, 0),
    paidPaise: filtered.reduce((s, r) => s + r.paidAmountPaise, 0),
    remainingPaise: filtered.reduce((s, r) => s + r.remainingDuePaise, 0),
    cablePaidPaise: filtered.filter((r) => r.serviceType === 'CABLE').reduce((s, r) => s + r.paidAmountPaise, 0),
    cableDuePaise: filtered.filter((r) => r.serviceType === 'CABLE').reduce((s, r) => s + r.remainingDuePaise, 0),
    internetPaidPaise: filtered.filter((r) => r.serviceType === 'INTERNET').reduce((s, r) => s + r.paidAmountPaise, 0),
    internetDuePaise: filtered.filter((r) => r.serviceType === 'INTERNET').reduce((s, r) => s + r.remainingDuePaise, 0),
    balajiPaidPaise: filtered.filter((r) => r.collectorTag === 'B').reduce((s, r) => s + r.paidAmountPaise, 0),
    nitheeshPaidPaise: filtered.filter((r) => r.collectorTag === 'N').reduce((s, r) => s + r.paidAmountPaise, 0),
    paidCount: filtered.filter((r) => r.status === 'PAID').length,
    unpaidCount: filtered.filter((r) => r.status === 'UNPAID' || r.status === 'PARTIAL').length,
    deactivatedCount: filtered.filter((r) => r.status === 'DEACTIVATED').length,
  };

  return res.json({
    currentMonth: currMonth,
    monthsSummary,
    rows: filtered,
    totals,
    batches,
  });
});

router.get('/outstanding', requireAuth, async (req, res) => {
  const prisma = getPrisma();
  const month = String(req.query.month || getISTParts().yearMonth);
  const filter = String(req.query.filter || 'ALL_OUTSTANDING'); // ALL | ALL_OUTSTANDING | PARTIAL | UNPAID | OVERDUE | PAID | CREDIT
  const area = String(req.query.area || 'ALL');
  const search = String(req.query.search || '').trim().toLowerCase();
  const sortBy = String(req.query.sortBy || 'highest_due');
  const serviceRaw = String(req.query.service || 'ALL').toUpperCase();
  const service = serviceRaw === 'CABLE' || serviceRaw === 'INTERNET' ? serviceRaw : 'ALL';

  const [allCustomers, allInvoicesUpToMonth, lastPayments, credits] = await Promise.all([
    prisma.customer.findMany({
      where: { isDeleted: false },
      orderBy: { customerCode: 'asc' },
    }),
    prisma.invoice.findMany({
      where: {
        accountingMonth:
          month >= ACTIVE_PENDING_BASELINE_MONTH
            ? { gte: ACTIVE_PENDING_BASELINE_MONTH, lte: month }
            : { lte: month },
        customer: { isDeleted: false },
      },
      orderBy: [{ customerId: 'asc' }, { accountingMonth: 'asc' }, { id: 'asc' }],
    }),
    prisma.payment.findMany({
      where: { status: { in: ['CONFIRMED', 'FLAGGED'] } },
      orderBy: [{ paymentDate: 'desc' }, { id: 'desc' }],
      distinct: ['customerId'],
      select: { customerId: true, paymentDate: true, amountPaise: true, method: true },
    }),
    prisma.customerCredit.groupBy({
      by: ['customerId'],
      where: { remainingPaise: { gt: 0 } },
      _sum: { remainingPaise: true },
    }),
  ]);

  const lastPayMap = new Map(lastPayments.map((p) => [p.customerId, p]));
  const creditMap = new Map(credits.map((c) => [c.customerId, c._sum.remainingPaise || 0]));
  const byCustomer = new Map<number, typeof allInvoicesUpToMonth>();
  for (const inv of allInvoicesUpToMonth) {
    const arr = byCustomer.get(inv.customerId) || [];
    arr.push(inv);
    byCustomer.set(inv.customerId, arr);
  }

  const now = new Date();
  const defaultDueDate = new Date(`${month}-10T23:59:59.000+05:30`);

  let list = allCustomers.map((cust) => {
    const custInvs = (byCustomer.get(cust.id) || []).filter(
      (i) => i.status !== 'DEACTIVATED' && i.status !== 'CANCELLED' && !i.isDeactivatedInHistory
    );
    const currInvs = custInvs.filter((i) => i.accountingMonth === month);
    const currInv = currInvs.find((i) => i.serviceScope === 'COMBINED') || currInvs[0];
    const unpaidInvs = custInvs.filter((i) => i.remainingDuePaise > 0);
    const creditPaise = creditMap.get(cust.id) || 0;

    const priorUnpaidPaise = unpaidInvs
      .filter((i) => i.accountingMonth < month)
      .reduce((s, i) => s + i.remainingDuePaise, 0);

    const currentMonthBillPaise =
      currInvs.length > 0
        ? currInvs.reduce((s, i) => s + i.currentBillPaise, 0)
        : cust.status === 'ACTIVE'
        ? (cust.cableEnabled ? cust.cableChargePaise : 0) + (cust.internetEnabled ? cust.internetChargePaise : 0)
        : 0;
    const unbilledOpening = custInvs.length === 0 && cust.status === 'ACTIVE' ? cust.openingBalancePaise : 0;
    const currOpening = currInvs.reduce((s, i) => s + i.openingBalancePaise, 0);

    const cumulativeRemainingPaise =
      custInvs.length > 0
        ? unpaidInvs.reduce((s, i) => s + i.remainingDuePaise, 0)
        : cust.status === 'ACTIVE'
        ? Math.max(0, currentMonthBillPaise + unbilledOpening)
        : 0;

    const customerMonthlyRate =
      currentMonthBillPaise ||
      (cust.status === 'ACTIVE'
        ? (cust.cableEnabled ? cust.cableChargePaise : 0) + (cust.internetEnabled ? cust.internetChargePaise : 0)
        : 0);

    const pendingMonthsList = buildPendingMonthsList(unpaidInvs, {
      monthlyBillPaise: customerMonthlyRate,
      fallbackMonth: custInvs.length === 0 && cumulativeRemainingPaise > 0 ? month : undefined,
      totalRemainingDuePaise: custInvs.length === 0 && cumulativeRemainingPaise > 0 ? cumulativeRemainingPaise : undefined,
    });

    const totalPayablePaise = priorUnpaidPaise + currentMonthBillPaise + currOpening + unbilledOpening;
    const totalPaidPaise = currInvs.reduce((s, i) => s + i.paidAmountPaise + i.creditAppliedPaise, 0);

    const hasPastDueUnpaid = unpaidInvs.some((i) => now > i.dueDate);
    const hasPartialUnpaid = unpaidInvs.some((i) => i.paidAmountPaise > 0 || i.creditAppliedPaise > 0);
    const computedStatus =
      cust.status !== 'ACTIVE' && cumulativeRemainingPaise <= 0
        ? 'DEACTIVATED'
        : creditPaise > 0 && cumulativeRemainingPaise === 0
        ? 'CREDIT'
        : cumulativeRemainingPaise <= 0
        ? 'PAID'
        : hasPartialUnpaid
        ? 'PARTIAL'
        : hasPastDueUnpaid
        ? 'OVERDUE'
        : 'UNPAID';

    const lp = lastPayMap.get(cust.id);
    const nextDue = cust.nextPaymentDueDate;
    const refInv = currInv || unpaidInvs[unpaidInvs.length - 1] || custInvs[custInvs.length - 1];
    const serviceType =
      cust.cableEnabled && cust.internetEnabled
        ? 'BOTH'
        : cust.internetEnabled
        ? 'INTERNET'
        : 'CABLE';
    const serviceLabel =
      cust.cableEnabled && cust.internetEnabled
        ? 'Cable + Internet'
        : cust.internetEnabled
        ? 'Internet'
        : 'Cable';
    const billingPeriod =
      pendingMonthsList.length > 1
        ? `${pendingMonthsList[0].monthLabel} – ${pendingMonthsList[pendingMonthsList.length - 1].monthLabel}`
        : pendingMonthsList[0]?.monthLabel || formatMonthLabel(month);

    return {
      customerId: cust.id,
      customerCode: cust.customerCode,
      customerName: cust.name,
      customerStatus: cust.status,
      mobile: cust.mobile,
      area: cust.area,
      address: cust.address,
      serviceType,
      serviceLabel,
      billingPeriod,
      cableEnabled: cust.cableEnabled,
      internetEnabled: cust.internetEnabled,
      cableChargePaise: currInv?.cableChargePaise ?? cust.cableChargePaise,
      internetChargePaise: currInv?.internetChargePaise ?? cust.internetChargePaise,
      setTopBoxNo: cust.setTopBoxNo,
      internetPlanName: cust.internetPlanName,
      internetUsername: cust.internetUsername,
      monthlyAmountPaise: currentMonthBillPaise,
      previousDuePaise: priorUnpaidPaise + currOpening + unbilledOpening,
      totalPayablePaise,
      totalPaidPaise,
      remainingDuePaise: cumulativeRemainingPaise,
      pendingMonths: pendingMonthsList.length,
      pendingMonthsList,
      oldestUnpaidMonth: pendingMonthsList[0]?.accountingMonth ?? null,
      creditBalancePaise: creditPaise,
      lastPaymentDate: lp ? formatDateDDMMYYYY(lp.paymentDate) : '—',
      lastPaymentAmountPaise: lp ? lp.amountPaise : null,
      lastPaymentMethod: lp ? lp.method : null,
      nextPaymentDueDate: nextDue ? formatDateDDMMYYYY(nextDue) : null,
      nextPaymentDueIso: nextDue ? getISTParts(nextDue).isoDate : null,
      dueDate: formatDateDDMMYYYY((unpaidInvs[0] || refInv)?.dueDate ?? defaultDueDate),
      status: computedStatus,
    };
  });

  if (area !== 'ALL') list = list.filter((r) => r.area === area);
  if (search) {
    list = list.filter(
      (r) =>
        r.customerName.toLowerCase().includes(search) ||
        r.customerCode.toLowerCase().includes(search) ||
        r.mobile.includes(search) ||
        r.area.toLowerCase().includes(search) ||
        (r.setTopBoxNo || '').toLowerCase().includes(search) ||
        (r.internetUsername || '').toLowerCase().includes(search)
    );
  }

  const serviceFilteredList =
    service === 'CABLE'
      ? list.filter((r) => r.cableEnabled)
      : service === 'INTERNET'
      ? list.filter((r) => r.internetEnabled)
      : list;

  const summaryCounts = {
    allCount: serviceFilteredList.length,
    pendingCount: serviceFilteredList.filter((r) => r.remainingDuePaise > 0).length,
    paidCount: serviceFilteredList.filter((r) => r.remainingDuePaise <= 0).length,
  };

  if (filter === 'ALL_OUTSTANDING') list = list.filter((r) => r.remainingDuePaise > 0);
  else if (filter === 'PARTIAL') list = list.filter((r) => r.status === 'PARTIAL');
  else if (filter === 'UNPAID') list = list.filter((r) => r.status === 'UNPAID' || r.status === 'OVERDUE');
  else if (filter === 'OVERDUE') list = list.filter((r) => r.status === 'OVERDUE');
  else if (filter === 'PAID') list = list.filter((r) => r.remainingDuePaise <= 0);
  else if (filter === 'CREDIT') list = list.filter((r) => r.creditBalancePaise > 0);

  const cableRows = list.filter((r) => r.cableEnabled);
  const internetRows = list.filter((r) => r.internetEnabled);

  const calcServiceOutstanding = (rows: typeof list, svc: 'CABLE' | 'INTERNET') =>
    rows.reduce((s, r) => {
      if (svc === 'CABLE') {
        if (!r.internetEnabled) return s + r.remainingDuePaise;
        const tot = r.cableChargePaise + r.internetChargePaise;
        return s + (tot > 0 ? Math.round((r.remainingDuePaise * r.cableChargePaise) / tot) : Math.round(r.remainingDuePaise / 2));
      } else {
        if (!r.cableEnabled) return s + r.remainingDuePaise;
        const tot = r.cableChargePaise + r.internetChargePaise;
        const cShare = tot > 0 ? Math.round((r.remainingDuePaise * r.cableChargePaise) / tot) : Math.round(r.remainingDuePaise / 2);
        return s + (r.remainingDuePaise - cShare);
      }
    }, 0);

  const serviceBreakdown = {
    allCount: list.length,
    cableCount: cableRows.length,
    internetCount: internetRows.length,
    cableOutstandingPaise: calcServiceOutstanding(cableRows, 'CABLE'),
    internetOutstandingPaise: calcServiceOutstanding(internetRows, 'INTERNET'),
  };

  if (service === 'CABLE') list = cableRows;
  else if (service === 'INTERNET') list = internetRows;

  if (sortBy === 'highest_due') {
    list.sort((a, b) => (b.remainingDuePaise - a.remainingDuePaise) || a.customerCode.localeCompare(b.customerCode));
  } else {
    list.sort((a, b) => a.customerCode.localeCompare(b.customerCode));
  }

  return res.json({
    service,
    accountingMonth: month,
    monthLabel: formatMonthLabel(month),
    records: list,
    summaryCounts,
    serviceBreakdown,
    totalOutstandingPaise: list.reduce((s, r) => s + r.remainingDuePaise, 0),
  });
});

router.get('/statement/:customerId', requireAuth, async (req, res) => {
  const prisma = getPrisma();
  const customerId = Number(req.params.customerId);
  const month = String(req.query.month || getISTParts().yearMonth);

  const customer = await prisma.customer.findUnique({ where: { id: customerId } });
  if (!customer || customer.isDeleted) return res.status(404).json({ error: 'Customer not found' });

  const settings = await prisma.businessSettings.findUnique({ where: { id: 1 } });

  let invoice = await prisma.invoice.findUnique({
    where: { customerId_accountingMonth_serviceScope: { customerId, accountingMonth: month, serviceScope: 'COMBINED' } },
    include: { lines: true, allocations: true },
  });

  if (!invoice && month === getISTParts().yearMonth) {
    invoice = await prisma.$transaction((tx) => ensureMonthlyInvoiceForCustomer(tx, customerId, month));
  }

  const [payments, adjustments, credits, allInvoices] = await Promise.all([
    prisma.payment.findMany({
      where: { customerId, accountingMonth: month },
      include: { collectedBy: { select: { fullName: true } } },
      orderBy: { paymentDate: 'asc' },
    }),
    prisma.accountAdjustment.findMany({
      where: { customerId, accountingMonth: month },
      include: { createdBy: { select: { fullName: true } } },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.customerCredit.aggregate({
      where: { customerId, remainingPaise: { gt: 0 } },
      _sum: { remainingPaise: true },
    }),
    prisma.invoice.findMany({
      where: {
        customerId,
        accountingMonth:
          month >= ACTIVE_PENDING_BASELINE_MONTH
            ? { gte: ACTIVE_PENDING_BASELINE_MONTH, lte: month }
            : { lte: month },
        status: { notIn: ['DEACTIVATED', 'CANCELLED'] },
        isDeactivatedInHistory: false,
      },
      orderBy: { accountingMonth: 'asc' },
    }),
  ]);

  const unpaidInvoices = allInvoices.filter((i) => i.remainingDuePaise > 0);
  const priorUnpaidPaise = unpaidInvoices
    .filter((i) => i.accountingMonth < month)
    .reduce((s, i) => s + i.remainingDuePaise, 0);
  const cumulativeOutstandingPaise = unpaidInvoices.reduce((s, i) => s + i.remainingDuePaise, 0);

  return res.json({
    business: settings,
    customer,
    accountingMonth: month,
    monthLabel: formatMonthLabel(month),
    invoice,
    priorUnpaidPaise,
    cumulativeOutstandingPaise,
    pendingMonthsCount: unpaidInvoices.length,
    oldestUnpaidMonth: unpaidInvoices[0]?.accountingMonth ?? null,
    payments,
    adjustments,
    creditBalancePaise: credits._sum.remainingPaise || 0,
  });
});

router.get('/invoice-pdf/:customerId', requireAuth, async (req, res) => {
  const customerId = Number(req.params.customerId);
  if (!Number.isInteger(customerId) || customerId <= 0) {
    return res.status(400).json({ error: 'Invalid customer ID' });
  }
  const monthRaw = String(req.query.month || getISTParts().yearMonth);
  const month = /^\d{4}-\d{2}$/.test(monthRaw) ? monthRaw : getISTParts().yearMonth;

  try {
    const pdf = await generateMonthlyInvoicePdf(customerId, month);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${pdf.filename}"`);
    return res.send(pdf.buffer);
  } catch (err) {
    return res.status(404).json({ error: err instanceof Error ? err.message : 'Unable to generate PDF invoice' });
  }
});

router.post('/generate-bills', requireAuth, requireRole('OWNER'), async (req, res) => {
  const month = String(req.body?.accountingMonth || getISTParts().yearMonth);
  const result = await generateMonthlyInvoicesForAllActive(month);
  return res.json({ accountingMonth: month, ...result });
});

router.post('/adjustment', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const schema = z.object({
    customerId: z.number().int().positive(),
    accountingMonth: z.string().regex(/^\d{4}-\d{2}$/),
    adjustmentType: z.enum(['CHARGE', 'DISCOUNT', 'CREDIT', 'CORRECTION']),
    amountRupees: z.number().refine((n) => n !== 0, 'Amount cannot be zero'),
    reason: z.string().trim().min(3, 'Adjustment reason is required'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid adjustment input' });
  }

  try {
    const d = parsed.data;
    const result = await applyAccountAdjustmentTx({
      customerId: d.customerId,
      accountingMonth: d.accountingMonth,
      adjustmentType: d.adjustmentType,
      amountPaise: rupeesToPaise(d.amountRupees),
      reason: d.reason,
      createdById: req.authUser!.id,
      createdByRole: 'OWNER',
      ipAddress: req.ip,
    });
    return res.status(201).json(result);
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Adjustment failed' });
  }
});

router.get('/reconciliation', requireAuth, requireRole('OWNER'), async (_req, res) => {
  const report = await generateBillingReconciliationReport();
  return res.json({ report });
});

router.post('/reconciliation/run', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const result = await runSafeCumulativeReconciliation(req.authUser!.id);
  return res.json(result);
});

export default router;
