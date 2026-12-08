-- CreateTable
CREATE TABLE "BillingPeriod" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "billingPeriod" TEXT NOT NULL,
    "monthLabel" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" DATETIME,
    "cutoffAt" DATETIME,
    "reportGeneratedAt" DATETIME,
    "remindersTriggeredAt" DATETIME,
    "totalInvoicesCreated" INTEGER NOT NULL DEFAULT 0,
    "autoClosed" BOOLEAN NOT NULL DEFAULT false,
    "autoStarted" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "CalendarHolidayCache" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "year" INTEGER NOT NULL,
    "region" TEXT NOT NULL DEFAULT 'IN-TN',
    "sourceUrl" TEXT NOT NULL,
    "holidaysJson" TEXT NOT NULL,
    "fetchedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE UNIQUE INDEX "BillingPeriod_billingPeriod_key" ON "BillingPeriod"("billingPeriod");

-- CreateIndex
CREATE INDEX "BillingPeriod_status_idx" ON "BillingPeriod"("status");

-- CreateIndex
CREATE UNIQUE INDEX "CalendarHolidayCache_year_region_key" ON "CalendarHolidayCache"("year", "region");
