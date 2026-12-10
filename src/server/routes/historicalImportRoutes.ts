import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { requireAuth, requireRole, type AuthedRequest } from '../auth.ts';
import { writeAuditLog } from '../audit.ts';
import {
  executeHistoricalImportBatch,
  fetchGoogleSheetAndCreatePreview,
  getHistoricalBatchDetail,
  getHistoricalReportsData,
  getHistoricalSourcesInfo,
  listHistoricalImportBatches,
  parseHistoricalUploadBuffer,
  createHistoricalPreviewFromGrid,
  updateHistoricalEntryOverride,
} from '../services/historicalImportService.ts';
import { generateHistoricalReportsWorkbook } from '../services/excelService.ts';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

// Strictly Owner-only for all Historical Billing & Payment Import operations
router.use(requireAuth, requireRole('OWNER'));

router.get('/sources', async (_req, res) => {
  return res.json(getHistoricalSourcesInfo());
});

router.post('/google-sheets/fetch', async (req: AuthedRequest, res) => {
  const schema = z.object({
    serviceType: z.enum(['CABLE', 'INTERNET']),
    spreadsheetId: z.string().trim().optional(),
    sheetTabName: z.string().trim().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid request' });
  }

  try {
    const result = await fetchGoogleSheetAndCreatePreview({
      serviceType: parsed.data.serviceType,
      spreadsheetId: parsed.data.spreadsheetId,
      sheetTabName: parsed.data.sheetTabName,
      actorId: req.authUser!.id,
    });
    return res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to fetch historical Google Sheet';
    const status = /permission denied|not configured|not found/i.test(msg) ? 400 : 400;
    return res.status(status).json({ error: msg });
  }
});

router.post('/upload/preview', upload.single('file'), async (req: AuthedRequest, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Please select an Excel (.xlsx) or CSV (.csv) file to upload.' });
    }
    const ext = req.file.originalname.toLowerCase();
    if (!ext.endsWith('.xlsx') && !ext.endsWith('.xls') && !ext.endsWith('.csv')) {
      return res.status(400).json({ error: 'Only .xlsx, .xls, and .csv files are supported.' });
    }

    const serviceRaw = String(req.body?.serviceType || '').toUpperCase();
    if (serviceRaw !== 'CABLE' && serviceRaw !== 'INTERNET') {
      return res.status(400).json({ error: 'Please select Service Type: CABLE or INTERNET.' });
    }
    const sheetTabName = req.body?.sheetTabName ? String(req.body.sheetTabName).trim() : undefined;

    const parsedGrid = await parseHistoricalUploadBuffer(req.file.buffer, req.file.originalname, sheetTabName);
    const result = await createHistoricalPreviewFromGrid({
      sourceType: ext.endsWith('.csv') ? 'CSV_UPLOAD' : 'EXCEL_UPLOAD',
      serviceType: serviceRaw,
      fileName: req.file.originalname.replace(/[^\w.\-() ]+/g, '_'),
      sheetTabName: parsedGrid.selectedTab,
      grid: parsedGrid.grid,
      actorId: req.authUser!.id,
    });

    return res.json({
      ...result,
      sheetMeta: {
        spreadsheetTitle: req.file.originalname,
        sheetTitles: parsedGrid.sheetTitles,
        selectedTab: parsedGrid.selectedTab,
        readOnly: true,
      },
    });
  } catch (err) {
    return res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to parse uploaded historical spreadsheet.',
    });
  }
});

router.get('/batches', async (_req, res) => {
  const data = await listHistoricalImportBatches();
  return res.json(data);
});

router.get('/batches/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Invalid batch ID' });
  }
  try {
    const detail = await getHistoricalBatchDetail(id);
    return res.json(detail);
  } catch (err) {
    return res.status(404).json({ error: err instanceof Error ? err.message : 'Batch not found' });
  }
});

