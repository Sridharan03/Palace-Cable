import Database from 'better-sqlite3';
import { PrismaClient } from '@prisma/client';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';

dotenv.config();
if (!process.env.DIRECT_URL && process.env.DATABASE_URL) {
  process.env.DIRECT_URL = process.env.DATABASE_URL;
}

type ColumnKind = 'int' | 'string' | 'bool' | 'date';

type PrismaDelegateName = Exclude<Extract<keyof PrismaClient, string>, `$${string}`>;

interface TableSpec {
  tableName: string;
  prismaKey: PrismaDelegateName;
  hasSerialId: boolean;
  columns: Record<string, ColumnKind>;
}

const TABLE_SPECS: TableSpec[] = [
  {
    tableName: 'Role',
    prismaKey: 'role',
    hasSerialId: true,
    columns: { id: 'int', name: 'string', description: 'string', createdAt: 'date', updatedAt: 'date' },
  },
  {
    tableName: 'User',
    prismaKey: 'user',
    hasSerialId: true,
    columns: {
      id: 'int',
      username: 'string',
      email: 'string',
      fullName: 'string',
      phone: 'string',
      passwordHash: 'string',
      roleId: 'int',
      isActive: 'bool',
      failedLoginAttempts: 'int',
      lockedUntil: 'date',
      lastLoginAt: 'date',
      createdAt: 'date',
      updatedAt: 'date',
    },
  },
  {
    tableName: 'Session',
    prismaKey: 'session',
    hasSerialId: false,
    columns: {
      id: 'string',
      tokenHash: 'string',
      userId: 'int',
      rememberMe: 'bool',
      expiresAt: 'date',
      ipAddress: 'string',
      userAgent: 'string',
      createdAt: 'date',
    },
  },
  {
    tableName: 'PasswordResetToken',
    prismaKey: 'passwordResetToken',
    hasSerialId: false,
    columns: {
      id: 'string',
      userId: 'int',
      tokenHash: 'string',
      expiresAt: 'date',
      usedAt: 'date',
      createdAt: 'date',
    },
  },
  {
    tableName: 'BusinessSettings',
    prismaKey: 'businessSettings',
    hasSerialId: false,
    columns: {
      id: 'int',
      businessName: 'string',
      businessAddress: 'string',
      contactNumber: 'string',
      logoUrl: 'string',
      defaultCurrency: 'string',
      timezone: 'string',
      financialYear: 'string',
      monthlyBillingDay: 'int',
      paymentDueDay: 'int',
      defaultCableChargePaise: 'int',
      defaultInternetChargePaise: 'int',
      receiptPrefix: 'string',
      customerIdPrefix: 'string',
      autoBackupSchedule: 'string',
      whatsappEnabled: 'bool',
      whatsappBusinessNumber: 'string',
      whatsappAutoReceipt: 'bool',
      whatsappAutoBillReminder: 'bool',
      whatsappAutoWelcome: 'bool',
      whatsappAutoComplaintAck: 'bool',
      whatsappDefaultLanguage: 'string',
      whatsappAutoReplyText: 'string',
      updatedAt: 'date',
    },
  },
  {
    tableName: 'ServicePlan',
    prismaKey: 'servicePlan',
    hasSerialId: true,
    columns: {
      id: 'int',
      serviceType: 'string',
      name: 'string',
      speed: 'string',
      monthlyPricePaise: 'int',
      description: 'string',
      isActive: 'bool',
      createdAt: 'date',
      updatedAt: 'date',
    },
  },
  {
    tableName: 'Customer',
    prismaKey: 'customer',
    hasSerialId: true,
    columns: {
      id: 'int',
      customerCode: 'string',
      name: 'string',
      mobile: 'string',
      alternateMobile: 'string',
      address: 'string',
      area: 'string',
      registrationDate: 'date',
      status: 'string',
      remarks: 'string',
      cableEnabled: 'bool',
      cableChargePaise: 'int',
      cableConnectionNo: 'string',
      setTopBoxNo: 'string',
      internetEnabled: 'bool',
      internetChargePaise: 'int',
      internetUsername: 'string',
      internetPlanName: 'string',
      internetSpeed: 'string',
      installationDate: 'date',
      renewalDate: 'date',
      openingBalancePaise: 'int',
      lastPaymentDate: 'date',
      nextPaymentDueDate: 'date',
      whatsappConsent: 'bool',
      whatsappConsentAt: 'date',
      whatsappConsentSource: 'string',
      whatsappConsentRevokedAt: 'date',
      assignedWorkerId: 'int',
      isDeleted: 'bool',
      createdAt: 'date',
      updatedAt: 'date',
    },
  },
  {
    tableName: 'CustomerSubscription',
    prismaKey: 'customerSubscription',
    hasSerialId: true,
    columns: {
      id: 'int',
      customerId: 'int',
      servicePlanId: 'int',
      serviceType: 'string',
      customPricePaise: 'int',
      startDate: 'date',
      endDate: 'date',
      status: 'string',
      createdAt: 'date',
      updatedAt: 'date',
    },
  },
  {
    tableName: 'Invoice',
    prismaKey: 'invoice',
    hasSerialId: true,
    columns: {
      id: 'int',
      invoiceNumber: 'string',
      customerId: 'int',
      accountingMonth: 'string',
      billingDate: 'date',
      dueDate: 'date',
      openingBalancePaise: 'int',
      cableChargePaise: 'int',
      internetChargePaise: 'int',
      adjustmentPaise: 'int',
      currentBillPaise: 'int',
      totalPayablePaise: 'int',
      paidAmountPaise: 'int',
      creditAppliedPaise: 'int',
      remainingDuePaise: 'int',
      status: 'string',
      isFinalized: 'bool',
      createdAt: 'date',
      updatedAt: 'date',
    },
  },
  {
    tableName: 'InvoiceLine',
    prismaKey: 'invoiceLine',
    hasSerialId: true,
    columns: {
      id: 'int',
      invoiceId: 'int',
      serviceType: 'string',
      description: 'string',
      amountPaise: 'int',
      createdAt: 'date',
    },
  },
  {
    tableName: 'CollectionSession',
    prismaKey: 'collectionSession',
    hasSerialId: true,
    columns: {
      id: 'int',
      workerId: 'int',
      sessionDate: 'string',
      cashTotalPaise: 'int',
      upiTotalPaise: 'int',
      transactionCount: 'int',
      status: 'string',
      submittedAt: 'date',
      verifiedById: 'int',
      verifiedAt: 'date',
      notes: 'string',
      createdAt: 'date',
      updatedAt: 'date',
    },
  },
  {
    tableName: 'Payment',
    prismaKey: 'payment',
    hasSerialId: true,
    columns: {
      id: 'int',
      transactionId: 'string',
      receiptNumber: 'string',
      idempotencyKey: 'string',
      customerId: 'int',
      collectedById: 'int',
      collectionSessionId: 'int',
      accountingMonth: 'string',
      amountPaise: 'int',
      method: 'string',
      upiReference: 'string',
      paymentDate: 'date',
      remarks: 'string',
      status: 'string',
      reversalStatus: 'string',
      flagReason: 'string',
      correctedFromPaymentId: 'int',
      cancelledById: 'int',
      cancelledAt: 'date',
      cancelReason: 'string',
      approvedById: 'int',
      approvedAt: 'date',
      reversedById: 'int',
      reversedAt: 'date',
      reversalReason: 'string',
      reversalTransactionId: 'string',
      createdAt: 'date',
      updatedAt: 'date',
    },
  },
  {
    tableName: 'PaymentReversal',
    prismaKey: 'paymentReversal',
    hasSerialId: true,
    columns: {
      id: 'int',
      reversalTransactionId: 'string',
      originalPaymentId: 'int',
      originalTransactionId: 'string',
      customerId: 'int',
      amountPaise: 'int',
      method: 'string',
      requestType: 'string',
      status: 'string',
      reasonCategory: 'string',
      reason: 'string',
      reviewNote: 'string',
      initiatedById: 'int',
      initiatedByRole: 'string',
      reviewedById: 'int',
      reviewedAt: 'date',
      createdAt: 'date',
      updatedAt: 'date',
    },
  },
  {
    tableName: 'PaymentAllocation',
    prismaKey: 'paymentAllocation',
    hasSerialId: true,
    columns: {
      id: 'int',
      paymentId: 'int',
      invoiceId: 'int',
      allocatedAmountPaise: 'int',
      createdAt: 'date',
    },
  },
  {
    tableName: 'CustomerCredit',
    prismaKey: 'customerCredit',
    hasSerialId: true,
    columns: {
      id: 'int',
      customerId: 'int',
      sourcePaymentId: 'int',
      amountPaise: 'int',
      remainingPaise: 'int',
      reason: 'string',
      createdAt: 'date',
      updatedAt: 'date',
    },
  },
  {
    tableName: 'AccountAdjustment',
    prismaKey: 'accountAdjustment',
    hasSerialId: true,
    columns: {
      id: 'int',
      customerId: 'int',
      invoiceId: 'int',
      accountingMonth: 'string',
      adjustmentType: 'string',
      amountPaise: 'int',
      reason: 'string',
      createdById: 'int',
      createdAt: 'date',
      updatedAt: 'date',
    },
  },
  {
    tableName: 'CorrectionRequest',
    prismaKey: 'correctionRequest',
    hasSerialId: true,
    columns: {
      id: 'int',
      paymentId: 'int',
      requestedById: 'int',
      requestedAmountPaise: 'int',
      requestedMethod: 'string',
      reason: 'string',
      status: 'string',
      reviewedById: 'int',
      reviewNote: 'string',
      reviewedAt: 'date',
      createdAt: 'date',
      updatedAt: 'date',
    },
  },
  {
    tableName: 'MonthlyClosing',
    prismaKey: 'monthlyClosing',
    hasSerialId: true,
    columns: {
      id: 'int',
      accountingMonth: 'string',
      monthLabel: 'string',
      snapshotRef: 'string',
      status: 'string',
      totalCustomers: 'int',
      activeCustomers: 'int',
      cableConnections: 'int',
      internetConnections: 'int',
      totalOpeningPaise: 'int',
      totalMonthlyBillingPaise: 'int',
      totalAdjustmentsPaise: 'int',
      totalCollectionsPaise: 'int',
      totalCashPaise: 'int',
      totalUpiPaise: 'int',
      totalCreditPaise: 'int',
      totalClosingOutstandingPaise: 'int',
      transactionCount: 'int',
      exceptionCount: 'int',
      exceptionsJson: 'string',
      approvedById: 'int',
      approvedAt: 'date',
      finalizedAt: 'date',
      reopenReason: 'string',
      createdAt: 'date',
      updatedAt: 'date',
    },
  },
  {
    tableName: 'MonthlyClosingCustomerSnapshot',
    prismaKey: 'monthlyClosingCustomerSnapshot',
    hasSerialId: true,
    columns: {
      id: 'int',
      monthlyClosingId: 'int',
      customerId: 'int',
      customerCode: 'string',
      customerName: 'string',
      phone: 'string',
      address: 'string',
      area: 'string',
      customerStatus: 'string',
      openingBalancePaise: 'int',
      cableChargePaise: 'int',
      internetChargePaise: 'int',
      adjustmentsPaise: 'int',
      currentMonthlyBillPaise: 'int',
      totalPayablePaise: 'int',
      totalPaidPaise: 'int',
      creditBalancePaise: 'int',
      closingOutstandingPaise: 'int',
      createdAt: 'date',
    },
  },
  {
    tableName: 'MonthlyClosingTransactionSnapshot',
    prismaKey: 'monthlyClosingTransactionSnapshot',
    hasSerialId: true,
    columns: {
      id: 'int',
      monthlyClosingId: 'int',
      paymentId: 'int',
      transactionId: 'string',
      receiptNumber: 'string',
      customerId: 'int',
      customerCode: 'string',
      customerName: 'string',
      workerId: 'int',
      workerName: 'string',
      amountPaise: 'int',
      method: 'string',
      upiReference: 'string',
      paymentDate: 'date',
      status: 'string',
      remarks: 'string',
      createdAt: 'date',
    },
  },
  {
    tableName: 'AuditLog',
    prismaKey: 'auditLog',
    hasSerialId: true,
    columns: {
      id: 'int',
      eventId: 'string',
      userId: 'int',
      userRole: 'string',
      actionType: 'string',
      entityType: 'string',
      entityId: 'string',
      previousDataJson: 'string',
      newDataJson: 'string',
      reason: 'string',
      ipAddress: 'string',
      createdAt: 'date',
    },
  },
  {
    tableName: 'Notification',
    prismaKey: 'notification',
    hasSerialId: true,
    columns: {
      id: 'int',
      userId: 'int',
      targetRole: 'string',
      title: 'string',
      message: 'string',
      category: 'string',
      isRead: 'bool',
      linkPath: 'string',
      createdAt: 'date',
    },
  },
  {
    tableName: 'BackupRecord',
    prismaKey: 'backupRecord',
    hasSerialId: true,
    columns: {
      id: 'int',
      filename: 'string',
      sizeBytes: 'int',
      checksum: 'string',
      status: 'string',
      createdById: 'int',
      notes: 'string',
      createdAt: 'date',
    },
  },
  {
    tableName: 'WhatsAppMessage',
    prismaKey: 'whatsAppMessage',
    hasSerialId: true,
    columns: {
      id: 'int',
      direction: 'string',
      customerId: 'int',
      phone: 'string',
      templateName: 'string',
      messageType: 'string',
      bodyPreview: 'string',
      parametersJson: 'string',
      mediaId: 'string',
      documentFilename: 'string',
      metaMessageId: 'string',
      dedupeKey: 'string',
      status: 'string',
      errorMessage: 'string',
      sentById: 'int',
      sentAt: 'date',
      deliveredAt: 'date',
      readAt: 'date',
      createdAt: 'date',
      updatedAt: 'date',
    },
  },
  {
    tableName: 'WhatsAppConsentLog',
    prismaKey: 'whatsAppConsentLog',
    hasSerialId: true,
    columns: {
      id: 'int',
      customerId: 'int',
      consented: 'bool',
      source: 'string',
      actorId: 'int',
      notes: 'string',
      createdAt: 'date',
    },
  },
  {
    tableName: 'SupportTicket',
    prismaKey: 'supportTicket',
    hasSerialId: true,
    columns: {
      id: 'int',
      ticketNumber: 'string',
      customerId: 'int',
      phone: 'string',
      customerName: 'string',
      subject: 'string',
      description: 'string',
      category: 'string',
      priority: 'string',
      status: 'string',
      source: 'string',
      lastInboundMessageId: 'string',
      lastInboundAt: 'date',
      resolvedById: 'int',
      resolutionNote: 'string',
      resolvedAt: 'date',
      createdAt: 'date',
      updatedAt: 'date',
    },
  },
  {
    tableName: 'WhatsAppWebhookEvent',
    prismaKey: 'whatsAppWebhookEvent',
    hasSerialId: true,
    columns: {
      id: 'int',
      eventKey: 'string',
      eventType: 'string',
      payloadJson: 'string',
      processedAt: 'date',
    },
  },
  {
    tableName: 'BillingPeriod',
    prismaKey: 'billingPeriod',
    hasSerialId: true,
    columns: {
      id: 'int',
      billingPeriod: 'string',
      monthLabel: 'string',
      status: 'string',
      startedAt: 'date',
      closedAt: 'date',
      cutoffAt: 'date',
      reportGeneratedAt: 'date',
      remindersTriggeredAt: 'date',
      totalInvoicesCreated: 'int',
      autoClosed: 'bool',
      autoStarted: 'bool',
      notes: 'string',
      createdAt: 'date',
      updatedAt: 'date',
    },
  },
  {
    tableName: 'CalendarHolidayCache',
    prismaKey: 'calendarHolidayCache',
    hasSerialId: true,
    columns: {
      id: 'int',
      year: 'int',
      region: 'string',
      sourceUrl: 'string',
      holidaysJson: 'string',
      fetchedAt: 'date',
    },
  },
  {
    tableName: 'GoogleSheetSyncJob',
    prismaKey: 'googleSheetSyncJob',
    hasSerialId: true,
    columns: {
      id: 'int',
      dedupeKey: 'string',
      eventType: 'string',
      entityType: 'string',
      entityId: 'string',
      reason: 'string',
      status: 'string',
      attempts: 'int',
      maxAttempts: 'int',
      nextRetryAt: 'date',
      lastError: 'string',
      completedAt: 'date',
      createdAt: 'date',
      updatedAt: 'date',
    },
  },
  {
    tableName: 'GoogleSheetSyncState',
    prismaKey: 'googleSheetSyncState',
    hasSerialId: false,
    columns: {
      id: 'int',
      lastSyncStatus: 'string',
      lastAttemptAt: 'date',
      lastSuccessAt: 'date',
      lastFullSyncAt: 'date',
      lastReconciledAt: 'date',
      lastError: 'string',
      lastSummaryJson: 'string',
      updatedAt: 'date',
    },
  },
];

