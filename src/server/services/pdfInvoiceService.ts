import { getPrisma } from '../db.ts';
import { formatDateDDMMYYYY, formatDateTimeIST, formatMonthLabel, getISTParts } from '../../shared/date.ts';
import { ensureMonthlyInvoiceForCustomer } from './ledgerService.ts';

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

function wrapText(text: string, maxChars: number): string[] {
  const clean = sanitizePdfText(text);
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    if (!current) {
      current = w.slice(0, maxChars);
    } else if ((current + ' ' + w).length <= maxChars) {
      current += ' ' + w;
    } else {
      lines.push(current);
      current = w.slice(0, maxChars);
    }
  }
  if (current) lines.push(current);
  return lines;
}

class SimplePdfBuilder {
  private ops: string[] = [];
  private readonly pageWidth = 595; // A4 width pt
  private readonly pageHeight = 842; // A4 height pt

  rectFill(x: number, topY: number, w: number, h: number, r: number, g: number, b: number) {
    const y = this.pageHeight - topY - h;
    this.ops.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  }

  rectStroke(x: number, topY: number, w: number, h: number, r: number, g: number, b: number, lineWidth = 0.75) {
    const y = this.pageHeight - topY - h;
    this.ops.push(
      `${lineWidth.toFixed(2)} w ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} RG ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S`
    );
  }

  line(x1: number, topY1: number, x2: number, topY2: number, r: number, g: number, b: number, lineWidth = 0.6) {
    const y1 = this.pageHeight - topY1;
    const y2 = this.pageHeight - topY2;
    this.ops.push(
      `${lineWidth.toFixed(2)} w ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} RG ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`
    );
  }

  text(
    x: number,
    topY: number,
    value: string,
    options: {
      font?: 'F1' | 'F2' | 'F3';
      size?: number;
      color?: [number, number, number];
      align?: 'left' | 'right';
      maxChars?: number;
    } = {}
  ) {
    const font = options.font || 'F1';
    const size = options.size || 10;
    const [r, g, b] = options.color || [0.06, 0.09, 0.16];
    let clean = sanitizePdfText(value);
    if (options.maxChars && clean.length > options.maxChars) {
      clean = clean.slice(0, Math.max(0, options.maxChars - 3)) + '...';
    }
    let drawX = x;
    if (options.align === 'right') {
      // Approximate Helvetica / Courier glyph width for clean right alignment
      const avgFactor = font === 'F3' ? 0.6 : font === 'F2' ? 0.54 : 0.50;
      const estimatedWidth = clean.length * size * avgFactor;
      drawX = Math.max(40, x - estimatedWidth);
    }
    const y = this.pageHeight - topY;
    this.ops.push(
      `BT /${font} ${size} Tf ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg 1 0 0 1 ${drawX.toFixed(2)} ${y.toFixed(2)} Tm (${escapePdfString(clean)}) Tj ET`
    );
  }

