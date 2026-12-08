import { Router } from 'express';
import { requireAuth } from '../auth.ts';
import { getISTParts } from '../../shared/date.ts';
import { getMonthlyIndianCalendar } from '../services/indiaCalendarService.ts';

const router = Router();

router.use(requireAuth);

router.get('/holidays', async (req, res) => {
  const ist = getISTParts();
  const rawMonth = String(req.query.month || ist.yearMonth);
  const yearMonth = /^\d{4}-\d{2}$/.test(rawMonth) ? rawMonth : ist.yearMonth;
  const region = req.query.region === 'IN' ? 'IN' : 'IN-TN';
  const forceRefresh = req.query.refresh === 'true';

  try {
    const calendar = await getMonthlyIndianCalendar(yearMonth, {
      forceRefresh,
      region,
    });
    return res.json(calendar);
  } catch (err) {
    return res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to load Indian calendar holidays',
    });
  }
});

export default router;