interface FinancialSummary {
  customersTotal: number;
  customersActive: number;
  customersDeleted: number;
  customerCableChargePaise: number;
  customerActiveCableChargePaise: number;
  customerInternetChargePaise: number;
  customerActiveInternetChargePaise: number;
  customerOpeningBalancePaise: number;
  invoiceCount: number;
  invoiceOpeningBalancePaise: number;
  invoiceCableChargePaise: number;
  invoiceInternetChargePaise: number;
  invoiceAdjustmentPaise: number;
  invoiceCurrentBillPaise: number;
  invoiceTotalPayablePaise: number;
  invoicePaidAmountPaise: number;
  invoiceCreditAppliedPaise: number;
  invoiceRemainingDuePaise: number;
  paymentCount: number;
  paymentAllAmountPaise: number;
  paymentConfirmedFlaggedPaise: number;
  paymentReversedCancelledPaise: number;
  paymentAllocationSumPaise: number;
  customerCreditAmountPaise: number;
  customerCreditRemainingPaise: number;
  accountAdjustmentPaise: number;
  paymentReversalPaise: number;
  collectionSessionCashPaise: number;
  collectionSessionUpiPaise: number;
  collectionSessionTxCount: number;
  monthlyClosingBillingPaise: number;
  monthlyClosingCollectionsPaise: number;
  monthlyClosingOutstandingPaise: number;
}

