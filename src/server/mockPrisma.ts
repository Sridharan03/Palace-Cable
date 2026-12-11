import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { PrismaClient } from '@prisma/client';

type Row = Record<string, any>;

interface RelationDef {
  type: 'one' | 'many';
  targetModel: string;
  foreignKey: string;
  targetKey?: string;
}

interface ModelMeta {
  idType: 'int' | 'cuid';
  defaults: () => Row;
  relations: Record<string, RelationDef>;
}

const MODEL_META: Record<string, ModelMeta> = {
  role: {
    idType: 'int',
    defaults: () => ({}),
    relations: {
      users: { type: 'many', targetModel: 'user', foreignKey: 'roleId' },
    },
  },
  user: {
    idType: 'int',
    defaults: () => ({
      isActive: true,
      failedLoginAttempts: 0,
      lockedUntil: null,
      lastLoginAt: null,
      phone: null,
    }),
    relations: {
      role: { type: 'one', targetModel: 'role', foreignKey: 'roleId' },
      sessions: { type: 'many', targetModel: 'session', foreignKey: 'userId' },
      passwordResetTokens: { type: 'many', targetModel: 'passwordResetToken', foreignKey: 'userId' },
      assignedCustomers: { type: 'many', targetModel: 'customer', foreignKey: 'assignedWorkerId' },
      collectedPayments: { type: 'many', targetModel: 'payment', foreignKey: 'collectedById' },
      collectionSessions: { type: 'many', targetModel: 'collectionSession', foreignKey: 'workerId' },
      verifiedSessions: { type: 'many', targetModel: 'collectionSession', foreignKey: 'verifiedById' },
      createdAdjustments: { type: 'many', targetModel: 'accountAdjustment', foreignKey: 'createdById' },
      correctionRequests: { type: 'many', targetModel: 'correctionRequest', foreignKey: 'requestedById' },
      reviewedCorrections: { type: 'many', targetModel: 'correctionRequest', foreignKey: 'reviewedById' },
      approvedClosings: { type: 'many', targetModel: 'monthlyClosing', foreignKey: 'approvedById' },
      auditLogs: { type: 'many', targetModel: 'auditLog', foreignKey: 'userId' },
      notifications: { type: 'many', targetModel: 'notification', foreignKey: 'userId' },
      backupsCreated: { type: 'many', targetModel: 'backupRecord', foreignKey: 'createdById' },
    },
  },
  session: {
    idType: 'cuid',
    defaults: () => ({
      rememberMe: false,
      ipAddress: null,
      userAgent: null,
    }),
    relations: {
      user: { type: 'one', targetModel: 'user', foreignKey: 'userId' },
    },
  },
  passwordResetToken: {
    idType: 'cuid',
    defaults: () => ({ usedAt: null }),
    relations: {
      user: { type: 'one', targetModel: 'user', foreignKey: 'userId' },
    },
  },
  customer: {
    idType: 'int',
    defaults: () => ({
      alternateMobile: null,
      registrationDate: new Date(),
      status: 'ACTIVE',
      remarks: null,
      cableEnabled: false,
      cableChargePaise: 0,
      cableConnectionNo: null,
      setTopBoxNo: null,
      internetEnabled: false,
      internetChargePaise: 0,
      internetUsername: null,
      internetPlanName: null,
      internetSpeed: null,
      installationDate: null,
      renewalDate: null,
      openingBalancePaise: 0,
      lastPaymentDate: null,
      nextPaymentDueDate: null,
      whatsappConsent: false,
      whatsappConsentAt: null,
      whatsappConsentSource: null,
      whatsappConsentRevokedAt: null,
      assignedWorkerId: null,
      isDeleted: false,
    }),
    relations: {
      assignedWorker: { type: 'one', targetModel: 'user', foreignKey: 'assignedWorkerId' },
      subscriptions: { type: 'many', targetModel: 'customerSubscription', foreignKey: 'customerId' },
      invoices: { type: 'many', targetModel: 'invoice', foreignKey: 'customerId' },
      payments: { type: 'many', targetModel: 'payment', foreignKey: 'customerId' },
      credits: { type: 'many', targetModel: 'customerCredit', foreignKey: 'customerId' },
      adjustments: { type: 'many', targetModel: 'accountAdjustment', foreignKey: 'customerId' },
      whatsappMessages: { type: 'many', targetModel: 'whatsAppMessage', foreignKey: 'customerId' },
      consentHistory: { type: 'many', targetModel: 'whatsAppConsentLog', foreignKey: 'customerId' },
      supportTickets: { type: 'many', targetModel: 'supportTicket', foreignKey: 'customerId' },
      paymentReversals: { type: 'many', targetModel: 'paymentReversal', foreignKey: 'customerId' },
      historicalImportEntries: { type: 'many', targetModel: 'historicalImportEntry', foreignKey: 'matchedCustomerId' },
    },
  },
  servicePlan: {
    idType: 'int',
    defaults: () => ({
      speed: null,
      description: null,
      isActive: true,
    }),
    relations: {
      subscriptions: { type: 'many', targetModel: 'customerSubscription', foreignKey: 'servicePlanId' },
    },
  },
  customerSubscription: {
    idType: 'int',
    defaults: () => ({
      servicePlanId: null,
      startDate: new Date(),
      endDate: null,
      status: 'ACTIVE',
    }),
    relations: {
      customer: { type: 'one', targetModel: 'customer', foreignKey: 'customerId' },
      servicePlan: { type: 'one', targetModel: 'servicePlan', foreignKey: 'servicePlanId' },
    },
  },
  invoice: {
    idType: 'int',
    defaults: () => ({
      openingBalancePaise: 0,
      cableChargePaise: 0,
      internetChargePaise: 0,
      adjustmentPaise: 0,
      currentBillPaise: 0,
      totalPayablePaise: 0,
      paidAmountPaise: 0,
      creditAppliedPaise: 0,
      remainingDuePaise: 0,
      status: 'UNPAID',
      isFinalized: false,
      serviceScope: 'COMBINED',
      isHistorical: false,
      historicalServiceType: null,
      historicalSource: null,
      collectorTag: null,
      collectorName: null,
      amountSource: null,
      historicalBatchId: null,
      historicalImportedAt: null,
      isDeactivatedInHistory: false,
    }),
    relations: {
      customer: { type: 'one', targetModel: 'customer', foreignKey: 'customerId' },
      historicalBatch: { type: 'one', targetModel: 'historicalImportBatch', foreignKey: 'historicalBatchId' },
      lines: { type: 'many', targetModel: 'invoiceLine', foreignKey: 'invoiceId' },
      allocations: { type: 'many', targetModel: 'paymentAllocation', foreignKey: 'invoiceId' },
      adjustments: { type: 'many', targetModel: 'accountAdjustment', foreignKey: 'invoiceId' },
    },
  },
  invoiceLine: {
    idType: 'int',
    defaults: () => ({}),
    relations: {
      invoice: { type: 'one', targetModel: 'invoice', foreignKey: 'invoiceId' },
    },
  },
  payment: {
    idType: 'int',
    defaults: () => ({
      collectionSessionId: null,
      upiReference: null,
      remarks: null,
      status: 'CONFIRMED',
      reversalStatus: 'NONE',
      flagReason: null,
      correctedFromPaymentId: null,
      cancelledById: null,
      cancelledAt: null,
      cancelReason: null,
      approvedById: null,
      approvedAt: null,
      reversedById: null,
      reversedAt: null,
      reversalReason: null,
      reversalTransactionId: null,
      isHistorical: false,
      historicalServiceType: null,
      collectorTag: null,
      collectorName: null,
      historicalBatchId: null,
      historicalSource: null,
    }),
    relations: {
      customer: { type: 'one', targetModel: 'customer', foreignKey: 'customerId' },
      collectedBy: { type: 'one', targetModel: 'user', foreignKey: 'collectedById' },
      collectionSession: { type: 'one', targetModel: 'collectionSession', foreignKey: 'collectionSessionId' },
      cancelledBy: { type: 'one', targetModel: 'user', foreignKey: 'cancelledById' },
      approvedBy: { type: 'one', targetModel: 'user', foreignKey: 'approvedById' },
      reversedBy: { type: 'one', targetModel: 'user', foreignKey: 'reversedById' },
      historicalBatch: { type: 'one', targetModel: 'historicalImportBatch', foreignKey: 'historicalBatchId' },
      allocations: { type: 'many', targetModel: 'paymentAllocation', foreignKey: 'paymentId' },
      credits: { type: 'many', targetModel: 'customerCredit', foreignKey: 'sourcePaymentId' },
      correctionRequests: { type: 'many', targetModel: 'correctionRequest', foreignKey: 'paymentId' },
      reversals: { type: 'many', targetModel: 'paymentReversal', foreignKey: 'originalPaymentId' },
    },
  },
  paymentReversal: {
    idType: 'int',
    defaults: () => ({
      requestType: 'REVERSAL',
      status: 'PENDING',
      reasonCategory: null,
      reviewNote: null,
      reviewedById: null,
      reviewedAt: null,
    }),
    relations: {
      originalPayment: { type: 'one', targetModel: 'payment', foreignKey: 'originalPaymentId' },
      customer: { type: 'one', targetModel: 'customer', foreignKey: 'customerId' },
      initiatedBy: { type: 'one', targetModel: 'user', foreignKey: 'initiatedById' },
      reviewedBy: { type: 'one', targetModel: 'user', foreignKey: 'reviewedById' },
    },
  },
  paymentAllocation: {
    idType: 'int',
    defaults: () => ({}),
    relations: {
      payment: { type: 'one', targetModel: 'payment', foreignKey: 'paymentId' },
      invoice: { type: 'one', targetModel: 'invoice', foreignKey: 'invoiceId' },
    },
  },
  customerCredit: {
    idType: 'int',
    defaults: () => ({ sourcePaymentId: null }),
    relations: {
      customer: { type: 'one', targetModel: 'customer', foreignKey: 'customerId' },
      sourcePayment: { type: 'one', targetModel: 'payment', foreignKey: 'sourcePaymentId' },
    },
  },
  accountAdjustment: {
    idType: 'int',
    defaults: () => ({ invoiceId: null }),
    relations: {
      customer: { type: 'one', targetModel: 'customer', foreignKey: 'customerId' },
      invoice: { type: 'one', targetModel: 'invoice', foreignKey: 'invoiceId' },
      createdBy: { type: 'one', targetModel: 'user', foreignKey: 'createdById' },
    },
  },
  correctionRequest: {
    idType: 'int',
    defaults: () => ({
      requestedAmountPaise: null,
      requestedMethod: null,
      status: 'PENDING',
      reviewedById: null,
      reviewNote: null,
      reviewedAt: null,
    }),
    relations: {
      payment: { type: 'one', targetModel: 'payment', foreignKey: 'paymentId' },
      requestedBy: { type: 'one', targetModel: 'user', foreignKey: 'requestedById' },
      reviewedBy: { type: 'one', targetModel: 'user', foreignKey: 'reviewedById' },
    },
  },
  collectionSession: {
    idType: 'int',
    defaults: () => ({
      cashTotalPaise: 0,
      upiTotalPaise: 0,
      transactionCount: 0,
      status: 'OPEN',
      submittedAt: null,
      verifiedById: null,
      verifiedAt: null,
      notes: null,
    }),
    relations: {
      worker: { type: 'one', targetModel: 'user', foreignKey: 'workerId' },
      verifiedBy: { type: 'one', targetModel: 'user', foreignKey: 'verifiedById' },
      payments: { type: 'many', targetModel: 'payment', foreignKey: 'collectionSessionId' },
    },
  },
  monthlyClosing: {
    idType: 'int',
    defaults: () => ({
      status: 'DRAFT',
      totalCustomers: 0,
      activeCustomers: 0,
      cableConnections: 0,
      internetConnections: 0,
      totalOpeningPaise: 0,
      totalMonthlyBillingPaise: 0,
      totalAdjustmentsPaise: 0,
      totalCollectionsPaise: 0,
      totalCashPaise: 0,
      totalUpiPaise: 0,
      totalCreditPaise: 0,
      totalClosingOutstandingPaise: 0,
      transactionCount: 0,
      exceptionCount: 0,
      exceptionsJson: null,
      approvedById: null,
      approvedAt: null,
      finalizedAt: null,
      reopenReason: null,
    }),
    relations: {
      approvedBy: { type: 'one', targetModel: 'user', foreignKey: 'approvedById' },
      customerSnapshots: { type: 'many', targetModel: 'monthlyClosingCustomerSnapshot', foreignKey: 'monthlyClosingId' },
      transactionSnapshots: { type: 'many', targetModel: 'monthlyClosingTransactionSnapshot', foreignKey: 'monthlyClosingId' },
    },
  },
  monthlyClosingCustomerSnapshot: {
    idType: 'int',
    defaults: () => ({}),
    relations: {
      monthlyClosing: { type: 'one', targetModel: 'monthlyClosing', foreignKey: 'monthlyClosingId' },
    },
  },
  monthlyClosingTransactionSnapshot: {
    idType: 'int',
    defaults: () => ({ upiReference: null, remarks: null }),
    relations: {
      monthlyClosing: { type: 'one', targetModel: 'monthlyClosing', foreignKey: 'monthlyClosingId' },
    },
  },
  auditLog: {
    idType: 'int',
    defaults: () => ({
      userId: null,
      previousDataJson: null,
      newDataJson: null,
      reason: null,
      ipAddress: null,
    }),
    relations: {
      user: { type: 'one', targetModel: 'user', foreignKey: 'userId' },
    },
  },
  notification: {
    idType: 'int',
    defaults: () => ({
      userId: null,
      targetRole: null,
      isRead: false,
      linkPath: null,
    }),
    relations: {
      user: { type: 'one', targetModel: 'user', foreignKey: 'userId' },
    },
  },
  businessSettings: {
    idType: 'int',
    defaults: () => ({
      id: 1,
      businessName: 'CableNet Manager',
      businessAddress: '14, MG Road, Indiranagar, Bengaluru - 560038',
      contactNumber: '+91 98450 12345',
      logoUrl: null,
      defaultCurrency: 'INR',
      timezone: 'Asia/Kolkata',
      financialYear: '2026-27',
      monthlyBillingDay: 1,
      paymentDueDay: 10,
      defaultCableChargePaise: 25000,
      defaultInternetChargePaise: 50000,
      receiptPrefix: 'CN-RCP',
      customerIdPrefix: 'CN-',
      autoBackupSchedule: 'DAILY',
      whatsappEnabled: false,
      whatsappBusinessNumber: '',
      whatsappAutoReceipt: true,
      whatsappAutoBillReminder: false,
      whatsappAutoWelcome: false,
      whatsappAutoComplaintAck: true,
      whatsappDefaultLanguage: 'en',
      whatsappAutoReplyText:
        'Thank you for contacting CableNet Support. Your message has been received. Our team will assist you shortly.',
    }),
    relations: {},
  },
  backupRecord: {
    idType: 'int',
    defaults: () => ({ createdById: null, notes: null, snapshotData: null }),
    relations: {
      createdBy: { type: 'one', targetModel: 'user', foreignKey: 'createdById' },
    },
  },
  whatsAppMessage: {
    idType: 'int',
    defaults: () => ({
      customerId: null,
      templateName: null,
      parametersJson: null,
      mediaId: null,
      documentFilename: null,
      metaMessageId: null,
      dedupeKey: null,
      status: 'QUEUED',
      errorMessage: null,
      sentById: null,
      sentAt: null,
      deliveredAt: null,
      readAt: null,
    }),
    relations: {
      customer: { type: 'one', targetModel: 'customer', foreignKey: 'customerId' },
    },
  },
  whatsAppConsentLog: {
    idType: 'int',
    defaults: () => ({ actorId: null, notes: null }),
    relations: {
      customer: { type: 'one', targetModel: 'customer', foreignKey: 'customerId' },
    },
  },
  supportTicket: {
    idType: 'int',
    defaults: () => ({
      customerId: null,
      category: 'GENERAL',
      priority: 'NORMAL',
      status: 'OPEN',
      source: 'WHATSAPP',
      lastInboundMessageId: null,
      lastInboundAt: null,
      resolvedById: null,
      resolutionNote: null,
      resolvedAt: null,
    }),
    relations: {
      customer: { type: 'one', targetModel: 'customer', foreignKey: 'customerId' },
    },
  },
  whatsAppWebhookEvent: {
    idType: 'int',
    defaults: () => ({ processedAt: new Date() }),
    relations: {},
  },
  billingPeriod: {
    idType: 'int',
    defaults: () => ({
      status: 'OPEN',
      startedAt: new Date(),
      closedAt: null,
      cutoffAt: null,
      reportGeneratedAt: null,
      remindersTriggeredAt: null,
      totalInvoicesCreated: 0,
      autoClosed: false,
      autoStarted: false,
      notes: null,
    }),
    relations: {},
  },
  calendarHolidayCache: {
    idType: 'int',
    defaults: () => ({ region: 'IN-TN', fetchedAt: new Date() }),
    relations: {},
  },
  googleSheetSyncJob: {
    idType: 'int',
    defaults: () => ({
      status: 'PENDING',
      attempts: 0,
      maxAttempts: 6,
      nextRetryAt: new Date(),
      lastError: null,
      completedAt: null,
    }),
    relations: {},
  },
  googleSheetSyncState: {
    idType: 'int',
    defaults: () => ({
      id: 1,
      lastSyncStatus: 'IDLE',
      lastAttemptAt: null,
      lastSuccessAt: null,
      lastFullSyncAt: null,
      lastReconciledAt: null,
      lastError: null,
      lastSummaryJson: null,
    }),
    relations: {},
  },
  historicalImportBatch: {
    idType: 'int',
    defaults: () => ({
      spreadsheetId: null,
      sheetTabName: null,
      fileName: null,
      status: 'PREVIEWED',
      totalCustomerRows: 0,
      totalMonthCells: 0,
      matchedCustomers: 0,
      unmatchedCustomers: 0,
      duplicateCandidates: 0,
      paidCellsCount: 0,
      unpaidCellsCount: 0,
      deactivatedCount: 0,
      manualReviewCount: 0,
      fallbackAmountCount: 0,
      importedCount: 0,
      skippedDuplicateCount: 0,
      skippedManualCount: 0,
      errorCount: 0,
      totalImportedPaise: 0,
      totalOutstandingPaise: 0,
      errorMessage: null,
      approvedById: null,
      approvedAt: null,
    }),
    relations: {
      createdBy: { type: 'one', targetModel: 'user', foreignKey: 'createdById' },
      approvedBy: { type: 'one', targetModel: 'user', foreignKey: 'approvedById' },
      entries: { type: 'many', targetModel: 'historicalImportEntry', foreignKey: 'batchId' },
      invoices: { type: 'many', targetModel: 'invoice', foreignKey: 'historicalBatchId' },
      payments: { type: 'many', targetModel: 'payment', foreignKey: 'historicalBatchId' },
    },
  },
  historicalImportEntry: {
    idType: 'int',
    defaults: () => ({
      sectionArea: null,
      rawBoxNo: null,
      rawPhone: null,
      rawPaymentCode: null,
      rawAmountCol: null,
      matchedCustomerId: null,
      matchMethod: null,
      candidateMatchesJson: null,
      collectorTag: null,
      collectorName: null,
      originalBillPaise: 0,
      paidAmountPaise: 0,
      remainingDuePaise: 0,
      needsManualReview: false,
      reviewReason: null,
      isDeactivated: false,
      existingBillConflict: false,
      skipImport: false,
      importOutcome: 'PENDING',
      importedInvoiceId: null,
      importedPaymentId: null,
      notes: null,
    }),
    relations: {
      batch: { type: 'one', targetModel: 'historicalImportBatch', foreignKey: 'batchId' },
      matchedCustomer: { type: 'one', targetModel: 'customer', foreignKey: 'matchedCustomerId' },
    },
  },
};

