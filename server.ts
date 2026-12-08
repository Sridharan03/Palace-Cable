import express from 'express';
import cookieParser from 'cookie-parser';
import { execFileSync } from 'child_process';
import http from 'http';
import path from 'path';
import fs from 'fs';
import dotenv from 'dotenv';

dotenv.config();
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = 'file:./cablenet.db';
}

import { verifyMutationSecurity } from './src/server/auth.ts';
import { getPrisma, resetPrismaClient } from './src/server/db.ts';
import { repairIncompleteInitialSeed, runSeed } from './prisma/seed.ts';
import authRoutes from './src/server/routes/authRoutes.ts';
import dashboardRoutes from './src/server/routes/dashboardRoutes.ts';
import customerRoutes from './src/server/routes/customerRoutes.ts';
import planRoutes from './src/server/routes/planRoutes.ts';
import paymentRoutes from './src/server/routes/paymentRoutes.ts';
import ledgerRoutes from './src/server/routes/ledgerRoutes.ts';
import closingRoutes from './src/server/routes/closingRoutes.ts';
import adminRoutes from './src/server/routes/adminRoutes.ts';
import whatsappRoutes from './src/server/routes/whatsappRoutes.ts';
import aiRoutes from './src/server/routes/aiRoutes.ts';
import cronRoutes from './src/server/routes/cronRoutes.ts';
import reportRoutes from './src/server/routes/reportRoutes.ts';
import calendarRoutes from './src/server/routes/calendarRoutes.ts';
import { startWhatsAppScheduler } from './src/server/services/whatsappService.ts';
import { catchUpMonthlyCycle } from './src/server/services/monthlyResetService.ts';

async function ensureMigrationsApplied() {
  const prisma = getPrisma();
  let schemaReady = false;
  try {
    const tables = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='User'"
    );
    if (tables.length > 0) {
      // Also verify latest columns & tables exist
      await prisma.businessSettings.findFirst({ select: { id: true, whatsappBusinessNumber: true } });
      await prisma.customer.findFirst({ select: { id: true, whatsappConsentAt: true, lastPaymentDate: true, nextPaymentDueDate: true } });
      await prisma.billingPeriod.findFirst({ select: { id: true } });
      await prisma.calendarHolidayCache.findFirst({ select: { id: true } });
      await prisma.paymentReversal.findFirst({ select: { id: true } });
      schemaReady = true;
    }
  } catch {
    schemaReady = false;
  }

  if (!schemaReady) {
    console.log('[CableNet] Initializing/migrating SQLite schema...');
    const prismaBin = path.resolve(process.cwd(), 'node_modules', '.bin', 'prisma');
    execFileSync(prismaBin, ['migrate', 'deploy'], {
      cwd: process.cwd(),
      stdio: 'inherit',
      env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL || 'file:./cablenet.db' },
    });
    await resetPrismaClient();
  }
}

async function bootstrapDatabase() {
  await ensureMigrationsApplied();
  const prisma = getPrisma();
  const userCount = await prisma.user.count().catch(() => 0);
  if (userCount === 0) {
    console.log('[CableNet] Empty database detected — running initial seed...');
    await runSeed();
  } else {
    const repaired = await repairIncompleteInitialSeed().catch((err) => {
      console.error('[CableNet] Seed repair check failed:', err);
      return { restored: 0, totalCustomers: 0 };
    });
    if (repaired.restored > 0) {
      console.log(`[CableNet] Restored ${repaired.restored} missing customer records (total: ${repaired.totalCustomers}).`);
    }
  }
}

async function startServer() {
  await bootstrapDatabase();

  const app = express();
  const httpServer = http.createServer(app);
  const PORT = Number(process.env.PORT || 3000);

  app.set('trust proxy', 1);
  app.use(cookieParser());
  app.use(
    express.json({
      limit: '15mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );
  app.use(express.urlencoded({ extended: true }));

  // Basic security headers & CSRF origin check on /api mutations
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use('/api', (req, res, next) => {
    // Meta webhook POST authenticates via X-Hub-Signature-256 instead of browser headers
    if (req.path === '/whatsapp/webhook') return next();
    return verifyMutationSecurity(req, res, next);
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', app: 'CableNet Manager', timezone: 'Asia/Kolkata' });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/dashboard', dashboardRoutes);
  app.use('/api/customers', customerRoutes);
  app.use('/api/plans', planRoutes);
  app.use('/api/payments', paymentRoutes);
  app.use('/api/ledger', ledgerRoutes);
  app.use('/api/closings', closingRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/whatsapp', whatsappRoutes);
  app.use('/api/ai', aiRoutes);
  app.use('/api/cron', cronRoutes);
  app.use('/api/reports', reportRoutes);
  app.use('/api/calendar', calendarRoutes);

  // Return JSON 404 for unknown /api routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve(process.cwd(), 'dist', 'index.html'));

  if (!isProd) {
    if (process.env.DISABLE_HMR === undefined) {
      process.env.DISABLE_HMR = 'true';
    }
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: disableHmr ? false : { server: httpServer },
        hmr: disableHmr ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`CableNet Manager server running on http://0.0.0.0:${PORT}`);
    void catchUpMonthlyCycle().catch((err) => {
      console.error('[Monthly Cycle] Startup catch-up error:', err);
    });
    startWhatsAppScheduler();
  });
}

startServer().catch((err) => {
  console.error('Failed to start CableNet Manager server:', err);
  process.exit(1);
});
