import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, type AuthedRequest } from '../auth.ts';
import {
  applyGoogleSheetsRecovery,
  getGoogleSheetsStatusSummary,
  previewGoogleSheetsRecovery,
  retryFailedGoogleSheetsJobs,
  runFullGoogleSheetsSync,
  testGoogleSheetsConnection,
} from '../services/googleSheetsService.ts';

const router = Router();

// Strictly OWNER-ONLY: Workers and unauthenticated users cannot view status, trigger sync, or restore
router.use(requireAuth, requireRole('OWNER'));

router.get('/status', async (_req, res) => {
  try {
    const status = await getGoogleSheetsStatusSummary();
    return res.json(status);
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load Google Sheets sync status' });
  }
});

router.post('/test-connection', async (req: AuthedRequest, res) => {
  try {
    const result = await testGoogleSheetsConnection(req.authUser!.id);
    return res.json(result);
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Google Sheets connection test failed' });
  }
});

router.post('/sync-now', async (req: AuthedRequest, res) => {
  try {
    const summary = await runFullGoogleSheetsSync({
      triggeredByName: req.authUser!.fullName,
      actorId: req.authUser!.id,
      reason: 'Manual Owner Sync Now',
    });
    return res.json({ ok: true, summary });
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Google Sheets full sync failed' });
  }
});

router.post('/retry-failed', async (_req, res) => {
  try {
    const result = await retryFailedGoogleSheetsJobs();
    return res.json({ ok: true, result });
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Retry queue failed' });
  }
});

router.post('/recovery-preview', async (_req, res) => {
  try {
    const preview = await previewGoogleSheetsRecovery();
    return res.json({ preview });
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to inspect Google Sheets backup' });
  }
});

router.post('/recovery-apply', async (req: AuthedRequest, res) => {
  const schema = z.object({
    confirmPhrase: z.string().trim().min(5),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ error: 'Confirmation phrase is required.' });
  }

  try {
    const result = await applyGoogleSheetsRecovery({
      confirmPhrase: parsed.data.confirmPhrase,
      actorId: req.authUser!.id,
      ipAddress: req.ip,
    });
    return res.json({ ok: true, result });
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Google Sheets recovery failed' });
  }
});

export default router;
