import { Router } from 'express';
import { z } from 'zod';
import { getPrisma } from '../db.ts';
import { requireAuth, requireRole, type AuthedRequest } from '../auth.ts';
import { formatDateDDMMYYYY, formatMonthLabel, getISTParts, rupeesToPaise } from '../../shared/date.ts';
import {
  applyAccountAdjustmentTx,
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

  const [customers, invoices, allInvoicesUpToMonth, credits] = await Promise.all([
    prisma.customer.findMany({
      where: { isDeleted: false },
      orderBy: { customerCode: 'asc' },
    }),
    prisma.invoice.findMany({ where: { accountingMonth: month } }),
    prisma.invoice.findMany({
      where: { accountingMonth: { lte: month }, customer: { isDeleted: false } },
      orderBy: { accountingMonth: 'asc' },
    }),
    prisma.customerCredit.groupBy({
      by: ['customerId'],
      where: { remainingPaise: { gt: 0 } },
      _sum: { remainingPaise: true },
    }),
  ]);

  const invMap = new Map(invoices.map((i) => [i.customerId, i]));
  const allInvMap = new Map<number, typeof allInvoicesUpToMonth>();
  for (const i of allInvoicesUpToMonth) {
    const arr = allInvMap.get(i.customerId) || [];
    arr.push(i);
    allInvMap.set(i.customerId, arr);
  }
  const creditMap = new Map(credits.map((c) => [c.customerId, c._sum.remainingPaise || 0]));

  let rows = customers.map((c) => {
    const inv = invMap.get(c.id);
    const custAll = allInvMap.get(c.id) || [];
    const priorUnpaidPaise = custAll
      .filter((i) => i.accountingMonth < month && i.remainingDuePaise > 0)
      .reduce((s, i) => s + i.remainingDuePaise, 0);
    const cumulativeDuePaise = custAll
      .filter((i) => i.remainingDuePaise > 0)
      .reduce((s, i) => s + i.remainingDuePaise, 0);
    const creditBalancePaise = creditMap.get(c.id) || 0;
    const cable = inv ? inv.cableChargePaise : (c.status === 'ACTIVE' && c.cableEnabled ? c.cableChargePaise : 0);
    const internet = inv ? inv.internetChargePaise : (c.status === 'ACTIVE' && c.internetEnabled ? c.internetChargePaise : 0);
    const opening = priorUnpaidPaise + (inv ? inv.openingBalancePaise : custAll.length === 0 ? c.openingBalancePaise : 0);
    const adj = inv ? inv.adjustmentPaise : 0;
    const currentBill = inv ? inv.currentBillPaise : cable + internet;
    const totalPayable = opening + currentBill;
    const totalPaid = inv ? inv.paidAmountPaise + inv.creditAppliedPaise : 0;
    const remainingDue = inv || custAll.length > 0 ? cumulativeDuePaise : totalPayable;
    const status = inv
      ? computeInvoiceStatus(remainingDue, totalPaid, inv.creditAppliedPaise, inv.dueDate, creditBalancePaise > 0)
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
      invoiceId: inv?.id ?? null,
      invoiceNumber: inv?.invoiceNumber ?? null,
      openingBalancePaise: opening,
      priorUnpaidPaise,
      cableChargePaise: cable,
      internetChargePaise: internet,
      adjustmentPaise: adj,
      currentBillPaise: currentBill,
      totalPayablePaise: totalPayable,
      totalPaidPaise: totalPaid,
      currentMonthDuePaise: inv?.remainingDuePaise ?? currentBill,
      remainingDuePaise: remainingDue,
      pendingMonthsCount: custAll.filter((i) => i.remainingDuePaise > 0).length,
      creditBalancePaise,
      status,
      isFinalized: inv?.isFinalized ?? false,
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
    cable: rows.filter((r) => r.cableEnabled).length,
    internet: rows.filter((r) => r.internetEnabled).length,
  };

  if (service === 'CABLE') {
    rows = rows.filter((r) => r.cableEnabled);
  } else if (service === 'INTERNET') {
    rows = rows.filter((r) => r.internetEnabled);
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

router.get('/outstanding', requireAuth, async (req, res) => {
  const prisma = getPrisma();
  const month = String(req.query.month || getISTParts().yearMonth);
  const filter = String(req.query.filter || 'ALL_OUTSTANDING'); // ALL_OUTSTANDING | PARTIAL | UNPAID | OVERDUE | PAID | CREDIT
  const area = String(req.query.area || 'ALL');
  const search = String(req.query.search || '').trim().toLowerCase();
  const sortBy = String(req.query.sortBy || 'highest_due');
  const serviceRaw = String(req.query.service || 'ALL').toUpperCase();
  const service = serviceRaw === 'CABLE' || serviceRaw === 'INTERNET' ? serviceRaw : 'ALL';

  const [allInvoicesUpToMonth, lastPayments, credits] = await Promise.all([
    prisma.invoice.findMany({
      where: { accountingMonth: { lte: month }, customer: { isDeleted: false } },
      include: { customer: true },
      orderBy: [{ customerId: 'asc' }, { accountingMonth: 'asc' }],
    }),
    prisma.payment.findMany({
      where: { status: { in: ['CONFIRMED', 'FLAGGED'] } },
      orderBy: { paymentDate: 'desc' },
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

  let list = Array.from(byCustomer.values()).map((custInvs) => {
    const currInv = custInvs.find((i) => i.accountingMonth === month);
    const unpaidInvs = custInvs.filter((i) => i.remainingDuePaise > 0);
    const refInv = currInv || unpaidInvs[unpaidInvs.length - 1] || custInvs[custInvs.length - 1];
    const cust = refInv.customer;
    const creditPaise = creditMap.get(cust.id) || 0;

    const priorUnpaidPaise = unpaidInvs
      .filter((i) => i.accountingMonth < month)
      .reduce((s, i) => s + i.remainingDuePaise, 0);
    const currentMonthBillPaise = currInv?.currentBillPaise ?? 0;
    const cumulativeRemainingPaise = unpaidInvs.reduce((s, i) => s + i.remainingDuePaise, 0);
    const totalPayablePaise = priorUnpaidPaise + currentMonthBillPaise + (currInv?.openingBalancePaise ?? 0);
    const totalPaidPaise = currInv ? currInv.paidAmountPaise + currInv.creditAppliedPaise : 0;

    const now = new Date();
    const hasPastDueUnpaid = unpaidInvs.some((i) => now > i.dueDate);
    const hasPartialUnpaid = unpaidInvs.some((i) => i.paidAmountPaise > 0 || i.creditAppliedPaise > 0);
    const computedStatus =
      creditPaise > 0 && cumulativeRemainingPaise === 0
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
    return {
      customerId: cust.id,
      customerCode: cust.customerCode,
      customerName: cust.name,
      mobile: cust.mobile,
      area: cust.area,
      address: cust.address,
      cableEnabled: cust.cableEnabled,
      internetEnabled: cust.internetEnabled,
      cableChargePaise: refInv.cableChargePaise,
      internetChargePaise: refInv.internetChargePaise,
      setTopBoxNo: cust.setTopBoxNo,
      internetPlanName: cust.internetPlanName,
      internetUsername: cust.internetUsername,
      monthlyAmountPaise: currentMonthBillPaise,
      previousDuePaise: priorUnpaidPaise + (currInv?.openingBalancePaise ?? 0),
      totalPayablePaise,
      totalPaidPaise,
      remainingDuePaise: cumulativeRemainingPaise,
      pendingMonths: unpaidInvs.length,
      oldestUnpaidMonth: unpaidInvs[0]?.accountingMonth ?? null,
      creditBalancePaise: creditPaise,
      lastPaymentDate: lp ? formatDateDDMMYYYY(lp.paymentDate) : '—',
      lastPaymentAmountPaise: lp ? lp.amountPaise : null,
      lastPaymentMethod: lp ? lp.method : null,
      nextPaymentDueDate: nextDue ? formatDateDDMMYYYY(nextDue) : null,
      nextPaymentDueIso: nextDue ? getISTParts(nextDue).isoDate : null,
      dueDate: formatDateDDMMYYYY((unpaidInvs[0] || refInv).dueDate),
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

  if (filter === 'ALL_OUTSTANDING') list = list.filter((r) => r.remainingDuePaise > 0);
  else if (filter === 'PARTIAL') list = list.filter((r) => r.status === 'PARTIAL');
  else if (filter === 'UNPAID') list = list.filter((r) => r.status === 'UNPAID' || r.status === 'OVERDUE');
  else if (filter === 'OVERDUE') list = list.filter((r) => r.status === 'OVERDUE');
  else if (filter === 'PAID') list = list.filter((r) => r.status === 'PAID');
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
    list.sort((a, b) => b.remainingDuePaise - a.remainingDuePaise);
  } else {
    list.sort((a, b) => a.customerCode.localeCompare(b.customerCode));
  }

  return res.json({
    service,
    accountingMonth: month,
    monthLabel: formatMonthLabel(month),
    records: list,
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
      where: { customerId, accountingMonth: { lte: month } },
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
