import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { google } from 'googleapis';
import { getPrisma, isUsingMockDatabase } from '../db.ts';
import { createNotification, writeAuditLog } from '../audit.ts';
import { getISTParts } from '../../shared/date.ts';

const BACKUP_DIR = path.resolve(process.cwd(), 'data', 'backups');
const SNAPSHOT_FORMAT = 'cablenet-pg-snapshot-v1';
const MAX_STORED_DB_SNAPSHOTS = 14;

const SERIAL_TABLES = [
  'Role',
  'User',
  'Customer',
  'ServicePlan',
  'CustomerSubscription',
  'Invoice',
  'InvoiceLine',
  'CollectionSession',
  'Payment',
  'PaymentReversal',
  'PaymentAllocation',
  'CustomerCredit',
  'AccountAdjustment',
  'CorrectionRequest',
  'MonthlyClosing',
  'MonthlyClosingCustomerSnapshot',
  'MonthlyClosingTransactionSnapshot',
  'AuditLog',
  'Notification',
  'BackupRecord',
  'WhatsAppMessage',
  'WhatsAppConsentLog',
  'SupportTicket',
  'WhatsAppWebhookEvent',
  'BillingPeriod',
  'CalendarHolidayCache',
  'GoogleSheetSyncJob',
  'HistoricalImportBatch',
  'HistoricalImportEntry',
] as const;

function shouldWriteLocalDiskCopy(): boolean {
  // Never rely on Render's temporary filesystem in production
  if (process.env.NODE_ENV === 'production' || process.env.RENDER === 'true') {
    return process.env.ENABLE_LOCAL_BACKUP_FILES === 'true';
  }
  return process.env.ENABLE_LOCAL_BACKUP_FILES === 'true';
}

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

// =========================================================================
// Independent Off-Site Cloud Backup Storage (Google Drive & S3/R2)
// Completely independent of Render's ephemeral local filesystem
// =========================================================================

function normalizePrivateKey(raw?: string): string {
  if (!raw) return '';
  let key = raw.trim();
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
    key = key.slice(1, -1);
  }
  return key.replace(/\\n/g, '\n').trim();
}

function getGoogleDriveBackupConfig() {
  const folderId = (process.env.GOOGLE_DRIVE_BACKUP_FOLDER_ID || '').trim();
  const clientEmail = (process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || '').trim();
  const privateKey = normalizePrivateKey(process.env.GOOGLE_PRIVATE_KEY);
  const configured = Boolean(
    folderId &&
      clientEmail.includes('@') &&
      privateKey.length > 50 &&
      privateKey.includes('BEGIN') &&
      privateKey.includes('PRIVATE KEY')
  );
  return { configured, folderId, clientEmail, privateKey };
}

function getS3BackupConfig() {
  const endpoint = (process.env.BACKUP_S3_ENDPOINT || '').trim().replace(/\/+$/, '');
  const bucket = (process.env.BACKUP_S3_BUCKET || '').trim();
  const region = (process.env.BACKUP_S3_REGION || 'auto').trim();
  const accessKeyId = (process.env.BACKUP_S3_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.BACKUP_S3_SECRET_ACCESS_KEY || '').trim();
  const prefix = (process.env.BACKUP_S3_PREFIX || 'cablenet-backups').trim().replace(/^\/+|\/+$/g, '');
  const configured = Boolean(endpoint && bucket && accessKeyId && secretAccessKey);
  return { configured, endpoint, bucket, region, accessKeyId, secretAccessKey, prefix };
}

