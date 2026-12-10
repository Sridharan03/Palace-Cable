import './src/server/env.ts';
import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import { execFileSync } from 'child_process';
import http from 'http';
import path from 'path';
import fs from 'fs';

import { verifyMutationSecurity } from './src/server/auth.ts';
import {
  assertPostgresEnvConfigured,
  getDatabaseConnectionMessage,
  getDatabaseHealthState,
  getDbUnavailableHttpStatus,
  getPrisma,
  isDatabaseConnectionError,
  isPostgresConfigured,
  markDatabaseConnected,
  markDatabaseDisconnected,
  resetPrismaClient,
  testDatabaseConnection,
} from './src/server/db.ts';
import {
  ensurePermanentCustomerDatasetLoaded,
  ensurePermanentInternetDatasetLoaded,
  ensureProductionBootstrap,
  repairIncompleteInitialSeed,
  runSeed,
} from './prisma/seed.ts';
import authRoutes from './src/server/routes/authRoutes.ts';
import dashboardRoutes from './src/server/routes/dashboardRoutes.ts';
import customerRoutes from './src/server/routes/customerRoutes.ts';
import planRoutes from './src/server/routes/planRoutes.ts';
import paymentRoutes from './src/server/routes/paymentRoutes.ts';
import ledgerRoutes from './src/server/routes/ledgerRoutes.ts';
import closingRoutes from './src/server/routes/closingRoutes.ts';
import adminRoutes from './src/server/routes/adminRoutes.ts';
import googleSheetsRoutes from './src/server/routes/googleSheetsRoutes.ts';
import whatsappRoutes from './src/server/routes/whatsappRoutes.ts';
import aiRoutes from './src/server/routes/aiRoutes.ts';
import cronRoutes from './src/server/routes/cronRoutes.ts';
import reportRoutes from './src/server/routes/reportRoutes.ts';
import calendarRoutes from './src/server/routes/calendarRoutes.ts';
import historicalImportRoutes from './src/server/routes/historicalImportRoutes.ts';
import { catchUpMonthlyCycle, startMonthlyCycleScheduler } from './src/server/services/monthlyResetService.ts';
import {
  getGoogleSheetsConfigStatus,
  reconcileGoogleSheetsOnStartup,
  startGoogleSheetsSyncWorker,
} from './src/server/services/googleSheetsService.ts';