function parseSqliteValue(val: unknown, kind: ColumnKind): unknown {
  if (val === null || val === undefined) return null;
  switch (kind) {
    case 'int': {
      const n = Number(val);
      if (!Number.isFinite(n)) {
        throw new Error(`Invalid integer value in SQLite export: ${String(val)}`);
      }
      return Math.trunc(n);
    }
    case 'bool': {
      if (typeof val === 'boolean') return val;
      if (typeof val === 'number') return val !== 0;
      const s = String(val).trim().toLowerCase();
      return s === '1' || s === 'true';
    }
    case 'date': {
      if (val instanceof Date) return val;
      if (typeof val === 'number') {
        const d = new Date(val);
        if (Number.isNaN(d.getTime())) throw new Error(`Invalid numeric date: ${val}`);
        return d;
      }
      const s = String(val).trim();
      if (!s) return null;
      const d = /^\d+$/.test(s) ? new Date(Number(s)) : new Date(s);
      if (Number.isNaN(d.getTime())) {
        throw new Error(`Invalid string date in SQLite export: ${s}`);
      }
      return d;
    }
    case 'string':
      return String(val);
  }
}

function readSqliteTables(sqlitePath: string) {
  const db = new Database(sqlitePath, { readonly: true, fileMustExist: true });
  try {
    const existingTables = new Set(
      (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>).map((r) => r.name)
    );

    const data: Record<string, Array<Record<string, unknown>>> = {};
    const counts: Record<string, number> = {};

    for (const spec of TABLE_SPECS) {
      if (!existingTables.has(spec.tableName)) {
        data[spec.tableName] = [];
        counts[spec.tableName] = 0;
        continue;
      }
      const orderClause = spec.columns.id ? 'ORDER BY "id" ASC' : '';
      const rawRows = db.prepare(`SELECT * FROM "${spec.tableName}" ${orderClause}`).all() as Array<Record<string, unknown>>;
      const normalizedRows = rawRows.map((raw) => {
        const out: Record<string, unknown> = {};
        for (const [col, kind] of Object.entries(spec.columns)) {
          if (col in raw) {
            out[col] = parseSqliteValue(raw[col], kind);
          }
        }
        return out;
      });
      data[spec.tableName] = normalizedRows;
      counts[spec.tableName] = normalizedRows.length;
    }

    return { data, counts };
  } finally {
    db.close();
  }
}

