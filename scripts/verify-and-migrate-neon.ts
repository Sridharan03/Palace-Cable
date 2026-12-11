import '../src/server/env.ts';
import {
  assertPostgresEnvConfigured,
  getDatabaseProviderLabel,
  getPrisma,
  testDatabaseConnection,
} from '../src/server/db.ts';
import {
  inspectDatabaseIntegrity,
  safeMigrateMissingRecords,
} from '../src/server/services/dataIntegrityService.ts';

async function main() {
  const applyMode = process.argv.includes('--apply');

  // Never allow this verification/migration script to run against mock RAM
  process.env.REQUIRE_DB_ON_STARTUP = 'true';
  assertPostgresEnvConfigured();

  console.log(`[CableNet Neon Verify] Connecting to ${getDatabaseProviderLabel()}...`);
  await testDatabaseConnection(5, 1500);
  console.log('[CableNet Neon Verify] PostgreSQL connection verified.');

  const report = await inspectDatabaseIntegrity();
  console.log('\n=== Neon PostgreSQL Record Verification ===');
  console.log(`Provider:                   ${report.provider} (Persistent: ${report.persistent})`);
  console.log(`Users (Owner / Worker):     ${report.counts.users} (${report.counts.owners} active owner, ${report.counts.workers} active worker)`);
  console.log(`Service Plans:              ${report.counts.servicePlans}`);
  console.log(`Customers Total (Active):   ${report.counts.customers} (${report.counts.activeCustomers} active)`);
  console.log(`  - Cable TV:               ${report.counts.cableCustomers}`);
  console.log(`  - Internet Broadband:     ${report.counts.internetCustomers}`);
  console.log(`  - Dual Service:           ${report.counts.dualCustomers}`);
  console.log(`Invoices (Unpaid):          ${report.counts.invoices} (${report.counts.unpaidInvoices} unpaid)`);
  console.log(`Payments (Confirmed):       ${report.counts.payments} (${report.counts.confirmedPayments} confirmed)`);
  console.log(`  - Total Collected:        ₹${(report.financials.totalConfirmedCollectedPaise / 100).toFixed(2)}`);
  console.log(`  - Total Outstanding:      ₹${(report.financials.totalOutstandingPaise / 100).toFixed(2)}`);
  console.log(`Payment Reversals:          ${report.counts.paymentReversals}`);
  console.log(`Worker Collection Sessions: ${report.counts.collectionSessions}`);
  console.log(`Monthly Closings:           ${report.counts.monthlyClosings}`);
  console.log(`Historical Import Batches:  ${report.counts.historicalImportBatches}`);
  console.log(`Audit Logs:                 ${report.counts.auditLogs}`);
  console.log(`Backup Records (Payloads):  ${report.counts.backupRecords} (${report.counts.storedBackupPayloads} stored in DB)`);

  console.log('\n=== Dataset & Integrity Checks ===');
  console.log(
    `Cable Dataset Coverage:     ${report.datasetVerification.expectedCableDatasetCount - report.datasetVerification.missingCableRecordsCount}/${report.datasetVerification.expectedCableDatasetCount} (missing: ${report.datasetVerification.missingCableRecordsCount})`
  );
  console.log(
    `Internet Dataset Coverage:  ${report.datasetVerification.expectedInternetDatasetCount - report.datasetVerification.missingInternetRecordsCount}/${report.datasetVerification.expectedInternetDatasetCount} (missing: ${report.datasetVerification.missingInternetRecordsCount})`
  );
  console.log(`Active Missing Curr Inv:    ${report.integrityChecks.activeCustomersMissingCurrentMonthInvoice}`);
  console.log(`Negative Due Invoices:      ${report.integrityChecks.negativeRemainingDueInvoices}`);
  console.log(`Invalid Payment Amounts:    ${report.integrityChecks.invalidPaymentAmounts}`);

  if (applyMode) {
    console.log('\n[CableNet Neon Verify] Running strictly additive migration for any missing records...');
    const res = await safeMigrateMissingRecords(null, 'CLI');
    console.log(
      `Migration complete: inserted ${res.insertedCableCount} Cable customer(s), ${res.insertedInternetCount} Internet customer(s), and ${res.generatedInvoicesCount} missing current-month invoice(s). Zero existing records were modified or deleted.`
    );
  } else if (!report.integrityChecks.allChecksPassed) {
    console.log('\nTip: Run "npm run db:migrate-missing" to safely add missing dataset customers/invoices without touching existing records.');
  } else {
    console.log('\nAll Neon PostgreSQL verification checks passed!');
  }

  await getPrisma().$disconnect();
}

main().catch((err) => {
  console.error('[CableNet Neon Verify] Error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
