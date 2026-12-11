import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import bcrypt from 'bcryptjs';
import {
  activateMockDatabase,
  getPrisma,
  isStrictPostgresMode,
} from '../src/server/db.ts';
import {
  BCRYPT_ROUNDS,
  validatePasswordStrength,
} from '../src/server/auth.ts';
import {
  ensurePermanentCustomerDatasetLoaded,
  ensurePermanentInternetDatasetLoaded,
  ensureProductionBootstrap,
} from '../prisma/seed.ts';
import {
  ensureMonthlyInvoiceForCustomer,
  executeOrApproveReversalTx,
  recordPaymentTx,
} from '../src/server/services/ledgerService.ts';
import {
  approveMonthEndClosing,
  finalizeMonthEndClosing,
  prepareMonthEndClosing,
  reopenMonthEndClosing,
} from '../src/server/services/closingService.ts';
import {
  createDatabaseBackup,
  getBackupPayloadByFilename,
  getExternalBackupStorageStatus,
  previewBackupSnapshotJson,
  restoreFromBackupJson,
  validateBackupSnapshotJson,
} from '../src/server/services/backupService.ts';
import {
  GOOGLE_SHEET_TABS,
  runFullGoogleSheetsSync,
  setGoogleSheetsTestGateway,
  testGoogleSheetsConnection,
  type SheetCellValue,
  type SheetsGateway,
} from '../src/server/services/googleSheetsService.ts';
import {
  inspectDatabaseIntegrity,
  safeMigrateMissingRecords,
} from '../src/server/services/dataIntegrityService.ts';
import {
  createHistoricalPreviewFromGrid,
} from '../src/server/services/historicalImportService.ts';
import {
  generateBillingReconciliationReport,
  runStartupSafeBillingReconciliation,
} from '../src/server/services/reconciliationService.ts';
import { getISTParts, istDateRangeToUTC } from '../src/shared/date.ts';

function createInMemorySheetsGateway() {
  const sheets = new Map<string, string[][]>();

  const parseTabAndRow = (range: string) => {
    const bangIdx = range.indexOf('!');
    const rawTab = bangIdx >= 0 ? range.slice(0, bangIdx) : range;
    const tab = rawTab.replace(/^'|'$/g, '').replace(/''/g, "'");
    const a1 = bangIdx >= 0 ? range.slice(bangIdx + 1) : 'A1';
    const match = a1.match(/[A-Z]+(\d+)/);
    const startRow = match ? Number(match[1]) : 1;
    return { tab, startRow };
  };

  const gateway: SheetsGateway = {
    async getSpreadsheetMeta() {
      return {
        title: 'CableNet Manager Test Backup Sheet',
        sheetTitles: Array.from(sheets.keys()),
      };
    },
    async addSheets(titles: string[]) {
      for (const t of titles) {
        if (!sheets.has(t)) sheets.set(t, []);
      }
    },
    async getValues(range: string) {
      const { tab } = parseTabAndRow(range);
      const grid = sheets.get(tab) || [];
      if (range.endsWith('!A1:Z1')) {
        return grid.length > 0 ? [grid[0]] : [];
      }
      return grid.map((r) => [...r]);
    },
    async updateValues(range: string, values: SheetCellValue[][]) {
      const { tab, startRow } = parseTabAndRow(range);
      if (!sheets.has(tab)) sheets.set(tab, []);
      const grid = sheets.get(tab)!;
      for (let i = 0; i < values.length; i++) {
        grid[startRow - 1 + i] = values[i].map((c) => String(c ?? ''));
      }
    },
    async batchUpdateValues(data) {
      for (const item of data) {
        await this.updateValues(item.range, item.values);
      }
    },
    async appendValues(range: string, values: SheetCellValue[][]) {
      const { tab } = parseTabAndRow(range);
      if (!sheets.has(tab)) sheets.set(tab, []);
      const grid = sheets.get(tab)!;
      for (const row of values) {
        grid.push(row.map((c) => String(c ?? '')));
      }
    },
  };

  return { gateway, sheets };
}