function sumNum(rows: Array<Record<string, unknown>>, field: string): number {
  let total = 0;
  for (const r of rows) {
    total += Number(r[field] ?? 0);
  }
  return total;
}

function computeSummaryFromRows(data: Record<string, Array<Record<string, unknown>>>): FinancialSummary {
  const customers = data.Customer || [];
  const activeNonDeleted = customers.filter((c) => !c.isDeleted && c.status === 'ACTIVE');
  const invoices = data.Invoice || [];
  const payments = data.Payment || [];
  const allocations = data.PaymentAllocation || [];
  const credits = data.CustomerCredit || [];
  const adjustments = data.AccountAdjustment || [];
  const reversals = data.PaymentReversal || [];
  const sessions = data.CollectionSession || [];
  const closings = data.MonthlyClosing || [];

  return {
    customersTotal: customers.length,
    customersActive: activeNonDeleted.length,
    customersDeleted: customers.filter((c) => Boolean(c.isDeleted)).length,
    customerCableChargePaise: sumNum(customers.filter((c) => !c.isDeleted), 'cableChargePaise'),
    customerActiveCableChargePaise: sumNum(activeNonDeleted.filter((c) => Boolean(c.cableEnabled)), 'cableChargePaise'),
    customerInternetChargePaise: sumNum(customers.filter((c) => !c.isDeleted), 'internetChargePaise'),
    customerActiveInternetChargePaise: sumNum(activeNonDeleted.filter((c) => Boolean(c.internetEnabled)), 'internetChargePaise'),
    customerOpeningBalancePaise: sumNum(customers, 'openingBalancePaise'),
    invoiceCount: invoices.length,
    invoiceOpeningBalancePaise: sumNum(invoices, 'openingBalancePaise'),
    invoiceCableChargePaise: sumNum(invoices, 'cableChargePaise'),
    invoiceInternetChargePaise: sumNum(invoices, 'internetChargePaise'),
    invoiceAdjustmentPaise: sumNum(invoices, 'adjustmentPaise'),
    invoiceCurrentBillPaise: sumNum(invoices, 'currentBillPaise'),
    invoiceTotalPayablePaise: sumNum(invoices, 'totalPayablePaise'),
    invoicePaidAmountPaise: sumNum(invoices, 'paidAmountPaise'),
    invoiceCreditAppliedPaise: sumNum(invoices, 'creditAppliedPaise'),
    invoiceRemainingDuePaise: sumNum(invoices, 'remainingDuePaise'),
    paymentCount: payments.length,
    paymentAllAmountPaise: sumNum(payments, 'amountPaise'),
    paymentConfirmedFlaggedPaise: sumNum(
      payments.filter((p) => p.status === 'CONFIRMED' || p.status === 'FLAGGED'),
      'amountPaise'
    ),
    paymentReversedCancelledPaise: sumNum(
      payments.filter((p) => p.status === 'REVERSED' || p.status === 'CANCELLED' || p.status === 'VOIDED'),
      'amountPaise'
    ),
    paymentAllocationSumPaise: sumNum(allocations, 'allocatedAmountPaise'),
    customerCreditAmountPaise: sumNum(credits, 'amountPaise'),
    customerCreditRemainingPaise: sumNum(credits, 'remainingPaise'),
    accountAdjustmentPaise: sumNum(adjustments, 'amountPaise'),
    paymentReversalPaise: sumNum(reversals, 'amountPaise'),
    collectionSessionCashPaise: sumNum(sessions, 'cashTotalPaise'),
    collectionSessionUpiPaise: sumNum(sessions, 'upiTotalPaise'),
    collectionSessionTxCount: sumNum(sessions, 'transactionCount'),
    monthlyClosingBillingPaise: sumNum(closings, 'totalMonthlyBillingPaise'),
    monthlyClosingCollectionsPaise: sumNum(closings, 'totalCollectionsPaise'),
    monthlyClosingOutstandingPaise: sumNum(closings, 'totalClosingOutstandingPaise'),
  };
}

