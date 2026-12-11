import { getPrisma } from '../db.ts';
import {
  ACTIVE_PENDING_BASELINE_MONTH,
  formatDateDDMMYYYY,
  formatDateTimeIST,
  formatMonthLabel,
  getISTParts,
  istMonthRangeToUTC,
} from '../../shared/date.ts';
import { ensureMonthlyInvoiceForCustomer } from './ledgerService.ts';

export interface MonthlyBusinessReportData {
  accountingMonth: string;
  monthLabel: string;
  generatedAtIST: string;
  business: {
    name: string;
    address: string;
    contactNumber: string;
    whatsappBusinessNumber: string;
  };
  closingStatus: {
    periodStatus: string;
    closingStatus: string;
    snapshotRef: string | null;
    isLocked: boolean;
    approvedBy: string | null;
    approvedAtIST: string | null;
    finalizedAtIST: string | null;
    exceptionCount: number;
  };
  summary: {
    totalCustomers: number;
    activeCustomers: number;
    cableConnections: number;
    internetConnections: number;
    totalOpeningPaise: number;
    totalBillingPaise: number;
    totalAdjustmentsPaise: number;
    totalPayablePaise: number;
    totalCollectedPaise: number;
    cashCollectedPaise: number;
    upiCollectedPaise: number;
    creditAppliedPaise: number;
    outstandingPaise: number;
    transactionCount: number;
    paidCustomersCount: number;
    partialCustomersCount: number;
    unpaidCustomersCount: number;
    newConnectionsCount: number;
    disconnectionsCount: number;
    failedOrPendingCount: number;
  };
  customerLedger: Array<{
    customerId: number;
    customerCode: string;
    customerName: string;
    phone: string;
    area: string;
    customerStatus: string;
    openingBalancePaise: number;
    cableChargePaise: number;
    internetChargePaise: number;
    adjustmentsPaise: number;
    currentBillPaise: number;
    totalPayablePaise: number;
    totalPaidPaise: number;
    closingOutstandingPaise: number;
    paymentStatus: string;
  }>;
  paidCustomers: Array<{
    customerCode: string;
    customerName: string;
    area: string;
    totalPaidPaise: number;
  }>;
  unpaidCustomers: Array<{
    customerCode: string;
    customerName: string;
    phone: string;
    area: string;
    previousDuePaise: number;
    currentBillPaise: number;
    totalPaidPaise: number;
    closingOutstandingPaise: number;
    status: string;
  }>;
  dailySummary: Array<{
    date: string;
    label: string;
    transactionCount: number;
    cashPaise: number;
    upiPaise: number;
    totalPaise: number;
  }>;
  workerPerformance: Array<{
    workerId: number;
    workerName: string;
    transactionCount: number;
    cashPaise: number;
    upiPaise: number;
    totalPaise: number;
  }>;
  newConnections: Array<{
    customerCode: string;
    name: string;
    area: string;
    registrationDate: string;
    monthlyChargePaise: number;
  }>;
  disconnections: Array<{
    customerCode: string;
    name: string;
    area: string;
    status: string;
    closingOutstandingPaise: number;
  }>;
  failedAndPendingEntries: Array<{
    category: string;
    reference: string;
    customerName: string;
    amountPaise: number | null;
    status: string;
    detail: string;
    dateIST: string;
  }>;
}

