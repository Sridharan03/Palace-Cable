-- AlterTable
ALTER TABLE "Payment" ADD COLUMN "reversalStatus" TEXT NOT NULL DEFAULT 'NONE';
ALTER TABLE "Payment" ADD COLUMN "cancelledById" INTEGER REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Payment" ADD COLUMN "cancelledAt" DATETIME;
ALTER TABLE "Payment" ADD COLUMN "cancelReason" TEXT;
ALTER TABLE "Payment" ADD COLUMN "approvedById" INTEGER REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Payment" ADD COLUMN "approvedAt" DATETIME;
ALTER TABLE "Payment" ADD COLUMN "reversedById" INTEGER REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Payment" ADD COLUMN "reversedAt" DATETIME;
ALTER TABLE "Payment" ADD COLUMN "reversalReason" TEXT;
ALTER TABLE "Payment" ADD COLUMN "reversalTransactionId" TEXT;

-- CreateIndex
CREATE INDEX "Payment_reversalStatus_idx" ON "Payment"("reversalStatus");

-- CreateTable
CREATE TABLE "PaymentReversal" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "reversalTransactionId" TEXT NOT NULL,
    "originalPaymentId" INTEGER NOT NULL,
    "originalTransactionId" TEXT NOT NULL,
    "customerId" INTEGER NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "method" TEXT NOT NULL,
    "requestType" TEXT NOT NULL DEFAULT 'REVERSAL',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reasonCategory" TEXT,
    "reason" TEXT NOT NULL,
    "reviewNote" TEXT,
    "initiatedById" INTEGER NOT NULL,
    "initiatedByRole" TEXT NOT NULL,
    "reviewedById" INTEGER,
    "reviewedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "PaymentReversal_originalPaymentId_fkey" FOREIGN KEY ("originalPaymentId") REFERENCES "Payment" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PaymentReversal_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PaymentReversal_initiatedById_fkey" FOREIGN KEY ("initiatedById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PaymentReversal_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "PaymentReversal_reversalTransactionId_key" ON "PaymentReversal"("reversalTransactionId");
CREATE INDEX "PaymentReversal_originalPaymentId_idx" ON "PaymentReversal"("originalPaymentId");
CREATE INDEX "PaymentReversal_status_idx" ON "PaymentReversal"("status");
CREATE INDEX "PaymentReversal_customerId_idx" ON "PaymentReversal"("customerId");
