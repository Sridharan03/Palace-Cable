import './env.ts';
import { PrismaClient } from '@prisma/client';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { createMockPrismaClient } from './mockPrisma.ts';

export interface DatabaseHealthState {
  provider: 'PostgreSQL' | 'In-Memory Mock';
  configured: boolean;
  connected: boolean;
  mocked: boolean;
  lastCheckedAt: string | null;
  lastError: string | null;
}

const healthState: DatabaseHealthState = {
  provider: 'PostgreSQL',
  configured: isPostgresConfigured(),
  connected: false,
  mocked: false,
  lastCheckedAt: null,
  lastError: null,
};

export function isPostgresConfigured(): boolean {
  const dbUrl = (process.env.DATABASE_URL || '').trim();
  return dbUrl.startsWith('postgres://') || dbUrl.startsWith('postgresql://');
}

export function isStrictPostgresMode(): boolean {
  if (process.env.REQUIRE_DB_ON_STARTUP === 'true') return true;
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_MOCK_DB !== 'true') {
    return true;
  }
  return false;
}

export function getDatabaseProviderLabel(): string {
  if (usingMockDb) return 'In-Memory Mock (Temporary — Not Persistent)';
  const dbUrl = (process.env.DATABASE_URL || '').trim().toLowerCase();
  if (dbUrl.includes('neon.tech')) return 'Neon PostgreSQL';
  if (dbUrl.includes('render.com')) return 'Render PostgreSQL';
  if (dbUrl.includes('supabase.co') || dbUrl.includes('supabase.com')) return 'Supabase PostgreSQL';
  return 'PostgreSQL';
}

export function assertPostgresEnvConfigured(): void {
  const dbUrl = (process.env.DATABASE_URL || '').trim();
  if (!dbUrl) {
    throw new Error(
      'DATABASE_URL environment variable is missing. Configure your production PostgreSQL connection string (Neon / Render PostgreSQL) to prevent data loss.'
    );
  }
  if (!isPostgresConfigured()) {
    throw new Error(
      'Invalid DATABASE_URL protocol. CableNet Manager supports PostgreSQL only (expected postgresql:// or postgres://).'
    );
  }
}

export function ciContains(value: string) {
  return { contains: value, mode: 'insensitive' as const };
}

export function isDatabaseConnectionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const anyErr = err as { name?: string; code?: string; message?: string };
  const name = String(anyErr.name || '');
  const code = String(anyErr.code || '');
  const msg = String(anyErr.message || '');

  if (name === 'PrismaClientInitializationError' || name === 'PrismaClientRustPanicError') {
    return true;
  }
  if (['P1000', 'P1001', 'P1002', 'P1003', 'P1008', 'P1011', 'P1017'].includes(code)) {
    return true;
  }
  return (
    msg.includes('Environment variable not found: DATABASE_URL') ||
    msg.includes("Can't reach database server") ||
    msg.includes('Connection terminated unexpectedly') ||
    msg.includes('Server has closed the connection') ||
    msg.includes('ECONNREFUSED') ||
    msg.includes('ENOTFOUND') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('DATABASE_URL environment variable is missing') ||
    msg.includes('Invalid DATABASE_URL protocol') ||
    msg.includes('Unable to connect to PostgreSQL database')
  );
}

export function getDatabaseConnectionMessage(err?: unknown): string {
  if (!isPostgresConfigured()) {
    if (isStrictPostgresMode()) {
      return 'PostgreSQL DATABASE_URL is missing in production. Refusing temporary in-memory fallback to prevent data loss.';
    }
    return 'PostgreSQL database is not configured. Using local in-memory preview store.';
  }
  if (err instanceof Error && err.message) {
    // Strip any accidental connection URI credentials before returning to API/logs
    const sanitized = err.message.replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '[REDACTED_POSTGRES_URL]');
    if (sanitized.includes("Can't reach database server") || sanitized.includes('ECONNREFUSED')) {
      return 'PostgreSQL database server is unreachable. Verify PostgreSQL connectivity and DATABASE_URL/DIRECT_URL settings.';
    }
    return `PostgreSQL database connection unavailable: ${sanitized.slice(0, 240)}`;
  }
  return 'PostgreSQL database is currently unavailable.';
}

export function markDatabaseConnected(): void {
  healthState.provider = usingMockDb ? 'In-Memory Mock' : 'PostgreSQL';
  healthState.configured = isPostgresConfigured();
  healthState.connected = true;
  healthState.mocked = usingMockDb;
  healthState.lastCheckedAt = new Date().toISOString();
  healthState.lastError = null;
}

