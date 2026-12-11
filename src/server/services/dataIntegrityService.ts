import crypto from 'crypto';
import { getDatabaseProviderLabel, getPrisma, isUsingMockDatabase } from '../db.ts';
import { writeAuditLog } from '../audit.ts';
import { getISTParts, shiftYearMonth } from '../../shared/date.ts';
import { ensureMonthlyInvoiceForCustomer } from './ledgerService.ts';
import { INTERNET_CUSTOMER_DATASET, PDF_CUSTOMER_DATASET } from '../../../prisma/customerDataset.ts';

export interface DatabaseIntegrityReport {
  checkedAt: string;
  provider: string;
  persistent: boolean;
  counts: {
    users: number;
    owners: number;
    workers: number;
    servicePlans: number;
    customers: number;
    activeCustomers: number;
    cableCustomers: number;
    internetCustomers: number;
    dualCustomers: number;
    invoices: number;
    unpaidInvoices: number;
    payments: number;
    confirmedPayments: number;
    paymentReversals: number;
    collectionSessions: number;
    monthlyClosings: number;
    historicalImportBatches: number;
    auditLogs: number;
    backupRecords: number;
    storedBackupPayloads: number;
  };
  financials: {
    totalConfirmedCollectedPaise: number;
    totalOutstandingPaise: number;
    currentMonth: string;
  };
  datasetVerification: {
    expectedCableDatasetCount: number;
    missingCableRecordsCount: number;
    sampleMissingCable: Array<{ seq: number; expectedCode: string; name: string; area: string; boxNo: string | null }>;
    expectedInternetDatasetCount: number;
    missingInternetRecordsCount: number;
    sampleMissingInternet: Array<{ name: string; amountRupees: number | null; paymentCode: string | null }>;
  };
  integrityChecks: {
    activeCustomersMissingCurrentMonthInvoice: number;
    negativeRemainingDueInvoices: number;
    invalidPaymentAmounts: number;
    allChecksPassed: boolean;
  };
}