async function computePostgresCountsAndSummary(client: Pick<PrismaClient, PrismaDelegateName>) {
  const clientMap = client as unknown as Record<string, { count: () => Promise<number> }>;
  const counts: Record<string, number> = {};
  for (const spec of TABLE_SPECS) {
    counts[spec.tableName] = await clientMap[spec.prismaKey].count();
  }

  const [
    customers,
    invoices,
    payments,
    allocations,
    credits,
    adjustments,
    reversals,
    sessions,
    closings,
  ] = await Promise.all([
    client.customer.findMany({
      select: {
        status: true,
        isDeleted: true,
        cableEnabled: true,
        cableChargePaise: true,
        internetEnabled: true,
        internetChargePaise: true,
        openingBalancePaise: true,
      },
    }),
    client.invoice.findMany({
      select: {
        openingBalancePaise: true,
        cableChargePaise: true,
        internetChargePaise: true,
        adjustmentPaise: true,
        currentBillPaise: true,
        totalPayablePaise: true,
        paidAmountPaise: true,
        creditAppliedPaise: true,
        remainingDuePaise: true,
      },
    }),
    client.payment.findMany({ select: { amountPaise: true, status: true } }),
    client.paymentAllocation.findMany({ select: { allocatedAmountPaise: true } }),
    client.customerCredit.findMany({ select: { amountPaise: true, remainingPaise: true } }),
    client.accountAdjustment.findMany({ select: { amountPaise: true } }),
    client.paymentReversal.findMany({ select: { amountPaise: true } }),
    client.collectionSession.findMany({ select: { cashTotalPaise: true, upiTotalPaise: true, transactionCount: true } }),
    client.monthlyClosing.findMany({
      select: {
        totalMonthlyBillingPaise: true,
        totalCollectionsPaise: true,
        totalClosingOutstandingPaise: true,
      },
    }),
  ]);

  const summary = computeSummaryFromRows({
    Customer: customers as unknown as Array<Record<string, unknown>>,
    Invoice: invoices as unknown as Array<Record<string, unknown>>,
    Payment: payments as unknown as Array<Record<string, unknown>>,
    PaymentAllocation: allocations as unknown as Array<Record<string, unknown>>,
    CustomerCredit: credits as unknown as Array<Record<string, unknown>>,
    AccountAdjustment: adjustments as unknown as Array<Record<string, unknown>>,
    PaymentReversal: reversals as unknown as Array<Record<string, unknown>>,
    CollectionSession: sessions as unknown as Array<Record<string, unknown>>,
    MonthlyClosing: closings as unknown as Array<Record<string, unknown>>,
  });

  return { counts, summary };
}