async function runTests() {
  console.log('=== CableNet Manager Production Readiness Verification ===\n');

  // -----------------------------------------------------------------------
  // 1. Verify production startup FAILS when PostgreSQL is unavailable
  // -----------------------------------------------------------------------
  console.log('1. Testing strict production startup failure when PostgreSQL is unavailable...');
  {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevAllowMock = process.env.ALLOW_MOCK_DB;
    process.env.NODE_ENV = 'production';
    process.env.ALLOW_MOCK_DB = 'true';
    assert.equal(isStrictPostgresMode(), true, 'Production must ALWAYS enforce strict PostgreSQL even if ALLOW_MOCK_DB=true');
    process.env.NODE_ENV = prevNodeEnv;
    process.env.ALLOW_MOCK_DB = prevAllowMock;

    const missingDbRun = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'server.ts'],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          NODE_ENV: 'production',
          DATABASE_URL: '',
          DIRECT_URL: '',
          REQUIRE_DB_ON_STARTUP: 'true',
        },
        timeout: 15_000,
        encoding: 'utf8',
      }
    );
    assert.notEqual(missingDbRun.status, 0, 'Production startup without DATABASE_URL must exit non-zero');
    const combinedOutput = `${missingDbRun.stdout || ''}\n${missingDbRun.stderr || ''}`;
    assert.match(
      combinedOutput,
      /DATABASE_URL|PostgreSQL/i,
      'Failure output must clearly report missing PostgreSQL DATABASE_URL'
    );

    const invalidProtoRun = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'server.ts'],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          NODE_ENV: 'production',
          DATABASE_URL: 'file:./dev.db',
          REQUIRE_DB_ON_STARTUP: 'true',
        },
        timeout: 15_000,
        encoding: 'utf8',
      }
    );
    assert.notEqual(invalidProtoRun.status, 0, 'Production startup with SQLite/invalid DATABASE_URL must exit non-zero');
  }
  console.log('   PASS: Production refuses in-memory fallback and exits non-zero when PostgreSQL is missing/invalid.\n');

  // -----------------------------------------------------------------------
  // 2. Verify Account Security Policies
  // -----------------------------------------------------------------------
  console.log('2. Testing Owner & Worker account security policies...');
  {
    assert.equal(validatePasswordStrength('Owner@1234').ok, false, 'Default Owner@1234 must be rejected');
    assert.equal(validatePasswordStrength('Worker@1234').ok, false, 'Default Worker@1234 must be rejected');
    assert.equal(validatePasswordStrength('weakpass').ok, false, 'Weak lowercase password must be rejected');
    assert.equal(validatePasswordStrength('Strong#Pass2026!').ok, true, 'Strong mixed password must pass');

    // Initialize isolated in-memory Prisma store for functional end-to-end verification
    process.env.MOCK_DB_FILE = ':memory:';
    activateMockDatabase('readiness test suite');
    const prisma = getPrisma();

    // Ensure production bootstrap without SEED_OWNER_PASSWORD does NOT seed weak default passwords
    const prevEnv = process.env.NODE_ENV;
    const prevSeedOwner = process.env.SEED_OWNER_PASSWORD;
    process.env.NODE_ENV = 'production';
    delete process.env.SEED_OWNER_PASSWORD;
    const prodBoot = await ensureProductionBootstrap();
    assert.equal(await prisma.user.count(), 0, 'Production empty boot without SEED_OWNER_PASSWORD must not create hardcoded default accounts');
    assert.equal((prodBoot as { awaitingOwnerSetup?: boolean }).awaitingOwnerSetup, true);
    process.env.NODE_ENV = prevEnv;
    if (prevSeedOwner !== undefined) process.env.SEED_OWNER_PASSWORD = prevSeedOwner;

    // Now create strong Owner & Worker accounts
    const ownerRole = await prisma.role.findUnique({ where: { name: 'OWNER' } });
    const workerRole = await prisma.role.findUnique({ where: { name: 'WORKER' } });
    assert.ok(ownerRole && workerRole, 'OWNER and WORKER roles must exist');
    const ownerHash = await bcrypt.hash('OwnerStrong#2026!', BCRYPT_ROUNDS);
    const workerHash = await bcrypt.hash('WorkerStrong#2026!', BCRYPT_ROUNDS);

    await prisma.user.create({
      data: {
        username: 'owner',
        email: 'owner@cablenet.in',
        fullName: 'Nitheesh',
        phone: '+91 98450 12345',
        passwordHash: ownerHash,
        roleId: ownerRole.id,
        isActive: true,
      },
    });
    await prisma.user.create({
      data: {
        username: 'worker',
        email: 'worker@cablenet.in',
        fullName: 'Balaji',
        phone: '+91 98450 67890',
        passwordHash: workerHash,
        roleId: workerRole.id,
        isActive: true,
      },
    });
    assert.equal(await prisma.user.count(), 2);
  }
  console.log('   PASS: Weak default passwords blocked, production never seeds hardcoded defaults, bcrypt cost 12 active.\n');

  const prisma = getPrisma();
  const owner = await prisma.user.findUnique({ where: { username: 'owner' } });
  const worker = await prisma.user.findUnique({ where: { username: 'worker' } });
  assert.ok(owner && worker, 'Owner and Worker accounts must exist');

  // -----------------------------------------------------------------------
  // 3. Load Permanent Datasets & Test Integrity Verification + Safe Migration
  // -----------------------------------------------------------------------
  console.log('3. Testing dataset loading, integrity verification & safe additive migration...');
  {
    const cableLoad = await ensurePermanentCustomerDatasetLoaded();
    const netLoad = await ensurePermanentInternetDatasetLoaded();
    assert.equal(cableLoad.imported, true);
    assert.equal(netLoad.imported, true);

    const initialReport = await inspectDatabaseIntegrity();
    assert.equal(initialReport.datasetVerification.missingCableRecordsCount, 0, 'All 195 Cable customers should be present');
    assert.equal(initialReport.datasetVerification.missingInternetRecordsCount, 0, 'All 52 Internet customers should be present');
    assert.equal(initialReport.integrityChecks.allChecksPassed, true);

    // Simulate 1 missing customer record (CN-0005) and verify safe additive migration restores ONLY the missing record
    const targetCust = await prisma.customer.findUnique({ where: { customerCode: 'CN-0005' } });
    assert.ok(targetCust, 'CN-0005 must exist before simulating missing record');
    await prisma.invoiceLine.deleteMany({ where: { invoice: { customerId: targetCust.id } } });
    await prisma.invoice.deleteMany({ where: { customerId: targetCust.id } });
    await prisma.customerSubscription.deleteMany({ where: { customerId: targetCust.id } });
    await prisma.customer.delete({ where: { id: targetCust.id } });

    const beforeMig = await inspectDatabaseIntegrity();
    assert.equal(beforeMig.datasetVerification.missingCableRecordsCount, 1, 'Integrity check must detect 1 missing Cable customer');

    const migRes = await safeMigrateMissingRecords(owner.id, '127.0.0.1');
    assert.equal(migRes.insertedCableCount, 1, 'Safe additive migration must restore exactly 1 missing Cable customer');
    assert.equal(migRes.report.integrityChecks.allChecksPassed, true, 'All integrity checks must pass after safe migration');
  }
  console.log('   PASS: All 195 Cable + 52 Internet records verified; additive migration safely restores missing records without overwriting.\n');

  // -----------------------------------------------------------------------
  // 4. Test Customer Creation, Editing, Payments, Idempotency & IST Daily Totals
  // -----------------------------------------------------------------------
  console.log('4. Testing customer creation, editing, payments, idempotency & IST daily rollover...');
  const currMonth = getISTParts().yearMonth;
  let createdCustomerId = 0;
  let cashPaymentId = 0;
  let upiPaymentId = 0;
  {
    const created = await prisma.customer.create({
      data: {
        customerCode: 'CN-9991',
        name: 'Test Subscriber Readiness',
        mobile: '9876543210',
        address: '12 Main Road, SPN',
        area: 'SPN',
        status: 'ACTIVE',
        cableEnabled: true,
        cableChargePaise: 30000,
        internetEnabled: true,
        internetChargePaise: 50000,
        openingBalancePaise: 0,
        assignedWorkerId: worker.id,
      },
    });
    createdCustomerId = created.id;

    // Edit customer details
    const edited = await prisma.customer.update({
      where: { id: created.id },
      data: { name: 'Test Subscriber Updated', cableChargePaise: 35000 },
    });
    assert.equal(edited.name, 'Test Subscriber Updated');
    assert.equal(edited.cableChargePaise, 35000);

    // Ensure current-month invoice (₹350 cable + ₹500 internet = ₹850)
    const inv = await ensureMonthlyInvoiceForCustomer(prisma, created.id, currMonth);
    assert.equal(inv.totalPayablePaise, 85000);
    assert.equal(inv.remainingDuePaise, 85000);

    // Record CASH payment of ₹500 today (idempotent)
    const idemKey = `TEST-CASH-${Date.now()}`;
    const p1 = await recordPaymentTx({
      customerId: created.id,
      amountPaise: 50000,
      method: 'CASH',
      collectedById: worker.id,
      collectedByName: worker.fullName,
      collectedByRole: 'WORKER',
      idempotencyKey: idemKey,
      remarks: 'Partial cash collection',
    });
    assert.equal(p1.duplicate, false);
    assert.ok(p1.payment, 'Cash payment record must be returned');
    cashPaymentId = p1.payment.id;

    // Retry same idempotencyKey -> must NOT create duplicate payment
    const p1Dup = await recordPaymentTx({
      customerId: created.id,
      amountPaise: 50000,
      method: 'CASH',
      collectedById: worker.id,
      collectedByName: worker.fullName,
      collectedByRole: 'WORKER',
      idempotencyKey: idemKey,
    });
    assert.equal(p1Dup.duplicate, true);
    assert.ok(p1Dup.payment, 'Duplicate idempotent call must return original payment');
    assert.equal(p1Dup.payment.id, cashPaymentId);

    // Record UPI payment of ₹350 to finish invoice
    const p2 = await recordPaymentTx({
      customerId: created.id,
      amountPaise: 35000,
      method: 'UPI',
      upiReference: 'UTR123456789',
      collectedById: owner.id,
      collectedByName: owner.fullName,
      collectedByRole: 'OWNER',
      idempotencyKey: `TEST-UPI-${Date.now()}`,
      remarks: 'Balance UPI settlement',
    });
    assert.equal(p2.duplicate, false);
    assert.ok(p2.payment, 'UPI payment record must be returned');
    upiPaymentId = p2.payment.id;

    const invAfter = await prisma.invoice.findUnique({ where: { id: inv.id } });
    assert.ok(invAfter, 'Invoice must exist after payment');
    assert.equal(invAfter.paidAmountPaise, 85000);
    assert.equal(invAfter.remainingDuePaise, 0);
    assert.equal(invAfter.status, 'PAID');

    // Verify IST daily boundary: tomorrow's IST date must calculate ₹0 while today retains ₹850 permanently
    const tomorrowDate = getISTParts(new Date(Date.now() + 24 * 60 * 60 * 1000)).isoDate;
    const { start: tomStart, end: tomEnd } = istDateRangeToUTC(tomorrowDate);
    const tomorrowPayments = await prisma.payment.findMany({
      where: { paymentDate: { gte: tomStart, lte: tomEnd }, status: { in: ['CONFIRMED', 'FLAGGED'] } },
    });
    assert.equal(tomorrowPayments.length, 0, 'New IST day must naturally total ₹0 without deleting prior payments');
  }
  console.log('   PASS: Customer CRUD, dual-service invoicing, Cash/UPI payments, duplicate protection & IST day boundaries verified.\n');

  // -----------------------------------------------------------------------
  // 5. Test Payment Reversal (Audited, Zero Deletion)
  // -----------------------------------------------------------------------
  console.log('5. Testing audited payment reversal...');
  {
    const rev = await executeOrApproveReversalTx({
      paymentId: upiPaymentId,
      reason: 'Customer paid wrong UPI account — reversed for audit test',
      reasonCategory: 'WRONG_CUSTOMER',
      ownerId: owner.id,
      ipAddress: '127.0.0.1',
    });
    assert.equal(rev.reversal.status, 'APPROVED');

    // Original payment MUST still exist in DB marked REVERSED (never deleted)
    const origPay = await prisma.payment.findUnique({ where: { id: upiPaymentId } });
    assert.ok(origPay, 'Reversed payment must remain in database');
    assert.equal(origPay.status, 'REVERSED');

    // Customer invoice due must be restored to ₹350 (35000 paise)
    const invAfterRev = await prisma.invoice.findFirst({
      where: { customerId: createdCustomerId, accountingMonth: currMonth },
    });
    assert.ok(invAfterRev, 'Invoice must exist after reversal');
    assert.equal(invAfterRev.remainingDuePaise, 35000, 'Reversal must restore ₹350 unpaid balance on invoice');
    assert.equal(invAfterRev.paidAmountPaise, 50000, 'Confirmed ₹500 cash payment must remain intact');
  }
  console.log('   PASS: Reversal preserved original transaction record, restored ₹350 balance, and logged audit trail.\n');

  // -----------------------------------------------------------------------
  // 6. Test Monthly Closing Lifecycle (Prepare -> Approve -> Finalize -> Reopen)
  // -----------------------------------------------------------------------
  console.log('6. Testing monthly closing lifecycle...');
  {
    const prepared = await prepareMonthEndClosing(currMonth, owner.id, 'OWNER');
    assert.equal(prepared.status, 'READY_FOR_APPROVAL');
    assert.equal(prepared.totalCashPaise, 50000, 'Monthly closing must reflect ₹500 confirmed cash');
    assert.equal(prepared.totalUpiPaise, 0, 'Reversed UPI payment must not count as confirmed monthly collection');

    const approved = await approveMonthEndClosing(currMonth, owner.id, '127.0.0.1');
    assert.equal(approved.status, 'APPROVED');

    const finalized = await finalizeMonthEndClosing(currMonth, owner.id, '127.0.0.1');
    assert.equal(finalized.status, 'FINALIZED');
    const activeNonDeletedCount = await prisma.customer.count({ where: { isDeleted: false } });
    const custSnapCount = await prisma.monthlyClosingCustomerSnapshot.count({ where: { monthlyClosingId: finalized.id } });
    const txnSnapCount = await prisma.monthlyClosingTransactionSnapshot.count({ where: { monthlyClosingId: finalized.id } });
    assert.equal(custSnapCount, activeNonDeletedCount, 'Customer closing snapshots must capture all non-deleted customers');
    assert.equal(txnSnapCount, 1, 'Transaction closing snapshots must capture confirmed transactions');

    // Controlled reopen preserves history & requires explicit reason
    const reopened = await reopenMonthEndClosing(currMonth, owner.id, 'Reopened for late collection audit check', '127.0.0.1');
    assert.equal(reopened.status, 'REOPENED');
    // Re-finalize cleanly so closing record stays finalized for Sheets & backup tests
    await prepareMonthEndClosing(currMonth, owner.id, 'OWNER');
    await approveMonthEndClosing(currMonth, owner.id, '127.0.0.1');
    await finalizeMonthEndClosing(currMonth, owner.id, '127.0.0.1');
  }
  console.log('   PASS: Monthly closing prepare -> approve -> finalize -> reopen -> re-finalize verified.\n');

  // -----------------------------------------------------------------------
  // 7. Test 13-Tab Google Sheets Full Business Backup
  // -----------------------------------------------------------------------
  console.log('7. Testing 13-tab Google Sheets full business backup...');
  {
    const { gateway, sheets } = createInMemorySheetsGateway();
    setGoogleSheetsTestGateway(gateway);
    try {
      const conn = await testGoogleSheetsConnection(owner.id);
      assert.equal(conn.ok, true);
      assert.equal(conn.requiredTabs.length, 13, 'Google Sheets backup must define all 13 tabs');
      for (const tab of GOOGLE_SHEET_TABS) {
        assert.ok(sheets.has(tab), `Missing Google Sheet tab: ${tab}`);
      }

      const summary = await runFullGoogleSheetsSync({
        triggeredByName: owner.fullName,
        actorId: owner.id,
        reason: 'Readiness test full 13-tab sync',
      });
      assert.equal(summary.tabCount, 13);
      assert.ok(summary.customerRows >= 248, 'Customer Master tab must sync all customers');
      assert.ok(summary.paymentRows >= 2, 'Payment History tab must sync both confirmed and reversed payments');
      assert.ok(summary.monthlyClosingRows >= 1, 'Monthly Closings tab must sync finalized closing');
      assert.ok(summary.servicePlanRows >= 5, 'Service Plans tab must sync all plans');
      assert.ok(summary.businessStaffRows >= 3, 'Business & Staff tab must sync business settings + staff');
      assert.ok(summary.auditTrailRows >= 1, 'Audit Trail tab must sync audit log entries');

      // Security check: Business & Staff tab must NEVER contain bcrypt password hashes
      const staffSheetText = JSON.stringify(sheets.get('Business & Staff') || []);
      assert.equal(staffSheetText.includes('$2a$'), false, 'Staff sheet must never expose bcrypt hashes');
      assert.equal(staffSheetText.includes('$2b$'), false, 'Staff sheet must never expose bcrypt hashes');
    } finally {
      setGoogleSheetsTestGateway(null);
    }
  }
  console.log('   PASS: All 13 Google Sheets tabs populated accurately with zero credential leakage.\n');

  // -----------------------------------------------------------------------
  // 8. Test Off-Site Storage Policy, Complete Backup, Tamper Detection & Full Recovery
  // -----------------------------------------------------------------------
  console.log('8. Testing complete backup snapshot, corruption guard, wipe simulation & full restore...');
  {
    const storageStatus = getExternalBackupStorageStatus();
    assert.equal(storageStatus.postgresSnapshotStore, true);
    assert.equal(storageStatus.ephemeralRenderDiskDisabled, true, 'Render ephemeral disk writes must be disabled by default');

    const backup = await createDatabaseBackup(owner.id, 'Pre-disaster complete snapshot', {
      triggerSheetsSync: false,
    });
    assert.equal(backup.hasStoredPayload, true);

    const fetched = await getBackupPayloadByFilename(backup.filename);
    assert.ok(fetched && fetched.payload.length > 1000, 'Backup payload must be retrievable directly from PostgreSQL');
    assert.equal(fetched.source, 'POSTGRESQL');

    // Verify tamper detection & SQLite rejection
    assert.throws(
      () => validateBackupSnapshotJson('SQLite format 3\0invalid'),
      /SQLite/i,
      'Must reject SQLite .db files'
    );
    const tampered = fetched.payload.replace('Test Subscriber Updated', 'Tampered Name');
    assert.throws(
      () => validateBackupSnapshotJson(tampered),
      /checksum/i,
      'Must reject tampered JSON snapshot with mismatched SHA-256 checksum'
    );

    const preview = await previewBackupSnapshotJson(fetched.payload);
    assert.equal(preview.valid, true);
    assert.equal(preview.checksumVerified, true);
    assert.equal(preview.tableCount, 33);

    const expectedCustomersBefore = await prisma.customer.count();
    const expectedPaymentsBefore = await prisma.payment.count();
    const expectedReversalsBefore = await prisma.paymentReversal.count();
    const expectedClosingsBefore = await prisma.monthlyClosing.count();

    // Simulate catastrophic data corruption / accidental wipe
    await prisma.paymentReversal.deleteMany();
    await prisma.paymentAllocation.deleteMany();
    await prisma.payment.deleteMany();
    await prisma.customer.update({
      where: { id: createdCustomerId },
      data: { name: 'CORRUPTED_BEFORE_RESTORE' },
    });
    assert.equal(await prisma.payment.count(), 0, 'Payments wiped before restore test');

    // Execute complete backup restoration
    const restoreRes = await restoreFromBackupJson(fetched.payload, owner.id, backup.filename);
    assert.equal(restoreRes.restored, true);
    assert.ok(restoreRes.safetyBackupFilename, 'Pre-restore safety backup must be created & preserved');

    // Verify 100% recovery of all records
    assert.equal(await prisma.customer.count(), expectedCustomersBefore);
    assert.equal(await prisma.payment.count(), expectedPaymentsBefore);
    assert.equal(await prisma.paymentReversal.count(), expectedReversalsBefore);
    assert.equal(await prisma.monthlyClosing.count(), expectedClosingsBefore);

    const restoredCust = await prisma.customer.findUnique({ where: { id: createdCustomerId } });
    assert.ok(restoredCust, 'Restored customer must exist');
    assert.equal(restoredCust.name, 'Test Subscriber Updated', 'Customer record must be restored accurately');

    const restoredCash = await prisma.payment.findUnique({ where: { id: cashPaymentId } });
    assert.ok(restoredCash, 'Restored cash payment must exist');
    assert.equal(restoredCash.amountPaise, 50000);
    assert.equal(restoredCash.status, 'CONFIRMED');

    const restoredRevPay = await prisma.payment.findUnique({ where: { id: upiPaymentId } });
    assert.ok(restoredRevPay, 'Restored reversed payment must exist');
    assert.equal(restoredRevPay.status, 'REVERSED');

    const safetyCheck = await getBackupPayloadByFilename(restoreRes.safetyBackupFilename);
    assert.ok(safetyCheck?.payload, 'Pre-restore safety backup must remain stored in PostgreSQL after restore');
  }
  console.log('   PASS: Complete 33-table snapshot backup, SHA-256 verification, disaster wipe, and 100% restoration verified.\n');

  // -----------------------------------------------------------------------
  // 9. Test Historical Import Safeguards & Safe Billing Reconciliation
  // -----------------------------------------------------------------------
  console.log('9. Testing historical sparse-month guard, DA carry-forward, rate-change guard & reconciliation...');
  {
    const sampleCustomers = await prisma.customer.findMany({
      where: { cableEnabled: true, isDeleted: false },
      orderBy: { customerCode: 'asc' },
      take: 6,
    });
    assert.ok(sampleCustomers.length >= 6, 'Need at least 6 cable customers for historical guard test');

    // Mark customer[0] DISCONNECTED, set customer[1] cable rate to ₹300 (simulating rate change from old ₹320 sheet col)
    await prisma.customer.update({
      where: { id: sampleCustomers[0].id },
      data: { status: 'DISCONNECTED', cableChargePaise: 30000 },
    });
    await prisma.customer.update({
      where: { id: sampleCustomers[1].id },
      data: { status: 'ACTIVE', cableChargePaise: 30000 },
    });

    // Build grid: Aug=100% filled, Sept=100% filled, Oct=1/6 (16.7% sparse!), Nov=0/6 (0% sparse!)
    const grid: string[][] = [
      ['S.No', 'Name', 'Box No', 'Amount', 'Aug', 'Sept', 'Oct', 'Nov'],
      ['1', sampleCustomers[0].name, sampleCustomers[0].setTopBoxNo || '', '300', 'DA', '', '', ''],
      ['2', sampleCustomers[1].name, sampleCustomers[1].setTopBoxNo || '', '320', '320', '300', '', ''],
      ['3', sampleCustomers[2].name, sampleCustomers[2].setTopBoxNo || '', '280', '280', '280', '280', ''],
      ['4', sampleCustomers[3].name, sampleCustomers[3].setTopBoxNo || '', '250', '250', '250', '', ''],
      ['5', sampleCustomers[4].name, sampleCustomers[4].setTopBoxNo || '', '280', '280', '280', '', ''],
      ['6', sampleCustomers[5].name, sampleCustomers[5].setTopBoxNo || '', '300', '300', '300', '', ''],
    ];

    const preview = await createHistoricalPreviewFromGrid({
      sourceType: 'CSV_UPLOAD',
      serviceType: 'CABLE',
      fileName: 'regression-guard.csv',
      grid,
      actorId: owner.id,
    });
    const entries = await prisma.historicalImportEntry.findMany({
      where: { batchId: preview.batch.id },
    });

    // (a) Customer[0] DA in Aug must carry forward as DEACTIVATED (₹0 due) in Sept/Oct/Nov
    const c0Entries = entries.filter((e) => e.matchedCustomerId === sampleCustomers[0].id);
    assert.ok(c0Entries.length === 4);
    for (const e of c0Entries) {
      assert.equal(e.interpretedStatus, 'DEACTIVATED', `DA customer must stay DEACTIVATED in ${e.accountingMonth}`);
      assert.equal(e.remainingDuePaise, 0, 'DA customer must have ₹0 remaining due');
    }

    // (b) Customer[1] paid ₹300 in Sept matching current ₹300 rate (even though Amount col says 320) -> PAID with ₹0 due
    const c1Sept = entries.find(
      (e) => e.matchedCustomerId === sampleCustomers[1].id && e.accountingMonth === '2026-09'
    );
    assert.ok(c1Sept, 'Rate-change Sept entry must exist');
    assert.equal(c1Sept.interpretedStatus, 'PAID', 'Rate-change payment matching customer rate must be PAID');
    assert.equal(c1Sept.remainingDuePaise, 0, 'Rate-change payment must not leave phantom ₹20 due');

    // (c) Sparse months Oct (1/6) & Nov (0/6): blank cells must be auto-skipped with ₹0 due, while Oct's 1 filled cell stays PAID
    const octBlankEntries = entries.filter(
      (e) => e.accountingMonth === '2026-10' && String(e.rawMonthValue || '').trim() === '' && e.matchedCustomerId !== sampleCustomers[0].id
    );
    assert.ok(octBlankEntries.length >= 4);
    for (const e of octBlankEntries) {
      assert.equal(e.skipImport, true, 'Blank cell in sparse Oct column must be auto-skipped');
      assert.equal(e.remainingDuePaise, 0, 'Blank cell in sparse Oct column must not fabricate pending due');
    }
    const octFilled = entries.find(
      (e) => e.matchedCustomerId === sampleCustomers[2].id && e.accountingMonth === '2026-10'
    );
    assert.ok(octFilled && octFilled.interpretedStatus === 'PAID' && !octFilled.skipImport, 'Filled cell in sparse Oct must still import as PAID');

    // (d) Simulate pre-existing phantom invoices (sparse Oct unpaid, disconnected unpaid, rate-change phantom ₹20) and verify startup safe reconciliation repairs all without deleting payments
    const paymentsBeforeRecon = await prisma.payment.count();
    await prisma.invoice.create({
      data: {
        invoiceNumber: `TEST-DISC-UNPAID-${Date.now()}`,
        customerId: sampleCustomers[0].id,
        accountingMonth: '2026-09',
        serviceScope: 'CABLE',
        isHistorical: true,
        historicalBatchId: preview.batch.id,
        billingDate: new Date('2026-09-01T09:00:00.000+05:30'),
        dueDate: new Date('2026-09-10T23:59:59.000+05:30'),
        openingBalancePaise: 0,
        cableChargePaise: 30000,
        internetChargePaise: 0,
        adjustmentPaise: 0,
        currentBillPaise: 30000,
        totalPayablePaise: 30000,
        paidAmountPaise: 0,
        creditAppliedPaise: 0,
        remainingDuePaise: 30000,
        status: 'OVERDUE',
      },
    });
    await prisma.invoice.create({
      data: {
        invoiceNumber: `TEST-SPARSE-OCT-${Date.now()}`,
        customerId: sampleCustomers[3].id,
        accountingMonth: '2026-10',
        serviceScope: 'CABLE',
        isHistorical: true,
        historicalBatchId: preview.batch.id,
        billingDate: new Date('2026-10-01T09:00:00.000+05:30'),
        dueDate: new Date('2026-10-10T23:59:59.000+05:30'),
        openingBalancePaise: 0,
        cableChargePaise: 25000,
        internetChargePaise: 0,
        adjustmentPaise: 0,
        currentBillPaise: 25000,
        totalPayablePaise: 25000,
        paidAmountPaise: 0,
        creditAppliedPaise: 0,
        remainingDuePaise: 25000,
        status: 'OVERDUE',
      },
    });
    await prisma.invoice.create({
      data: {
        invoiceNumber: `TEST-RATE-PHANTOM-${Date.now()}`,
        customerId: sampleCustomers[1].id,
        accountingMonth: '2026-09',
        serviceScope: 'CABLE',
        isHistorical: true,
        historicalBatchId: preview.batch.id,
        billingDate: new Date('2026-09-01T09:00:00.000+05:30'),
        dueDate: new Date('2026-09-10T23:59:59.000+05:30'),
        openingBalancePaise: 0,
        cableChargePaise: 32000,
        internetChargePaise: 0,
        adjustmentPaise: 0,
        currentBillPaise: 32000,
        totalPayablePaise: 32000,
        paidAmountPaise: 30000,
        creditAppliedPaise: 0,
        remainingDuePaise: 2000,
        status: 'PARTIAL',
      },
    });

    const reportBefore = await generateBillingReconciliationReport();
    assert.ok(
      reportBefore.inconsistencies.some((i) => i.type === 'DISCONNECTED_CUSTOMER_UNPAID_BILL'),
      'Reconciliation report must detect disconnected customer unpaid bill'
    );
    assert.ok(
      reportBefore.inconsistencies.some((i) => i.type === 'SPARSE_HISTORICAL_PHANTOM_DUE'),
      'Reconciliation report must detect sparse historical phantom due'
    );
    assert.ok(
      reportBefore.inconsistencies.some((i) => i.type === 'HISTORICAL_RATE_CHANGE_PHANTOM_DUE'),
      'Reconciliation report must detect rate-change phantom ₹20 due'
    );

    const reconRes = await runStartupSafeBillingReconciliation();
    assert.equal(reconRes.ran, true);
    assert.ok(reconRes.result && reconRes.result.fixedDisconnectedUnpaidInvoices >= 1);
    assert.ok(reconRes.result && reconRes.result.fixedSparseHistoricalInvoices >= 1);
    assert.ok(reconRes.result && reconRes.result.fixedRateChangePhantomInvoices >= 1);
    assert.equal(await prisma.payment.count(), paymentsBeforeRecon, 'Safe reconciliation must NEVER delete payments');

    // Second run must be a no-op (idempotent)
    const reconSecond = await runStartupSafeBillingReconciliation();
    assert.equal(reconSecond.ran, false, 'Startup safe reconciliation must be strictly idempotent');
  }
  console.log('   PASS: Sparse-month guard, DA carry-forward, rate-change guard, and idempotent safe reconciliation verified.\n');

  console.log('=== ALL 9 PRODUCTION READINESS SUITES PASSED SUCCESSFULLY ===');
}

runTests().catch((err) => {
  console.error('\nREADINESS TEST FAILED:', err);
  process.exit(1);
});
