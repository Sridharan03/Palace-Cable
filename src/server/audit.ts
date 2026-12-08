import crypto from 'crypto';
import { getPrisma } from './db.ts';

export interface AuditParams {
  userId?: number | null;
  userRole: string;
  actionType: string;
  entityType: string;
  entityId: string | number;
  previousData?: unknown;
  newData?: unknown;
  reason?: string | null;
  ipAddress?: string | null;
}

export async function writeAuditLog(params: AuditParams, txClient?: ReturnType<typeof getPrisma>) {
  const client = txClient || getPrisma();
  const eventId = `AUD-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  return client.auditLog.create({
    data: {
      eventId,
      userId: params.userId && params.userId > 0 ? params.userId : null,
      userRole: params.userRole,
      actionType: params.actionType,
      entityType: params.entityType,
      entityId: String(params.entityId),
      previousDataJson: params.previousData !== undefined ? JSON.stringify(params.previousData) : null,
      newDataJson: params.newData !== undefined ? JSON.stringify(params.newData) : null,
      reason: params.reason ?? null,
      ipAddress: params.ipAddress ?? null,
    },
  });
}

export async function createNotification(
  params: {
    userId?: number | null;
    targetRole?: 'OWNER' | 'WORKER' | 'ALL' | null;
    title: string;
    message: string;
    category: 'PAYMENT' | 'CLOSING' | 'BACKUP' | 'CORRECTION' | 'ANNOUNCEMENT' | 'SYSTEM';
    linkPath?: string | null;
  },
  txClient?: ReturnType<typeof getPrisma>
) {
  const client = txClient || getPrisma();
  return client.notification.create({
    data: {
      userId: params.userId ?? null,
      targetRole: params.targetRole ?? null,
      title: params.title,
      message: params.message,
      category: params.category,
      linkPath: params.linkPath ?? null,
    },
  });
}
