-- CreateTable
CREATE TABLE "WhatsAppMessage" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "direction" TEXT NOT NULL,
    "customerId" INTEGER,
    "phone" TEXT NOT NULL,
    "templateName" TEXT,
    "messageType" TEXT NOT NULL,
    "bodyPreview" TEXT NOT NULL,
    "parametersJson" TEXT,
    "metaMessageId" TEXT,
    "dedupeKey" TEXT,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "errorMessage" TEXT,
    "sentById" INTEGER,
    "sentAt" DATETIME,
    "deliveredAt" DATETIME,
    "readAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "WhatsAppMessage_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SupportTicket" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "ticketNumber" TEXT NOT NULL,
    "customerId" INTEGER,
    "phone" TEXT NOT NULL,
    "customerName" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'GENERAL',
    "priority" TEXT NOT NULL DEFAULT 'NORMAL',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "source" TEXT NOT NULL DEFAULT 'WHATSAPP',
    "lastInboundMessageId" TEXT,
    "lastInboundAt" DATETIME,
    "resolvedById" INTEGER,
    "resolutionNote" TEXT,
    "resolvedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SupportTicket_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WhatsAppWebhookEvent" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "eventKey" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "payloadJson" TEXT NOT NULL,
    "processedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_BusinessSettings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT DEFAULT 1,
    "businessName" TEXT NOT NULL DEFAULT 'CableNet Manager',
    "businessAddress" TEXT NOT NULL DEFAULT '14, MG Road, Indiranagar, Bengaluru - 560038',
    "contactNumber" TEXT NOT NULL DEFAULT '+91 98450 12345',
    "logoUrl" TEXT,
    "defaultCurrency" TEXT NOT NULL DEFAULT 'INR',
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "financialYear" TEXT NOT NULL DEFAULT '2026-27',
    "monthlyBillingDay" INTEGER NOT NULL DEFAULT 1,
    "paymentDueDay" INTEGER NOT NULL DEFAULT 10,
    "defaultCableChargePaise" INTEGER NOT NULL DEFAULT 25000,
    "defaultInternetChargePaise" INTEGER NOT NULL DEFAULT 50000,
    "receiptPrefix" TEXT NOT NULL DEFAULT 'CN-RCP',
    "customerIdPrefix" TEXT NOT NULL DEFAULT 'CN-',
    "autoBackupSchedule" TEXT NOT NULL DEFAULT 'DAILY',
    "whatsappEnabled" BOOLEAN NOT NULL DEFAULT false,
    "whatsappAutoReceipt" BOOLEAN NOT NULL DEFAULT true,
    "whatsappAutoBillReminder" BOOLEAN NOT NULL DEFAULT false,
    "whatsappAutoWelcome" BOOLEAN NOT NULL DEFAULT false,
    "whatsappAutoComplaintAck" BOOLEAN NOT NULL DEFAULT true,
    "whatsappDefaultLanguage" TEXT NOT NULL DEFAULT 'en',
    "whatsappAutoReplyText" TEXT NOT NULL DEFAULT 'Thank you for contacting CableNet Support. Your message has been received. Our team will assist you shortly.',
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_BusinessSettings" ("autoBackupSchedule", "businessAddress", "businessName", "contactNumber", "customerIdPrefix", "defaultCableChargePaise", "defaultCurrency", "defaultInternetChargePaise", "financialYear", "id", "logoUrl", "monthlyBillingDay", "paymentDueDay", "receiptPrefix", "timezone", "updatedAt") SELECT "autoBackupSchedule", "businessAddress", "businessName", "contactNumber", "customerIdPrefix", "defaultCableChargePaise", "defaultCurrency", "defaultInternetChargePaise", "financialYear", "id", "logoUrl", "monthlyBillingDay", "paymentDueDay", "receiptPrefix", "timezone", "updatedAt" FROM "BusinessSettings";
DROP TABLE "BusinessSettings";
ALTER TABLE "new_BusinessSettings" RENAME TO "BusinessSettings";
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
    "whatsappConsent" BOOLEAN NOT NULL DEFAULT true,
    "assignedWorkerId" INTEGER,
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Customer_assignedWorkerId_fkey" FOREIGN KEY ("assignedWorkerId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Customer" ("address", "alternateMobile", "area", "assignedWorkerId", "cableChargePaise", "cableConnectionNo", "cableEnabled", "createdAt", "customerCode", "id", "installationDate", "internetChargePaise", "internetEnabled", "internetPlanName", "internetSpeed", "internetUsername", "isDeleted", "mobile", "name", "openingBalancePaise", "registrationDate", "remarks", "renewalDate", "setTopBoxNo", "status", "updatedAt") SELECT "address", "alternateMobile", "area", "assignedWorkerId", "cableChargePaise", "cableConnectionNo", "cableEnabled", "createdAt", "customerCode", "id", "installationDate", "internetChargePaise", "internetEnabled", "internetPlanName", "internetSpeed", "internetUsername", "isDeleted", "mobile", "name", "openingBalancePaise", "registrationDate", "remarks", "renewalDate", "setTopBoxNo", "status", "updatedAt" FROM "Customer";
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
CREATE UNIQUE INDEX "WhatsAppMessage_metaMessageId_key" ON "WhatsAppMessage"("metaMessageId");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppMessage_dedupeKey_key" ON "WhatsAppMessage"("dedupeKey");

-- CreateIndex
CREATE INDEX "WhatsAppMessage_customerId_idx" ON "WhatsAppMessage"("customerId");

-- CreateIndex
CREATE INDEX "WhatsAppMessage_phone_idx" ON "WhatsAppMessage"("phone");

-- CreateIndex
CREATE INDEX "WhatsAppMessage_status_idx" ON "WhatsAppMessage"("status");

-- CreateIndex
CREATE INDEX "WhatsAppMessage_direction_idx" ON "WhatsAppMessage"("direction");

-- CreateIndex
CREATE INDEX "WhatsAppMessage_createdAt_idx" ON "WhatsAppMessage"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SupportTicket_ticketNumber_key" ON "SupportTicket"("ticketNumber");

-- CreateIndex
CREATE INDEX "SupportTicket_status_idx" ON "SupportTicket"("status");

-- CreateIndex
CREATE INDEX "SupportTicket_customerId_idx" ON "SupportTicket"("customerId");

-- CreateIndex
CREATE INDEX "SupportTicket_phone_idx" ON "SupportTicket"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppWebhookEvent_eventKey_key" ON "WhatsAppWebhookEvent"("eventKey");
