import { Router } from 'express';
import { requireAuth, requireRole, type AuthedRequest } from '../auth.ts';
import { writeAuditLog } from '../audit.ts';
import { getISTParts, shiftYearMonth } from '../../shared/date.ts';
import { buildMonthlyReportData, generateMonthlyReportPdf } from '../services/monthlyReportService.ts';
import { generateMonthlyClosingWorkbook } from '../services/excelService.ts';

const router = Router();

router.use(requireAuth, requireRole('OWNER'));

router.get('/monthly', async (req: AuthedRequest, res) => {
  const ist = getISTParts();
  const defaultMonth = shiftYearMonth(ist.yearMonth, -1);
  const rawMonth = String(req.query.month || defaultMonth);
  const month = /^\d{4}-\d{2}$/.test(rawMonth) ? rawMonth : defaultMonth;
  const format = String(req.query.format || 'json').toLowerCase();

  try {
    if (format === 'pdf') {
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
    }

    if (format === 'xlsx' || format === 'excel') {
      const { buffer, filename } = await generateMonthlyClosingWorkbook(month, { allowDraft: true });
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
    }

    const report = await buildMonthlyReportData(month);
    return res.json({ report });
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to generate monthly report' });
  }
});

export default router;