function normKey(v: string | null | undefined): string {
  return String(v || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export async function inspectDatabaseIntegrity(): Promise<DatabaseIntegrityReport> {
  const prisma = getPrisma();
  const currMonth = getISTParts().yearMonth;

  const [
    users,
    servicePlans,
    customers,
    invoices,
    payments,
    paymentReversals,
    collectionSessions,
    monthlyClosings,
    historicalImportBatches,
    auditLogs,
    backupRecords,
    storedBackupPayloads,
  ] = await Promise.all([
    prisma.user.findMany({ select: { id: true, isActive: true, role: { select: { name: true } } } }),
    prisma.servicePlan.count(),
    prisma.customer.findMany({
      where: { isDeleted: false },
      select: {
        id: true,
        customerCode: true,
        name: true,
        area: true,
        status: true,
        cableEnabled: true,
        internetEnabled: true,
        setTopBoxNo: true,
        cableConnectionNo: true,
      },
    }),
    prisma.invoice.findMany({
      select: {
        id: true,
        customerId: true,
        accountingMonth: true,
        remainingDuePaise: true,
        status: true,
        isDeactivatedInHistory: true,
      },
    }),
    prisma.payment.findMany({
      select: {
        id: true,
        amountPaise: true,
        status: true,
      },
    }),
    prisma.paymentReversal.count(),
    prisma.collectionSession.count(),
    prisma.monthlyClosing.count(),
    prisma.historicalImportBatch.count(),
    prisma.auditLog.count(),
    prisma.backupRecord.count(),
    prisma.backupRecord.count({ where: { snapshotData: { not: null } } }),
  ]);

  const existingCodes = new Set(customers.map((c) => c.customerCode.trim().toUpperCase()));
  const existingBoxes = new Set(
    customers
      .map((c) => normKey(c.setTopBoxNo || c.cableConnectionNo))
      .filter((v) => v.length >= 4)
  );
  const existingCableNameArea = new Set(
    customers
      .filter((c) => c.cableEnabled)
      .map((c) => `${normKey(c.name)}|${normKey(c.area)}`)
  );
  const existingInternetNames = new Set(
    customers.filter((c) => c.internetEnabled).map((c) => normKey(c.name))
  );

  const missingCable: Array<{ seq: number; expectedCode: string; name: string; area: string; boxNo: string | null }> = [];
  for (let idx = 0; idx < PDF_CUSTOMER_DATASET.length; idx++) {
    const row = PDF_CUSTOMER_DATASET[idx];
    const seq = idx + 1;
    const expectedCode = `CN-${String(seq).padStart(4, '0')}`;
    const boxKey = normKey(row.boxNo);
    const nameAreaKey = `${normKey(row.name)}|${normKey(row.area)}`;
    const matched =
      existingCodes.has(expectedCode) ||
      (boxKey.length >= 4 && existingBoxes.has(boxKey)) ||
      existingCableNameArea.has(nameAreaKey);

    if (!matched) {
      missingCable.push({ seq, expectedCode, name: row.name, area: row.area, boxNo: row.boxNo });
    }
  }

  const missingInternet: Array<{ name: string; amountRupees: number | null; paymentCode: string | null }> = [];
  for (const row of INTERNET_CUSTOMER_DATASET) {
    if (!existingInternetNames.has(normKey(row.name))) {
      missingInternet.push({
        name: row.name,
        amountRupees: row.amountRupees,
        paymentCode: row.paymentCode,
      });
    }
  }

  const activeCustomerIds = new Set(customers.filter((c) => c.status === 'ACTIVE').map((c) => c.id));
  const currentMonthInvoiceCustIds = new Set(
    invoices.filter((i) => i.accountingMonth === currMonth).map((i) => i.customerId)
  );
  let activeCustomersMissingCurrentMonthInvoice = 0;
  for (const cid of activeCustomerIds) {
    if (!currentMonthInvoiceCustIds.has(cid)) activeCustomersMissingCurrentMonthInvoice++;
  }

  const negativeRemainingDueInvoices = invoices.filter((i) => i.remainingDuePaise < 0).length;
  const invalidPaymentAmounts = payments.filter((p) => p.amountPaise <= 0).length;
  const confirmedPayments = payments.filter((p) => p.status === 'CONFIRMED' || p.status === 'FLAGGED');
  const totalConfirmedCollectedPaise = confirmedPayments.reduce((s, p) => s + p.amountPaise, 0);
  const unpaidInvoices = invoices.filter(
    (i) => i.remainingDuePaise > 0 && i.status !== 'DEACTIVATED' && i.status !== 'CANCELLED' && !i.isDeactivatedInHistory
  );
  const totalOutstandingPaise = unpaidInvoices.reduce((s, i) => s + i.remainingDuePaise, 0);

  return {
    checkedAt: new Date().toISOString(),
    provider: getDatabaseProviderLabel(),
    persistent: !isUsingMockDatabase(),
    counts: {
      users: users.length,
      owners: users.filter((u) => u.role.name === 'OWNER' && u.isActive).length,
      workers: users.filter((u) => u.role.name === 'WORKER' && u.isActive).length,
      servicePlans,
      customers: customers.length,
      activeCustomers: activeCustomerIds.size,
      cableCustomers: customers.filter((c) => c.cableEnabled).length,
      internetCustomers: customers.filter((c) => c.internetEnabled).length,
      dualCustomers: customers.filter((c) => c.cableEnabled && c.internetEnabled).length,
      invoices: invoices.length,
      unpaidInvoices: unpaidInvoices.length,
      payments: payments.length,
      confirmedPayments: confirmedPayments.length,
      paymentReversals,
      collectionSessions,
      monthlyClosings,
      historicalImportBatches,
      auditLogs,
      backupRecords,
      storedBackupPayloads,
    },
    financials: {
      totalConfirmedCollectedPaise,
      totalOutstandingPaise,
      currentMonth: currMonth,
    },
    datasetVerification: {
      expectedCableDatasetCount: PDF_CUSTOMER_DATASET.length,
      missingCableRecordsCount: missingCable.length,
      sampleMissingCable: missingCable.slice(0, 15),
      expectedInternetDatasetCount: INTERNET_CUSTOMER_DATASET.length,
      missingInternetRecordsCount: missingInternet.length,
      sampleMissingInternet: missingInternet.slice(0, 15),
    },
    integrityChecks: {
      activeCustomersMissingCurrentMonthInvoice,
      negativeRemainingDueInvoices,
      invalidPaymentAmounts,
      allChecksPassed:
        missingCable.length === 0 &&
        missingInternet.length === 0 &&
        activeCustomersMissingCurrentMonthInvoice === 0 &&
        negativeRemainingDueInvoices === 0 &&
        invalidPaymentAmounts === 0,
    },
  };
}

/**
 * Strictly additive migration: inserts ONLY missing customers from the embedded Cable TV
 * and Internet datasets and ensures current-month invoices exist for active customers.
 * NEVER overwrites, edits, resets, or deletes any existing customer, payment, invoice, or balance.
 */
export async function safeMigrateMissingRecords(actorId: number | null = null, ipAddress?: string | null) {
  const prisma = getPrisma();
  const reportBefore = await inspectDatabaseIntegrity();
  const currMonth = getISTParts().yearMonth;
  const prevMonth = shiftYearMonth(currMonth, -1);
  const prevMonthDate = new Date(`${prevMonth}-01T09:00:00.000+05:30`);

  // Ensure default plans exist if missing
  let cablePlans = await prisma.servicePlan.findMany({ where: { serviceType: 'CABLE' } });
  if (cablePlans.length === 0) {
    const defaults = [
      { name: 'Cable Economy ₹200', monthlyPricePaise: 20000, description: 'Basic regional & FTA pack' },
      { name: 'Cable Standard ₹250', monthlyPricePaise: 25000, description: 'Standard regional entertainment pack' },
      { name: 'Cable Value ₹280', monthlyPricePaise: 28000, description: 'Popular regional + sports & movies pack' },
      { name: 'Cable Family HD ₹300', monthlyPricePaise: 30000, description: 'Full family entertainment + HD channels' },
      { name: 'Cable Premium ₹500', monthlyPricePaise: 50000, description: 'Multi-TV / commercial all-channel pack' },
    ];
    for (const p of defaults) {
      cablePlans.push(await prisma.servicePlan.create({ data: { serviceType: 'CABLE', ...p, isActive: true } }));
    }
  }

  let internetPlans = await prisma.servicePlan.findMany({ where: { serviceType: 'INTERNET' } });
  if (internetPlans.length === 0) {
    const defaults = [
      { name: 'Broadband ₹200', speed: 'Basic', monthlyPricePaise: 20000, description: 'Monthly broadband plan ₹200' },
      { name: 'Broadband ₹500', speed: 'Standard', monthlyPricePaise: 50000, description: 'Standard monthly broadband plan ₹500' },
      { name: 'Broadband ₹1000', speed: 'High Speed', monthlyPricePaise: 100000, description: 'High-speed broadband plan ₹1000' },
    ];
    for (const p of defaults) {
      internetPlans.push(await prisma.servicePlan.create({ data: { serviceType: 'INTERNET', ...p, isActive: true } }));
    }
  }

  const [owner, worker, existingCustomers] = await Promise.all([
    prisma.user.findFirst({ where: { role: { name: 'OWNER' } }, orderBy: { id: 'asc' } }),
    prisma.user.findFirst({ where: { role: { name: 'WORKER' } }, orderBy: { id: 'asc' } }),
    prisma.customer.findMany({
      select: {
        id: true,
        customerCode: true,
        name: true,
        area: true,
        status: true,
        isDeleted: true,
        cableEnabled: true,
        internetEnabled: true,
        setTopBoxNo: true,
        cableConnectionNo: true,
      },
    }),
  ]);

  const existingCodes = new Set(existingCustomers.map((c) => c.customerCode.trim().toUpperCase()));
  const existingBoxes = new Set(
    existingCustomers
      .filter((c) => !c.isDeleted)
      .map((c) => normKey(c.setTopBoxNo || c.cableConnectionNo))
      .filter((v) => v.length >= 4)
  );
  const existingCableNameArea = new Set(
    existingCustomers
      .filter((c) => !c.isDeleted && c.cableEnabled)
      .map((c) => `${normKey(c.name)}|${normKey(c.area)}`)
  );
  const existingInternetNames = new Set(
    existingCustomers
      .filter((c) => !c.isDeleted && c.internetEnabled)
      .map((c) => normKey(c.name))
  );

  let nextSeq = existingCustomers.length + 1;
  const allocateCode = (preferred?: string): string => {
    if (preferred && !existingCodes.has(preferred.toUpperCase())) {
      existingCodes.add(preferred.toUpperCase());
      return preferred;
    }
    let candidate = `CN-${String(nextSeq).padStart(4, '0')}`;
    while (existingCodes.has(candidate.toUpperCase())) {
      nextSeq++;
      candidate = `CN-${String(nextSeq).padStart(4, '0')}`;
    }
    existingCodes.add(candidate.toUpperCase());
    nextSeq++;
    return candidate;
  };

  let insertedCableCount = 0;
  let insertedInternetCount = 0;
  let generatedInvoicesCount = 0;

  const fallbackCablePlan = cablePlans.find((p) => p.monthlyPricePaise === 30000) || cablePlans[0];
  const fallbackInternetPlan = internetPlans.find((p) => p.monthlyPricePaise === 50000) || internetPlans[0];

  for (let idx = 0; idx < PDF_CUSTOMER_DATASET.length; idx++) {
    const row = PDF_CUSTOMER_DATASET[idx];
    const seq = idx + 1;
    const expectedCode = `CN-${String(seq).padStart(4, '0')}`;
    const boxKey = normKey(row.boxNo);
    const nameAreaKey = `${normKey(row.name)}|${normKey(row.area)}`;
    const matched =
      existingCodes.has(expectedCode) ||
      (boxKey.length >= 4 && existingBoxes.has(boxKey)) ||
      existingCableNameArea.has(nameAreaKey);

    if (matched) continue;

    const code = allocateCode(expectedCode);
    const amountRupees = row.amountRupees ?? 0;
    const cableChargePaise = amountRupees * 100;
    const cableEnabled = Boolean(row.boxNo) || amountRupees > 0;
    let status = 'ACTIVE';
    if (row.isDA) status = 'DISCONNECTED';
    else if (row.amountRupees === null) status = 'INACTIVE';

    const matchedPlan = cablePlans.find((p) => p.monthlyPricePaise === cableChargePaise) || fallbackCablePlan;
    const regDate = new Date(prevMonthDate.getTime() - ((seq % 60) + 5) * 86400000);

    const created = await prisma.customer.create({
      data: {
        customerCode: code,
        name: row.name,
        mobile: row.phone || 'Not Provided',
        address: `${row.area} Zone${row.boxNo ? ` · Box ${row.boxNo}` : ''}`,
        area: row.area,
        registrationDate: regDate,
        installationDate: regDate,
        status,
        remarks: row.remarks,
        cableEnabled,
        cableChargePaise,
        cableConnectionNo: row.boxNo,
        setTopBoxNo: row.boxNo,
        internetEnabled: false,
        internetChargePaise: 0,
        openingBalancePaise: 0,
        whatsappConsent: false,
        assignedWorkerId: row.collectorTag === 'N' ? (owner?.id ?? null) : (worker?.id ?? null),
      },
    });

    if (cableEnabled && matchedPlan) {
      await prisma.customerSubscription.create({
        data: {
          customerId: created.id,
          servicePlanId: matchedPlan.id,
          serviceType: 'CABLE',
          customPricePaise: cableChargePaise,
          startDate: regDate,
          status: status === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE',
        },
      });
    }

    if (status === 'ACTIVE') {
      await ensureMonthlyInvoiceForCustomer(prisma, created.id, currMonth);
      generatedInvoicesCount++;
    }
    if (boxKey.length >= 4) existingBoxes.add(boxKey);
    existingCableNameArea.add(nameAreaKey);
    insertedCableCount++;
  }

  for (let idx = 0; idx < INTERNET_CUSTOMER_DATASET.length; idx++) {
    const row = INTERNET_CUSTOMER_DATASET[idx];
    const nameKey = normKey(row.name);
    if (existingInternetNames.has(nameKey)) continue;

    const code = allocateCode();
    const amountRupees = row.amountRupees ?? 0;
    const internetChargePaise = amountRupees * 100;
    const status = row.isDA ? 'DISCONNECTED' : 'ACTIVE';
    const matchedPlan =
      (internetChargePaise > 0 ? internetPlans.find((p) => p.monthlyPricePaise === internetChargePaise) : undefined) ||
      fallbackInternetPlan;
    const regDate = new Date(prevMonthDate.getTime() - ((idx % 45) + 3) * 86400000);
    const assignedWorkerId =
      row.paymentCode === 'N' ? (owner?.id ?? null) : row.paymentCode === 'B' ? (worker?.id ?? null) : null;

    const created = await prisma.customer.create({
      data: {
        customerCode: code,
        name: row.name,
        mobile: 'Not Provided',
        address: 'Internet Broadband Zone',
        area: 'Internet',
        registrationDate: regDate,
        installationDate: regDate,
        status,
        remarks: row.remarks,
        cableEnabled: false,
        cableChargePaise: 0,
        internetEnabled: true,
        internetChargePaise,
        internetPlanName: row.amountRupees ? matchedPlan?.name || `Broadband ₹${row.amountRupees}` : null,
        internetSpeed: row.amountRupees && matchedPlan?.speed ? matchedPlan.speed : null,
        openingBalancePaise: 0,
        whatsappConsent: false,
        assignedWorkerId,
      },
    });

    if (matchedPlan) {
      await prisma.customerSubscription.create({
        data: {
          customerId: created.id,
          servicePlanId: matchedPlan.id,
          serviceType: 'INTERNET',
          customPricePaise: internetChargePaise,
          startDate: regDate,
          status: status === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE',
        },
      });
    }

    if (status === 'ACTIVE') {
      await ensureMonthlyInvoiceForCustomer(prisma, created.id, currMonth);
      generatedInvoicesCount++;
    }
    existingInternetNames.add(nameKey);
    insertedInternetCount++;
  }

  // Ensure any existing ACTIVE customer missing a current-month invoice gets one safely
  const activeCustomers = await prisma.customer.findMany({
    where: { isDeleted: false, status: 'ACTIVE' },
    select: { id: true },
  });
  const currInvs = await prisma.invoice.findMany({
    where: { accountingMonth: currMonth },
    select: { customerId: true },
  });
  const hasCurrInv = new Set(currInvs.map((i) => i.customerId));
  for (const c of activeCustomers) {
    if (!hasCurrInv.has(c.id)) {
      await ensureMonthlyInvoiceForCustomer(prisma, c.id, currMonth);
      generatedInvoicesCount++;
    }
  }

  if (insertedCableCount > 0 || insertedInternetCount > 0 || generatedInvoicesCount > 0) {
    await writeAuditLog({
      userId: actorId,
      userRole: actorId ? 'OWNER' : 'SYSTEM',
      actionType: 'SAFE_MISSING_RECORDS_MIGRATED',
      entityType: 'Database',
      entityId: `MIG-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      newData: { insertedCableCount, insertedInternetCount, generatedInvoicesCount, currMonth },
      reason: 'Additive migration of missing dataset customers and current-month invoices (zero existing records modified)',
      ipAddress: ipAddress || null,
    });
  }

  const reportAfter = await inspectDatabaseIntegrity();
  return {
    insertedCableCount,
    insertedInternetCount,
    generatedInvoicesCount,
    before: reportBefore.counts,
    after: reportAfter.counts,
    report: reportAfter,
  };
}