  build(): Buffer {
    const contentStream = this.ops.join('\n') + '\n';
    const contentLen = Buffer.byteLength(contentStream, 'latin1');

    const objects: string[] = [
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
      '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
      '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R >> >> /Contents 7 0 R >>\nendobj\n',
      '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n',
      '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n',
      '6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>\nendobj\n',
      `7 0 obj\n<< /Length ${contentLen} >>\nstream\n${contentStream}endstream\nendobj\n`,
    ];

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

export interface GeneratedInvoicePdf {
  buffer: Buffer;
  filename: string;
  invoiceNumber: string;
  customerCode: string;
  customerName: string;
  monthLabel: string;
  balanceDueRupees: number;
  dueDateFormatted: string;
}

export async function generateMonthlyInvoicePdf(
  customerId: number,
  accountingMonth?: string
): Promise<GeneratedInvoicePdf> {
  const prisma = getPrisma();
  const month = accountingMonth || getISTParts().yearMonth;

  const [customer, settings] = await Promise.all([
    prisma.customer.findUnique({ where: { id: customerId } }),
    prisma.businessSettings.findUnique({ where: { id: 1 } }),
  ]);
  if (!customer || customer.isDeleted) {
    throw new Error('Customer not found for invoice PDF generation');
  }

  let invoice = await prisma.invoice.findUnique({
    where: { customerId_accountingMonth_serviceScope: { customerId, accountingMonth: month, serviceScope: 'COMBINED' } },
    include: { lines: true },
  });
  if (!invoice) {
    invoice = await prisma.$transaction((tx) => ensureMonthlyInvoiceForCustomer(tx, customerId, month));
  }

  const priorUnpaidInvoices = await prisma.invoice.findMany({
    where: {
      customerId,
      accountingMonth: { lt: month },
      remainingDuePaise: { gt: 0 },
    },
    orderBy: { accountingMonth: 'asc' },
  });
  const priorUnpaidPaise = priorUnpaidInvoices.reduce((s, i) => s + i.remainingDuePaise, 0);

  const businessName = settings?.businessName || 'CableNet Manager';
  const businessAddress = settings?.businessAddress || 'Local Cable & Broadband Services';
  const contactNumber = settings?.contactNumber || '+91 98450 12345';
  const whatsappNumber = settings?.whatsappBusinessNumber?.trim() || '';
  const monthLabel = formatMonthLabel(month);
  const dueDateFormatted = formatDateDDMMYYYY(invoice.dueDate);
  const billingDateFormatted = formatDateDDMMYYYY(invoice.billingDate);
  const cumulativeDuePaise = priorUnpaidPaise + invoice.remainingDuePaise;
  const balanceDueRupees = Math.round(cumulativeDuePaise / 100);

  const safeCode = customer.customerCode.replace(/[^A-Za-z0-9_-]/g, '_');
  const filename = `Invoice_${safeCode}_${month}.pdf`;

  const pdf = new SimplePdfBuilder();

  // Header Banner
  pdf.rectFill(0, 0, 595, 108, 0.059, 0.090, 0.165);
  pdf.text(42, 42, businessName, { font: 'F2', size: 20, color: [1, 1, 1], maxChars: 34 });
  const addrLines = wrapText(businessAddress, 58).slice(0, 2);
  addrLines.forEach((ln, idx) => {
    pdf.text(42, 62 + idx * 14, ln, { font: 'F1', size: 9.5, color: [0.80, 0.84, 0.90] });
  });
  const headerContact = whatsappNumber
    ? `Support: ${contactNumber}  |  WhatsApp: ${whatsappNumber}`
    : `Support: ${contactNumber}`;
  pdf.text(42, 92, headerContact, {
    font: 'F1',
    size: 9,
    color: [0.70, 0.78, 0.88],
  });

  pdf.text(553, 40, 'MONTHLY BILL', { font: 'F2', size: 15, color: [1, 1, 1], align: 'right' });
  pdf.text(553, 58, monthLabel.toUpperCase(), { font: 'F2', size: 10, color: [0.58, 0.77, 0.99], align: 'right' });
  pdf.text(553, 76, `Status: ${invoice.status}`, { font: 'F3', size: 9.5, color: [0.95, 0.96, 0.98], align: 'right' });

  // Customer & Invoice Metadata Cards
  pdf.rectFill(40, 126, 295, 118, 0.973, 0.980, 0.988);
  pdf.rectStroke(40, 126, 295, 118, 0.85, 0.88, 0.92);
  pdf.text(52, 144, 'BILL TO SUBSCRIBER', { font: 'F2', size: 8.5, color: [0.39, 0.45, 0.55] });
  pdf.text(52, 162, customer.name, { font: 'F2', size: 12, color: [0.06, 0.09, 0.16], maxChars: 34 });
  pdf.text(52, 178, `Customer ID: ${customer.customerCode}   |   Area: ${customer.area}`, {
    font: 'F1',
    size: 9.5,
    color: [0.20, 0.25, 0.33],
    maxChars: 48,
  });
  pdf.text(52, 194, `Mobile: ${customer.mobile}${customer.setTopBoxNo ? `   |   STB: ${customer.setTopBoxNo}` : ''}`, {
    font: 'F1',
    size: 9.5,
    color: [0.20, 0.25, 0.33],
    maxChars: 48,
  });
  const custAddr = wrapText(customer.address, 48).slice(0, 2);
  custAddr.forEach((ln, idx) => {
    pdf.text(52, 210 + idx * 13, ln, { font: 'F1', size: 9, color: [0.35, 0.41, 0.50] });
  });

  pdf.rectFill(350, 126, 205, 118, 0.973, 0.980, 0.988);
  pdf.rectStroke(350, 126, 205, 118, 0.85, 0.88, 0.92);
  pdf.text(362, 144, 'INVOICE DETAILS', { font: 'F2', size: 8.5, color: [0.39, 0.45, 0.55] });
  pdf.text(362, 164, 'Invoice No:', { font: 'F1', size: 9, color: [0.39, 0.45, 0.55] });
  pdf.text(543, 164, invoice.invoiceNumber, { font: 'F3', size: 9, align: 'right', maxChars: 24 });
  pdf.text(362, 182, 'Billing Month:', { font: 'F1', size: 9, color: [0.39, 0.45, 0.55] });
  pdf.text(543, 182, monthLabel, { font: 'F2', size: 9.5, align: 'right' });
  pdf.text(362, 200, 'Billing Date:', { font: 'F1', size: 9, color: [0.39, 0.45, 0.55] });
  pdf.text(543, 200, billingDateFormatted, { font: 'F3', size: 9.5, align: 'right' });
  pdf.text(362, 218, 'Due Date:', { font: 'F1', size: 9, color: [0.39, 0.45, 0.55] });
  pdf.text(543, 218, dueDateFormatted, { font: 'F3', size: 9.5, color: [0.73, 0.11, 0.11], align: 'right' });

  // Line Items Table Header
  let cursorY = 266;
  pdf.rectFill(40, cursorY, 515, 26, 0.118, 0.251, 0.686);
  pdf.text(52, cursorY + 17, 'SERVICE / BILLING ITEM', { font: 'F2', size: 9, color: [1, 1, 1] });
  pdf.text(390, cursorY + 17, 'CATEGORY', { font: 'F2', size: 9, color: [1, 1, 1] });
  pdf.text(543, cursorY + 17, 'AMOUNT (INR)', { font: 'F2', size: 9, color: [1, 1, 1], align: 'right' });
  cursorY += 26;

  const lines: Array<{ description: string; serviceType: string; amountPaise: number }> =
    invoice.lines && invoice.lines.length > 0
      ? invoice.lines.map((l) => ({
          description: l.description,
          serviceType: l.serviceType,
          amountPaise: l.amountPaise,
        }))
      : [
          ...(invoice.openingBalancePaise > 0
            ? [{ description: 'Opening / Carried Forward Balance', serviceType: 'OPENING', amountPaise: invoice.openingBalancePaise }]
            : []),
          ...(invoice.cableChargePaise > 0
            ? [{ description: 'Monthly Cable TV Subscription', serviceType: 'CABLE', amountPaise: invoice.cableChargePaise }]
            : []),
          ...(invoice.internetChargePaise > 0
            ? [{ description: 'Monthly Internet Broadband Plan', serviceType: 'INTERNET', amountPaise: invoice.internetChargePaise }]
            : []),
          ...(invoice.adjustmentPaise !== 0
            ? [{ description: 'Account Adjustments', serviceType: 'ADJUSTMENT', amountPaise: invoice.adjustmentPaise }]
            : []),
        ];

  if (lines.length === 0) {
    lines.push({ description: 'Monthly Service Subscription (No active charge)', serviceType: 'BILLING', amountPaise: 0 });
  }

  for (let i = 0; i < lines.length && i < 12; i++) {
    const item = lines[i];
    if (i % 2 === 1) {
      pdf.rectFill(40, cursorY, 515, 26, 0.975, 0.980, 0.988);
    }
    pdf.rectStroke(40, cursorY, 515, 26, 0.88, 0.91, 0.94, 0.5);
    pdf.text(52, cursorY + 17, item.description, { font: 'F1', size: 9.5, maxChars: 56 });
    pdf.text(390, cursorY + 17, item.serviceType, { font: 'F1', size: 8.5, color: [0.39, 0.45, 0.55] });
    pdf.text(543, cursorY + 17, formatRs(item.amountPaise), { font: 'F3', size: 9.5, align: 'right' });
    cursorY += 26;
  }

  // Summary Block
  cursorY += 18;
  pdf.rectFill(290, cursorY, 265, 134, 0.973, 0.980, 0.988);
  pdf.rectStroke(290, cursorY, 265, 134, 0.82, 0.86, 0.91);

  const displayOpening = priorUnpaidPaise + invoice.openingBalancePaise;
  const displayTotalPayable = displayOpening + invoice.currentBillPaise;
  pdf.text(304, cursorY + 22, 'Prior Unpaid / Opening:', { font: 'F1', size: 9.5, color: [0.35, 0.41, 0.50] });
  pdf.text(543, cursorY + 22, formatRs(displayOpening), { font: 'F3', size: 9.5, align: 'right' });

  pdf.text(304, cursorY + 42, 'Current Month Charges:', { font: 'F1', size: 9.5, color: [0.35, 0.41, 0.50] });
  pdf.text(543, cursorY + 42, formatRs(invoice.currentBillPaise), { font: 'F3', size: 9.5, align: 'right' });

  pdf.text(304, cursorY + 62, 'Total Payable:', { font: 'F2', size: 10 });
  pdf.text(543, cursorY + 62, formatRs(displayTotalPayable), { font: 'F3', size: 10, align: 'right' });

  const totalSettled = invoice.paidAmountPaise + invoice.creditAppliedPaise;
  pdf.text(304, cursorY + 82, 'Paid / Credit Applied:', { font: 'F1', size: 9.5, color: [0.02, 0.47, 0.34] });
  pdf.text(543, cursorY + 82, `- ${formatRs(totalSettled)}`, { font: 'F3', size: 9.5, color: [0.02, 0.47, 0.34], align: 'right' });

  pdf.line(302, cursorY + 95, 543, cursorY + 95, 0.78, 0.82, 0.88, 0.8);

  pdf.rectFill(290, cursorY + 98, 265, 36, 0.059, 0.090, 0.165);
  pdf.text(304, cursorY + 120, 'TOTAL BALANCE DUE:', { font: 'F2', size: 10.5, color: [1, 1, 1] });
  pdf.text(543, cursorY + 120, formatRs(cumulativeDuePaise), { font: 'F3', size: 12, color: [1, 1, 1], align: 'right' });

  // Payment Instructions Box on left
  pdf.rectFill(40, cursorY, 236, 134, 1, 1, 1);
  pdf.rectStroke(40, cursorY, 236, 134, 0.85, 0.88, 0.92);
  pdf.text(52, cursorY + 20, 'PAYMENT & SUPPORT INFO', { font: 'F2', size: 8.5, color: [0.118, 0.251, 0.686] });
  pdf.text(52, cursorY + 38, '1. Pay via Cash or UPI to our field collector.', { font: 'F1', size: 8.5, color: [0.25, 0.31, 0.40] });
  pdf.text(52, cursorY + 54, `2. Quote Customer ID: ${customer.customerCode}`, { font: 'F1', size: 8.5, color: [0.25, 0.31, 0.40] });
  pdf.text(52, cursorY + 70, `3. Please pay on or before ${dueDateFormatted}.`, { font: 'F1', size: 8.5, color: [0.25, 0.31, 0.40] });
  pdf.text(52, cursorY + 90, 'For signal issues or billing queries:', { font: 'F2', size: 8.5, color: [0.25, 0.31, 0.40] });
  pdf.text(52, cursorY + 106, `WhatsApp: ${whatsappNumber}`, { font: 'F3', size: 8.5, color: [0.02, 0.47, 0.34] });
  pdf.text(52, cursorY + 121, `Office Phone: ${contactNumber}`, { font: 'F1', size: 8.5, color: [0.25, 0.31, 0.40] });

  // Footer
  pdf.line(40, 790, 555, 790, 0.85, 0.88, 0.92, 0.6);
  pdf.text(40, 808, `${businessName} - Computer Generated Monthly Statement`, { font: 'F1', size: 8.5, color: [0.45, 0.50, 0.58] });
  pdf.text(555, 808, `Generated ${formatDateTimeIST(new Date())} IST`, { font: 'F1', size: 8.5, color: [0.45, 0.50, 0.58], align: 'right' });

  return {
    buffer: pdf.build(),
    filename,
    invoiceNumber: invoice.invoiceNumber,
    customerCode: customer.customerCode,
    customerName: customer.name,
    monthLabel,
    balanceDueRupees,
    dueDateFormatted,
  };
}