export async function buildMonthlyReportData(accountingMonth: string): Promise<MonthlyBusinessReportData> {
  if (!/^\d{4}-\d{2}$/.test(accountingMonth)) {
    throw new Error('Invalid month format. Expected YYYY-MM.');
  }

  const prisma = getPrisma();
  const monthLabel = formatMonthLabel(accountingMonth);
  const { start: monthStart, end: monthEnd } = istMonthRangeToUTC(accountingMonth);

  const [
    settings,
    period,
    closing,
    customers,
    invoices,
    allInvoicesUpToMonth,
    allMonthPayments,
    pendingCorrections,
    pendingReversals,
    unverifiedSessions,
    failedWhatsApp,
  ] = await Promise.all([
    prisma.businessSettings.findUnique({ where: { id: 1 } }),
    prisma.billingPeriod.findUnique({ where: { billingPeriod: accountingMonth } }),
    prisma.monthlyClosing.findUnique({
      where: { accountingMonth },
      include: {
        approvedBy: { select: { fullName: true } },
        customerSnapshots: { orderBy: { customerCode: 'asc' } },
        transactionSnapshots: { orderBy: { paymentDate: 'asc' } },
      },
    }),
    prisma.customer.findMany({
      where: { isDeleted: false },
      orderBy: { customerCode: 'asc' },
    }),
    prisma.invoice.findMany({
      where: { accountingMonth },
      orderBy: { customerId: 'asc' },
    }),
    prisma.invoice.findMany({
      where: { accountingMonth: { lte: accountingMonth }, customer: { isDeleted: false } },
      orderBy: [{ customerId: 'asc' }, { accountingMonth: 'asc' }],
    }),
    prisma.payment.findMany({
      where: { accountingMonth },
      include: {
        customer: { select: { id: true, customerCode: true, name: true } },
        collectedBy: { select: { id: true, fullName: true } },
      },
      orderBy: { paymentDate: 'asc' },
    }),
    prisma.correctionRequest.findMany({
      where: { status: 'PENDING', payment: { accountingMonth } },
      include: {
        payment: { include: { customer: { select: { name: true, customerCode: true } } } },
        requestedBy: { select: { fullName: true } },
      },
    }),
    prisma.paymentReversal.findMany({
      where: { status: 'PENDING', originalPayment: { accountingMonth } },
      include: {
        originalPayment: { include: { customer: { select: { name: true, customerCode: true } } } },
        initiatedBy: { select: { fullName: true } },
      },
    }),
    prisma.collectionSession.findMany({
      where: {
        sessionDate: { startsWith: accountingMonth },
        status: { not: 'VERIFIED' },
        transactionCount: { gt: 0 },
      },
      include: { worker: { select: { fullName: true } } },
    }),
    prisma.whatsAppMessage.findMany({
      where: {
        createdAt: { gte: monthStart, lte: monthEnd },
        status: 'FAILED',
      },
      include: { customer: { select: { name: true, customerCode: true } } },
      take: 30,
    }),
  ]);

  const useImmutableSnapshot = closing?.status === 'FINALIZED' && closing.customerSnapshots.length > 0;
  const invMap = new Map(invoices.map((i) => [i.customerId, i]));
  const allInvByCust = new Map<number, typeof allInvoicesUpToMonth>();
  for (const inv of allInvoicesUpToMonth) {
    const list = allInvByCust.get(inv.customerId) || [];
    list.push(inv);
    allInvByCust.set(inv.customerId, list);
  }

  // Build customer ledger rows
  const customerLedger = useImmutableSnapshot
    ? closing!.customerSnapshots.map((s) => {
        const payStatus =
          s.closingOutstandingPaise <= 0
            ? 'PAID'
            : s.totalPaidPaise > 0
            ? 'PARTIAL'
            : 'UNPAID';
        return {
          customerId: s.customerId,
          customerCode: s.customerCode,
          customerName: s.customerName,
          phone: s.phone,
          area: s.area,
          customerStatus: s.customerStatus,
          openingBalancePaise: s.openingBalancePaise,
          cableChargePaise: s.cableChargePaise,
          internetChargePaise: s.internetChargePaise,
          adjustmentsPaise: s.adjustmentsPaise,
          currentBillPaise: s.currentMonthlyBillPaise,
          totalPayablePaise: s.totalPayablePaise,
          totalPaidPaise: s.totalPaidPaise,
          closingOutstandingPaise: s.closingOutstandingPaise,
          paymentStatus: payStatus,
        };
      })
    : customers.map((c) => {
        const inv = invMap.get(c.id);
        const custAll = (allInvByCust.get(c.id) || []).filter(
          (i) =>
            i.status !== 'DEACTIVATED' &&
            i.status !== 'CANCELLED' &&
            !i.isDeactivatedInHistory &&
            (accountingMonth >= ACTIVE_PENDING_BASELINE_MONTH
              ? i.accountingMonth >= ACTIVE_PENDING_BASELINE_MONTH
              : true)
        );
        const priorUnpaid = custAll
          .filter((i) => i.accountingMonth < accountingMonth && i.remainingDuePaise > 0)
          .reduce((s, i) => s + i.remainingDuePaise, 0);
        const cumulativeDue = custAll
          .filter((i) => i.remainingDuePaise > 0)
          .reduce((s, i) => s + i.remainingDuePaise, 0);

        const cable = inv ? inv.cableChargePaise : c.status === 'ACTIVE' && c.cableEnabled ? c.cableChargePaise : 0;
        const internet = inv ? inv.internetChargePaise : c.status === 'ACTIVE' && c.internetEnabled ? c.internetChargePaise : 0;
        const opening = priorUnpaid + (inv ? inv.openingBalancePaise : custAll.length === 0 ? c.openingBalancePaise : 0);
        const adj = inv ? inv.adjustmentPaise : 0;
        const currentBill = inv ? inv.currentBillPaise : cable + internet;
        const totalPayable = opening + currentBill;
        const totalPaid = inv ? inv.paidAmountPaise + inv.creditAppliedPaise : 0;
        const remaining = inv || custAll.length > 0 ? cumulativeDue : totalPayable;
        const paymentStatus = remaining <= 0 ? 'PAID' : totalPaid > 0 ? 'PARTIAL' : 'UNPAID';
        return {
          customerId: c.id,
          customerCode: c.customerCode,
          customerName: c.name,
          phone: c.mobile,
          area: c.area,
          customerStatus: c.status,
          openingBalancePaise: opening,
          cableChargePaise: cable,
          internetChargePaise: internet,
          adjustmentsPaise: adj,
          currentBillPaise: currentBill,
          totalPayablePaise: totalPayable,
          totalPaidPaise: totalPaid,
          closingOutstandingPaise: remaining,
          paymentStatus,
        };
      });

  // Confirmed / valid transactions (from snapshot if finalized, else live)
  const validTransactions = useImmutableSnapshot
    ? closing!.transactionSnapshots.map((t) => ({
        date: t.paymentDate,
        receiptNumber: t.receiptNumber,
        customerName: t.customerName,
        workerId: t.workerId,
        workerName: t.workerName,
        amountPaise: t.amountPaise,
        method: t.method,
        status: t.status,
      }))
    : allMonthPayments
        .filter((p) => p.status === 'CONFIRMED' || p.status === 'FLAGGED')
        .map((p) => ({
          date: p.paymentDate,
          receiptNumber: p.receiptNumber,
          customerName: p.customer.name,
          workerId: p.collectedById,
          workerName: p.collectedBy.fullName,
          amountPaise: p.amountPaise,
          method: p.method,
          status: p.status,
        }));

  // Daily collection summary
  const dailyMap = new Map<
    string,
    { date: string; label: string; transactionCount: number; cashPaise: number; upiPaise: number; totalPaise: number }
  >();
  // Worker performance
  const workerMap = new Map<
    number,
    { workerId: number; workerName: string; transactionCount: number; cashPaise: number; upiPaise: number; totalPaise: number }
  >();

  let totalCollectedPaise = 0;
  let cashCollectedPaise = 0;
  let upiCollectedPaise = 0;

  for (const tx of validTransactions) {
    totalCollectedPaise += tx.amountPaise;
    if (tx.method === 'CASH') cashCollectedPaise += tx.amountPaise;
    else upiCollectedPaise += tx.amountPaise;

    const istParts = getISTParts(tx.date);
    const dEntry = dailyMap.get(istParts.isoDate) || {
      date: istParts.isoDate,
      label: formatDateDDMMYYYY(tx.date),
      transactionCount: 0,
      cashPaise: 0,
      upiPaise: 0,
      totalPaise: 0,
    };
    dEntry.transactionCount += 1;
    if (tx.method === 'CASH') dEntry.cashPaise += tx.amountPaise;
    else dEntry.upiPaise += tx.amountPaise;
    dEntry.totalPaise += tx.amountPaise;
    dailyMap.set(istParts.isoDate, dEntry);

    const wEntry = workerMap.get(tx.workerId) || {
      workerId: tx.workerId,
      workerName: tx.workerName,
      transactionCount: 0,
      cashPaise: 0,
      upiPaise: 0,
      totalPaise: 0,
    };
    wEntry.transactionCount += 1;
    if (tx.method === 'CASH') wEntry.cashPaise += tx.amountPaise;
    else wEntry.upiPaise += tx.amountPaise;
    wEntry.totalPaise += tx.amountPaise;
    workerMap.set(tx.workerId, wEntry);
  }

  const paidCustomers = customerLedger
    .filter((r) => r.closingOutstandingPaise <= 0 && (r.totalPayablePaise > 0 || r.totalPaidPaise > 0))
    .map((r) => ({
      customerCode: r.customerCode,
      customerName: r.customerName,
      area: r.area,
      totalPaidPaise: r.totalPaidPaise,
    }));

  const unpaidCustomers = customerLedger
    .filter((r) => r.closingOutstandingPaise > 0)
    .sort((a, b) => b.closingOutstandingPaise - a.closingOutstandingPaise)
    .map((r) => ({
      customerCode: r.customerCode,
      customerName: r.customerName,
      phone: r.phone,
      area: r.area,
      previousDuePaise: Math.min(r.openingBalancePaise, r.closingOutstandingPaise),
      currentBillPaise: r.currentBillPaise,
      totalPaidPaise: r.totalPaidPaise,
      closingOutstandingPaise: r.closingOutstandingPaise,
      status: r.paymentStatus,
    }));

  const newConnections = customers
    .filter((c) => c.registrationDate >= monthStart && c.registrationDate <= monthEnd)
    .map((c) => ({
      customerCode: c.customerCode,
      name: c.name,
      area: c.area,
      registrationDate: formatDateDDMMYYYY(c.registrationDate),
      monthlyChargePaise: (c.cableEnabled ? c.cableChargePaise : 0) + (c.internetEnabled ? c.internetChargePaise : 0),
    }));

  const ledgerByCust = new Map(customerLedger.map((r) => [r.customerId, r]));
  const disconnections = customers
    .filter(
      (c) =>
        (c.status === 'DISCONNECTED' || c.status === 'INACTIVE' || c.status === 'SUSPENDED') &&
        ((c.updatedAt >= monthStart && c.updatedAt <= monthEnd) || (ledgerByCust.get(c.id)?.closingOutstandingPaise ?? 0) > 0)
    )
    .map((c) => ({
      customerCode: c.customerCode,
      name: c.name,
      area: c.area,
      status: c.status,
      closingOutstandingPaise: ledgerByCust.get(c.id)?.closingOutstandingPaise ?? c.openingBalancePaise,
    }));

  const failedAndPendingEntries: MonthlyBusinessReportData['failedAndPendingEntries'] = [];
  for (const p of allMonthPayments) {
    if (['FLAGGED', 'VOIDED', 'CORRECTED', 'PENDING_APPROVAL', 'CANCELLED', 'REJECTED', 'REVERSED'].includes(p.status)) {
      failedAndPendingEntries.push({
        category: 'PAYMENT_EXCEPTION',
        reference: p.receiptNumber,
        customerName: `${p.customer.name} (${p.customer.customerCode})`,
        amountPaise: p.amountPaise,
        status: p.status,
        detail: p.reversalReason || p.cancelReason || p.flagReason || p.remarks || `Payment marked ${p.status}`,
        dateIST: formatDateTimeIST(p.paymentDate),
      });
    }
  }
  for (const cr of pendingCorrections) {
    failedAndPendingEntries.push({
      category: 'PENDING_CORRECTION',
      reference: cr.payment.receiptNumber,
      customerName: `${cr.payment.customer.name} (${cr.payment.customer.customerCode})`,
      amountPaise: cr.requestedAmountPaise ?? cr.payment.amountPaise,
      status: 'PENDING',
      detail: `Requested by ${cr.requestedBy.fullName}: ${cr.reason}`,
      dateIST: formatDateTimeIST(cr.createdAt),
    });
  }
  for (const rv of pendingReversals) {
    failedAndPendingEntries.push({
      category: 'PENDING_REVERSAL',
      reference: rv.reversalTransactionId,
      customerName: `${rv.originalPayment.customer.name} (${rv.originalPayment.customer.customerCode})`,
      amountPaise: rv.amountPaise,
      status: 'REVERSAL_REQUESTED',
      detail: `Reversal requested by ${rv.initiatedBy.fullName} on ${rv.originalPayment.receiptNumber}: ${rv.reason}`,
      dateIST: formatDateTimeIST(rv.createdAt),
    });
  }
  for (const sess of unverifiedSessions) {
    failedAndPendingEntries.push({
      category: 'UNVERIFIED_SESSION',
      reference: sess.sessionDate,
      customerName: sess.worker.fullName,
      amountPaise: sess.cashTotalPaise + sess.upiTotalPaise,
      status: sess.status,
      detail: `${sess.transactionCount} transactions awaiting owner verification`,
      dateIST: formatDateDDMMYYYY(sess.sessionDate),
    });
  }
  for (const wm of failedWhatsApp) {
    failedAndPendingEntries.push({
      category: 'FAILED_WHATSAPP',
      reference: wm.templateName || 'MESSAGE',
      customerName: wm.customer ? `${wm.customer.name} (${wm.customer.customerCode})` : wm.phone,
      amountPaise: null,
      status: 'FAILED',
      detail: wm.errorMessage || 'WhatsApp delivery failed',
      dateIST: formatDateTimeIST(wm.createdAt),
    });
  }

  const totalOpeningPaise = customerLedger.reduce((s, r) => s + r.openingBalancePaise, 0);
  const totalBillingPaise = customerLedger.reduce((s, r) => s + r.currentBillPaise, 0);
  const totalAdjustmentsPaise = customerLedger.reduce((s, r) => s + r.adjustmentsPaise, 0);
  const totalPayablePaise = customerLedger.reduce((s, r) => s + r.totalPayablePaise, 0);
  const outstandingPaise = customerLedger.reduce((s, r) => s + r.closingOutstandingPaise, 0);
  const creditAppliedPaise = invoices.reduce((s, i) => s + i.creditAppliedPaise, 0);

  return {
    accountingMonth,
    monthLabel,
    generatedAtIST: formatDateTimeIST(new Date()),
    business: {
      name: settings?.businessName || 'CableNet Manager',
      address: settings?.businessAddress || '',
      contactNumber: settings?.contactNumber || '',
      whatsappBusinessNumber: settings?.whatsappBusinessNumber || '',
    },
    closingStatus: {
      periodStatus: period?.status || 'OPEN',
      closingStatus: closing?.status || 'DRAFT',
      snapshotRef: closing?.snapshotRef || null,
      isLocked: closing?.status === 'FINALIZED' || closing?.status === 'APPROVED',
      approvedBy: closing?.approvedBy?.fullName || null,
      approvedAtIST: closing?.approvedAt ? formatDateTimeIST(closing.approvedAt) : null,
      finalizedAtIST: closing?.finalizedAt ? formatDateTimeIST(closing.finalizedAt) : null,
      exceptionCount: closing?.exceptionCount ?? failedAndPendingEntries.length,
    },
    summary: {
      totalCustomers: customerLedger.length,
      activeCustomers: customerLedger.filter((r) => r.customerStatus === 'ACTIVE').length,
      cableConnections: customers.filter((c) => c.status === 'ACTIVE' && c.cableEnabled).length,
      internetConnections: customers.filter((c) => c.status === 'ACTIVE' && c.internetEnabled).length,
      totalOpeningPaise,
      totalBillingPaise,
      totalAdjustmentsPaise,
      totalPayablePaise,
      totalCollectedPaise,
      cashCollectedPaise,
      upiCollectedPaise,
      creditAppliedPaise,
      outstandingPaise,
      transactionCount: validTransactions.length,
      paidCustomersCount: paidCustomers.length,
      partialCustomersCount: customerLedger.filter((r) => r.paymentStatus === 'PARTIAL').length,
      unpaidCustomersCount: customerLedger.filter((r) => r.paymentStatus === 'UNPAID').length,
      newConnectionsCount: newConnections.length,
      disconnectionsCount: disconnections.length,
      failedOrPendingCount: failedAndPendingEntries.length,
    },
    customerLedger,
    paidCustomers,
    unpaidCustomers,
    dailySummary: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
    workerPerformance: Array.from(workerMap.values()).sort((a, b) => b.totalPaise - a.totalPaise),
    newConnections,
    disconnections,
    failedAndPendingEntries,
  };
}

