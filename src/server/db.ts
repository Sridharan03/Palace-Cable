import { PrismaClient } from '@prisma/client';
import { execFileSync } from 'child_process';
import { createRequire } from 'module';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';

dotenv.config();

// If DIRECT_URL is not explicitly set, fall back to DATABASE_URL so Prisma schema directUrl resolves cleanly.
if (!process.env.DIRECT_URL && process.env.DATABASE_URL) {
  process.env.DIRECT_URL = process.env.DATABASE_URL;
}

export function isPostgresConfigured(): boolean {
  const dbUrl = (process.env.DATABASE_URL || '').trim();
  return dbUrl.startsWith('postgres://') || dbUrl.startsWith('postgresql://');
}

export function isSqlitePreviewMode(): boolean {
  return !isPostgresConfigured();
}

export function assertPostgresEnvConfigured(): void {
  const dbUrl = (process.env.DATABASE_URL || '').trim();
  if (!dbUrl) {
    throw new Error(
      'DATABASE_URL environment variable is missing. Configure your PostgreSQL (Neon) connection string in .env or Render environment variables.'
    );
  }
  if (!isPostgresConfigured()) {
    throw new Error(
      'Invalid DATABASE_URL protocol. Expected a PostgreSQL connection string starting with postgresql:// or postgres://.'
    );
  }
}

export function ciContains(value: string) {
  if (isPostgresConfigured()) {
    return { contains: value, mode: 'insensitive' as const };
  }
  return { contains: value };
}

function prepareFallbackSqliteDatabase(): string {
  const dataDir = path.resolve(process.cwd(), 'data');
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const runtimeDbPath = path.resolve(dataDir, 'preview-sqlite.db');
  const sourceDbPath = path.resolve(process.cwd(), 'prisma', 'cablenet.db');

  // Copy original prisma/cablenet.db once to data/preview-sqlite.db so prisma/cablenet.db is never modified.
  if (!fs.existsSync(runtimeDbPath) && fs.existsSync(sourceDbPath)) {
    fs.copyFileSync(sourceDbPath, runtimeDbPath);
  }

  const sqliteUrl = `file:${runtimeDbPath}`;
  process.env.DEV_PREVIEW_SQLITE_URL = sqliteUrl;
  return runtimeDbPath;
}

function createFallbackSqliteClient(): PrismaClient {
  prepareFallbackSqliteDatabase();

  const clientEntry = path.resolve(process.cwd(), 'node_modules', '.prisma', 'sqlite-client', 'index.js');
  if (!fs.existsSync(clientEntry)) {
    const prismaBin = path.resolve(process.cwd(), 'node_modules', '.bin', 'prisma');
    execFileSync(prismaBin, ['generate', '--schema=prisma/schema.sqlite.prisma'], {
      cwd: process.cwd(),
      stdio: 'inherit',
      env: { ...process.env },
    });
  }

  const req = createRequire(import.meta.url);
  const mod = req(clientEntry) as { PrismaClient: new () => PrismaClient };
  return new mod.PrismaClient();
}

function createActivePrismaClient(): PrismaClient {
  if (isPostgresConfigured()) {
    return new PrismaClient();
  }
  return createFallbackSqliteClient();
}

let prismaInstance: PrismaClient = createActivePrismaClient();

export function getPrisma(): PrismaClient {
  return prismaInstance;
}

export async function resetPrismaClient(): Promise<void> {
  await prismaInstance.$disconnect().catch(() => {});
  prismaInstance = createActivePrismaClient();
  await prismaInstance.$connect();
}

export async function testDatabaseConnection(maxRetries = 3, delayMs = 1500): Promise<void> {
  assertPostgresEnvConfigured();
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      await prismaInstance.$queryRaw`SELECT 1`;
      return;
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        console.warn(`[CableNet DB] PostgreSQL connection attempt ${attempt}/${maxRetries} failed; retrying in ${delayMs}ms...`);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
  const msg = lastError instanceof Error ? lastError.message : 'Unknown database connection error';
  throw new Error(`Unable to connect to PostgreSQL database after ${maxRetries} attempts: ${msg}`);
}

export const prisma = prismaInstance;