function diffRecords(
  sourceCounts: Record<string, number>,
  targetCounts: Record<string, number>,
  sourceSummary: FinancialSummary,
  targetSummary: FinancialSummary
): string[] {
  const mismatches: string[] = [];

  for (const spec of TABLE_SPECS) {
    const src = sourceCounts[spec.tableName] ?? 0;
    const dst = targetCounts[spec.tableName] ?? 0;
    if (src !== dst) {
      mismatches.push(`Table ${spec.tableName} count mismatch: SQLite=${src}, PostgreSQL=${dst}`);
    }
  }

  for (const key of Object.keys(sourceSummary) as Array<keyof FinancialSummary>) {
    if (sourceSummary[key] !== targetSummary[key]) {
      mismatches.push(`Metric ${key} mismatch: SQLite=${sourceSummary[key]}, PostgreSQL=${targetSummary[key]}`);
    }
  }

  return mismatches;
}

function assertPostgresEnv() {
  const url = (process.env.DATABASE_URL || '').trim();
  if (!url || (!url.startsWith('postgres://') && !url.startsWith('postgresql://'))) {
    throw new Error(
      'DATABASE_URL must be set to a valid PostgreSQL connection string (postgresql://...) before running live migration or verification.'
    );
  }
}

function getArgValue(prefix: string): string | null {
  const hit = process.argv.find((a) => a.startsWith(`${prefix}=`));
  return hit ? hit.slice(prefix.length + 1) : null;
}