async function ensureMigrationsApplied() {
  assertPostgresEnvConfigured();
  await testDatabaseConnection(3, 1500);

  const prisma = getPrisma();
  let schemaReady = false;
  try {
    const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename = 'User'
    `;
    if (tables.length > 0) {
      await prisma.businessSettings.findFirst({ select: { id: true, whatsappBusinessNumber: true } });
      await prisma.customer.findFirst({ select: { id: true, whatsappConsentAt: true, lastPaymentDate: true, nextPaymentDueDate: true } });
      await prisma.billingPeriod.findFirst({ select: { id: true } });
      await prisma.calendarHolidayCache.findFirst({ select: { id: true } });
      await prisma.paymentReversal.findFirst({ select: { id: true } });
      await prisma.googleSheetSyncJob.findFirst({ select: { id: true } });
      await prisma.googleSheetSyncState.findFirst({ select: { id: true } });
      await prisma.historicalImportBatch.findFirst({ select: { id: true } });
      await prisma.invoice.findFirst({ select: { id: true, serviceScope: true, isHistorical: true } });
      schemaReady = true;
    }
  } catch (err) {
    if (isDatabaseConnectionError(err)) {
      throw err;
    }
    schemaReady = false;
  }

  if (!schemaReady) {
    console.log('[CableNet] Applying PostgreSQL migrations via prisma migrate deploy...');
    const prismaBin = path.resolve(process.cwd(), 'node_modules', '.bin', 'prisma');
    execFileSync(prismaBin, ['migrate', 'deploy'], {
      cwd: process.cwd(),
      stdio: 'inherit',
      env: { ...process.env },
    });
    await resetPrismaClient();
  }
}

async function bootstrapDatabase() {
  await ensureMigrationsApplied();
  const prisma = getPrisma();
  const isProduction = process.env.NODE_ENV === 'production';
  const userCount = await prisma.user.count();

  if (userCount === 0) {
    if (!isProduction && process.env.RUN_DEMO_SEED === 'true') {
      console.log('[CableNet] Empty PostgreSQL database with RUN_DEMO_SEED=true — running development seed...');
      await runSeed();
    } else {
      console.log('[CableNet] Empty PostgreSQL database — initializing roles, settings, and auth accounts.');
      await ensureProductionBootstrap();
    }
  } else if (!isProduction && process.env.RUN_DEMO_SEED === 'true') {
    const repaired = await repairIncompleteInitialSeed().catch((err) => {
      console.error('[CableNet] Seed repair check failed:', err);
      return { restored: 0, totalCustomers: 0 };
    });
    if (repaired.restored > 0) {
      console.log(`[CableNet] Restored ${repaired.restored} missing customer records (total: ${repaired.totalCustomers}).`);
    }
  }

  if (process.env.SKIP_INITIAL_DATASET_BOOTSTRAP !== 'true') {
    const datasetRes = await ensurePermanentCustomerDatasetLoaded();
    if (datasetRes.imported) {
      console.log(`[CableNet] Permanently loaded ${datasetRes.customersCount} Cable TV customers into PostgreSQL.`);
    }
    const internetRes = await ensurePermanentInternetDatasetLoaded();
    if (internetRes.imported) {
      console.log(`[CableNet] Permanently loaded ${internetRes.internetCustomersCount} Internet broadband customers into PostgreSQL.`);
    }
  }
}

function resolveServerPort(): number {
  const portFlagIdx = process.argv.indexOf('--port');
  if (portFlagIdx !== -1 && process.argv[portFlagIdx + 1]) {
    const cliPort = Number(process.argv[portFlagIdx + 1]);
    if (Number.isInteger(cliPort) && cliPort > 0) return cliPort;
  }
  if (
    process.env.NGINX_PORT &&
    process.env.PORT &&
    process.env.PORT === process.env.NGINX_PORT
  ) {
    return Number(process.env.DEFAULT_APP_PORT || 3000);
  }
  return Number(process.env.PORT || process.env.DEFAULT_APP_PORT || 3000);
}

async function startServer() {
  const isProduction = process.env.NODE_ENV === 'production';
  const strictDbStartup = isProduction || process.env.REQUIRE_DB_ON_STARTUP === 'true';
  let databaseReady = false;

  try {
    await bootstrapDatabase();
    databaseReady = true;
  } catch (err) {
    markDatabaseDisconnected(err);
    const message = getDatabaseConnectionMessage(err);
    console.error(`[CableNet FATAL] PostgreSQL startup validation failed: ${message}`);
    if (strictDbStartup) {
      throw new Error(message);
    }
    console.warn(
      '[CableNet] Running in degraded non-production mode without PostgreSQL; API routes will return 503 DATABASE_UNAVAILABLE instead of fallback or empty data.'
    );
  }

  const app = express();
  const httpServer = http.createServer(app);
  const PORT = resolveServerPort();

  app.set('trust proxy', 1);
  app.use(cookieParser());
  app.use(express.json({ limit: '15mb' }));
  app.use(express.urlencoded({ extended: true }));

  // Basic security headers & CSRF origin check on /api mutations
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use('/api', (req, res, next) => verifyMutationSecurity(req, res, next));

  app.get('/api/health', async (_req, res) => {
    const sheetsCfg = getGoogleSheetsConfigStatus();
    if (!isPostgresConfigured()) {
      const msg = getDatabaseConnectionMessage();
      markDatabaseDisconnected(new Error(msg));
      return res.status(getDbUnavailableHttpStatus()).json({
        status: 'unavailable',
        code: 'DATABASE_UNAVAILABLE',
        database: 'postgresql',
        connected: false,
        error: msg,
        googleSheets: {
          configured: sheetsCfg.configured,
          maskedSpreadsheetId: sheetsCfg.maskedSpreadsheetId,
        },
        app: 'CableNet Manager',
        timezone: 'Asia/Kolkata',
      });
    }

    try {
      await getPrisma().$queryRaw`SELECT 1`;
      markDatabaseConnected();
      return res.json({
        status: 'ok',
        database: 'postgresql',
        connected: true,
        googleSheets: {
          configured: sheetsCfg.configured,
          maskedSpreadsheetId: sheetsCfg.maskedSpreadsheetId,
        },
        app: 'CableNet Manager',
        timezone: 'Asia/Kolkata',
      });
    } catch (err) {
      markDatabaseDisconnected(err);
      return res.status(getDbUnavailableHttpStatus()).json({
        status: 'unavailable',
        code: 'DATABASE_UNAVAILABLE',
        database: 'postgresql',
        connected: false,
        error: getDatabaseConnectionMessage(err),
        googleSheets: {
          configured: sheetsCfg.configured,
          maskedSpreadsheetId: sheetsCfg.maskedSpreadsheetId,
        },
        app: 'CableNet Manager',
        timezone: 'Asia/Kolkata',
      });
    }
  });

  // Fail loudly on all other /api routes if PostgreSQL is not configured
  app.use('/api', (req, res, next) => {
    if (req.path === '/health') return next();
    if (!isPostgresConfigured()) {
      const health = getDatabaseHealthState();
      return res.status(getDbUnavailableHttpStatus()).json({
        error: health.lastError || getDatabaseConnectionMessage(),
        code: 'DATABASE_UNAVAILABLE',
        database: 'postgresql',
      });
    }
    return next();
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/dashboard', dashboardRoutes);
  app.use('/api/customers', customerRoutes);
  app.use('/api/plans', planRoutes);
  app.use('/api/payments', paymentRoutes);
  app.use('/api/ledger', ledgerRoutes);
  app.use('/api/closings', closingRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/admin/google-sheets', googleSheetsRoutes);
  app.use('/api/whatsapp', whatsappRoutes);
  app.use('/api/ai', aiRoutes);
  app.use('/api/cron', cronRoutes);
  app.use('/api/reports', reportRoutes);
  app.use('/api/calendar', calendarRoutes);
  app.use('/api/historical-import', historicalImportRoutes);

  // Return JSON 404 for unknown /api routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  // Global API error handler translating PostgreSQL disconnections into DATABASE_UNAVAILABLE
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    if (isDatabaseConnectionError(err)) {
      markDatabaseDisconnected(err);
      console.error(`[CableNet DB Error] ${req.method} ${req.originalUrl}:`, getDatabaseConnectionMessage(err));
      return res.status(getDbUnavailableHttpStatus()).json({
        error: getDatabaseConnectionMessage(err),
        code: 'DATABASE_UNAVAILABLE',
        database: 'postgresql',
      });
    }
    console.error(`[CableNet API Error] ${req.method} ${req.originalUrl}:`, err);
    if (req.originalUrl.startsWith('/api')) {
      return res.status(500).json({ error: 'Internal server error' });
    }
    return res.status(500).send('Internal server error');
  });

  const isProd = isProduction && fs.existsSync(path.resolve(process.cwd(), 'dist', 'index.html'));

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
    console.log(
      `CableNet Manager server running on http://0.0.0.0:${PORT} (PostgreSQL ${databaseReady ? 'Connected' : 'Unavailable'})`
    );
    if (databaseReady) {
      void catchUpMonthlyCycle().catch((err) => {
        console.error('[Monthly Cycle] Startup catch-up error:', err);
      });
      startMonthlyCycleScheduler();
      startGoogleSheetsSyncWorker();
      void reconcileGoogleSheetsOnStartup().catch((err) => {
        console.error('[GoogleSheets] Startup reconciliation error:', err);
      });
    }
  });
}

startServer().catch((err) => {
  console.error('Failed to start CableNet Manager server:', err instanceof Error ? err.message : err);
  process.exit(1);
});