export function markDatabaseDisconnected(err?: unknown): void {
  healthState.provider = usingMockDb ? 'In-Memory Mock' : 'PostgreSQL';
  healthState.configured = isPostgresConfigured();
  healthState.connected = usingMockDb;
  healthState.mocked = usingMockDb;
  healthState.lastCheckedAt = new Date().toISOString();
  healthState.lastError = getDatabaseConnectionMessage(err);
}

export function getDatabaseHealthState(): DatabaseHealthState {
  return {
    ...healthState,
    configured: isPostgresConfigured(),
    mocked: usingMockDb,
  };
}

export function getDbUnavailableHttpStatus(): number {
  // AI Studio's preview nginx intercepts 502/503/504 responses and replaces JSON bodies with warmup.html (200 OK text/html).
  return process.env.NGINX_PORT ? 500 : 503;
}

let prismaInstance: PrismaClient | null = null;
let mockPrismaInstance: PrismaClient | null = null;
let usingMockDb = false;

export function isUsingMockDatabase(): boolean {
  return usingMockDb;
}

export function activateMockDatabase(reason?: string): PrismaClient {
  if (isStrictPostgresMode()) {
    throw new Error(
      `Refusing to activate ephemeral in-memory mock database in production/strict mode${reason ? ` (${reason})` : ''}. Configure DATABASE_URL for permanent PostgreSQL storage.`
    );
  }
  if (!usingMockDb) {
    console.warn(`[CableNet] Database not connected — using non-persistent local in-memory preview store${reason ? ` (${reason})` : ''}`);
  }
  usingMockDb = true;
  if (!mockPrismaInstance) {
    mockPrismaInstance = createMockPrismaClient();
  }
  prismaInstance = mockPrismaInstance;
  markDatabaseConnected();
  return mockPrismaInstance;
}

function ensurePrismaClientGenerated(): void {
  const generatedEntry = path.resolve(process.cwd(), 'node_modules', '.prisma', 'client', 'index.js');
  if (!fs.existsSync(generatedEntry)) {
    console.log('[CableNet DB] Prisma client not initialized — running prisma generate...');
    const prismaBin = path.resolve(process.cwd(), 'node_modules', '.bin', 'prisma');
    execFileSync(prismaBin, ['generate'], {
      cwd: process.cwd(),
      stdio: 'inherit',
      env: { ...process.env },
    });
  }
}

export function getPrisma(): PrismaClient {
  if (usingMockDb) {
    if (!mockPrismaInstance) {
      mockPrismaInstance = createMockPrismaClient();
    }
    return mockPrismaInstance;
  }
  if (!isPostgresConfigured() && !isStrictPostgresMode()) {
    return activateMockDatabase('DATABASE_URL not configured');
  }
  if (!prismaInstance) {
    try {
      ensurePrismaClientGenerated();
      prismaInstance = new PrismaClient({
        log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
      });
    } catch (err) {
      if (isStrictPostgresMode()) {
        throw err;
      }
      return activateMockDatabase(err instanceof Error ? err.message : 'Prisma initialization failed');
    }
  }
  return prismaInstance;
}

export async function resetPrismaClient(): Promise<void> {
  if (usingMockDb) {
    return;
  }
  if (prismaInstance) {
    await prismaInstance.$disconnect().catch(() => {});
  }
  ensurePrismaClientGenerated();
  prismaInstance = new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });
  await prismaInstance.$connect();
  markDatabaseConnected();
}

export async function testDatabaseConnection(maxRetries = 8, initialDelayMs = 2000): Promise<void> {
  try {
    assertPostgresEnvConfigured();
  } catch (err) {
    markDatabaseDisconnected(err);
    throw err;
  }

  const client = getPrisma();
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      await client.$queryRaw`SELECT 1`;
      markDatabaseConnected();
      return;
    } catch (err) {
      lastError = err;
      markDatabaseDisconnected(err);
      if (attempt < maxRetries) {
        const waitMs = Math.min(6000, Math.round(initialDelayMs * Math.pow(1.35, attempt - 1)));
        console.warn(
          `[CableNet DB] PostgreSQL connection attempt ${attempt}/${maxRetries} failed (database may be waking up); retrying in ${waitMs}ms...`
        );
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
    }
  }
  const msg = getDatabaseConnectionMessage(lastError);
  throw new Error(`Unable to connect to PostgreSQL database after ${maxRetries} attempts: ${msg}`);
}
