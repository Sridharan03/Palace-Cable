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
    "whatsappBusinessNumber" TEXT NOT NULL DEFAULT '+91 89037 58175',
    "whatsappAutoReceipt" BOOLEAN NOT NULL DEFAULT true,
    "whatsappAutoBillReminder" BOOLEAN NOT NULL DEFAULT false,
    "whatsappAutoWelcome" BOOLEAN NOT NULL DEFAULT false,
    "whatsappAutoComplaintAck" BOOLEAN NOT NULL DEFAULT true,
    "whatsappDefaultLanguage" TEXT NOT NULL DEFAULT 'en',
    "whatsappAutoReplyText" TEXT NOT NULL DEFAULT 'Thank you for contacting CableNet Support. Your message has been received. Our team will assist you shortly.',
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_BusinessSettings" ("autoBackupSchedule", "businessAddress", "businessName", "contactNumber", "customerIdPrefix", "defaultCableChargePaise", "defaultCurrency", "defaultInternetChargePaise", "financialYear", "id", "logoUrl", "monthlyBillingDay", "paymentDueDay", "receiptPrefix", "timezone", "updatedAt", "whatsappAutoBillReminder", "whatsappAutoComplaintAck", "whatsappAutoReceipt", "whatsappAutoReplyText", "whatsappAutoWelcome", "whatsappDefaultLanguage", "whatsappEnabled") SELECT "autoBackupSchedule", "businessAddress", "businessName", "contactNumber", "customerIdPrefix", "defaultCableChargePaise", "defaultCurrency", "defaultInternetChargePaise", "financialYear", "id", "logoUrl", "monthlyBillingDay", "paymentDueDay", "receiptPrefix", "timezone", "updatedAt", "whatsappAutoBillReminder", "whatsappAutoComplaintAck", "whatsappAutoReceipt", "whatsappAutoReplyText", "whatsappAutoWelcome", "whatsappDefaultLanguage", "whatsappEnabled" FROM "BusinessSettings";
DROP TABLE "BusinessSettings";
ALTER TABLE "new_BusinessSettings" RENAME TO "BusinessSettings";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
