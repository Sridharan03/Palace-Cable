import Database from 'better-sqlite3';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { getPrisma, resetPrismaClient, resolveDatabaseFilePath } from '../db.ts';
import { createNotification, writeAuditLog } from '../audit.ts';

const BACKUP_DIR = path.resolve(process.cwd(), 'data', 'backups');

export function ensureBackupDir(): string {
  if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
  }
  return BACKUP_DIR;
}

export function resolveConfinedBackupPath(filename: string): string {
  const dir = ensureBackupDir();
  const safeName = path.basename(filename);
  const resolved = path.resolve(dir, safeName);
  if (!resolved.startsWith(dir + path.sep)) {
    throw new Error('Invalid backup filename');
  }
  return resolved;
}

export async function createSQLiteBackup(actorId: number | null, notes?: string) {
  const dir = ensureBackupDir();
  const dbPath = resolveDatabaseFilePath();
  if (!fs.existsSync(dbPath)) {
    throw new Error('SQLite database file not found');
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `cablenet-backup-${stamp}.db`;
  const destPath = path.resolve(dir, filename);

  const db = new Database(dbPath, { readonly: true });
  try {
    await db.backup(destPath);
  } finally {
    db.close();
  }

  const fileBuf = fs.readFileSync(destPath);
  const checksum = crypto.createHash('sha256').update(fileBuf).digest('hex');
  const sizeBytes = fileBuf.length;

  const prisma = getPrisma();
  const record = await prisma.backupRecord.create({
    data: {
      filename,
      sizeBytes,
      checksum,
      status: 'COMPLETED',
      createdById: actorId,
      notes: notes || 'Safe SQLite online backup',
    },
  });

  await writeAuditLog({
    userId: actorId,
    userRole: 'OWNER',
    actionType: 'BACKUP_CREATED',
    entityType: 'BackupRecord',
    entityId: record.id,
    newData: { filename, sizeBytes, checksum },
  });

  await createNotification({
    targetRole: 'OWNER',
    title: 'Database Backup Completed',
    message: `Backup ${filename} (${(sizeBytes / 1024).toFixed(1)} KB) created safely.`,
    category: 'BACKUP',
    linkPath: '/owner/backup',
  });

  return record;
}

export function validateSQLiteFile(filePath: string): void {
  const fd = fs.openSync(filePath, 'r');
  try {
    const header = Buffer.alloc(16);
    fs.readSync(fd, header, 0, 16, 0);
    if (header.toString('utf8', 0, 15) !== 'SQLite format 3') {
      throw new Error('Invalid SQLite database file header.');
    }
  } finally {
    fs.closeSync(fd);
  }

  const testDb = new Database(filePath, { readonly: true });
  try {
    const integrity = testDb.pragma('integrity_check') as Array<{ integrity_check: string }>;
    if (!integrity[0] || integrity[0].integrity_check !== 'ok') {
      throw new Error('SQLite integrity check failed.');
    }
    const tables = testDb
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('User', 'Customer', 'Payment')")
      .all() as Array<{ name: string }>;
    if (tables.length < 3) {
      throw new Error('Uploaded database does not contain required CableNet Manager tables.');
    }
  } finally {
    testDb.close();
  }
}

export async function restoreFromBackupFile(sourcePath: string, actorId: number, originalName: string) {
  validateSQLiteFile(sourcePath);

  // First create a safety pre-restore backup
  await createSQLiteBackup(actorId, `Pre-restore safety snapshot before restoring ${originalName}`);

  const liveDbPath = resolveDatabaseFilePath();
  const prisma = getPrisma();
  await prisma.$disconnect();

  // Use SQLite online backup API to overwrite live DB safely
  const srcDb = new Database(sourcePath, { readonly: true });
  try {
    await srcDb.backup(liveDbPath);
  } finally {
    srcDb.close();
  }

  await resetPrismaClient();

  const newPrisma = getPrisma();
  const fileBuf = fs.readFileSync(sourcePath);
  const checksum = crypto.createHash('sha256').update(fileBuf).digest('hex');

  await newPrisma.backupRecord.create({
    data: {
      filename: `restored-${Date.now()}-${path.basename(originalName)}`,
      sizeBytes: fileBuf.length,
      checksum,
      status: 'RESTORED',
      createdById: actorId,
      notes: `Database restored from ${originalName}`,
    },
  });

  await writeAuditLog({
    userId: actorId,
    userRole: 'OWNER',
    actionType: 'BACKUP_RESTORED',
    entityType: 'Database',
    entityId: originalName,
    reason: `Restored SQLite database from ${originalName}`,
  });

  return { restored: true, filename: originalName };
}