// ============================================================================
// Pure-TS Multi-Page PDF 1.4 Monthly Business Report Generator
// ============================================================================
function sanitizePdfText(input: string | null | undefined): string {
  if (!input) return '';
  return String(input)
    .replace(/₹/g, 'Rs. ')
    .replace(/[–—]/g, '-')
    .replace(/·/g, '|')
    .replace(/•/g, '-')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapePdfString(text: string): string {
  return sanitizePdfText(text)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function formatRs(paise: number): string {
  const neg = paise < 0;
  const absRupees = Math.abs(paise) / 100;
  const formatted = absRupees.toLocaleString('en-IN', {
    minimumFractionDigits: absRupees % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return `${neg ? '-' : ''}Rs. ${formatted}`;
}

class MultiPagePdfBuilder {
  private pages: string[][] = [];
  private currentOps: string[] = [];
  readonly pageWidth = 595;
  readonly pageHeight = 842;

  constructor() {
    this.newPage();
  }

  newPage() {
    this.currentOps = [];
    this.pages.push(this.currentOps);
  }

  rectFill(x: number, topY: number, w: number, h: number, r: number, g: number, b: number) {
    const y = this.pageHeight - topY - h;
    this.currentOps.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  }

  rectStroke(x: number, topY: number, w: number, h: number, r: number, g: number, b: number, lineWidth = 0.6) {
    const y = this.pageHeight - topY - h;
    this.currentOps.push(`${lineWidth.toFixed(2)} w ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} RG ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S`);
  }

  line(x1: number, topY1: number, x2: number, topY2: number, r: number, g: number, b: number, lineWidth = 0.6) {
    const y1 = this.pageHeight - topY1;
    const y2 = this.pageHeight - topY2;
    this.currentOps.push(`${lineWidth.toFixed(2)} w ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} RG ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`);
  }

  text(
    x: number,
    topY: number,
    value: string,
    options: { font?: 'F1' | 'F2' | 'F3'; size?: number; color?: [number, number, number]; align?: 'left' | 'right'; maxChars?: number } = {}
  ) {
    const font = options.font || 'F1';
    const size = options.size || 9.5;
    const [r, g, b] = options.color || [0.06, 0.09, 0.16];
    let clean = sanitizePdfText(value);
    if (options.maxChars && clean.length > options.maxChars) {
      clean = clean.slice(0, Math.max(0, options.maxChars - 3)) + '...';
    }
    let drawX = x;
    if (options.align === 'right') {
      const avgFactor = font === 'F3' ? 0.58 : font === 'F2' ? 0.53 : 0.49;
      drawX = Math.max(32, x - clean.length * size * avgFactor);
    }
    const y = this.pageHeight - topY;
    this.currentOps.push(
      `BT /${font} ${size} Tf ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg 1 0 0 1 ${drawX.toFixed(2)} ${y.toFixed(2)} Tm (${escapePdfString(clean)}) Tj ET`
    );
  }

  build(): Buffer {
    // Object IDs:
    // 1 = Catalog
    // 2 = Pages
    // 3 = Helvetica (F1)
    // 4 = Helvetica-Bold (F2)
    // 5 = Courier-Bold (F3)
    // For each page i: pageObj = 6 + i*2, contentObj = 7 + i*2
    const pageObjIds = this.pages.map((_, idx) => 6 + idx * 2);
    const objects: string[] = [
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
      `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${this.pages.length} >>\nendobj\n`,
      '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n',
      '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n',
      '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>\nendobj\n',
    ];

    this.pages.forEach((ops, idx) => {
      const pageId = 6 + idx * 2;
      const contentId = 7 + idx * 2;
      const stream = ops.join('\n') + '\n';
      const len = Buffer.byteLength(stream, 'latin1');
      objects.push(
        `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
      );
      objects.push(`${contentId} 0 obj\n<< /Length ${len} >>\nstream\n${stream}endstream\nendobj\n`);
    });

    let pdf = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
    const offsets: number[] = [0];
    for (const obj of objects) {
      offsets.push(Buffer.byteLength(pdf, 'latin1'));
      pdf += obj;
    }

    const xrefStart = Buffer.byteLength(pdf, 'latin1');
    pdf += `xref\n0 ${objects.length + 1}\n`;
    pdf += '0000000000 65535 f \n';
    for (let i = 1; i < offsets.length; i++) {
      pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
    return Buffer.from(pdf, 'latin1');
  }
}

export async function generateMonthlyReportPdf(accountingMonth: string): Promise<{ buffer: Buffer; filename: string }> {
  // Ensure invoices exist if generating a preview for an open month
  const prisma = getPrisma();
  const closing = await prisma.monthlyClosing.findUnique({ where: { accountingMonth } });
  if (!closing) {
    const activeCustomers = await prisma.customer.findMany({
      where: { isDeleted: false, status: 'ACTIVE' },
      select: { id: true },
    });
    await prisma.$transaction(async (tx) => {
      for (const c of activeCustomers) {
        await ensureMonthlyInvoiceForCustomer(tx, c.id, accountingMonth);
      }
    });
  }

  const report = await buildMonthlyReportData(accountingMonth);
  const pdf = new MultiPagePdfBuilder();

  const drawPageHeader = (subtitle: string, pageNum: number) => {
    pdf.rectFill(0, 0, 595, 76, 0.059, 0.090, 0.165);
    pdf.text(36, 32, report.business.name, { font: 'F2', size: 16, color: [1, 1, 1], maxChars: 38 });
    pdf.text(36, 52, `${report.monthLabel} - ${subtitle}`, { font: 'F1', size: 9.5, color: [0.78, 0.84, 0.92] });
    pdf.text(559, 32, report.closingStatus.isLocked ? 'APPROVED & LOCKED' : report.closingStatus.closingStatus, {
      font: 'F2',
      size: 10,
      color: report.closingStatus.isLocked ? [0.43, 0.91, 0.67] : [0.99, 0.83, 0.45],
      align: 'right',
    });
    pdf.text(559, 52, `Page ${pageNum} | Generated ${report.generatedAtIST} IST`, {
      font: 'F1',
      size: 8.5,
      color: [0.75, 0.80, 0.88],
      align: 'right',
    });
  };

  let pageNumber = 1;
  drawPageHeader('Monthly Business Report', pageNumber);

  // KPI Boxes (4 cards)
  let y = 94;
  const cardW = 124;
  const kpis = [
    { label: 'Total Billing', value: formatRs(report.summary.totalBillingPaise), sub: `Opening ${formatRs(report.summary.totalOpeningPaise)}` },
    { label: 'Total Collected', value: formatRs(report.summary.totalCollectedPaise), sub: `${report.summary.transactionCount} receipts` },
    { label: 'Closing Outstanding', value: formatRs(report.summary.outstandingPaise), sub: `${report.unpaidCustomers.length} due accounts` },
    { label: 'Customers', value: String(report.summary.totalCustomers), sub: `${report.summary.activeCustomers} active (${report.summary.paidCustomersCount} paid)` },
  ];
  kpis.forEach((k, idx) => {
    const x = 36 + idx * (cardW + 9);
    pdf.rectFill(x, y, cardW, 58, 0.973, 0.980, 0.988);
    pdf.rectStroke(x, y, cardW, 58, 0.84, 0.88, 0.93);
    pdf.text(x + 10, y + 18, k.label, { font: 'F2', size: 8, color: [0.39, 0.45, 0.55] });
    pdf.text(x + 10, y + 36, k.value, { font: 'F3', size: 11, color: [0.06, 0.09, 0.16] });
    pdf.text(x + 10, y + 50, k.sub, { font: 'F1', size: 7.5, color: [0.42, 0.48, 0.57], maxChars: 24 });
  });

  // Collection Breakdown (Cash vs UPI) + Closing Sign-Off
  y = 172;
  pdf.rectFill(36, y, 252, 92, 1, 1, 1);
  pdf.rectStroke(36, y, 252, 92, 0.84, 0.88, 0.93);
  pdf.rectFill(36, y, 252, 22, 0.118, 0.251, 0.686);
  pdf.text(46, y + 15, 'COLLECTION BREAKDOWN', { font: 'F2', size: 8.5, color: [1, 1, 1] });
  pdf.text(46, y + 40, 'Cash Collections:', { font: 'F1', size: 9.5 });
  pdf.text(276, y + 40, formatRs(report.summary.cashCollectedPaise), { font: 'F3', size: 9.5, align: 'right' });
  pdf.text(46, y + 58, 'UPI Collections:', { font: 'F1', size: 9.5 });
  pdf.text(276, y + 58, formatRs(report.summary.upiCollectedPaise), { font: 'F3', size: 9.5, align: 'right' });
  pdf.line(46, y + 67, 276, y + 67, 0.85, 0.88, 0.93);
  pdf.text(46, y + 82, 'Total Collected:', { font: 'F2', size: 10 });
  pdf.text(276, y + 82, formatRs(report.summary.totalCollectedPaise), { font: 'F3', size: 10, align: 'right', color: [0.02, 0.47, 0.34] });

  pdf.rectFill(304, y, 255, 92, 1, 1, 1);
  pdf.rectStroke(304, y, 255, 92, 0.84, 0.88, 0.93);
  pdf.rectFill(304, y, 255, 22, 0.059, 0.090, 0.165);
  pdf.text(314, y + 15, 'CLOSING & APPROVAL STATUS', { font: 'F2', size: 8.5, color: [1, 1, 1] });
  pdf.text(314, y + 40, `Period Status: ${report.closingStatus.periodStatus}`, { font: 'F1', size: 9 });
  pdf.text(314, y + 56, `Snapshot Ref: ${report.closingStatus.snapshotRef || 'Pending Prepare'}`, { font: 'F1', size: 9, maxChars: 38 });
  pdf.text(314, y + 72, `Owner Approval: ${report.closingStatus.approvedBy || 'Pending Owner Review'}`, { font: 'F1', size: 9, maxChars: 38 });
  pdf.text(314, y + 86, `New Conn: ${report.summary.newConnectionsCount}  |  Inactive/Disc: ${report.summary.disconnectionsCount}  |  Alerts: ${report.summary.failedOrPendingCount}`, {
    font: 'F1',
    size: 8.2,
    color: [0.35, 0.41, 0.50],
  });

  // Worker-Wise Collection Performance
  y = 284;
  pdf.text(36, y, 'WORKER-WISE COLLECTION PERFORMANCE', { font: 'F2', size: 9.5, color: [0.06, 0.09, 0.16] });
  y += 8;
  pdf.rectFill(36, y, 523, 20, 0.94, 0.96, 0.98);
  pdf.rectStroke(36, y, 523, 20, 0.84, 0.88, 0.93);
  pdf.text(44, y + 14, 'Worker Name', { font: 'F2', size: 8.5 });
  pdf.text(280, y + 14, 'Txns', { font: 'F2', size: 8.5, align: 'right' });
  pdf.text(370, y + 14, 'Cash', { font: 'F2', size: 8.5, align: 'right' });
  pdf.text(460, y + 14, 'UPI', { font: 'F2', size: 8.5, align: 'right' });
  pdf.text(550, y + 14, 'Total', { font: 'F2', size: 8.5, align: 'right' });
  y += 20;

  if (report.workerPerformance.length === 0) {
    pdf.rectStroke(36, y, 523, 20, 0.88, 0.91, 0.94, 0.5);
    pdf.text(44, y + 14, 'No worker collections recorded in this month.', { font: 'F1', size: 8.5, color: [0.45, 0.50, 0.58] });
    y += 20;
  } else {
    for (const w of report.workerPerformance.slice(0, 8)) {
      pdf.rectStroke(36, y, 523, 20, 0.88, 0.91, 0.94, 0.5);
      pdf.text(44, y + 14, w.workerName, { font: 'F1', size: 8.5, maxChars: 34 });
      pdf.text(280, y + 14, String(w.transactionCount), { font: 'F3', size: 8.5, align: 'right' });
      pdf.text(370, y + 14, formatRs(w.cashPaise), { font: 'F3', size: 8.5, align: 'right' });
      pdf.text(460, y + 14, formatRs(w.upiPaise), { font: 'F3', size: 8.5, align: 'right' });
      pdf.text(550, y + 14, formatRs(w.totalPaise), { font: 'F3', size: 8.5, align: 'right' });
      y += 20;
    }
  }

  // Daily Collection Summary
  y += 20;
  pdf.text(36, y, 'DAILY COLLECTION SUMMARY', { font: 'F2', size: 9.5 });
  y += 8;
  pdf.rectFill(36, y, 523, 20, 0.94, 0.96, 0.98);
  pdf.rectStroke(36, y, 523, 20, 0.84, 0.88, 0.93);
  pdf.text(44, y + 14, 'Date (IST)', { font: 'F2', size: 8.5 });
  pdf.text(240, y + 14, 'Receipts', { font: 'F2', size: 8.5, align: 'right' });
  pdf.text(350, y + 14, 'Cash', { font: 'F2', size: 8.5, align: 'right' });
  pdf.text(455, y + 14, 'UPI', { font: 'F2', size: 8.5, align: 'right' });
  pdf.text(550, y + 14, 'Total', { font: 'F2', size: 8.5, align: 'right' });
  y += 20;

  if (report.dailySummary.length === 0) {
    pdf.rectStroke(36, y, 523, 20, 0.88, 0.91, 0.94, 0.5);
    pdf.text(44, y + 14, 'No daily collection entries for this period.', { font: 'F1', size: 8.5, color: [0.45, 0.50, 0.58] });
    y += 20;
  } else {
    for (const d of report.dailySummary) {
      if (y > 775) {
        pdf.newPage();
        pageNumber++;
        drawPageHeader('Daily Collection Summary (Continued)', pageNumber);
        y = 94;
      }
      pdf.rectStroke(36, y, 523, 18, 0.88, 0.91, 0.94, 0.5);
      pdf.text(44, y + 13, d.label, { font: 'F1', size: 8.5 });
      pdf.text(240, y + 13, String(d.transactionCount), { font: 'F3', size: 8.5, align: 'right' });
      pdf.text(350, y + 13, formatRs(d.cashPaise), { font: 'F3', size: 8.5, align: 'right' });
      pdf.text(455, y + 13, formatRs(d.upiPaise), { font: 'F3', size: 8.5, align: 'right' });
      pdf.text(550, y + 13, formatRs(d.totalPaise), { font: 'F3', size: 8.5, align: 'right' });
      y += 18;
    }
  }

  // Page for Failed & Pending + New Connections / Disconnections if any
  if (report.failedAndPendingEntries.length > 0 || report.newConnections.length > 0 || report.disconnections.length > 0) {
    if (y > 620) {
      pdf.newPage();
      pageNumber++;
      drawPageHeader('Exceptions, Connections & Disconnections', pageNumber);
      y = 94;
    } else {
      y += 22;
    }

    pdf.text(36, y, 'FAILED, FLAGGED & PENDING ENTRIES', { font: 'F2', size: 9.5 });
    y += 8;
    if (report.failedAndPendingEntries.length === 0) {
      pdf.text(44, y + 12, 'No failed or pending payment exceptions in this period.', { font: 'F1', size: 8.5, color: [0.35, 0.41, 0.50] });
      y += 20;
    } else {
      for (const item of report.failedAndPendingEntries.slice(0, 20)) {
        if (y > 780) {
          pdf.newPage();
          pageNumber++;
          drawPageHeader('Exceptions & Pending Entries (Continued)', pageNumber);
          y = 94;
        }
        pdf.rectStroke(36, y, 523, 18, 0.88, 0.91, 0.94, 0.5);
        pdf.text(42, y + 13, `[${item.status}] ${item.reference} - ${item.customerName}`, { font: 'F2', size: 8, maxChars: 48 });
        pdf.text(390, y + 13, item.detail, { font: 'F1', size: 7.8, maxChars: 28, color: [0.35, 0.41, 0.50] });
        pdf.text(552, y + 13, item.amountPaise !== null ? formatRs(item.amountPaise) : '-', { font: 'F3', size: 8, align: 'right' });
        y += 18;
      }
    }
  }

  // Customer-Wise Monthly Ledger & Outstanding Carried Forward
  pdf.newPage();
  pageNumber++;
  drawPageHeader('Customer-Wise Monthly Ledger & Carried Forward Balances', pageNumber);
  y = 94;

  const drawLedgerHeader = (topY: number) => {
    pdf.rectFill(36, topY, 523, 20, 0.118, 0.251, 0.686);
    pdf.text(42, topY + 14, 'Code / Name', { font: 'F2', size: 8, color: [1, 1, 1] });
    pdf.text(245, topY + 14, 'Prev Due', { font: 'F2', size: 8, color: [1, 1, 1], align: 'right' });
    pdf.text(320, topY + 14, 'Bill', { font: 'F2', size: 8, color: [1, 1, 1], align: 'right' });
    pdf.text(395, topY + 14, 'Payable', { font: 'F2', size: 8, color: [1, 1, 1], align: 'right' });
    pdf.text(470, topY + 14, 'Paid', { font: 'F2', size: 8, color: [1, 1, 1], align: 'right' });
    pdf.text(552, topY + 14, 'Closing Due', { font: 'F2', size: 8, color: [1, 1, 1], align: 'right' });
  };

  drawLedgerHeader(y);
  y += 20;

  for (let i = 0; i < report.customerLedger.length; i++) {
    const row = report.customerLedger[i];
    if (y > 792) {
      pdf.newPage();
      pageNumber++;
      drawPageHeader('Customer-Wise Monthly Ledger (Continued)', pageNumber);
      y = 94;
      drawLedgerHeader(y);
      y += 20;
    }
    if (i % 2 === 1) {
      pdf.rectFill(36, y, 523, 17, 0.975, 0.982, 0.990);
    }
    pdf.rectStroke(36, y, 523, 17, 0.89, 0.91, 0.95, 0.4);
    pdf.text(42, y + 12, `${row.customerCode} ${row.customerName}`, { font: 'F1', size: 8, maxChars: 28 });
    pdf.text(245, y + 12, formatRs(row.openingBalancePaise), { font: 'F3', size: 7.8, align: 'right' });
    pdf.text(320, y + 12, formatRs(row.currentBillPaise), { font: 'F3', size: 7.8, align: 'right' });
    pdf.text(395, y + 12, formatRs(row.totalPayablePaise), { font: 'F3', size: 7.8, align: 'right' });
    pdf.text(470, y + 12, formatRs(row.totalPaidPaise), { font: 'F3', size: 7.8, align: 'right', color: [0.02, 0.47, 0.34] });
    pdf.text(552, y + 12, formatRs(row.closingOutstandingPaise), {
      font: 'F3',
      size: 7.8,
      align: 'right',
      color: row.closingOutstandingPaise > 0 ? [0.73, 0.11, 0.11] : [0.06, 0.09, 0.16],
    });
    y += 17;
  }

  const safeLabel = report.monthLabel.replace(/\s+/g, '_');
  return {
    buffer: pdf.build(),
    filename: `CableNet_Monthly_Report_${safeLabel}.pdf`,
  };
}
