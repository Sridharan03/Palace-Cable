import { Router } from 'express';
import { z } from 'zod';
import { getPrisma } from '../db.ts';
import { requireAuth, requireRole, type AuthedRequest } from '../auth.ts';
import { writeAuditLog } from '../audit.ts';
import { formatMonthLabel, getISTParts, shiftYearMonth } from '../../shared/date.ts';
import {
  approveMonthEndClosing,
  finalizeMonthEndClosing,
  prepareMonthEndClosing,
  reopenMonthEndClosing,
} from '../services/closingService.ts';
import { generateMonthlyClosingWorkbook } from '../services/excelService.ts';

const router = Router();

router.use(requireAuth, requireRole('OWNER'));

router.get('/', async (_req, res) => {
  const prisma = getPrisma();
  const closings = await prisma.monthlyClosing.findMany({
    include: { approvedBy: { select: { fullName: true } } },
    orderBy: { accountingMonth: 'desc' },
  });
  const currMonth = getISTParts().yearMonth;
  const prevMonth = shiftYearMonth(currMonth, -1);
  return res.json({
    closings,
    currentMonth: currMonth,
    previousMonth: prevMonth,
  });
});

router.get('/:month', async (req, res) => {
  const prisma = getPrisma();
  const month = String(req.params.month);
  const closing = await prisma.monthlyClosing.findUnique({
    where: { accountingMonth: month },
    include: {
      approvedBy: { select: { fullName: true, email: true } },
      customerSnapshots: { orderBy: { customerCode: 'asc' } },
      transactionSnapshots: { orderBy: { paymentDate: 'asc' } },
    },
  });

  // Also fetch live worker totals for this month for review
  const payments = await prisma.payment.findMany({
    where: { accountingMonth: month, status: { in: ['CONFIRMED', 'FLAGGED'] } },
    include: {
      collectedBy: { select: { id: true, fullName: true } },
      customer: { select: { id: true, customerCode: true, name: true } },
    },
    orderBy: { paymentDate: 'desc' },
  });

  const workerTotalsMap = new Map<number, { workerId: number; workerName: string; cashPaise: number; upiPaise: number; totalPaise: number; count: number }>();
  for (const p of payments) {
    const entry = workerTotalsMap.get(p.collectedById) || {
      workerId: p.collectedById,
      workerName: p.collectedBy.fullName,
      cashPaise: 0,
      upiPaise: 0,
      totalPaise: 0,
      count: 0,
    };
    if (p.method === 'CASH') entry.cashPaise += p.amountPaise;
    else entry.upiPaise += p.amountPaise;
    entry.totalPaise += p.amountPaise;
    entry.count += 1;
    workerTotalsMap.set(p.collectedById, entry);
  }

  return res.json({
    accountingMonth: month,
    monthLabel: formatMonthLabel(month),
    closing,
    exceptions: closing?.exceptionsJson ? JSON.parse(closing.exceptionsJson) : [],
    workerTotals: Array.from(workerTotalsMap.values()),
    liveTransactionsCount: payments.length,
    liveTransactions: payments.slice(0, 50),
  });
});

router.post('/:month/prepare', async (req: AuthedRequest, res) => {
  try {
    const month = String(req.params.month);
    const closing = await prepareMonthEndClosing(month, req.authUser!.id, 'OWNER');
    return res.json({ closing });
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Preparation failed' });
  }
});

router.post('/:month/approve', async (req: AuthedRequest, res) => {
  try {
    const month = String(req.params.month);
    const closing = await approveMonthEndClosing(month, req.authUser!.id, req.ip);
    return res.json({ closing });
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Approval failed' });
  }
});

router.post('/:month/finalize', async (req: AuthedRequest, res) => {
  try {
    const month = String(req.params.month);
    const closing = await finalizeMonthEndClosing(month, req.authUser!.id, req.ip);
    return res.json({ closing });
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Finalization failed' });
  }
});

router.post('/:month/reopen', async (req: AuthedRequest, res) => {
  const parsed = z.object({ reason: z.string().trim().min(5) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Please provide a reason (min 5 characters).' });
  try {
    const month = String(req.params.month);
    const closing = await reopenMonthEndClosing(month, req.authUser!.id, parsed.data.reason, req.ip);
    return res.json({ closing });
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Reopen failed' });
  }
});

router.get('/:month/export', async (req: AuthedRequest, res) => {
  try {
    const month = String(req.params.month);
    const { buffer, filename } = await generateMonthlyClosingWorkbook(month, {
      allowDraft: req.query.preview === 'true',
    });
    await writeAuditLog({
      userId: req.authUser!.id,
      userRole: 'OWNER',
      actionType: 'EXCEL_EXPORTED',
      entityType: 'MonthlyClosing',
      entityId: month,
      newData: { filename },
      ipAddress: req.ip,
    });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(buffer);
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Excel export failed' });
  }
});

router.get('/:month/report-pdf', async (req: AuthedRequest, res) => {
  try {
    const month = String(req.params.month);
    const { generateMonthlyReportPdf } = await import('../services/monthlyReportService.ts');
    const { buffer, filename } = await generateMonthlyReportPdf(month);
    await writeAuditLog({
      userId: req.authUser!.id,
      userRole: 'OWNER',
      actionType: 'MONTHLY_REPORT_PDF_EXPORTED',
      entityType: 'MonthlyClosing',
      entityId: month,
      newData: { filename },
      ipAddress: req.ip,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(buffer);
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'PDF export failed' });
  }
});

export default router;