function compareValues(a: any, b: any): number {
  if (a == null && b == null) return 0;
  if (a == null) return -1;
  if (b == null) return 1;
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  if (a instanceof Date) return a.getTime() - new Date(b).getTime();
  if (b instanceof Date) return new Date(a).getTime() - b.getTime();
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  return String(a).localeCompare(String(b));
}

function isPlainObject(val: unknown): val is Record<string, any> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val) && !(val instanceof Date);
}

function cloneRow(row: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = v instanceof Date ? new Date(v.getTime()) : v;
  }
  return out;
}

const DEFAULT_MOCK_DB_PATH = path.resolve(process.cwd(), 'data', 'cablenet-mock-db.json');

function serializeMockSnapshot(data: unknown): string {
  return JSON.stringify(data, function (key, value) {
    const raw = key === '' ? value : (this as Record<string, unknown>)?.[key];
    if (raw instanceof Date) {
      return { __mockDateIso: raw.toISOString() };
    }
    return value;
  });
}

function parseMockSnapshot(rawText: string): {
  tables?: Record<string, Row[]>;
  sequences?: Record<string, number>;
} | null {
  try {
    return JSON.parse(rawText, (_key, value) => {
      if (
        value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        '__mockDateIso' in value &&
        typeof (value as { __mockDateIso?: unknown }).__mockDateIso === 'string'
      ) {
        return new Date((value as { __mockDateIso: string }).__mockDateIso);
      }
      return value;
    });
  } catch {
    return null;
  }
}

