-- CreateTable
CREATE TABLE IF NOT EXISTS "GoogleSheetSyncJob" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "dedupeKey" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 6,
    "nextRetryAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "completedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "GoogleSheetSyncState" (
    "id" INTEGER NOT NULL PRIMARY KEY DEFAULT 1,
    "lastSyncStatus" TEXT NOT NULL DEFAULT 'IDLE',
    "lastAttemptAt" DATETIME,
    "lastSuccessAt" DATETIME,
    "lastFullSyncAt" DATETIME,
    "lastReconciledAt" DATETIME,
    "lastError" TEXT,
    "lastSummaryJson" TEXT,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "GoogleSheetSyncJob_dedupeKey_key" ON "GoogleSheetSyncJob"("dedupeKey");
CREATE INDEX IF NOT EXISTS "GoogleSheetSyncJob_status_nextRetryAt_idx" ON "GoogleSheetSyncJob"("status", "nextRetryAt");
CREATE INDEX IF NOT EXISTS "GoogleSheetSyncJob_createdAt_idx" ON "GoogleSheetSyncJob"("createdAt");
