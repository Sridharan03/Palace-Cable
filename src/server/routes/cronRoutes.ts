import crypto from 'crypto';
import { Router, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, type AuthedRequest } from '../auth.ts';
import { getISTParts, shiftYearMonth } from '../../shared/date.ts';
import { autoCloseMonth, getMonthlyCycleOverview } from '../services/monthlyClosingService.ts';
import { catchUpMonthlyCycle, startNewBillingPeriod } from '../services/monthlyResetService.ts';
import { runScheduledBackupIfDue } from '../services/backupService.ts';

const router = Router();

function requireOwnerOrCronSecret(req: AuthedRequest, res: Response, next: NextFunction) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const authHeader = req.headers.authorization;
  if (cronSecret && authHeader?.startsWith('Bearer ')) {
    const provided = authHeader.slice(7).trim();
    const a = Buffer.from(provided);
    const b = Buffer.from(cronSecret);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return next();
    }
  }
  return requireAuth(req, res, () => requireRole('OWNER')(req, res, next));
}

router.get('/status', requireAuth, requireRole('OWNER'), async (_req, res) => {
  try {
    const overview = await getMonthlyCycleOverview();
    return res.json(overview);
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load cycle status' });
  }
});

router.post('/monthly-close', requireOwnerOrCronSecret, async (req: AuthedRequest, res) => {
  const schema = z.object({
    billingPeriod: z.string().regex(/^\d{4}-\d{2}$/).optional(),
    reason: z.string().trim().max(250).optional(),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid billingPeriod format (expected YYYY-MM).' });
  }

  try {
    const ist = getISTParts();
    const targetPeriod = parsed.data.billingPeriod || shiftYearMonth(ist.yearMonth, -1);
    const result = await autoCloseMonth(targetPeriod, {
      actorId: req.authUser?.id ?? null,
      actorRole: req.authUser ? 'OWNER' : 'SYSTEM',
      reason: parsed.data.reason,
    });
    return res.json({ result });
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Monthly closing failed' });
  }
});

router.post('/monthly-start', requireOwnerOrCronSecret, async (req: AuthedRequest, res) => {
  const schema = z.object({
    billingPeriod: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid billingPeriod format (expected YYYY-MM).' });
  }

  try {
    const ist = getISTParts();
    const targetPeriod = parsed.data.billingPeriod || ist.yearMonth;
    const result = await startNewBillingPeriod(targetPeriod, {
      actorId: req.authUser?.id ?? null,
      actorRole: req.authUser ? 'OWNER' : 'SYSTEM',
      closePreviousIfOpen: true,
    });

    return res.json({ result });
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Monthly start failed' });
  }
});

router.post('/catch-up', requireOwnerOrCronSecret, async (_req, res) => {
  try {
    const result = await catchUpMonthlyCycle();
    return res.json({ result });
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : 'Monthly cycle catch-up failed' });
  }
});

router.post('/backup', requireOwnerOrCronSecret, async (req: AuthedRequest, res) => {
  try {
    const force = req.body?.force === true;
    const result = await runScheduledBackupIfDue(force);
    return res.json({ result });
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : 'Scheduled backup failed' });
  }
});

export default router;
