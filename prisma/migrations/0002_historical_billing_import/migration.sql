-- AlterTable: Invoice historical fields + serviceScope unique key
ALTER TABLE "Invoice" ADD COLUMN "serviceScope" TEXT NOT NULL DEFAULT 'COMBINED';
ALTER TABLE "Invoice" ADD COLUMN "isHistorical" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Invoice" ADD COLUMN "historicalServiceType" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "historicalSource" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "collectorTag" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "collectorName" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "amountSource" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "historicalBatchId" INTEGER;
ALTER TABLE "Invoice" ADD COLUMN "historicalImportedAt" TIMESTAMP(3);
ALTER TABLE "Invoice" ADD COLUMN "isDeactivatedInHistory" BOOLEAN NOT NULL DEFAULT false;

DROP INDEX IF EXISTS "Invoice_customerId_accountingMonth_key";
CREATE UNIQUE INDEX "Invoice_customerId_accountingMonth_serviceScope_key" ON "Invoice"("customerId", "accountingMonth", "serviceScope");
CREATE INDEX "Invoice_isHistorical_accountingMonth_idx" ON "Invoice"("isHistorical", "accountingMonth");
CREATE INDEX "Invoice_historicalBatchId_idx" ON "Invoice"("historicalBatchId");

-- AlterTable: Payment historical tracking fields
ALTER TABLE "Payment" ADD COLUMN "isHistorical" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Payment" ADD COLUMN "historicalServiceType" TEXT;
ALTER TABLE "Payment" ADD COLUMN "collectorTag" TEXT;
ALTER TABLE "Payment" ADD COLUMN "collectorName" TEXT;
ALTER TABLE "Payment" ADD COLUMN "historicalBatchId" INTEGER;
ALTER TABLE "Payment" ADD COLUMN "historicalSource" TEXT;

CREATE INDEX "Payment_isHistorical_accountingMonth_idx" ON "Payment"("isHistorical", "accountingMonth");
CREATE INDEX "Payment_collectorTag_idx" ON "Payment"("collectorTag");

-- CreateTable: HistoricalImportBatch
CREATE TABLE "HistoricalImportBatch" (
    "id" SERIAL NOT NULL,
    "batchCode" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "serviceType" TEXT NOT NULL,
    "spreadsheetId" TEXT,
    "sheetTabName" TEXT,
    "fileName" TEXT,
    "allowedMonthsJson" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PREVIEWED',
    "totalCustomerRows" INTEGER NOT NULL DEFAULT 0,
    "totalMonthCells" INTEGER NOT NULL DEFAULT 0,
    "matchedCustomers" INTEGER NOT NULL DEFAULT 0,
    "unmatchedCustomers" INTEGER NOT NULL DEFAULT 0,
    "duplicateCandidates" INTEGER NOT NULL DEFAULT 0,
    "paidCellsCount" INTEGER NOT NULL DEFAULT 0,
    "unpaidCellsCount" INTEGER NOT NULL DEFAULT 0,
    "deactivatedCount" INTEGER NOT NULL DEFAULT 0,
    "manualReviewCount" INTEGER NOT NULL DEFAULT 0,
    "fallbackAmountCount" INTEGER NOT NULL DEFAULT 0,
    "importedCount" INTEGER NOT NULL DEFAULT 0,
    "skippedDuplicateCount" INTEGER NOT NULL DEFAULT 0,
    "skippedManualCount" INTEGER NOT NULL DEFAULT 0,
    "errorCount" INTEGER NOT NULL DEFAULT 0,
    "totalImportedPaise" INTEGER NOT NULL DEFAULT 0,
    "totalOutstandingPaise" INTEGER NOT NULL DEFAULT 0,
    "errorMessage" TEXT,
    "createdById" INTEGER NOT NULL,
    "approvedById" INTEGER,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HistoricalImportBatch_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "HistoricalImportBatch_batchCode_key" ON "HistoricalImportBatch"("batchCode");
CREATE INDEX "HistoricalImportBatch_serviceType_status_idx" ON "HistoricalImportBatch"("serviceType", "status");
CREATE INDEX "HistoricalImportBatch_createdAt_idx" ON "HistoricalImportBatch"("createdAt");

-- CreateTable: HistoricalImportEntry
CREATE TABLE "HistoricalImportEntry" (
    "id" SERIAL NOT NULL,
    "batchId" INTEGER NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "sectionArea" TEXT,
    "rawCustomerName" TEXT NOT NULL,
    "rawBoxNo" TEXT,
    "rawPhone" TEXT,
    "rawPaymentCode" TEXT,
    "rawAmountCol" TEXT,
    "accountingMonth" TEXT NOT NULL,
    "monthHeader" TEXT NOT NULL,
    "rawMonthValue" TEXT NOT NULL,
    "serviceType" TEXT NOT NULL,
    "matchStatus" TEXT NOT NULL,
    "matchedCustomerId" INTEGER,
    "matchMethod" TEXT,
    "candidateMatchesJson" TEXT,
    "collectorTag" TEXT,
    "collectorName" TEXT,
    "interpretedStatus" TEXT NOT NULL,
    "amountSource" TEXT NOT NULL,
    "originalBillPaise" INTEGER NOT NULL DEFAULT 0,
    "paidAmountPaise" INTEGER NOT NULL DEFAULT 0,
    "remainingDuePaise" INTEGER NOT NULL DEFAULT 0,
    "needsManualReview" BOOLEAN NOT NULL DEFAULT false,
    "reviewReason" TEXT,
    "isDeactivated" BOOLEAN NOT NULL DEFAULT false,
    "existingBillConflict" BOOLEAN NOT NULL DEFAULT false,
    "skipImport" BOOLEAN NOT NULL DEFAULT false,
    "importOutcome" TEXT NOT NULL DEFAULT 'PENDING',
    "importedInvoiceId" INTEGER,
    "importedPaymentId" INTEGER,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HistoricalImportEntry_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "HistoricalImportEntry_batchId_accountingMonth_idx" ON "HistoricalImportEntry"("batchId", "accountingMonth");
CREATE INDEX "HistoricalImportEntry_batchId_interpretedStatus_idx" ON "HistoricalImportEntry"("batchId", "interpretedStatus");
CREATE INDEX "HistoricalImportEntry_batchId_needsManualReview_idx" ON "HistoricalImportEntry"("batchId", "needsManualReview");
CREATE INDEX "HistoricalImportEntry_matchedCustomerId_idx" ON "HistoricalImportEntry"("matchedCustomerId");

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_historicalBatchId_fkey" FOREIGN KEY ("historicalBatchId") REFERENCES "HistoricalImportBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_historicalBatchId_fkey" FOREIGN KEY ("historicalBatchId") REFERENCES "HistoricalImportBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "HistoricalImportBatch" ADD CONSTRAINT "HistoricalImportBatch_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HistoricalImportBatch" ADD CONSTRAINT "HistoricalImportBatch_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "HistoricalImportEntry" ADD CONSTRAINT "HistoricalImportEntry_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "HistoricalImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HistoricalImportEntry" ADD CONSTRAINT "HistoricalImportEntry_matchedCustomerId_fkey" FOREIGN KEY ("matchedCustomerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