export function getExternalBackupStorageStatus() {
  const drive = getGoogleDriveBackupConfig();
  const s3 = getS3BackupConfig();
  const localDiskEnabled = shouldWriteLocalDiskCopy();
  return {
    postgresSnapshotStore: true,
    ephemeralRenderDiskDisabled: !localDiskEnabled,
    googleDrive: {
      configured: drive.configured,
      folderConfigured: Boolean(drive.folderId),
    },
    s3Compatible: {
      configured: s3.configured,
      bucket: s3.configured ? s3.bucket : null,
      region: s3.configured ? s3.region : null,
    },
  };
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

async function signedS3Request(params: {
  method: 'PUT' | 'GET';
  objectKey: string;
  body?: Buffer;
  contentType?: string;
}): Promise<Response> {
  const cfg = getS3BackupConfig();
  const encodedKey = params.objectKey
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const urlObj = new URL(`${cfg.endpoint}/${encodeURIComponent(cfg.bucket)}/${encodedKey}`);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(params.body || Buffer.alloc(0));

  const canonicalHeadersList: Array<[string, string]> = [
    ['host', urlObj.host],
    ['x-amz-content-sha256', payloadHash],
    ['x-amz-date', amzDate],
  ];
  if (params.contentType) {
    canonicalHeadersList.push(['content-type', params.contentType]);
  }
  canonicalHeadersList.sort((a, b) => a[0].localeCompare(b[0]));

  const canonicalHeaders = canonicalHeadersList.map(([k, v]) => `${k}:${v}\n`).join('');
  const signedHeaders = canonicalHeadersList.map(([k]) => k).join(';');
  const canonicalRequest = [
    params.method,
    urlObj.pathname,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${cfg.region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, cfg.region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const headers: Record<string, string> = {
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  if (params.contentType) {
    headers['content-type'] = params.contentType;
  }

  return fetch(urlObj.toString(), {
    method: params.method,
    headers,
    body: params.body ? new Uint8Array(params.body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
}

async function uploadBackupToGoogleDrive(filename: string, payloadBuf: Buffer): Promise<{ uploaded: boolean; fileId?: string; error?: string }> {
  const cfg = getGoogleDriveBackupConfig();
  if (!cfg.configured) return { uploaded: false };

  try {
    const auth = new google.auth.JWT({
      email: cfg.clientEmail,
      key: cfg.privateKey,
      scopes: ['https://www.googleapis.com/auth/drive.file'],
    });
    const drive = google.drive({ version: 'v3', auth });
    const res = await drive.files.create({
      requestBody: {
        name: filename,
        parents: [cfg.folderId],
        mimeType: 'application/json',
      },
      media: {
        mimeType: 'application/json',
        body: Readable.from(payloadBuf),
      },
      fields: 'id, name',
      supportsAllDrives: true,
    });
    return { uploaded: true, fileId: res.data.id || undefined };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn('[Backup] Google Drive off-site upload failed:', msg);
    return { uploaded: false, error: msg.slice(0, 200) };
  }
}

async function fetchBackupFromGoogleDrive(filename: string): Promise<string | null> {
  const cfg = getGoogleDriveBackupConfig();
  if (!cfg.configured) return null;
  try {
    const auth = new google.auth.JWT({
      email: cfg.clientEmail,
      key: cfg.privateKey,
      scopes: ['https://www.googleapis.com/auth/drive.readonly'],
    });
    const drive = google.drive({ version: 'v3', auth });
    const safeQueryName = path.basename(filename).replace(/'/g, "\\'");
    const listRes = await drive.files.list({
      q: `name = '${safeQueryName}' and '${cfg.folderId}' in parents and trashed = false`,
      fields: 'files(id, name)',
      pageSize: 1,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    });
    const fileId = listRes.data.files?.[0]?.id;
    if (!fileId) return null;
    const dlRes = await drive.files.get(
      { fileId, alt: 'media', supportsAllDrives: true },
      { responseType: 'text' }
    );
    return typeof dlRes.data === 'string' ? dlRes.data : JSON.stringify(dlRes.data);
  } catch {
    return null;
  }
}

async function uploadBackupToS3(filename: string, payloadBuf: Buffer): Promise<{ uploaded: boolean; key?: string; error?: string }> {
  const cfg = getS3BackupConfig();
  if (!cfg.configured) return { uploaded: false };
  const objectKey = cfg.prefix ? `${cfg.prefix}/${path.basename(filename)}` : path.basename(filename);
  try {
    const resp = await signedS3Request({
      method: 'PUT',
      objectKey,
      body: payloadBuf,
      contentType: 'application/json',
    });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      return { uploaded: false, error: `HTTP ${resp.status}: ${txt.slice(0, 140)}` };
    }
    return { uploaded: true, key: objectKey };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn('[Backup] S3/R2 off-site upload failed:', msg);
    return { uploaded: false, error: msg.slice(0, 200) };
  }
}

async function fetchBackupFromS3(filename: string): Promise<string | null> {
  const cfg = getS3BackupConfig();
  if (!cfg.configured) return null;
  const objectKey = cfg.prefix ? `${cfg.prefix}/${path.basename(filename)}` : path.basename(filename);
  try {
    const resp = await signedS3Request({ method: 'GET', objectKey });
    if (!resp.ok) return null;
    return await resp.text();
  } catch {
    return null;
  }
}

export async function exportAllTablesSnapshot() {
  const prisma = getPrisma();
  const [
    roles,
    users,
    sessions,
    passwordResetTokens,
    businessSettings,
    servicePlans,
    customers,
    customerSubscriptions,
    invoices,
    invoiceLines,
    collectionSessions,
    payments,
    paymentReversals,
    paymentAllocations,
    customerCredits,
    accountAdjustments,
    correctionRequests,
    monthlyClosings,
    monthlyClosingCustomerSnapshots,
    monthlyClosingTransactionSnapshots,
    auditLogs,
    notifications,
    backupRecords,
    whatsAppMessages,
    whatsAppConsentLogs,
    supportTickets,
    whatsAppWebhookEvents,
    billingPeriods,
    calendarHolidayCache,
    googleSheetSyncJobs,
    googleSheetSyncState,
    historicalImportBatches,
    historicalImportEntries,
  ] = await Promise.all([
    prisma.role.findMany({ orderBy: { id: 'asc' } }),
    prisma.user.findMany({ orderBy: { id: 'asc' } }),
    prisma.session.findMany({ orderBy: { createdAt: 'asc' } }),
    prisma.passwordResetToken.findMany({ orderBy: { createdAt: 'asc' } }),
    prisma.businessSettings.findMany({ orderBy: { id: 'asc' } }),
    prisma.servicePlan.findMany({ orderBy: { id: 'asc' } }),
    prisma.customer.findMany({ orderBy: { id: 'asc' } }),
    prisma.customerSubscription.findMany({ orderBy: { id: 'asc' } }),
    prisma.invoice.findMany({ orderBy: { id: 'asc' } }),
    prisma.invoiceLine.findMany({ orderBy: { id: 'asc' } }),
    prisma.collectionSession.findMany({ orderBy: { id: 'asc' } }),
    prisma.payment.findMany({ orderBy: { id: 'asc' } }),
    prisma.paymentReversal.findMany({ orderBy: { id: 'asc' } }),
    prisma.paymentAllocation.findMany({ orderBy: { id: 'asc' } }),
    prisma.customerCredit.findMany({ orderBy: { id: 'asc' } }),
    prisma.accountAdjustment.findMany({ orderBy: { id: 'asc' } }),
    prisma.correctionRequest.findMany({ orderBy: { id: 'asc' } }),
    prisma.monthlyClosing.findMany({ orderBy: { id: 'asc' } }),
    prisma.monthlyClosingCustomerSnapshot.findMany({ orderBy: { id: 'asc' } }),
    prisma.monthlyClosingTransactionSnapshot.findMany({ orderBy: { id: 'asc' } }),
    prisma.auditLog.findMany({ orderBy: { id: 'asc' } }),
    prisma.notification.findMany({ orderBy: { id: 'asc' } }),
    // Exclude nested snapshotData from BackupRecord metadata rows to prevent recursive payload bloat
    prisma.backupRecord.findMany({
      orderBy: { id: 'asc' },
      select: {
        id: true,
        filename: true,
        sizeBytes: true,
        checksum: true,
        status: true,
        createdById: true,
        notes: true,
        createdAt: true,
      },
    }),
    prisma.whatsAppMessage.findMany({ orderBy: { id: 'asc' } }),
    prisma.whatsAppConsentLog.findMany({ orderBy: { id: 'asc' } }),
    prisma.supportTicket.findMany({ orderBy: { id: 'asc' } }),
    prisma.whatsAppWebhookEvent.findMany({ orderBy: { id: 'asc' } }),
    prisma.billingPeriod.findMany({ orderBy: { id: 'asc' } }),
    prisma.calendarHolidayCache.findMany({ orderBy: { id: 'asc' } }),
    prisma.googleSheetSyncJob.findMany({ orderBy: { id: 'asc' } }),
    prisma.googleSheetSyncState.findMany({ orderBy: { id: 'asc' } }),
    prisma.historicalImportBatch.findMany({ orderBy: { id: 'asc' } }),
    prisma.historicalImportEntry.findMany({ orderBy: { id: 'asc' } }),
  ]);

  const tables = {
    Role: roles,
    User: users,
    Session: sessions,
    PasswordResetToken: passwordResetTokens,
    BusinessSettings: businessSettings,
    ServicePlan: servicePlans,
    Customer: customers,
    CustomerSubscription: customerSubscriptions,
    Invoice: invoices,
    InvoiceLine: invoiceLines,
    CollectionSession: collectionSessions,
    Payment: payments,
    PaymentReversal: paymentReversals,
    PaymentAllocation: paymentAllocations,
    CustomerCredit: customerCredits,
    AccountAdjustment: accountAdjustments,
    CorrectionRequest: correctionRequests,
    MonthlyClosing: monthlyClosings,
    MonthlyClosingCustomerSnapshot: monthlyClosingCustomerSnapshots,
    MonthlyClosingTransactionSnapshot: monthlyClosingTransactionSnapshots,
    AuditLog: auditLogs,
    Notification: notifications,
    BackupRecord: backupRecords,
    WhatsAppMessage: whatsAppMessages,
    WhatsAppConsentLog: whatsAppConsentLogs,
    SupportTicket: supportTickets,
    WhatsAppWebhookEvent: whatsAppWebhookEvents,
    BillingPeriod: billingPeriods,
    CalendarHolidayCache: calendarHolidayCache,
    GoogleSheetSyncJob: googleSheetSyncJobs,
    GoogleSheetSyncState: googleSheetSyncState,
    HistoricalImportBatch: historicalImportBatches,
    HistoricalImportEntry: historicalImportEntries,
  };

  const counts = Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.length]));
  const serializedTables = JSON.stringify(tables);
  const dataChecksum = crypto.createHash('sha256').update(serializedTables).digest('hex');

  return {
    format: SNAPSHOT_FORMAT,
    version: 1,
    database: 'postgresql',
    exportedAt: new Date().toISOString(),
    dataChecksum,
    counts,
    tables,
  };
}

export async function createDatabaseBackup(
  actorId: number | null,
  notes?: string,
  options: { triggerSheetsSync?: boolean } = {}
) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `cablenet-pg-backup-${stamp}.json`;

  const snapshot = await exportAllTablesSnapshot();
  const payload = JSON.stringify(snapshot);
  const fileBuf = Buffer.from(payload, 'utf8');
  const checksum = crypto.createHash('sha256').update(fileBuf).digest('hex');
  const sizeBytes = fileBuf.length;

  // Upload to configured independent off-site cloud storage targets (away from Render temp disk)
  const [driveRes, s3Res] = await Promise.all([
    uploadBackupToGoogleDrive(filename, fileBuf),
    uploadBackupToS3(filename, fileBuf),
  ]);

  const storageTags: string[] = ['PostgreSQL'];
  if (driveRes.uploaded) storageTags.push('Google Drive');
  if (s3Res.uploaded) storageTags.push('S3/R2');

  // Optional local disk write ONLY if explicitly enabled outside Render/production
  if (shouldWriteLocalDiskCopy()) {
    try {
      const dir = ensureBackupDir();
      const destPath = path.resolve(dir, filename);
      fs.writeFileSync(destPath, fileBuf);
      storageTags.push('Local Disk');
    } catch {
      // ignore optional disk errors
    }
  }

  const baseNote = notes || 'PostgreSQL JSON snapshot backup';
  const enrichedNote = `${baseNote} [Stored: ${storageTags.join(' + ')}]`;

  const prisma = getPrisma();
  const record = await prisma.backupRecord.create({
    data: {
      filename,
      sizeBytes,
      checksum,
      status: 'COMPLETED',
      createdById: actorId,
      notes: enrichedNote,
      snapshotData: payload,
    },
    select: {
      id: true,
      filename: true,
      sizeBytes: true,
      checksum: true,
      status: true,
      createdById: true,
      notes: true,
      createdAt: true,
    },
  });

  // Retain latest MAX_STORED_DB_SNAPSHOTS payloads in PostgreSQL (metadata history rows kept forever)
  try {
    const storedSnapshots = await prisma.backupRecord.findMany({
      where: { status: 'COMPLETED', snapshotData: { not: null } },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    if (storedSnapshots.length > MAX_STORED_DB_SNAPSHOTS) {
      const oldIds = storedSnapshots.slice(MAX_STORED_DB_SNAPSHOTS).map((r) => r.id);
      await prisma.backupRecord.updateMany({
        where: { id: { in: oldIds } },
        data: { snapshotData: null },
      });
    }
  } catch (pruneErr) {
    console.warn('[Backup] Snapshot retention cleanup skipped:', pruneErr instanceof Error ? pruneErr.message : pruneErr);
  }

  await writeAuditLog({
    userId: actorId,
    userRole: actorId ? 'OWNER' : 'SYSTEM',
    actionType: 'BACKUP_CREATED',
    entityType: 'BackupRecord',
    entityId: record.id,
    newData: {
      filename,
      sizeBytes,
      checksum,
      counts: snapshot.counts,
      storageTargets: storageTags,
      googleDriveUploaded: driveRes.uploaded,
      s3Uploaded: s3Res.uploaded,
    },
  });

  await createNotification({
    targetRole: 'OWNER',
    title: actorId ? 'Database Backup Completed' : 'Automatic Scheduled Backup Completed',
    message: `Snapshot ${filename} (${(sizeBytes / 1024).toFixed(1)} KB) stored safely in ${storageTags.join(' + ')}.`,
    category: 'BACKUP',
    linkPath: '/owner/backup',
  });

  if (options.triggerSheetsSync) {
    try {
      const { enqueueGoogleSheetsSync } = await import('./googleSheetsService.ts');
      await enqueueGoogleSheetsSync({
        eventType: 'FULL_SYNC',
        entityType: 'System',
        entityId: `BACKUP_${record.id}`,
        reason: `Scheduled full backup sync (${filename})`,
      });
    } catch (err) {
      console.warn('[Backup] Google Sheets follow-up sync enqueue skipped:', err instanceof Error ? err.message : err);
    }
  }

  return {
    ...record,
    hasStoredPayload: true,
    storageTargets: storageTags,
    offsiteStatus: {
      googleDrive: driveRes,
      s3: s3Res,
    },
  };
}

export async function getBackupPayloadByFilename(
  filename: string
): Promise<{ filename: string; payload: string; source: 'POSTGRESQL' | 'S3' | 'GOOGLE_DRIVE' | 'LOCAL_DISK' } | null> {
  const safeName = path.basename(filename);
  const prisma = getPrisma();
  const dbRecord = await prisma.backupRecord.findUnique({
    where: { filename: safeName },
    select: { filename: true, snapshotData: true },
  });

  if (dbRecord?.snapshotData) {
    return { filename: dbRecord.filename, payload: dbRecord.snapshotData, source: 'POSTGRESQL' };
  }

  // Try independent off-site object storage (S3/R2)
  const s3Payload = await fetchBackupFromS3(safeName);
  if (s3Payload) {
    return { filename: safeName, payload: s3Payload, source: 'S3' };
  }

  // Try independent off-site Google Drive folder
  const drivePayload = await fetchBackupFromGoogleDrive(safeName);
  if (drivePayload) {
    return { filename: safeName, payload: drivePayload, source: 'GOOGLE_DRIVE' };
  }

  // Legacy local disk fallback (only if file exists)
  try {
    const resolved = resolveConfinedBackupPath(safeName);
    if (fs.existsSync(resolved)) {
      return { filename: safeName, payload: fs.readFileSync(resolved, 'utf8'), source: 'LOCAL_DISK' };
    }
  } catch {
    // ignore invalid path
  }

  return null;
}

type SnapshotPayload = Awaited<ReturnType<typeof exportAllTablesSnapshot>>;

const DATE_FIELDS: Record<string, string[]> = {
  Role: ['createdAt', 'updatedAt'],
  User: ['lockedUntil', 'lastLoginAt', 'createdAt', 'updatedAt'],
  Session: ['expiresAt', 'createdAt'],
  PasswordResetToken: ['expiresAt', 'usedAt', 'createdAt'],
  BusinessSettings: ['updatedAt'],
  ServicePlan: ['createdAt', 'updatedAt'],
  Customer: ['registrationDate', 'installationDate', 'renewalDate', 'lastPaymentDate', 'nextPaymentDueDate', 'whatsappConsentAt', 'whatsappConsentRevokedAt', 'createdAt', 'updatedAt'],
  CustomerSubscription: ['startDate', 'endDate', 'createdAt', 'updatedAt'],
  Invoice: ['billingDate', 'dueDate', 'historicalImportedAt', 'createdAt', 'updatedAt'],
  InvoiceLine: ['createdAt'],
  CollectionSession: ['submittedAt', 'verifiedAt', 'createdAt', 'updatedAt'],
  Payment: ['paymentDate', 'cancelledAt', 'approvedAt', 'reversedAt', 'createdAt', 'updatedAt'],
  PaymentReversal: ['reviewedAt', 'createdAt', 'updatedAt'],
  PaymentAllocation: ['createdAt'],
  CustomerCredit: ['createdAt', 'updatedAt'],
  AccountAdjustment: ['createdAt', 'updatedAt'],
  CorrectionRequest: ['reviewedAt', 'createdAt', 'updatedAt'],
  MonthlyClosing: ['approvedAt', 'finalizedAt', 'createdAt', 'updatedAt'],
  MonthlyClosingCustomerSnapshot: ['createdAt'],
  MonthlyClosingTransactionSnapshot: ['paymentDate', 'createdAt'],
  AuditLog: ['createdAt'],
  Notification: ['createdAt'],
  BackupRecord: ['createdAt'],
  WhatsAppMessage: ['sentAt', 'deliveredAt', 'readAt', 'createdAt', 'updatedAt'],
  WhatsAppConsentLog: ['createdAt'],
  SupportTicket: ['lastInboundAt', 'resolvedAt', 'createdAt', 'updatedAt'],
  WhatsAppWebhookEvent: ['processedAt'],
  BillingPeriod: ['startedAt', 'closedAt', 'cutoffAt', 'reportGeneratedAt', 'remindersTriggeredAt', 'createdAt', 'updatedAt'],
  CalendarHolidayCache: ['fetchedAt'],
  GoogleSheetSyncJob: ['nextRetryAt', 'completedAt', 'createdAt', 'updatedAt'],
  GoogleSheetSyncState: ['lastAttemptAt', 'lastSuccessAt', 'lastFullSyncAt', 'lastReconciledAt', 'updatedAt'],
  HistoricalImportBatch: ['approvedAt', 'createdAt', 'updatedAt'],
  HistoricalImportEntry: ['createdAt', 'updatedAt'],
};

function reviveRows<T extends Record<string, unknown>>(tableName: string, rows: unknown): T[] {
  if (!Array.isArray(rows)) return [];
  const fields = DATE_FIELDS[tableName] || [];
  return rows.map((row) => {
    const copy = { ...(row as Record<string, unknown>) };
    for (const f of fields) {
      if (copy[f] !== null && copy[f] !== undefined && typeof copy[f] === 'string') {
        copy[f] = new Date(copy[f] as string);
      }
    }
    return copy as T;
  });
}

export function validateBackupSnapshotJson(rawJson: string): SnapshotPayload {
  if (rawJson.startsWith('SQLite format 3')) {
    throw new Error(
      'SQLite .db files are not supported. Upload a valid CableNet Manager .json PostgreSQL snapshot file.'
    );
  }

  let parsed: SnapshotPayload;
  try {
    parsed = JSON.parse(rawJson) as SnapshotPayload;
  } catch {
    throw new Error('Invalid backup file format. Expected a valid .json PostgreSQL snapshot.');
  }

  if (
    !parsed ||
    parsed.format !== SNAPSHOT_FORMAT ||
    !parsed.tables ||
    !Array.isArray(parsed.tables.Role) ||
    !Array.isArray(parsed.tables.User) ||
    !Array.isArray(parsed.tables.Customer)
  ) {
    throw new Error('Uploaded JSON file is not a valid CableNet Manager PostgreSQL snapshot.');
  }

  if (parsed.tables.Role.length === 0 || parsed.tables.User.length === 0) {
    throw new Error('Snapshot is missing required Role/User accounts and cannot be restored.');
  }

  if (parsed.dataChecksum) {
    const computed = crypto.createHash('sha256').update(JSON.stringify(parsed.tables)).digest('hex');
    if (computed !== parsed.dataChecksum) {
      throw new Error('Snapshot integrity checksum verification failed. File may be corrupted or modified.');
    }
  }

  return parsed;
}

export async function previewBackupSnapshotJson(rawJson: string) {
  const snapshot = validateBackupSnapshotJson(rawJson);
  const current = await exportAllTablesSnapshot();
  return {
    valid: true,
    format: snapshot.format,
    version: snapshot.version,
    exportedAt: snapshot.exportedAt,
    checksumVerified: Boolean(snapshot.dataChecksum),
    tableCount: Object.keys(snapshot.tables).length,
    snapshotCounts: snapshot.counts,
    currentCounts: current.counts,
  };
}

export async function restoreFromBackupJson(rawJson: string, actorId: number, originalName: string) {
  const snapshot = validateBackupSnapshotJson(rawJson);

  // Create a pre-restore safety backup before modifying PostgreSQL
  const safetyBackup = await createDatabaseBackup(
    actorId,
    `Pre-restore safety snapshot before restoring ${originalName}`
  );
  const safetyPayload = await getBackupPayloadByFilename(safetyBackup.filename);

  const prisma = getPrisma();
  const t = snapshot.tables;
  const restoredCounts: Record<string, number> = {};

  await prisma.$transaction(
    async (tx) => {
      // Delete in reverse foreign-key dependency order
      await tx.googleSheetSyncState.deleteMany();
      await tx.googleSheetSyncJob.deleteMany();
      await tx.calendarHolidayCache.deleteMany();
      await tx.billingPeriod.deleteMany();
      await tx.whatsAppWebhookEvent.deleteMany();
      await tx.supportTicket.deleteMany();
      await tx.whatsAppConsentLog.deleteMany();
      await tx.whatsAppMessage.deleteMany();
      await tx.backupRecord.deleteMany();
      await tx.notification.deleteMany();
      await tx.auditLog.deleteMany();
      await tx.monthlyClosingTransactionSnapshot.deleteMany();
      await tx.monthlyClosingCustomerSnapshot.deleteMany();
      await tx.monthlyClosing.deleteMany();
      await tx.correctionRequest.deleteMany();
      await tx.accountAdjustment.deleteMany();
      await tx.customerCredit.deleteMany();
      await tx.paymentAllocation.deleteMany();
      await tx.paymentReversal.deleteMany();
      await tx.payment.deleteMany();
      await tx.collectionSession.deleteMany();
      await tx.invoiceLine.deleteMany();
      await tx.invoice.deleteMany();
      await tx.historicalImportEntry.deleteMany();
      await tx.historicalImportBatch.deleteMany();
      await tx.customerSubscription.deleteMany();
      await tx.customer.deleteMany();
      await tx.servicePlan.deleteMany();
      await tx.businessSettings.deleteMany();
      await tx.passwordResetToken.deleteMany();
      await tx.session.deleteMany();
      await tx.user.deleteMany();
      await tx.role.deleteMany();

      // Insert in strict foreign-key dependency order, preserving explicit PKs
      const insertOrder: Array<[string, (data: never[]) => Promise<unknown>]> = [
        ['Role', (d) => tx.role.createMany({ data: d })],
        ['User', (d) => tx.user.createMany({ data: d })],
        ['Session', (d) => tx.session.createMany({ data: d })],
        ['PasswordResetToken', (d) => tx.passwordResetToken.createMany({ data: d })],
        ['BusinessSettings', (d) => tx.businessSettings.createMany({ data: d })],
        ['ServicePlan', (d) => tx.servicePlan.createMany({ data: d })],
        ['Customer', (d) => tx.customer.createMany({ data: d })],
        ['CustomerSubscription', (d) => tx.customerSubscription.createMany({ data: d })],
        ['HistoricalImportBatch', (d) => tx.historicalImportBatch.createMany({ data: d })],
        ['Invoice', (d) => tx.invoice.createMany({ data: d })],
        ['InvoiceLine', (d) => tx.invoiceLine.createMany({ data: d })],
        ['CollectionSession', (d) => tx.collectionSession.createMany({ data: d })],
        ['Payment', (d) => tx.payment.createMany({ data: d })],
        ['HistoricalImportEntry', (d) => tx.historicalImportEntry.createMany({ data: d })],
        ['PaymentReversal', (d) => tx.paymentReversal.createMany({ data: d })],
        ['PaymentAllocation', (d) => tx.paymentAllocation.createMany({ data: d })],
        ['CustomerCredit', (d) => tx.customerCredit.createMany({ data: d })],
        ['AccountAdjustment', (d) => tx.accountAdjustment.createMany({ data: d })],
        ['CorrectionRequest', (d) => tx.correctionRequest.createMany({ data: d })],
        ['MonthlyClosing', (d) => tx.monthlyClosing.createMany({ data: d })],
        ['MonthlyClosingCustomerSnapshot', (d) => tx.monthlyClosingCustomerSnapshot.createMany({ data: d })],
        ['MonthlyClosingTransactionSnapshot', (d) => tx.monthlyClosingTransactionSnapshot.createMany({ data: d })],
        ['AuditLog', (d) => tx.auditLog.createMany({ data: d })],
        ['Notification', (d) => tx.notification.createMany({ data: d })],
        ['BackupRecord', (d) => tx.backupRecord.createMany({ data: d })],
        ['WhatsAppMessage', (d) => tx.whatsAppMessage.createMany({ data: d })],
        ['WhatsAppConsentLog', (d) => tx.whatsAppConsentLog.createMany({ data: d })],
        ['SupportTicket', (d) => tx.supportTicket.createMany({ data: d })],
        ['WhatsAppWebhookEvent', (d) => tx.whatsAppWebhookEvent.createMany({ data: d })],
        ['BillingPeriod', (d) => tx.billingPeriod.createMany({ data: d })],
        ['CalendarHolidayCache', (d) => tx.calendarHolidayCache.createMany({ data: d })],
        ['GoogleSheetSyncJob', (d) => tx.googleSheetSyncJob.createMany({ data: d })],
        ['GoogleSheetSyncState', (d) => tx.googleSheetSyncState.createMany({ data: d })],
      ];

      for (const [tableName, fn] of insertOrder) {
        const rows = reviveRows(tableName, (t as Record<string, unknown>)[tableName]);
        restoredCounts[tableName] = rows.length;
        if (rows.length > 0) {
          await fn(rows as never[]);
        }
      }

      // Reset PostgreSQL SERIAL sequences after restoring explicit primary keys
      if (!isUsingMockDatabase()) {
        for (const tbl of SERIAL_TABLES) {
          await tx.$executeRawUnsafe(
            `SELECT setval(pg_get_serial_sequence('"${tbl}"', 'id'), COALESCE((SELECT MAX("id") FROM "${tbl}"), 1), (SELECT COUNT(*) > 0 FROM "${tbl}"))`
          );
        }
      }
    },
    { maxWait: 10000, timeout: 120000 }
  );

  // Verify whether actorId exists in the restored User table before attaching FK references
  const actorExists = await prisma.user.findUnique({ where: { id: actorId }, select: { id: true } });
  const safeActorId = actorExists ? actorId : null;

  // Re-attach the pre-restore safety backup record into PostgreSQL so it is never lost by restore!
  if (safetyPayload?.payload) {
    const safeBuf = Buffer.from(safetyPayload.payload, 'utf8');
    await prisma.backupRecord
      .create({
        data: {
          filename: safetyBackup.filename,
          sizeBytes: safeBuf.length,
          checksum: crypto.createHash('sha256').update(safeBuf).digest('hex'),
          status: 'COMPLETED',
          createdById: safeActorId,
          notes: `Pre-restore safety snapshot before restoring ${originalName}`,
          snapshotData: safetyPayload.payload,
        },
      })
      .catch(() => {});
  }

  const fileBuf = Buffer.from(rawJson, 'utf8');
  const checksum = crypto.createHash('sha256').update(fileBuf).digest('hex');

  await prisma.backupRecord.create({
    data: {
      filename: `restored-${Date.now()}-${path.basename(originalName)}`,
      sizeBytes: fileBuf.length,
      checksum,
      status: 'RESTORED',
      createdById: safeActorId,
      notes: `PostgreSQL database restored from ${originalName}`,
    },
  });

  await writeAuditLog({
    userId: safeActorId,
    userRole: 'OWNER',
    actionType: 'BACKUP_RESTORED',
    entityType: 'Database',
    entityId: originalName,
    newData: { restoredCounts, safetyBackupFilename: safetyBackup.filename },
    reason: `Restored PostgreSQL database from ${originalName}`,
  });

  return {
    restored: true,
    filename: originalName,
    safetyBackupFilename: safetyBackup.filename,
    restoredCounts,
  };
}

export async function restoreFromBackupBuffer(buffer: Buffer, actorId: number, originalName: string) {
  if (buffer.subarray(0, 15).toString('utf8') === 'SQLite format 3') {
    throw new Error(
      'SQLite .db files are not supported. Upload a valid CableNet Manager .json PostgreSQL snapshot file.'
    );
  }
  const rawJson = buffer.toString('utf8');
  return restoreFromBackupJson(rawJson, actorId, originalName);
}

export async function runScheduledBackupIfDue(force = false): Promise<{
  ran: boolean;
  reason: string;
  schedule: string;
  backup?: { id: number; filename: string; sizeBytes: number; storageTargets: string[] };
}> {
  const prisma = getPrisma();
  const settings = await prisma.businessSettings.findUnique({
    where: { id: 1 },
    select: { autoBackupSchedule: true },
  });
  const schedule = (settings?.autoBackupSchedule || 'DAILY').toUpperCase();

  if (!force && schedule === 'MANUAL') {
    return { ran: false, reason: 'Automatic backups disabled (set to MANUAL).', schedule };
  }

  const latestBackup = await prisma.backupRecord.findFirst({
    where: { status: 'COMPLETED' },
    orderBy: { createdAt: 'desc' },
    select: { id: true, filename: true, createdAt: true },
  });

  const now = new Date();
  const todayIst = getISTParts(now).isoDate;

  if (!force && latestBackup) {
    const lastBackupIst = getISTParts(latestBackup.createdAt).isoDate;
    if (schedule === 'DAILY' && lastBackupIst === todayIst) {
      return {
        ran: false,
        reason: `Daily backup already completed for ${todayIst} (${latestBackup.filename}).`,
        schedule,
      };
    }
    if (schedule === 'WEEKLY') {
      const ageMs = now.getTime() - latestBackup.createdAt.getTime();
      if (ageMs < 7 * 24 * 60 * 60 * 1000) {
        return {
          ran: false,
          reason: `Weekly backup already completed on ${lastBackupIst} (${latestBackup.filename}).`,
          schedule,
        };
      }
    }
  }

  const record = await createDatabaseBackup(
    null,
    `Automatic ${schedule.toLowerCase()} PostgreSQL backup (${todayIst} IST)`,
    { triggerSheetsSync: true }
  );

  return {
    ran: true,
    reason: `Created ${schedule.toLowerCase()} PostgreSQL snapshot ${record.filename}.`,
    schedule,
    backup: {
      id: record.id,
      filename: record.filename,
      sizeBytes: record.sizeBytes,
      storageTargets: record.storageTargets,
    },
  };
}

let backupSchedulerTimer: NodeJS.Timeout | null = null;
let backupSchedulerRunning = false;

export function startAutomaticBackupScheduler() {
  if (backupSchedulerTimer) return;
  const enabledRaw = (process.env.AUTO_BACKUP_ENABLED ?? 'true').trim().toLowerCase();
  if (enabledRaw === 'false' || enabledRaw === '0' || enabledRaw === 'no') {
    return;
  }

  const tick = async () => {
    if (backupSchedulerRunning) return;
    backupSchedulerRunning = true;
    try {
      const res = await runScheduledBackupIfDue(false);
      if (res.ran) {
        console.log(`[Auto Backup] ${res.reason}`);
      }
    } catch (err) {
      console.error('[Auto Backup] Scheduled backup error:', err instanceof Error ? err.message : err);
    } finally {
      backupSchedulerRunning = false;
    }
  };

  console.log('[Auto Backup Scheduler] Started (Asia/Kolkata)');
  setTimeout(() => {
    void tick();
  }, 25_000);
  backupSchedulerTimer = setInterval(() => {
    void tick();
  }, 30 * 60 * 1000);
}
