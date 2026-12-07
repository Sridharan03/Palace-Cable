-- AlterTable
ALTER TABLE "WhatsAppMessage" ADD COLUMN "mediaId" TEXT;
ALTER TABLE "WhatsAppMessage" ADD COLUMN "documentFilename" TEXT;

-- CreateTable
CREATE TABLE "WhatsAppConsentLog" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "customerId" INTEGER NOT NULL,
    "consented" BOOLEAN NOT NULL,
    "source" TEXT NOT NULL,
    "actorId" INTEGER,
    "notes" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WhatsAppConsentLog_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
-- Preserves all Customer records and resets legacy whatsappConsent=true to false (no proof of explicit opt-in).
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Customer" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "customerCode" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mobile" TEXT NOT NULL,
    "alternateMobile" TEXT,
    "address" TEXT NOT NULL,
    "area" TEXT NOT NULL,
    "registrationDate" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "remarks" TEXT,
    "cableEnabled" BOOLEAN NOT NULL DEFAULT false,
    "cableChargePaise" INTEGER NOT NULL DEFAULT 0,
    "cableConnectionNo" TEXT,
    "setTopBoxNo" TEXT,
    "internetEnabled" BOOLEAN NOT NULL DEFAULT false,
    "internetChargePaise" INTEGER NOT NULL DEFAULT 0,
    "internetUsername" TEXT,
    "internetPlanName" TEXT,
    "internetSpeed" TEXT,
    "installationDate" DATETIME,
    "renewalDate" DATETIME,
    "openingBalancePaise" INTEGER NOT NULL DEFAULT 0,
    "whatsappConsent" BOOLEAN NOT NULL DEFAULT false,
    "whatsappConsentAt" DATETIME,
    "whatsappConsentSource" TEXT,
    "whatsappConsentRevokedAt" DATETIME,
    "assignedWorkerId" INTEGER,
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Customer_assignedWorkerId_fkey" FOREIGN KEY ("assignedWorkerId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Customer" (
    "id", "customerCode", "name", "mobile", "alternateMobile", "address", "area",
    "registrationDate", "status", "remarks", "cableEnabled", "cableChargePaise",
    "cableConnectionNo", "setTopBoxNo", "internetEnabled", "internetChargePaise",
    "internetUsername", "internetPlanName", "internetSpeed", "installationDate",
    "renewalDate", "openingBalancePaise", "whatsappConsent", "whatsappConsentAt",
    "whatsappConsentSource", "whatsappConsentRevokedAt", "assignedWorkerId",
    "isDeleted", "createdAt", "updatedAt"
)
SELECT
    "id", "customerCode", "name", "mobile", "alternateMobile", "address", "area",
    "registrationDate", "status", "remarks", "cableEnabled", "cableChargePaise",
    "cableConnectionNo", "setTopBoxNo", "internetEnabled", "internetChargePaise",
    "internetUsername", "internetPlanName", "internetSpeed", "installationDate",
    "renewalDate", "openingBalancePaise", 0, NULL, NULL, NULL, "assignedWorkerId",
    "isDeleted", "createdAt", "updatedAt"
FROM "Customer";
DROP TABLE "Customer";
ALTER TABLE "new_Customer" RENAME TO "Customer";
CREATE UNIQUE INDEX "Customer_customerCode_key" ON "Customer"("customerCode");
CREATE INDEX "Customer_area_idx" ON "Customer"("area");
CREATE INDEX "Customer_status_idx" ON "Customer"("status");
CREATE INDEX "Customer_mobile_idx" ON "Customer"("mobile");
CREATE INDEX "Customer_assignedWorkerId_idx" ON "Customer"("assignedWorkerId");
CREATE INDEX "Customer_isDeleted_idx" ON "Customer"("isDeleted");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "WhatsAppConsentLog_customerId_createdAt_idx" ON "WhatsAppConsentLog"("customerId", "createdAt");
