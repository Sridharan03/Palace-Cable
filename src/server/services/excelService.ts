import ExcelJS from 'exceljs';
import { getPrisma } from '../db.ts';
import { formatDateDDMMYYYY, formatDateTimeIST, paiseToRupees } from '../../shared/date.ts';

const INR_FORMAT = '₹#,##0.00';

function styleHeaderRow(row: ExcelJS.Row, bgHex = '0F172A') {
  row.height = 24;
  row.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${bgHex}` } };
    cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });
}

function addSheetBanner(ws: ExcelJS.Worksheet, title: string, subtitle: string, colSpan: number) {
  ws.mergeCells(1, 1, 1, colSpan);
  const tCell = ws.getCell(1, 1);
  tCell.value = title;
  tCell.font = { bold: true, size: 14, color: { argb: 'FF0F172A' } };
  tCell.alignment = { vertical: 'middle' };
  ws.getRow(1).height = 26;

  ws.mergeCells(2, 1, 2, colSpan);
  const sCell = ws.getCell(2, 1);
  sCell.value = subtitle;
  sCell.font = { size: 10, color: { argb: 'FF475569' } };
  ws.getRow(2).height = 18;
  ws.addRow([]);
}

function configurePrintAndWidths(ws: ExcelJS.Worksheet, widths: number[], freezeRow = 4) {
  widths.forEach((w, idx) => {
    ws.getColumn(idx + 1).width = w;
  });
  ws.views = [{ state: 'frozen', ySplit: freezeRow }];
  ws.pageSetup = {
    orientation: 'landscape',
    paperSize: 9, // A4
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
  };
}

export async function generateMonthlyClosingWorkbook(
  accountingMonth: string,
  options: { allowDraft?: boolean } = {}
): Promise<{ buffer: Buffer; filename: string }> {
  const prisma = getPrisma();
  let closing = await prisma.monthlyClosing.findUnique({
    where: { accountingMonth },
    include: {
      approvedBy: { select: { fullName: true, email: true } },
      customerSnapshots: { orderBy: { customerCode: 'asc' } },
      transactionSnapshots: { orderBy: { paymentDate: 'asc' } },
    },
  });

  if (!closing && options.allowDraft) {
    const { prepareMonthEndClosing } = await import('./closingService.ts');
    await prepareMonthEndClosing(accountingMonth, 0, 'SYSTEM');
    closing = await prisma.monthlyClosing.findUnique({
      where: { accountingMonth },
      include: {
        approvedBy: { select: { fullName: true, email: true } },
        customerSnapshots: { orderBy: { customerCode: 'asc' } },
        transactionSnapshots: { orderBy: { paymentDate: 'asc' } },
      },
    });
  }

  if (!closing || (!options.allowDraft && closing.status !== 'FINALIZED')) {
    throw new Error('Official Excel export is only available after the Owner finalizes the monthly closing snapshot.');
  }

  // If exporting a non-finalized preview, materialize live customer & transaction rows in-memory
  if (closing.status !== 'FINALIZED' && closing.customerSnapshots.length === 0) {
    const [customers, invoices, payments, credits] = await Promise.all([
      prisma.customer.findMany({ where: { isDeleted: false }, orderBy: { customerCode: 'asc' } }),
      prisma.invoice.findMany({ where: { accountingMonth } }),
      prisma.payment.findMany({
        where: { accountingMonth, status: { in: ['CONFIRMED', 'FLAGGED'] } },
        include: {
          customer: { select: { customerCode: true, name: true } },
          collectedBy: { select: { fullName: true } },
        },
        orderBy: { paymentDate: 'asc' },
      }),
      prisma.customerCredit.groupBy({
        by: ['customerId'],
        where: { remainingPaise: { gt: 0 } },
        _sum: { remainingPaise: true },
      }),
    ]);
    const invMap = new Map(invoices.map((i) => [i.customerId, i]));
    const creditMap = new Map(credits.map((c) => [c.customerId, c._sum.remainingPaise || 0]));

    closing = {
      ...closing,
      customerSnapshots: customers.map((c, idx) => {
        const inv = invMap.get(c.id);
        return {
          id: idx + 1,
          monthlyClosingId: closing!.id,
          customerId: c.id,
          customerCode: c.customerCode,
          customerName: c.name,
          phone: c.mobile,
          address: c.address,
          area: c.area,
          customerStatus: c.status,
          openingBalancePaise: inv?.openingBalancePaise ?? c.openingBalancePaise,
          cableChargePaise: inv?.cableChargePaise ?? 0,
          internetChargePaise: inv?.internetChargePaise ?? 0,
          adjustmentsPaise: inv?.adjustmentPaise ?? 0,
          currentMonthlyBillPaise: inv?.currentBillPaise ?? 0,
          totalPayablePaise: inv?.totalPayablePaise ?? c.openingBalancePaise,
          totalPaidPaise: inv ? inv.paidAmountPaise + inv.creditAppliedPaise : 0,
          creditBalancePaise: creditMap.get(c.id) ?? 0,
          closingOutstandingPaise: inv?.remainingDuePaise ?? c.openingBalancePaise,
          createdAt: new Date(),
        };
      }),
      transactionSnapshots: payments.map((p, idx) => ({
        id: idx + 1,
        monthlyClosingId: closing!.id,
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
        createdAt: p.createdAt,
      })),
    };
  }

  const settings = await prisma.businessSettings.findUnique({ where: { id: 1 } });
  const businessName = settings?.businessName || 'CableNet Manager';

  const wb = new ExcelJS.Workbook();
  wb.creator = businessName;
  wb.created = new Date();

  const safeMonthFile = closing.monthLabel.replace(/\s+/g, '_');
  const filename =
    closing.status === 'FINALIZED'
      ? `CableNet_Manager_${safeMonthFile}.xlsx`
      : `CableNet_Preview_${safeMonthFile}.xlsx`;

  // SHEET 1: BUSINESS SUMMARY
  const s1 = wb.addWorksheet('BUSINESS SUMMARY');
  addSheetBanner(s1, `${businessName} — Monthly Business Summary`, `Accounting Period: ${closing.monthLabel} · Snapshot: ${closing.snapshotRef}`, 3);
  const s1Header = s1.addRow(['Metric', 'Value', 'Notes']);
  styleHeaderRow(s1Header);

  const summaryRows: Array<[string, string | number, string, boolean?]> = [
    ['Business Name', businessName, settings?.businessAddress || ''],
    ['Accounting Month', closing.monthLabel, closing.accountingMonth],
    ['Total Customers', closing.totalCustomers, 'All non-deleted customer accounts'],
    ['Active Customers', closing.activeCustomers, 'Active billing subscriptions'],
    ['Cable TV Connections', closing.cableConnections, 'Active cable connections'],
    ['Internet Connections', closing.internetConnections, 'Active broadband connections'],
    ['Total Opening Balance', paiseToRupees(closing.totalOpeningPaise), 'Carried forward from prior month', true],
    ['Total Monthly Billing', paiseToRupees(closing.totalMonthlyBillingPaise), 'Current month billed charges + adjustments', true],
    ['Total Collections', paiseToRupees(closing.totalCollectionsPaise), `${closing.transactionCount} confirmed transactions`, true],
    ['Total Cash Collected', paiseToRupees(closing.totalCashPaise), 'Field + office cash receipts', true],
    ['Total UPI Collected', paiseToRupees(closing.totalUpiPaise), 'UPI QR / direct transfers', true],
    ['Total Customer Credits', paiseToRupees(closing.totalCreditPaise), 'Advance / overpayment balances', true],
    ['Total Closing Outstanding', paiseToRupees(closing.totalClosingOutstandingPaise), 'Carries forward to next month', true],
    ['Approved By', closing.approvedBy?.fullName || 'Owner', closing.approvedBy?.email || ''],
    ['Approval Date', formatDateTimeIST(closing.approvedAt), 'Asia/Kolkata (IST)'],
    ['Finalization Date', formatDateTimeIST(closing.finalizedAt), `Snapshot Ref: ${closing.snapshotRef}`],
  ];

  for (const [metric, val, note, isCurr] of summaryRows) {
    const r = s1.addRow([metric, val, note]);
    r.getCell(1).font = { bold: true };
    if (isCurr) {
      r.getCell(2).numFmt = INR_FORMAT;
      r.getCell(2).alignment = { horizontal: 'right' };
    }
  }
  configurePrintAndWidths(s1, [34, 24, 46], 4);

  // SHEET 2: CUSTOMER MASTER
  const s2 = wb.addWorksheet('CUSTOMER MASTER');
  addSheetBanner(s2, `${businessName} — Customer Master Snapshot`, `Period: ${closing.monthLabel}`, 8);
  const s2H = s2.addRow(['Customer ID', 'Name', 'Phone', 'Address', 'Cable Charge (₹)', 'Internet Charge (₹)', 'Monthly Total (₹)', 'Customer Status']);
  styleHeaderRow(s2H);
  for (const c of closing.customerSnapshots) {
    const r = s2.addRow([
      c.customerCode,
      c.customerName,
      c.phone,
      c.address,
      paiseToRupees(c.cableChargePaise),
      paiseToRupees(c.internetChargePaise),
      paiseToRupees(c.cableChargePaise + c.internetChargePaise),
      c.customerStatus,
    ]);
    r.getCell(5).numFmt = INR_FORMAT;
    r.getCell(6).numFmt = INR_FORMAT;
    r.getCell(7).numFmt = INR_FORMAT;
  }
  const s2Last = s2.rowCount;
  if (s2Last > 4) {
    s2.autoFilter = { from: 'A4', to: `H${s2Last}` };
    const tot = s2.addRow([
      'TOTAL',
      `${closing.customerSnapshots.length} Customers`,
      '',
      '',
      { formula: `SUM(E5:E${s2Last})` },
      { formula: `SUM(F5:F${s2Last})` },
      { formula: `SUM(G5:G${s2Last})` },
      '',
    ]);
    tot.font = { bold: true };
    tot.getCell(5).numFmt = INR_FORMAT;
    tot.getCell(6).numFmt = INR_FORMAT;
    tot.getCell(7).numFmt = INR_FORMAT;
  }
  configurePrintAndWidths(s2, [14, 24, 15, 36, 17, 18, 17, 16], 4);

  // SHEET 3: DAILY COLLECTIONS
  const s3 = wb.addWorksheet('DAILY COLLECTIONS');
  addSheetBanner(s3, `${businessName} — Daily Collections Ledger`, `Period: ${closing.monthLabel}`, 8);
  const s3H = s3.addRow(['Date', 'Receipt Number', 'Customer ID', 'Customer Name', 'Amount (₹)', 'Payment Method', 'Worker Name', 'Transaction Status']);
  styleHeaderRow(s3H);
  for (const t of closing.transactionSnapshots) {
    const r = s3.addRow([
      formatDateDDMMYYYY(t.paymentDate),
      t.receiptNumber,
      t.customerCode,
      t.customerName,
      paiseToRupees(t.amountPaise),
      t.method,
      t.workerName,
      t.status,
    ]);
    r.getCell(5).numFmt = INR_FORMAT;
  }
  const s3Last = s3.rowCount;
  if (s3Last > 4) {
    s3.autoFilter = { from: 'A4', to: `H${s3Last}` };
    const tot = s3.addRow(['TOTAL', `${closing.transactionSnapshots.length} Receipts`, '', '', { formula: `SUM(E5:E${s3Last})` }, '', '', '']);
    tot.font = { bold: true };
    tot.getCell(5).numFmt = INR_FORMAT;
  }
  configurePrintAndWidths(s3, [14, 24, 14, 24, 16, 16, 22, 18], 4);

  // SHEET 4: CUSTOMER MONTHLY ACCOUNTS
  const s4 = wb.addWorksheet('CUSTOMER MONTHLY ACCOUNTS');
  addSheetBanner(s4, `${businessName} — Customer-Wise Monthly Ledger`, `Period: ${closing.monthLabel}`, 11);
  const s4H = s4.addRow([
    'Customer ID', 'Customer Name', 'Opening Balance', 'Cable Charge', 'Internet Charge',
    'Adjustments', 'Current Monthly Bill', 'Total Payable', 'Total Paid', 'Credit', 'Closing Outstanding',
  ]);
  styleHeaderRow(s4H);
  for (const c of closing.customerSnapshots) {
    const r = s4.addRow([
      c.customerCode,
      c.customerName,
      paiseToRupees(c.openingBalancePaise),
      paiseToRupees(c.cableChargePaise),
      paiseToRupees(c.internetChargePaise),
      paiseToRupees(c.adjustmentsPaise),
      paiseToRupees(c.currentMonthlyBillPaise),
      paiseToRupees(c.totalPayablePaise),
      paiseToRupees(c.totalPaidPaise),
      paiseToRupees(c.creditBalancePaise),
      paiseToRupees(c.closingOutstandingPaise),
    ]);
    for (let col = 3; col <= 11; col++) r.getCell(col).numFmt = INR_FORMAT;
    if (c.closingOutstandingPaise > 0) {
      r.getCell(11).font = { bold: true, color: { argb: 'FFB91C1C' } };
    }
  }
  const s4Last = s4.rowCount;
  if (s4Last > 4) {
    s4.autoFilter = { from: 'A4', to: `K${s4Last}` };
    const tot = s4.addRow([
      'TOTAL',
      `${closing.customerSnapshots.length} Accounts`,
      { formula: `SUM(C5:C${s4Last})` },
      { formula: `SUM(D5:D${s4Last})` },
      { formula: `SUM(E5:E${s4Last})` },
      { formula: `SUM(F5:F${s4Last})` },
      { formula: `SUM(G5:G${s4Last})` },
      { formula: `SUM(H5:H${s4Last})` },
      { formula: `SUM(I5:I${s4Last})` },
      { formula: `SUM(J5:J${s4Last})` },
      { formula: `SUM(K5:K${s4Last})` },
    ]);
    tot.font = { bold: true };
    for (let col = 3; col <= 11; col++) tot.getCell(col).numFmt = INR_FORMAT;
  }
  configurePrintAndWidths(s4, [14, 24, 16, 15, 16, 14, 19, 16, 15, 14, 20], 4);

  // SHEET 5: CASH SUMMARY
  const s5 = wb.addWorksheet('CASH SUMMARY');
  addSheetBanner(s5, `${businessName} — Cash Collection Summary`, `Period: ${closing.monthLabel}`, 4);
  const s5H = s5.addRow(['Date', 'Worker Name', 'Cash Transactions', 'Cash Amount (₹)']);
  styleHeaderRow(s5H, '065F46');
  const cashByDateWorker = new Map<string, { date: string; worker: string; count: number; total: number }>();
  const workerCashTotals = new Map<string, number>();
  for (const t of closing.transactionSnapshots) {
    if (t.method !== 'CASH') continue;
    const dStr = formatDateDDMMYYYY(t.paymentDate);
    const key = `${dStr}__${t.workerName}`;
    const existing = cashByDateWorker.get(key) || { date: dStr, worker: t.workerName, count: 0, total: 0 };
    existing.count += 1;
    existing.total += t.amountPaise;
    cashByDateWorker.set(key, existing);
    workerCashTotals.set(t.workerName, (workerCashTotals.get(t.workerName) || 0) + t.amountPaise);
  }
  for (const row of cashByDateWorker.values()) {
    const r = s5.addRow([row.date, row.worker, row.count, paiseToRupees(row.total)]);
    r.getCell(4).numFmt = INR_FORMAT;
  }
  const s5Last = s5.rowCount;
  if (s5Last > 4) {
    const tot = s5.addRow(['TOTAL CASH', '', { formula: `SUM(C5:C${s5Last})` }, { formula: `SUM(D5:D${s5Last})` }]);
    tot.font = { bold: true };
    tot.getCell(4).numFmt = INR_FORMAT;
  }
  s5.addRow([]);
  const wTitle = s5.addRow(['Worker Cash Summary', 'Total Cash (₹)', '', '']);
  wTitle.font = { bold: true };
  for (const [wName, amt] of workerCashTotals.entries()) {
    const r = s5.addRow([wName, paiseToRupees(amt), '', '']);
    r.getCell(2).numFmt = INR_FORMAT;
  }
  configurePrintAndWidths(s5, [16, 26, 20, 20], 4);

  // SHEET 6: UPI SUMMARY
  const s6 = wb.addWorksheet('UPI SUMMARY');
  addSheetBanner(s6, `${businessName} — UPI Collection Summary`, `Period: ${closing.monthLabel}`, 6);
  const s6H = s6.addRow(['Date', 'Receipt Number', 'Customer Name', 'UPI Reference', 'Worker Name', 'UPI Amount (₹)']);
  styleHeaderRow(s6H, '1E40AF');
  for (const t of closing.transactionSnapshots) {
    if (t.method !== 'UPI') continue;
    const r = s6.addRow([
      formatDateDDMMYYYY(t.paymentDate),
      t.receiptNumber,
      t.customerName,
      t.upiReference || '—',
      t.workerName,
      paiseToRupees(t.amountPaise),
    ]);
    r.getCell(6).numFmt = INR_FORMAT;
  }
  const s6Last = s6.rowCount;
  if (s6Last > 4) {
    const tot = s6.addRow(['TOTAL UPI', '', '', '', '', { formula: `SUM(F5:F${s6Last})` }]);
    tot.font = { bold: true };
    tot.getCell(6).numFmt = INR_FORMAT;
  }
  configurePrintAndWidths(s6, [14, 24, 24, 22, 22, 18], 4);

  // SHEET 7: OUTSTANDING CUSTOMERS
  const s7 = wb.addWorksheet('OUTSTANDING CUSTOMERS');
  addSheetBanner(s7, `${businessName} — Outstanding Customers`, `Period: ${closing.monthLabel}`, 6);
  const s7H = s7.addRow(['Customer ID', 'Customer Name', 'Phone', 'Previous Outstanding (₹)', 'Current Month Due (₹)', 'Total Outstanding (₹)']);
  styleHeaderRow(s7H, '991B1B');
  const outstandingRows = closing.customerSnapshots.filter((c) => c.closingOutstandingPaise > 0);
  for (const c of outstandingRows) {
    const prevDue = Math.min(c.openingBalancePaise, c.closingOutstandingPaise);
    const currDue = Math.max(0, c.closingOutstandingPaise - prevDue);
    const r = s7.addRow([
      c.customerCode,
      c.customerName,
      c.phone,
      paiseToRupees(prevDue),
      paiseToRupees(currDue),
      paiseToRupees(c.closingOutstandingPaise),
    ]);
    r.getCell(4).numFmt = INR_FORMAT;
    r.getCell(5).numFmt = INR_FORMAT;
    r.getCell(6).numFmt = INR_FORMAT;
  }
  const s7Last = s7.rowCount;
  if (s7Last > 4) {
    s7.autoFilter = { from: 'A4', to: `F${s7Last}` };
    const tot = s7.addRow([
      'TOTAL',
      `${outstandingRows.length} Customers`,
      '',
      { formula: `SUM(D5:D${s7Last})` },
      { formula: `SUM(E5:E${s7Last})` },
      { formula: `SUM(F5:F${s7Last})` },
    ]);
    tot.font = { bold: true };
    tot.getCell(4).numFmt = INR_FORMAT;
    tot.getCell(5).numFmt = INR_FORMAT;
    tot.getCell(6).numFmt = INR_FORMAT;
  }
  configurePrintAndWidths(s7, [14, 26, 16, 22, 22, 22], 4);

  // SHEET 8: APPROVAL AND AUDIT
  const s8 = wb.addWorksheet('APPROVAL AND AUDIT');
  addSheetBanner(s8, `${businessName} — Approval & Audit Sign-Off`, `Immutable Snapshot Verification`, 2);
  const s8H = s8.addRow(['Field', 'Audit Value']);
  styleHeaderRow(s8H);
  const auditRows: Array<[string, string | number]> = [
    ['Owner Name', closing.approvedBy?.fullName || 'Owner'],
    ['Approval Date', formatDateTimeIST(closing.approvedAt)],
    ['Finalization Date', formatDateTimeIST(closing.finalizedAt)],
    ['Snapshot ID', closing.snapshotRef],
    ['Number of Transactions', closing.transactionCount],
    ['Reconciliation Status', closing.status],
    ['Exceptions Recorded', closing.exceptionCount],
    ['Audit Reference', `CN-AUD-${closing.accountingMonth.replace('-', '')}-${closing.id}`],
  ];
  for (const [k, v] of auditRows) {
    const r = s8.addRow([k, v]);
    r.getCell(1).font = { bold: true };
  }
  configurePrintAndWidths(s8, [30, 44], 4);

  const buf = await wb.xlsx.writeBuffer();
  return { buffer: Buffer.from(buf), filename };
}

export async function generateCustomerImportTemplate(service: 'ALL' | 'CABLE' | 'INTERNET' = 'ALL'): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  if (service === 'INTERNET') {
    const ws = wb.addWorksheet('Internet Customers Template');
    const header = ws.addRow([
      'Customer ID', 'Customer Name', 'Mobile Number', 'Alternate Mobile', 'Full Address',
      'Area', 'Status', 'Internet Plan', 'Speed', 'Internet Username', 'Internet Charge', 'Opening Balance', 'Remarks',
    ]);
    styleHeaderRow(header);
    ws.addRow([
      '', 'Rohan Sharma', '9845099882', '', '#12, SPN Main Road',
      'SPN', 'ACTIVE', 'Fiber 75 Stream', '75 Mbps', 'spn_rohan_01', 550, 0, 'New Internet customer',
    ]);
    ws.columns.forEach((col) => { col.width = 20; });
    const buf = await wb.xlsx.writeBuffer();
    return Buffer.from(buf);
  }

  if (service === 'CABLE') {
    const ws = wb.addWorksheet('Cable Customers Template');
    const header = ws.addRow([
      'Customer ID', 'Customer Name', 'Mobile Number', 'Alternate Mobile', 'Full Address',
      'Area', 'Status', 'Set Top Box', 'Connection No', 'Cable Charge', 'Opening Balance', 'Remarks',
    ]);
    styleHeaderRow(header);
    ws.addRow([
      '', 'Anita Deshmukh', '9845099881', '', '#24, NN Road',
      'NN', 'ACTIVE', 'HD-80201', 'STB-NN-201', 250, 0, 'Cable TV subscriber',
    ]);
    ws.columns.forEach((col) => { col.width = 20; });
    const buf = await wb.xlsx.writeBuffer();
    return Buffer.from(buf);
  }

  const ws = wb.addWorksheet('Customers Template');
  const header = ws.addRow([
    'Customer ID', 'Customer Name', 'Mobile Number', 'Alternate Mobile', 'Full Address',
    'Area', 'Status', 'Cable Enabled', 'Cable Charge', 'Connection No', 'Set Top Box',
    'Internet Enabled', 'Internet Charge', 'Internet Username', 'Internet Plan', 'Speed', 'Opening Balance', 'Remarks',
  ]);
  styleHeaderRow(header);
  ws.addRow([
    'CN-0201', 'Anita Deshmukh', '9845099881', '9900112233', '#24, 5th Main, Indiranagar',
    'Indiranagar', 'ACTIVE', 'YES', 250, 'STB-IND-201', 'HD-80201',
    'YES', 550, 'cn_anita_201', 'Fiber 75 Stream', '75 Mbps', 0, 'New fiber + cable bundle',
  ]);
  ws.columns.forEach((col) => { col.width = 20; });
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

export async function generateCustomerMasterExport(service: 'ALL' | 'CABLE' | 'INTERNET' = 'ALL'): Promise<Buffer> {
  const prisma = getPrisma();
  const where: Record<string, unknown> = { isDeleted: false };
  if (service === 'CABLE') where.cableEnabled = true;
  else if (service === 'INTERNET') where.internetEnabled = true;

  const customers = await prisma.customer.findMany({
    where,
    orderBy: { customerCode: 'asc' },
  });
  const wb = new ExcelJS.Workbook();
  const sheetTitle =
    service === 'CABLE' ? 'Cable TV Customers' : service === 'INTERNET' ? 'Internet Customers' : 'Customer Master';
  const ws = wb.addWorksheet(sheetTitle);
  const h = ws.addRow([
    'Customer ID', 'Name', 'Mobile', 'Area', 'Address', 'Status',
    'Cable Enabled', 'Cable Charge (₹)', 'Set Top Box', 'Internet Enabled', 'Internet Charge (₹)', 'Internet Plan', 'Internet Username', 'Monthly Total (₹)', 'Opening Balance (₹)',
  ]);
  styleHeaderRow(h);
  for (const c of customers) {
    const r = ws.addRow([
      c.customerCode,
      c.name,
      c.mobile,
      c.area,
      c.address,
      c.status,
      c.cableEnabled ? 'YES' : 'NO',
      paiseToRupees(c.cableChargePaise),
      c.setTopBoxNo || '',
      c.internetEnabled ? 'YES' : 'NO',
      paiseToRupees(c.internetChargePaise),
      c.internetPlanName || '',
      c.internetUsername || '',
      paiseToRupees((c.cableEnabled ? c.cableChargePaise : 0) + (c.internetEnabled ? c.internetChargePaise : 0)),
      paiseToRupees(c.openingBalancePaise),
    ]);
    r.getCell(8).numFmt = INR_FORMAT;
    r.getCell(11).numFmt = INR_FORMAT;
    r.getCell(14).numFmt = INR_FORMAT;
    r.getCell(15).numFmt = INR_FORMAT;
  }
  configurePrintAndWidths(ws, [14, 24, 15, 14, 32, 14, 14, 16, 18, 16, 18, 18, 18, 18, 18], 1);
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

export async function parseSpreadsheetBuffer(buffer: Buffer, filename: string): Promise<{ headers: string[]; rows: Record<string, string>[] }> {
  const wb = new ExcelJS.Workbook();
  const isCsv = filename.toLowerCase().endsWith('.csv');
  if (isCsv) {
    const text = buffer.toString('utf8');
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length === 0) return { headers: [], rows: [] };
    const splitCsvLine = (line: string): string[] => {
      const res: string[] = [];
      let cur = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQuotes && line[i + 1] === '"') { cur += '"'; i++; }
          else inQuotes = !inQuotes;
        } else if (ch === ',' && !inQuotes) {
          res.push(cur.trim());
          cur = '';
        } else {
          cur += ch;
        }
      }
      res.push(cur.trim());
      return res;
    };
    const headers = splitCsvLine(lines[0]).map((h, i) => h || `Column_${i + 1}`);
    const rows = lines.slice(1).map((line) => {
      const vals = splitCsvLine(line);
      const obj: Record<string, string> = {};
      headers.forEach((h, i) => { obj[h] = vals[i] ?? ''; });
      return obj;
    });
    return { headers, rows };
  }

  // @ts-ignore ExcelJS accepts Node Buffer
  await wb.xlsx.load(buffer);
  const ws = wb.worksheets[0];
  if (!ws) return { headers: [], rows: [] };

  const headers: string[] = [];
  const headerRow = ws.getRow(1);
  headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
    headers[colNumber - 1] = String(cell.text || cell.value || `Column_${colNumber}`).trim();
  });
  const cleanHeaders = headers.filter(Boolean);
  const rows: Record<string, string>[] = [];

  ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    const obj: Record<string, string> = {};
    let hasValue = false;
    headers.forEach((h, idx) => {
      if (!h) return;
      const cell = row.getCell(idx + 1);
      const val = cell.text ?? (cell.value !== null && cell.value !== undefined ? String(cell.value) : '');
      const trimmed = String(val).trim();
      if (trimmed) hasValue = true;
      obj[h] = trimmed;
    });
    if (hasValue) rows.push(obj);
  });

  return { headers: cleanHeaders, rows };
}

export async function generateHistoricalReportsWorkbook(filters?: {
  serviceType?: 'ALL' | 'CABLE' | 'INTERNET';
  month?: string;
  collector?: 'ALL' | 'B' | 'N' | 'UNASSIGNED';
}): Promise<{ buffer: Buffer; filename: string }> {
  const { getHistoricalReportsData } = await import('./historicalImportService.ts');
  const data = await getHistoricalReportsData(filters);
  const prisma = getPrisma();
  const settings = await prisma.businessSettings.findUnique({ where: { id: 1 } });
  const businessName = settings?.businessName || 'CableNet Manager';

  const wb = new ExcelJS.Workbook();
  wb.creator = businessName;
  wb.created = new Date();

  const stamp = new Date().toISOString().slice(0, 10);
  const filename = `CableNet_Historical_Reports_${stamp}.xlsx`;

  // 1. Historical Cable Collections
  const s1 = wb.addWorksheet('Cable Collections');
  addSheetBanner(s1, `${businessName} — Historical Cable Collections`, 'Period: Aug – Nov 2026', 8);
  styleHeaderRow(s1.addRow(['Receipt No', 'Month', 'Customer ID', 'Customer Name', 'Mobile', 'Area', 'Collector', 'Amount (₹)']));
  for (const r of data.cableCollections) {
    const row = s1.addRow([
      r.receiptNumber,
      r.monthLabel,
      r.customerCode,
      r.customerName,
      r.mobile,
      r.area,
      r.collectorName,
      paiseToRupees(r.amountPaise),
    ]);
    row.getCell(8).numFmt = INR_FORMAT;
  }
  configurePrintAndWidths(s1, [24, 16, 14, 24, 15, 12, 16, 16], 4);

  // 2. Historical Internet Collections
  const s2 = wb.addWorksheet('Internet Collections');
  addSheetBanner(s2, `${businessName} — Historical Internet Collections`, 'Period: Jun – Nov 2026', 8);
  styleHeaderRow(s2.addRow(['Receipt No', 'Month', 'Customer ID', 'Customer Name', 'Mobile', 'Area', 'Collector', 'Amount (₹)']));
  for (const r of data.internetCollections) {
    const row = s2.addRow([
      r.receiptNumber,
      r.monthLabel,
      r.customerCode,
      r.customerName,
      r.mobile,
      r.area,
      r.collectorName,
      paiseToRupees(r.amountPaise),
    ]);
    row.getCell(8).numFmt = INR_FORMAT;
  }
  configurePrintAndWidths(s2, [24, 16, 14, 24, 15, 12, 16, 16], 4);

  // 3. Month-wise Paid & Unpaid
  const s3 = wb.addWorksheet('Month-Wise Paid & Unpaid');
  addSheetBanner(s3, `${businessName} — Month-Wise Historical Billing`, 'Paid, Unpaid, and Deactivated Breakdown', 9);
  styleHeaderRow(s3.addRow(['Month', 'Service', 'Paid Customers', 'Unpaid Customers', 'Deactivated (DA)', 'Billed (₹)', 'Collected (₹)', 'Unpaid Due (₹)', 'Period Code']));
  for (const r of data.monthWiseSummary) {
    const row = s3.addRow([
      r.monthLabel,
      r.serviceType,
      r.paidCount,
      r.unpaidCount,
      r.deactivatedCount,
      paiseToRupees(r.totalBilledPaise),
      paiseToRupees(r.totalPaidPaise),
      paiseToRupees(r.totalUnpaidPaise),
      r.accountingMonth,
    ]);
    row.getCell(6).numFmt = INR_FORMAT;
    row.getCell(7).numFmt = INR_FORMAT;
    row.getCell(8).numFmt = INR_FORMAT;
  }
  configurePrintAndWidths(s3, [18, 14, 16, 18, 18, 16, 16, 16, 14], 4);

  // 4. Customer-Wise Outstanding Balances
  const s4 = wb.addWorksheet('Customer Outstanding');
  addSheetBanner(s4, `${businessName} — Customer-Wise Cumulative Outstanding`, 'Includes unpaid historical and current months', 9);
  styleHeaderRow(s4.addRow(['Customer ID', 'Customer Name', 'Mobile', 'Area', 'Services', 'Pending Months', 'Oldest Unpaid', 'Historical Due (₹)', 'Total Outstanding (₹)']));
  for (const r of data.customerOutstanding) {
    const row = s4.addRow([
      r.customerCode,
      r.customerName,
      r.mobile,
      r.area,
      r.services,
      r.pendingMonthsCount,
      r.oldestUnpaidMonth,
      paiseToRupees(r.historicalOutstandingPaise),
      paiseToRupees(r.totalOutstandingPaise),
    ]);
    row.getCell(8).numFmt = INR_FORMAT;
    row.getCell(9).numFmt = INR_FORMAT;
  }
  configurePrintAndWidths(s4, [14, 24, 15, 12, 16, 15, 16, 18, 20], 4);

  // 5. Collector-Wise Collections
  const s5 = wb.addWorksheet('Collector Collections');
  addSheetBanner(s5, `${businessName} — Collector-Wise Historical Collections`, 'Balaji (B) vs Nitheesh (N)', 6);
  styleHeaderRow(s5.addRow(['Collector Code', 'Collector Name', 'Transactions', 'Cable Collected (₹)', 'Internet Collected (₹)', 'Total Collected (₹)']));
  for (const r of data.collectorSummary) {
    const row = s5.addRow([
      r.collectorTag,
      r.collectorName,
      r.transactionsCount,
      paiseToRupees(r.cableAmountPaise),
      paiseToRupees(r.internetAmountPaise),
      paiseToRupees(r.totalAmountPaise),
    ]);
    row.getCell(4).numFmt = INR_FORMAT;
    row.getCell(5).numFmt = INR_FORMAT;
    row.getCell(6).numFmt = INR_FORMAT;
  }
  configurePrintAndWidths(s5, [16, 22, 16, 20, 20, 20], 4);

  // 6. Deactivated Customers (DA)
  const s6 = wb.addWorksheet('Deactivated Customers');
  addSheetBanner(s6, `${businessName} — Deactivated Customers (DA)`, 'Deactivation records preserved without creating payments', 8);
  styleHeaderRow(s6.addRow(['Service', 'Month', 'Customer ID', 'Customer Name', 'Mobile', 'Area', 'Collector', 'Batch Code']));
  for (const r of data.deactivatedRecords) {
    s6.addRow([r.serviceType, r.monthLabel, r.customerCode, r.customerName, r.mobile, r.area, r.collectorName, r.batchCode]);
  }
  configurePrintAndWidths(s6, [12, 16, 14, 24, 15, 12, 16, 24], 4);

  // 7. Manual Review Records
  const s7 = wb.addWorksheet('Manual Review Required');
  addSheetBanner(s7, `${businessName} — Records Requiring Manual Review`, 'Unresolved P-without-amount, collector-only cells, or unmatched rows', 9);
  styleHeaderRow(s7.addRow(['Batch Code', 'Service', 'Month', 'Raw Customer', 'Matched Customer', 'Raw Amount', 'Raw Month Cell', 'Reason', 'Outcome']));
  for (const r of data.manualReviewRecords) {
    s7.addRow([
      r.batchCode,
      r.serviceType,
      r.monthLabel,
      r.rawCustomerName,
      r.matchedCustomerCode ? `${r.matchedCustomerCode} (${r.matchedCustomerName})` : 'UNMATCHED',
      r.rawAmountCol || '—',
      r.rawMonthValue || '(blank)',
      r.reviewReason,
      r.importOutcome,
    ]);
  }
  configurePrintAndWidths(s7, [22, 12, 16, 22, 24, 14, 16, 42, 18], 4);

  const buf = await wb.xlsx.writeBuffer();
  return { buffer: Buffer.from(buf), filename };
}