async function main() {
  const isDryRun = process.argv.includes('--dry-run');
  const isVerifyOnly = process.argv.includes('--verify-only');
  const cleanTarget = process.argv.includes('--clean-target');

  const defaultSqlite = fs.existsSync(path.resolve(process.cwd(), 'prisma', 'cablenet.db'))
    ? path.resolve(process.cwd(), 'prisma', 'cablenet.db')
    : path.resolve(process.cwd(), 'cablenet.db');
  const sqlitePath = path.resolve(getArgValue('--sqlite') || defaultSqlite);
  const exportJsonPath = getArgValue('--export-json');
  const reportPath = getArgValue('--report');

  if (!fs.existsSync(sqlitePath)) {
    throw new Error(`SQLite source database not found at: ${sqlitePath}`);
  }

  console.log(`[Migrate] Reading SQLite database in READ-ONLY mode: ${sqlitePath}`);
  const { data, counts: sourceCounts } = readSqliteTables(sqlitePath);
  const sourceSummary = computeSummaryFromRows(data);

  if (exportJsonPath) {
    const outResolved = path.resolve(exportJsonPath);
    fs.writeFileSync(
      outResolved,
      JSON.stringify({ exportedAt: new Date().toISOString(), sqlitePath, counts: sourceCounts, summary: sourceSummary, data }, null, 2),
      'utf8'
    );
    console.log(`[Migrate] Exported read-only SQLite snapshot JSON to: ${outResolved}`);
  }

  if (isDryRun) {
    const report = {
      mode: 'DRY_RUN',
      timestamp: new Date().toISOString(),
      sqlitePath,
      sourceCounts,
      sourceSummary,
      totalRecords: Object.values(sourceCounts).reduce((a, b) => a + b, 0),
    };
    if (reportPath) {
      fs.writeFileSync(path.resolve(reportPath), JSON.stringify(report, null, 2), 'utf8');
    }
    console.log('[Migrate] DRY-RUN complete. Source SQLite counts and financial totals (paise):');
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  assertPostgresEnv();
  const prisma = new PrismaClient();

  try {
    await prisma.$connect();

    if (isVerifyOnly) {
      console.log('[Migrate] Running verification-only comparison (SQLite vs PostgreSQL)...');
      const { counts: targetCounts, summary: targetSummary } = await computePostgresCountsAndSummary(prisma);
      const mismatches = diffRecords(sourceCounts, targetCounts, sourceSummary, targetSummary);
      const report = {
        mode: 'VERIFY_ONLY',
        timestamp: new Date().toISOString(),
        ok: mismatches.length === 0,
        sourceCounts,
        targetCounts,
        sourceSummary,
        targetSummary,
        mismatches,
      };
      if (reportPath) {
        fs.writeFileSync(path.resolve(reportPath), JSON.stringify(report, null, 2), 'utf8');
      }
      console.log(JSON.stringify(report, null, 2));
      if (mismatches.length > 0) {
        throw new Error(`Verification failed with ${mismatches.length} mismatch(es).`);
      }
      console.log('[Migrate] VERIFICATION PASSED: All 31 table counts and financial totals match exactly.');
      return;
    }

    // Duplicate prevention check before migration
    const existingCounts: Record<string, number> = {};
    let totalExistingRows = 0;
    for (const spec of TABLE_SPECS) {
      const delegate = prisma[spec.prismaKey] as unknown as { count: () => Promise<number> };
      const c = await delegate.count();
      existingCounts[spec.tableName] = c;
      totalExistingRows += c;
    }

    if (totalExistingRows > 0 && !cleanTarget) {
      const nonEmpty = Object.entries(existingCounts)
        .filter(([, count]) => count > 0)
        .map(([tbl, count]) => `${tbl}(${count})`)
        .join(', ');
      throw new Error(
        `Target PostgreSQL database is not empty (${nonEmpty}). Refusing duplicate import. ` +
          `Use a fresh database or re-run with --clean-target only if you want to clear target PostgreSQL tables before importing.`
      );
    }

    console.log('[Migrate] Starting atomic SQLite -> PostgreSQL import transaction...');
    let postCounts: Record<string, number> = {};
    let postSummary!: FinancialSummary;
    let mismatches: string[] = [];

    await prisma.$transaction(
      async (tx) => {
        const txMap = tx as unknown as Record<
          string,
          {
            deleteMany: () => Promise<unknown>;
            createMany: (args: { data: unknown[] }) => Promise<unknown>;
          }
        >;
        if (cleanTarget) {
          for (const spec of [...TABLE_SPECS].reverse()) {
            await txMap[spec.prismaKey].deleteMany();
          }
        }

        for (const spec of TABLE_SPECS) {
          const rows = data[spec.tableName] || [];
          if (rows.length === 0) continue;
          // Chunk large tables into batches of 500 for PostgreSQL parameter safety
          for (let i = 0; i < rows.length; i += 500) {
            await txMap[spec.prismaKey].createMany({ data: rows.slice(i, i + 500) });
          }
        }

        // Reset PostgreSQL SERIAL sequences for every table with autoincrement PK
        for (const spec of TABLE_SPECS) {
          if (!spec.hasSerialId) continue;
          await tx.$executeRawUnsafe(
            `SELECT setval(pg_get_serial_sequence('"${spec.tableName}"', 'id'), COALESCE((SELECT MAX("id") FROM "${spec.tableName}"), 1), (SELECT COUNT(*) > 0 FROM "${spec.tableName}"))`
          );
        }

        // Verify inside the transaction before commit so any mismatch triggers full rollback
        const verification = await computePostgresCountsAndSummary(tx as unknown as PrismaClient);
        postCounts = verification.counts;
        postSummary = verification.summary;
        mismatches = diffRecords(sourceCounts, postCounts, sourceSummary, postSummary);

        if (mismatches.length > 0) {
          throw new Error(`Post-import verification failed (transaction rolled back):\n- ${mismatches.join('\n- ')}`);
        }
      },
      { maxWait: 20000, timeout: 180000 }
    );

    const report = {
      mode: 'MIGRATE',
      timestamp: new Date().toISOString(),
      ok: true,
      sqlitePath,
      sourceCounts,
      targetCounts: postCounts,
      sourceSummary,
      targetSummary: postSummary,
      mismatches,
    };

    const finalReportPath = path.resolve(reportPath || `migration-report-${Date.now()}.json`);
    fs.writeFileSync(finalReportPath, JSON.stringify(report, null, 2), 'utf8');
    console.log(`[Migrate] MIGRATION SUCCEEDED. Report written to: ${finalReportPath}`);
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('[Migrate] ERROR:', err instanceof Error ? err.message : err);
  process.exit(1);
});