router.patch('/batches/:id/entries/:entryId', async (req: AuthedRequest, res) => {
  const batchId = Number(req.params.id);
  const entryId = Number(req.params.entryId);
  if (!Number.isInteger(batchId) || !Number.isInteger(entryId)) {
    return res.status(400).json({ error: 'Invalid batch or entry ID' });
  }

  const schema = z.object({
    matchedCustomerId: z.number().int().positive().nullable().optional(),
    applyCustomerMatchToSameRow: z.boolean().optional(),
    originalBillRupees: z.number().min(0).optional(),
    paidAmountRupees: z.number().min(0).optional(),
    interpretedStatus: z.enum(['PAID', 'UNPAID', 'DEACTIVATED', 'NEEDS_REVIEW']).optional(),
    collectorTag: z.enum(['B', 'N']).nullable().optional(),
    skipImport: z.boolean().optional(),
    notes: z.string().trim().max(300).nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid entry update' });
  }

  try {
    const d = parsed.data;
    const resData = await updateHistoricalEntryOverride({
      batchId,
      entryId,
      matchedCustomerId: d.matchedCustomerId,
      applyCustomerMatchToSameRow: d.applyCustomerMatchToSameRow,
      originalBillPaise: d.originalBillRupees !== undefined ? Math.round(d.originalBillRupees * 100) : undefined,
      paidAmountPaise: d.paidAmountRupees !== undefined ? Math.round(d.paidAmountRupees * 100) : undefined,
      interpretedStatus: d.interpretedStatus,
      collectorTag: d.collectorTag,
      skipImport: d.skipImport,
      notes: d.notes,
    });
    return res.json(resData);
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update preview entry' });
  }
});

router.post('/batches/:id/approve', async (req: AuthedRequest, res) => {
  const batchId = Number(req.params.id);
  if (!Number.isInteger(batchId) || batchId <= 0) {
    return res.status(400).json({ error: 'Invalid batch ID' });
  }

  const approved = Boolean(req.body?.approved);
  if (!approved) {
    return res.status(400).json({ error: 'Owner approval confirmation is required to execute historical import.' });
  }

  try {
    const result = await executeHistoricalImportBatch({
      batchId,
      ownerId: req.authUser!.id,
      approved: true,
      autoCreateUnmatched: req.body?.autoCreateUnmatched !== false,
      ipAddress: req.ip,
    });
    return res.json(result);
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Historical import failed' });
  }
});

router.get('/reports', async (req, res) => {
  const serviceTypeRaw = String(req.query.serviceType || 'ALL').toUpperCase();
  const serviceType =
    serviceTypeRaw === 'CABLE' || serviceTypeRaw === 'INTERNET' ? serviceTypeRaw : 'ALL';
  const month = req.query.month ? String(req.query.month) : undefined;
  const collectorRaw = String(req.query.collector || 'ALL').toUpperCase();
  const collector =
    collectorRaw === 'B' || collectorRaw === 'N' || collectorRaw === 'UNASSIGNED'
      ? collectorRaw
      : 'ALL';

  const reports = await getHistoricalReportsData({ serviceType, month, collector });
  return res.json({ reports });
});

router.get('/reports/export', async (req: AuthedRequest, res) => {
  const serviceTypeRaw = String(req.query.serviceType || 'ALL').toUpperCase();
  const serviceType =
    serviceTypeRaw === 'CABLE' || serviceTypeRaw === 'INTERNET' ? serviceTypeRaw : 'ALL';
  const month = req.query.month ? String(req.query.month) : undefined;
  const collectorRaw = String(req.query.collector || 'ALL').toUpperCase();
  const collector =
    collectorRaw === 'B' || collectorRaw === 'N' || collectorRaw === 'UNASSIGNED'
      ? collectorRaw
      : 'ALL';

  const { buffer, filename } = await generateHistoricalReportsWorkbook({ serviceType, month, collector });

  await writeAuditLog({
    userId: req.authUser!.id,
    userRole: 'OWNER',
    actionType: 'HISTORICAL_REPORTS_EXPORTED',
    entityType: 'HistoricalImport',
    entityId: filename,
    newData: { serviceType, month: month || 'ALL', collector },
    ipAddress: req.ip,
  });

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  return res.send(buffer);
});

export default router;
