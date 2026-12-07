import { Router } from 'express';
import { getPrisma } from '../db.ts';
import { requireAuth, requireRole, type AuthedRequest } from '../auth.ts';
import {
  formatDateDDMMYYYY,
  formatMonthLabel,
  getISTParts,
  istDateRangeToUTC,
  istMonthRangeToUTC,
  shiftYearMonth,
} from '../../shared/date.ts';

const router = Router();

router.get('/owner', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  try {
    const prisma = getPrisma();
    const ist = getISTParts();
    const currMonth = ist.yearMonth;
    const prevMonth = shiftYearMonth(currMonth, -1);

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

    const [
      customers,
      currInvoices,
      periodPayments,
      todayPayments,
      monthPayments,
      pendingApprovalsCount,
      recentRegistrations,
      workers,
      allClosings,
    ] = await Promise.all([
      prisma.customer.findMany({ where: { isDeleted: false } }),
      prisma.invoice.findMany({
        where: { accountingMonth: currMonth },
        include: { customer: { select: { id: true, customerCode: true, name: true, mobile: true, area: true } } },
      }),
      prisma.payment.findMany({
        where: {
          paymentDate: { gte: periodStart, lte: periodEnd },
          status: { in: ['CONFIRMED', 'FLAGGED'] },
        },
        include: {
          customer: { select: { id: true, customerCode: true, name: true } },
          collectedBy: { select: { id: true, fullName: true } },
        },
        orderBy: { paymentDate: 'desc' },
      }),
      prisma.payment.findMany({
        where: {
          paymentDate: {
            gte: istDateRangeToUTC(ist.isoDate).start,
            lte: istDateRangeToUTC(ist.isoDate).end,
          },
          status: { in: ['CONFIRMED', 'FLAGGED'] },
        },
      }),
      prisma.payment.findMany({
        where: { accountingMonth: currMonth, status: { in: ['CONFIRMED', 'FLAGGED'] } },
      }),
      prisma.monthlyClosing.count({ where: { status: { in: ['DRAFT', 'READY_FOR_APPROVAL', 'APPROVED'] } } }),
      prisma.customer.findMany({
        where: { isDeleted: false },
        orderBy: { registrationDate: 'desc' },
        take: 6,
      }),
      prisma.user.findMany({
        where: { role: { name: 'WORKER' }, isActive: true },
        select: { id: true, fullName: true, username: true },
      }),
      prisma.monthlyClosing.findMany({ orderBy: { accountingMonth: 'asc' }, take: 6 }),
    ]);

    const totalCustomers = customers.length;
    const activeCustomers = customers.filter((c) => c.status === 'ACTIVE').length;
    const inactiveCustomers = totalCustomers - activeCustomers;
    const totalCableConnections = customers.filter((c) => c.status === 'ACTIVE' && c.cableEnabled).length;
    const totalInternetConnections = customers.filter((c) => c.status === 'ACTIVE' && c.internetEnabled).length;

    const monthlyBillingValuePaise = currInvoices.reduce((s, i) => s + i.currentBillPaise, 0);
    const totalOutstandingPaise = currInvoices.reduce((s, i) => s + i.remainingDuePaise, 0);
    const todaysCollectionsPaise = todayPayments.reduce((s, p) => s + p.amountPaise, 0);
    const thisMonthCollectionsPaise = monthPayments.reduce((s, p) => s + p.amountPaise, 0);

    const cashCollectedPaise = periodPayments.filter((p) => p.method === 'CASH').reduce((s, p) => s + p.amountPaise, 0);
    const upiCollectedPaise = periodPayments.filter((p) => p.method === 'UPI').reduce((s, p) => s + p.amountPaise, 0);

    // Chart 1: Daily collections (last 14 days or within period)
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
    for (const p of monthPayments) {
      const key = getISTParts(p.paymentDate).isoDate;
      const entry = dailyMap.get(key);
      if (entry) {
        if (p.method === 'CASH') entry.cash += Math.round(p.amountPaise / 100);
        else entry.upi += Math.round(p.amountPaise / 100);
        entry.total += Math.round(p.amountPaise / 100);
      }
    }

    // Chart 2 & 6: Monthly collections & outstanding (from closings + current month)
    const monthlyTrend: Array<{ month: string; billed: number; collected: number; outstanding: number }> = [];
    for (const cl of allClosings) {
      if (cl.accountingMonth !== currMonth) {
        monthlyTrend.push({
          month: cl.monthLabel.split(' ')[0].slice(0, 3) + ' ' + cl.accountingMonth.slice(2, 4),
          billed: Math.round(cl.totalMonthlyBillingPaise / 100),
          collected: Math.round(cl.totalCollectionsPaise / 100),
          outstanding: Math.round(cl.totalClosingOutstandingPaise / 100),
        });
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
    const cableRev = currInvoices.reduce((s, i) => s + i.cableChargePaise, 0);
    const internetRev = currInvoices.reduce((s, i) => s + i.internetChargePaise, 0);
    const cableVsInternet = [
      { name: 'Cable TV', value: Math.round(cableRev / 100) },
      { name: 'Internet', value: Math.round(internetRev / 100) },
    ];

    // Chart 5: Customer payment status
    const statusCounts: Record<string, number> = { PAID: 0, PARTIAL: 0, UNPAID: 0, OVERDUE: 0, CREDIT: 0 };
    for (const inv of currInvoices) {
      statusCounts[inv.status] = (statusCounts[inv.status] || 0) + 1;
    }
    const paymentStatusChart = Object.entries(statusCounts)
      .filter(([, count]) => count > 0)
      .map(([status, count]) => ({ status, count }));

    // Today's worker activity
    const workerActivity = workers.map((w) => {
      const wToday = todayPayments.filter((p) => p.collectedById === w.id);
      const wMonth = monthPayments.filter((p) => p.collectedById === w.id);
      return {
        id: w.id,
        fullName: w.fullName,
        todayCount: wToday.length,
        todayTotalPaise: wToday.reduce((s, p) => s + p.amountPaise, 0),
        todayCashPaise: wToday.filter((p) => p.method === 'CASH').reduce((s, p) => s + p.amountPaise, 0),
        todayUpiPaise: wToday.filter((p) => p.method === 'UPI').reduce((s, p) => s + p.amountPaise, 0),
        monthTotalPaise: wMonth.reduce((s, p) => s + p.amountPaise, 0),
      };
    });

    // Pending customers top 8
    const pendingCustomers = currInvoices
      .filter((i) => i.remainingDuePaise > 0)
      .sort((a, b) => b.remainingDuePaise - a.remainingDuePaise)
      .slice(0, 8)
      .map((i) => ({
        customerId: i.customer.id,
        customerCode: i.customer.customerCode,
        name: i.customer.name,
        mobile: i.customer.mobile,
        area: i.customer.area,
        totalPayablePaise: i.totalPayablePaise,
        paidAmountPaise: i.paidAmountPaise,
        remainingDuePaise: i.remainingDuePaise,
        status: i.status,
      }));

    // Upcoming renewals (next 15 days)
    const nowDate = new Date();
    const in15Days = new Date(Date.now() + 15 * 86400000);
    const upcomingRenewals = customers
      .filter((c) => c.status === 'ACTIVE' && c.renewalDate && c.renewalDate >= nowDate && c.renewalDate <= in15Days)
      .sort((a, b) => (a.renewalDate!.getTime() - b.renewalDate!.getTime()))
      .slice(0, 6)
      .map((c) => ({
        id: c.id,
        customerCode: c.customerCode,
        name: c.name,
        planName: c.internetPlanName || 'Broadband',
        renewalDate: formatDateDDMMYYYY(c.renewalDate),
        monthlyTotalPaise: (c.cableEnabled ? c.cableChargePaise : 0) + (c.internetEnabled ? c.internetChargePaise : 0),
      }));

    return res.json({
      accountingMonth: currMonth,
      accountingMonthLabel: formatMonthLabel(currMonth),
      todayFormatted: formatDateDDMMYYYY(new Date()),
      kpis: {
        totalCustomers,
        activeCustomers,
        inactiveCustomers,
        totalCableConnections,
        totalInternetConnections,
        monthlyBillingValuePaise,
        todaysCollectionsPaise,
        thisMonthCollectionsPaise,
        totalOutstandingPaise,
        cashCollectedPaise,
        upiCollectedPaise,
        pendingApprovalsCount,
      },
      charts: {
        dailyCollections: Array.from(dailyMap.values()),
        monthlyTrend,
        cashVsUpi,
        cableVsInternet,
        paymentStatusChart,
      },
      recentTransactions: periodPayments.slice(0, 10),
      workerActivity,
      pendingCustomers,
      recentRegistrations: recentRegistrations.map((c) => ({
        id: c.id,
        customerCode: c.customerCode,
        name: c.name,
        area: c.area,
        registrationDate: formatDateDDMMYYYY(c.registrationDate),
        monthlyTotalPaise: (c.cableEnabled ? c.cableChargePaise : 0) + (c.internetEnabled ? c.internetChargePaise : 0),
      })),
      upcomingRenewals,
    });
  } catch (err) {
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
    const workerId = req.authUser!.id;

    const [todayPayments, monthPayments, pendingInvoicesCount, session] = await Promise.all([
      prisma.payment.findMany({
        where: {
          collectedById: workerId,
          paymentDate: { gte: todayStart, lte: todayEnd },
          status: { in: ['CONFIRMED', 'FLAGGED'] },
        },
        include: { customer: { select: { id: true, customerCode: true, name: true, area: true } } },
        orderBy: { paymentDate: 'desc' },
      }),
      prisma.payment.findMany({
        where: {
          collectedById: workerId,
          accountingMonth: currMonth,
          status: { in: ['CONFIRMED', 'FLAGGED'] },
        },
      }),
      prisma.invoice.count({
        where: {
          accountingMonth: currMonth,
          remainingDuePaise: { gt: 0 },
          customer: { isDeleted: false, status: 'ACTIVE' },
        },
      }),
      prisma.collectionSession.findUnique({
        where: { workerId_sessionDate: { workerId, sessionDate: ist.isoDate } },
      }),
    ]);

    const todayTotalPaise = todayPayments.reduce((s, p) => s + p.amountPaise, 0);
    const todayCashPaise = todayPayments.filter((p) => p.method === 'CASH').reduce((s, p) => s + p.amountPaise, 0);
    const todayUpiPaise = todayPayments.filter((p) => p.method === 'UPI').reduce((s, p) => s + p.amountPaise, 0);
    const monthTotalPaise = monthPayments.reduce((s, p) => s + p.amountPaise, 0);

    return res.json({
      accountingMonth: currMonth,
      accountingMonthLabel: formatMonthLabel(currMonth),
      todayFormatted: formatDateDDMMYYYY(new Date()),
      kpis: {
        todayTotalPaise,
        todayCashPaise,
        todayUpiPaise,
        todayTransactionsCount: todayPayments.length,
        remainingAssignedCustomers: pendingInvoicesCount,
        monthTotalPaise,
      },
      sessionStatus: session?.status || 'OPEN',
      recentCollections: todayPayments.slice(0, 12),
    });
  } catch (err) {
    console.error('Worker dashboard error:', err);
    return res.status(500).json({ error: 'Failed to load worker dashboard' });
  }
});

export default router;
