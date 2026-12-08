-- AlterTable
ALTER TABLE "Customer" ADD COLUMN "lastPaymentDate" DATETIME;
ALTER TABLE "Customer" ADD COLUMN "nextPaymentDueDate" DATETIME;

-- CreateIndex
CREATE INDEX "Customer_nextPaymentDueDate_idx" ON "Customer"("nextPaymentDueDate");
