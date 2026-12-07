export interface QueuedCollection {
  idempotencyKey: string;
  customerId: number;
  customerCode: string;
  customerName: string;
  amountRupees: number;
  method: 'CASH' | 'UPI';
  upiReference?: string | null;
  paymentDate: string;
  remarks?: string | null;
  queuedAt: string;
  syncStatus: 'PENDING_SYNC' | 'SYNC_FAILED';
  lastError?: string;
}

const STORAGE_KEY = 'cablenet_offline_collection_queue_v1';

export function getOfflineQueue(): QueuedCollection[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function enqueueOfflineCollection(item: Omit<QueuedCollection, 'queuedAt' | 'syncStatus'>): QueuedCollection {
  const queue = getOfflineQueue();
  const entry: QueuedCollection = {
    ...item,
    queuedAt: new Date().toISOString(),
    syncStatus: 'PENDING_SYNC',
  };
  queue.push(entry);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(queue));
  return entry;
}

export function removeFromOfflineQueue(idempotencyKey: string): void {
  const queue = getOfflineQueue().filter((q) => q.idempotencyKey !== idempotencyKey);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(queue));
}

export function markOfflineQueueError(idempotencyKey: string, errorMsg: string): void {
  const queue = getOfflineQueue().map((q) =>
    q.idempotencyKey === idempotencyKey ? { ...q, syncStatus: 'SYNC_FAILED' as const, lastError: errorMsg } : q
  );
  localStorage.setItem(STORAGE_KEY, JSON.stringify(queue));
}