export function createMockPrismaClient(snapshotFilePath?: string): PrismaClient {
  const dbFilePath = snapshotFilePath || process.env.MOCK_DB_FILE || DEFAULT_MOCK_DB_PATH;
  const persistEnabled = dbFilePath !== ':memory:';
  const tables = new Map<string, Row[]>();
  const sequences = new Map<string, number>();

  for (const name of Object.keys(MODEL_META)) {
    tables.set(name, []);
    sequences.set(name, 1);
  }

  if (persistEnabled && fs.existsSync(dbFilePath)) {
    try {
      const parsed = parseMockSnapshot(fs.readFileSync(dbFilePath, 'utf8'));
      if (parsed?.tables) {
        for (const [model, rows] of Object.entries(parsed.tables)) {
          if (Array.isArray(rows)) {
            tables.set(model, rows);
          }
        }
      }
      if (parsed?.sequences) {
        for (const [model, seq] of Object.entries(parsed.sequences)) {
          if (typeof seq === 'number' && Number.isFinite(seq)) {
            sequences.set(model, seq);
          }
        }
      }
    } catch (err) {
      console.warn('[CableNet MockDB] Could not load persisted snapshot, starting fresh:', err);
    }
  }

  let txDepth = 0;
  let txDirty = false;

  const persistSnapshot = () => {
    if (!persistEnabled) return;
    if (txDepth > 0) {
      txDirty = true;
      return;
    }
    try {
      const dir = path.dirname(dbFilePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const payload = {
        version: 1,
        savedAt: new Date().toISOString(),
        tables: Object.fromEntries(tables.entries()),
        sequences: Object.fromEntries(sequences.entries()),
      };
      const tmpPath = `${dbFilePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmpPath, serializeMockSnapshot(payload), 'utf8');
      fs.renameSync(tmpPath, dbFilePath);
    } catch (err) {
      console.error('[CableNet MockDB] Failed to persist snapshot:', err);
    }
  };

  const getRows = (model: string): Row[] => {
    if (!tables.has(model)) tables.set(model, []);
    return tables.get(model)!;
  };

  const nextId = (model: string): number | string => {
    const meta = MODEL_META[model];
    if (meta?.idType === 'cuid') {
      return `mock_${crypto.randomBytes(10).toString('hex')}`;
    }
    const cur = sequences.get(model) ?? 1;
    sequences.set(model, cur + 1);
    return cur;
  };

  const flattenUniqueWhere = (where: Row | undefined): Row => {
    if (!where) return {};
    const out: Row = {};
    for (const [k, v] of Object.entries(where)) {
      if (isPlainObject(v) && k.includes('_')) {
        Object.assign(out, v);
      } else {
        out[k] = v;
      }
    }
    return out;
  };

  const matchFieldCondition = (val: any, cond: any): boolean => {
    if (cond === undefined) return true;
    if (!isPlainObject(cond)) {
      if (val instanceof Date && cond instanceof Date) {
        return val.getTime() === cond.getTime();
      }
      return val === cond;
    }

    const keys = Object.keys(cond);
    const ops = ['equals', 'not', 'in', 'notIn', 'lt', 'lte', 'gt', 'gte', 'contains', 'startsWith', 'endsWith', 'mode'];
    const isOperatorObj = keys.some((k) => ops.includes(k));
    if (!isOperatorObj) {
      return val === cond;
    }

    const insensitive = cond.mode === 'insensitive';
    if ('equals' in cond) {
      if (insensitive && typeof val === 'string' && typeof cond.equals === 'string') {
        if (val.toLowerCase() !== cond.equals.toLowerCase()) return false;
      } else if (val instanceof Date && cond.equals instanceof Date) {
        if (val.getTime() !== cond.equals.getTime()) return false;
      } else if (val !== cond.equals) {
        return false;
      }
    }
    if ('not' in cond) {
      if (isPlainObject(cond.not)) {
        if (matchFieldCondition(val, cond.not)) return false;
      } else if (val === cond.not) {
        return false;
      }
    }
    if ('in' in cond && Array.isArray(cond.in)) {
      const matched = cond.in.some((item: any) =>
        insensitive && typeof val === 'string' && typeof item === 'string'
          ? val.toLowerCase() === item.toLowerCase()
          : val === item
      );
      if (!matched) return false;
    }
    if ('notIn' in cond && Array.isArray(cond.notIn)) {
      if (cond.notIn.includes(val)) return false;
    }
    if ('gt' in cond && !(val != null && compareValues(val, cond.gt) > 0)) return false;
    if ('gte' in cond && !(val != null && compareValues(val, cond.gte) >= 0)) return false;
    if ('lt' in cond && !(val != null && compareValues(val, cond.lt) < 0)) return false;
    if ('lte' in cond && !(val != null && compareValues(val, cond.lte) <= 0)) return false;
    if ('contains' in cond) {
      if (val == null) return false;
      const hay = insensitive ? String(val).toLowerCase() : String(val);
      const needle = insensitive ? String(cond.contains).toLowerCase() : String(cond.contains);
      if (!hay.includes(needle)) return false;
    }
    if ('startsWith' in cond) {
      if (val == null) return false;
      const hay = insensitive ? String(val).toLowerCase() : String(val);
      const needle = insensitive ? String(cond.startsWith).toLowerCase() : String(cond.startsWith);
      if (!hay.startsWith(needle)) return false;
    }
    if ('endsWith' in cond) {
      if (val == null) return false;
      const hay = insensitive ? String(val).toLowerCase() : String(val);
      const needle = insensitive ? String(cond.endsWith).toLowerCase() : String(cond.endsWith);
      if (!hay.endsWith(needle)) return false;
    }
    return true;
  };

  const matchesWhere = (model: string, row: Row, where: Row | undefined): boolean => {
    if (!where) return true;
    const relations = MODEL_META[model]?.relations || {};

    for (const [key, val] of Object.entries(where)) {
      if (val === undefined) continue;
      if (key === 'AND') {
        const list = Array.isArray(val) ? val : [val];
        if (!list.every((sub) => matchesWhere(model, row, sub))) return false;
        continue;
      }
      if (key === 'OR') {
        const list = Array.isArray(val) ? val : [val];
        if (!list.some((sub) => matchesWhere(model, row, sub))) return false;
        continue;
      }
      if (key === 'NOT') {
        const list = Array.isArray(val) ? val : [val];
        if (list.some((sub) => matchesWhere(model, row, sub))) return false;
        continue;
      }

      const rel = relations[key];
      if (rel) {
        if (rel.type === 'one') {
          const fkVal = row[rel.foreignKey];
          if (val === null) {
            if (fkVal != null) return false;
            continue;
          }
          if (isPlainObject(val) && 'is' in val) {
            const target = fkVal == null ? null : getRows(rel.targetModel).find((r) => r.id === fkVal) || null;
            if (val.is === null) {
              if (target !== null) return false;
            } else if (!target || !matchesWhere(rel.targetModel, target, val.is)) {
              return false;
            }
            continue;
          }
          if (fkVal == null) return false;
          const target = getRows(rel.targetModel).find((r) => r.id === fkVal);
          if (!target || !matchesWhere(rel.targetModel, target, val)) return false;
          continue;
        } else {
          const children = getRows(rel.targetModel).filter((r) => r[rel.foreignKey] === row.id);
          if (isPlainObject(val)) {
            if ('some' in val && !children.some((c) => matchesWhere(rel.targetModel, c, val.some))) return false;
            if ('every' in val && !children.every((c) => matchesWhere(rel.targetModel, c, val.every))) return false;
            if ('none' in val && children.some((c) => matchesWhere(rel.targetModel, c, val.none))) return false;
          }
          continue;
        }
      }

      if (!matchFieldCondition(row[key], val)) return false;
    }
    return true;
  };

  const sortRows = (rows: Row[], orderBy: any, model?: string): Row[] => {
    if (!orderBy) return rows;
    const specs = Array.isArray(orderBy) ? orderBy : [orderBy];
    if (specs.length === 0) return rows;
    const relations = model ? MODEL_META[model]?.relations || {} : {};
    return [...rows].sort((a, b) => {
      for (const spec of specs) {
        for (const [field, dir] of Object.entries(spec)) {
          if (isPlainObject(dir)) {
            const rel = relations[field];
            if (rel?.type === 'one') {
              const targetA = a[rel.foreignKey] != null ? getRows(rel.targetModel).find((r) => r.id === a[rel.foreignKey]) : null;
              const targetB = b[rel.foreignKey] != null ? getRows(rel.targetModel).find((r) => r.id === b[rel.foreignKey]) : null;
              for (const [subField, subDir] of Object.entries(dir)) {
                if (isPlainObject(subDir)) continue;
                const cmp = compareValues(targetA?.[subField], targetB?.[subField]);
                if (cmp !== 0) return subDir === 'desc' ? -cmp : cmp;
              }
            }
            continue;
          }
          const cmp = compareValues(a[field], b[field]);
          if (cmp !== 0) return dir === 'desc' ? -cmp : cmp;
        }
      }
      return 0;
    });
  };

  const applyIncludeAndSelect = (model: string, row: Row, args: { include?: Row; select?: Row } = {}): Row => {
    const relations = MODEL_META[model]?.relations || {};

    if (args.select) {
      const out: Row = {};
      for (const [field, sel] of Object.entries(args.select)) {
        if (!sel) continue;
        const rel = relations[field];
        if (rel) {
          out[field] = resolveRelation(rel, row, isPlainObject(sel) ? sel : {});
        } else if (field === '_count' && isPlainObject(sel) && isPlainObject(sel.select)) {
          const counts: Row = {};
          for (const [cRel, cVal] of Object.entries(sel.select)) {
            if (!cVal) continue;
            const rDef = relations[cRel];
            if (rDef?.type === 'many') {
              counts[cRel] = getRows(rDef.targetModel).filter((r) => r[rDef.foreignKey] === row.id).length;
            }
          }
          out._count = counts;
        } else {
          out[field] = row[field] instanceof Date ? new Date(row[field].getTime()) : row[field];
        }
      }
      return out;
    }

    const out = cloneRow(row);
    if (args.include) {
      for (const [field, inc] of Object.entries(args.include)) {
        if (!inc) continue;
        const rel = relations[field];
        if (rel) {
          out[field] = resolveRelation(rel, row, isPlainObject(inc) ? inc : {});
        } else if (field === '_count' && isPlainObject(inc) && isPlainObject(inc.select)) {
          const counts: Row = {};
          for (const [cRel, cVal] of Object.entries(inc.select)) {
            if (!cVal) continue;
            const rDef = relations[cRel];
            if (rDef?.type === 'many') {
              counts[cRel] = getRows(rDef.targetModel).filter((r) => r[rDef.foreignKey] === row.id).length;
            }
          }
          out._count = counts;
        }
      }
    }
    return out;
  };

  const resolveRelation = (rel: RelationDef, parentRow: Row, subArgs: Row): any => {
    if (rel.type === 'one') {
      const fkVal = parentRow[rel.foreignKey];
      if (fkVal == null) return null;
      const target = getRows(rel.targetModel).find((r) => r.id === fkVal);
      if (!target) return null;
      return applyIncludeAndSelect(rel.targetModel, target, subArgs);
    }
    let children = getRows(rel.targetModel).filter((r) => r[rel.foreignKey] === parentRow.id);
    if (subArgs.where) {
      children = children.filter((c) => matchesWhere(rel.targetModel, c, subArgs.where));
    }
    if (subArgs.orderBy) {
      children = sortRows(children, subArgs.orderBy, rel.targetModel);
    }
    if (typeof subArgs.skip === 'number') {
      children = children.slice(subArgs.skip);
    }
    if (typeof subArgs.take === 'number') {
      children = children.slice(0, subArgs.take);
    }
    return children.map((c) => applyIncludeAndSelect(rel.targetModel, c, subArgs));
  };

  const insertRecord = (model: string, rawData: Row): Row => {
    const meta = MODEL_META[model] || { idType: 'int', defaults: () => ({}), relations: {} };
    const now = new Date();
    const row: Row = {
      ...meta.defaults(),
      createdAt: now,
      updatedAt: now,
    };

    const nestedCreates: Array<{ rel: RelationDef; items: Row[] }> = [];

    for (const [k, v] of Object.entries(rawData || {})) {
      if (v === undefined) continue;
      const rel = meta.relations[k];
      if (rel && isPlainObject(v)) {
        if (rel.type === 'one' && v.connect && typeof v.connect.id !== 'undefined') {
          row[rel.foreignKey] = v.connect.id;
        } else if (rel.type === 'many' && v.create) {
          const items = Array.isArray(v.create) ? v.create : [v.create];
          nestedCreates.push({ rel, items });
        }
        continue;
      }
      row[k] = v;
    }

    if (row.id === undefined || row.id === null) {
      row.id = nextId(model);
    } else if (typeof row.id === 'number') {
      const cur = sequences.get(model) ?? 1;
      if (row.id >= cur) sequences.set(model, row.id + 1);
    }

    getRows(model).push(row);

    for (const nc of nestedCreates) {
      for (const childData of nc.items) {
        insertRecord(nc.rel.targetModel, {
          ...childData,
          [nc.rel.foreignKey]: row.id,
        });
      }
    }

    return row;
  };

  const applyUpdateData = (model: string, row: Row, data: Row): Row => {
    const meta = MODEL_META[model] || { idType: 'int', defaults: () => ({}), relations: {} };
    for (const [k, v] of Object.entries(data || {})) {
      if (v === undefined) continue;
      const rel = meta.relations[k];
      if (rel && isPlainObject(v)) {
        if (rel.type === 'one' && v.connect && typeof v.connect.id !== 'undefined') {
          row[rel.foreignKey] = v.connect.id;
        } else if (rel.type === 'one' && v.disconnect) {
          row[rel.foreignKey] = null;
        }
        continue;
      }
      if (isPlainObject(v)) {
        if (typeof v.increment === 'number') {
          row[k] = Number(row[k] || 0) + v.increment;
          continue;
        }
        if (typeof v.decrement === 'number') {
          row[k] = Number(row[k] || 0) - v.decrement;
          continue;
        }
        if ('set' in v) {
          row[k] = v.set;
          continue;
        }
      }
      row[k] = v;
    }
    row.updatedAt = new Date();
    return row;
  };

  const createModelDelegate = (model: string) => ({
    findMany: async (args: Row = {}) => {
      let rows = getRows(model).filter((r) => matchesWhere(model, r, args.where));
      if (args.orderBy) rows = sortRows(rows, args.orderBy, model);
      if (Array.isArray(args.distinct) && args.distinct.length > 0) {
        const seen = new Set<string>();
        rows = rows.filter((r) => {
          const key = args.distinct.map((f: string) => String(r[f])).join('::');
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
      }
      if (typeof args.skip === 'number') rows = rows.slice(args.skip);
      if (typeof args.take === 'number') rows = rows.slice(0, args.take);
      return rows.map((r) => applyIncludeAndSelect(model, r, args));
    },
    findFirst: async (args: Row = {}) => {
      let rows = getRows(model).filter((r) => matchesWhere(model, r, args.where));
      if (args.orderBy) rows = sortRows(rows, args.orderBy, model);
      if (typeof args.skip === 'number') rows = rows.slice(args.skip);
      const found = rows[0];
      return found ? applyIncludeAndSelect(model, found, args) : null;
    },
    findUnique: async (args: Row = {}) => {
      const flatWhere = flattenUniqueWhere(args.where);
      const found = getRows(model).find((r) => matchesWhere(model, r, flatWhere));
      return found ? applyIncludeAndSelect(model, found, args) : null;
    },
    create: async (args: Row = {}) => {
      const row = insertRecord(model, args.data || {});
      persistSnapshot();
      return applyIncludeAndSelect(model, row, args);
    },
    createMany: async (args: Row = {}) => {
      const items = Array.isArray(args.data) ? args.data : [];
      let count = 0;
      for (const item of items) {
        insertRecord(model, item);
        count += 1;
      }
      persistSnapshot();
      return { count };
    },
    update: async (args: Row = {}) => {
      const flatWhere = flattenUniqueWhere(args.where);
      const found = getRows(model).find((r) => matchesWhere(model, r, flatWhere));
      if (!found) throw new Error(`Record not found in ${model}`);
      applyUpdateData(model, found, args.data || {});
      persistSnapshot();
      return applyIncludeAndSelect(model, found, args);
    },
    updateMany: async (args: Row = {}) => {
      const matched = getRows(model).filter((r) => matchesWhere(model, r, args.where));
      for (const r of matched) {
        applyUpdateData(model, r, args.data || {});
      }
      persistSnapshot();
      return { count: matched.length };
    },
    upsert: async (args: Row = {}) => {
      const flatWhere = flattenUniqueWhere(args.where);
      const found = getRows(model).find((r) => matchesWhere(model, r, flatWhere));
      if (found) {
        applyUpdateData(model, found, args.update || {});
        persistSnapshot();
        return applyIncludeAndSelect(model, found, args);
      }
      const row = insertRecord(model, args.create || {});
      persistSnapshot();
      return applyIncludeAndSelect(model, row, args);
    },
    delete: async (args: Row = {}) => {
      const flatWhere = flattenUniqueWhere(args.where);
      const list = getRows(model);
      const idx = list.findIndex((r) => matchesWhere(model, r, flatWhere));
      if (idx === -1) throw new Error(`Record not found in ${model}`);
      const [removed] = list.splice(idx, 1);
      persistSnapshot();
      return applyIncludeAndSelect(model, removed, args);
    },
    deleteMany: async (args: Row = {}) => {
      const list = getRows(model);
      const remaining = list.filter((r) => !matchesWhere(model, r, args.where));
      const deletedCount = list.length - remaining.length;
      tables.set(model, remaining);
      persistSnapshot();
      return { count: deletedCount };
    },
    count: async (args: Row = {}) => {
      return getRows(model).filter((r) => matchesWhere(model, r, args.where)).length;
    },
    aggregate: async (args: Row = {}) => {
      const rows = getRows(model).filter((r) => matchesWhere(model, r, args.where));
      const result: Row = {};
      if (args._count) {
        if (args._count === true) {
          result._count = rows.length;
        } else if (isPlainObject(args._count)) {
          result._count = {};
          for (const k of Object.keys(args._count)) {
            result._count[k] = k === '_all' ? rows.length : rows.filter((r) => r[k] != null).length;
          }
        }
      }
      if (isPlainObject(args._sum)) {
        result._sum = {};
        for (const k of Object.keys(args._sum)) {
          result._sum[k] = rows.length ? rows.reduce((s, r) => s + Number(r[k] || 0), 0) : null;
        }
      }
      if (isPlainObject(args._avg)) {
        result._avg = {};
        for (const k of Object.keys(args._avg)) {
          result._avg[k] = rows.length
            ? rows.reduce((s, r) => s + Number(r[k] || 0), 0) / rows.length
            : null;
        }
      }
      if (isPlainObject(args._min)) {
        result._min = {};
        for (const k of Object.keys(args._min)) {
          const vals = rows.map((r) => r[k]).filter((v) => v != null).sort(compareValues);
          result._min[k] = vals[0] ?? null;
        }
      }
      if (isPlainObject(args._max)) {
        result._max = {};
        for (const k of Object.keys(args._max)) {
          const vals = rows.map((r) => r[k]).filter((v) => v != null).sort(compareValues);
          result._max[k] = vals[vals.length - 1] ?? null;
        }
      }
      return result;
    },
    groupBy: async (args: Row = {}) => {
      const by: string[] = Array.isArray(args.by) ? args.by : [args.by];
      const rows = getRows(model).filter((r) => matchesWhere(model, r, args.where));
      const groups = new Map<string, Row[]>();
      for (const r of rows) {
        const key = by.map((f) => JSON.stringify(r[f])).join('|');
        const list = groups.get(key) || [];
        list.push(r);
        groups.set(key, list);
      }
      return Array.from(groups.values()).map((grp) => {
        const out: Row = {};
        for (const f of by) out[f] = grp[0][f];
        if (args._count) {
          if (args._count === true) out._count = grp.length;
          else if (isPlainObject(args._count)) {
            out._count = {};
            for (const k of Object.keys(args._count)) {
              out._count[k] = k === '_all' ? grp.length : grp.filter((r) => r[k] != null).length;
            }
          }
        }
        if (isPlainObject(args._sum)) {
          out._sum = {};
          for (const k of Object.keys(args._sum)) {
            out._sum[k] = grp.reduce((s, r) => s + Number(r[k] || 0), 0);
          }
        }
        return out;
      });
    },
  });

  const client: Row = {
    $connect: async () => {},
    $disconnect: async () => {},
    $queryRaw: async () => [{ '?column?': 1 }],
    $executeRaw: async () => 0,
    $executeRawUnsafe: async () => 0,
    $transaction: async (input: any) => {
      const isOuter = txDepth === 0;
      const backupTables = isOuter
        ? new Map(Array.from(tables.entries()).map(([k, v]) => [k, v.map(cloneRow)]))
        : null;
      const backupSeq = isOuter ? new Map(sequences.entries()) : null;
      txDepth += 1;
      try {
        let out: any = [];
        if (typeof input === 'function') {
          out = await input(client);
        } else if (Array.isArray(input)) {
          out = await Promise.all(input);
        }
        txDepth -= 1;
        if (txDepth === 0 && txDirty) {
          txDirty = false;
          persistSnapshot();
        }
        return out;
      } catch (err) {
        txDepth -= 1;
        if (isOuter && backupTables && backupSeq) {
          tables.clear();
          for (const [k, v] of backupTables.entries()) tables.set(k, v);
          sequences.clear();
          for (const [k, v] of backupSeq.entries()) sequences.set(k, v);
          txDirty = false;
        }
        throw err;
      }
    },
  };

  for (const modelName of Object.keys(MODEL_META)) {
    client[modelName] = createModelDelegate(modelName);
  }

  return client as unknown as PrismaClient;
}
