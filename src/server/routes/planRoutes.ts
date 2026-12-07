import { Router } from 'express';
import { z } from 'zod';
import { getPrisma } from '../db.ts';
import { requireAuth, requireRole, type AuthedRequest } from '../auth.ts';
import { writeAuditLog } from '../audit.ts';
import { rupeesToPaise } from '../../shared/date.ts';

const router = Router();

const planSchema = z.object({
  serviceType: z.enum(['CABLE', 'INTERNET']),
  name: z.string().trim().min(2),
  speed: z.string().trim().optional().nullable(),
  monthlyPriceRupees: z.number().min(0),
  description: z.string().trim().optional().nullable(),
  isActive: z.boolean().default(true),
});

router.get('/', requireAuth, async (_req, res) => {
  const prisma = getPrisma();
  const plans = await prisma.servicePlan.findMany({
    orderBy: [{ serviceType: 'asc' }, { monthlyPricePaise: 'asc' }],
  });
  return res.json({ plans });
});

router.post('/', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const parsed = planSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid plan' });

  const prisma = getPrisma();
  const d = parsed.data;
  const plan = await prisma.servicePlan.create({
    data: {
      serviceType: d.serviceType,
      name: d.name,
      speed: d.serviceType === 'INTERNET' ? (d.speed || null) : null,
      monthlyPricePaise: rupeesToPaise(d.monthlyPriceRupees),
      description: d.description || null,
      isActive: d.isActive,
    },
  });

  await writeAuditLog({
    userId: req.authUser!.id,
    userRole: 'OWNER',
    actionType: 'PLAN_CREATED',
    entityType: 'ServicePlan',
    entityId: plan.id,
    newData: plan,
    ipAddress: req.ip,
  });

  return res.status(201).json({ plan });
});

router.put('/:id', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const parsed = planSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid plan' });

  const prisma = getPrisma();
  const existing = await prisma.servicePlan.findUnique({ where: { id } });
  if (!existing) return res.status(404).json({ error: 'Service plan not found' });

  const d = parsed.data;
  const plan = await prisma.servicePlan.update({
    where: { id },
    data: {
      serviceType: d.serviceType,
      name: d.name,
      speed: d.serviceType === 'INTERNET' ? (d.speed || null) : null,
      monthlyPricePaise: rupeesToPaise(d.monthlyPriceRupees),
      description: d.description || null,
      isActive: d.isActive,
    },
  });

  await writeAuditLog({
    userId: req.authUser!.id,
    userRole: 'OWNER',
    actionType: 'PLAN_UPDATED',
    entityType: 'ServicePlan',
    entityId: plan.id,
    previousData: existing,
    newData: plan,
    ipAddress: req.ip,
  });

  return res.json({ plan });
});

router.patch('/:id/toggle', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const prisma = getPrisma();
  const existing = await prisma.servicePlan.findUnique({ where: { id } });
  if (!existing) return res.status(404).json({ error: 'Service plan not found' });

  const plan = await prisma.servicePlan.update({
    where: { id },
    data: { isActive: !existing.isActive },
  });

  await writeAuditLog({
    userId: req.authUser!.id,
    userRole: 'OWNER',
    actionType: 'PLAN_TOGGLED',
    entityType: 'ServicePlan',
    entityId: plan.id,
    previousData: { isActive: existing.isActive },
    newData: { isActive: plan.isActive },
    ipAddress: req.ip,
  });

  return res.json({ plan });
});

export default router;
