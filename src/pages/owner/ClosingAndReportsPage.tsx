import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarCheck2,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Lock,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  UserMinus,
  UserPlus,
} from 'lucide-react';
import { apiFetch, downloadFile } from '../../lib/api.ts';
import { formatDateTimeIST, formatINR, getISTParts, shiftYearMonth } from '../../shared/date.ts';
import { StatusText } from '../../components/ui/StatusText.tsx';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog.tsx';

interface ClosingSummary {
  id: number;
  accountingMonth: string;
  monthLabel: string;
  snapshotRef: string;
  status: string;
  totalCustomers: number;
  activeCustomers: number;
  cableConnections: number;
  internetConnections: number;
  totalOpeningPaise: number;
  totalMonthlyBillingPaise: number;
  totalCollectionsPaise: number;
  totalCashPaise: number;
  totalUpiPaise: number;
  totalCreditPaise: number;
  totalClosingOutstandingPaise: number;
  transactionCount: number;
  exceptionCount: number;
  approvedAt: string | null;
  finalizedAt: string | null;
  approvedBy: { fullName: string } | null;
}

interface ClosingDetailResponse {
  accountingMonth: string;
  monthLabel: string;
  closing: (ClosingSummary & {
    customerSnapshots: Array<{
      id: number;
      customerCode: string;
      customerName: string;
      openingBalancePaise: number;
      currentMonthlyBillPaise: number;
      totalPayablePaise: number;
      totalPaidPaise: number;
      closingOutstandingPaise: number;
    }>;
  }) | null;
  exceptions: Array<{ type: string; severity: string; title: string; detail: string }>;
  workerTotals: Array<{
    workerId: number;
    workerName: string;
    cashPaise: number;
    upiPaise: number;
    totalPaise: number;
    count: number;
  }>;
  liveTransactionsCount: number;
}

interface BillingPeriodInfo {
  id: number;
  billingPeriod: string;
  monthLabel: string;
  status: string;
  startedAt: string;
  closedAt: string | null;
  reportGeneratedAt: string | null;
  remindersTriggeredAt: string | null;
  totalInvoicesCreated: number;
  autoClosed: boolean;
  autoStarted: boolean;
  notes: string | null;
}

interface CronStatusResponse {
  currentMonth: string;
  currentMonthLabel: string;
  previousMonth: string;
  previousMonthLabel: string;
  currentPeriod: BillingPeriodInfo | null;
  previousPeriod: BillingPeriodInfo | null;
  previousClosing: ClosingSummary | null;
  currentClosing: ClosingSummary | null;
  periods: BillingPeriodInfo[];
  todayIST: string;
}

interface MonthlyReportData {
  accountingMonth: string;
  monthLabel: string;
  generatedAtIST: string;
  closingStatus: {
    periodStatus: string;
    closingStatus: string;
    snapshotRef: string | null;
    isLocked: boolean;
    approvedBy: string | null;
    approvedAtIST: string | null;
    finalizedAtIST: string | null;
    exceptionCount: number;
  };
  summary: {
    totalCustomers: number;
    activeCustomers: number;
    cableConnections: number;
    internetConnections: number;
    totalOpeningPaise: number;
    totalBillingPaise: number;
    totalAdjustmentsPaise: number;
    totalPayablePaise: number;
    totalCollectedPaise: number;
    cashCollectedPaise: number;
    upiCollectedPaise: number;
    creditAppliedPaise: number;
    outstandingPaise: number;
    transactionCount: number;
    paidCustomersCount: number;
    partialCustomersCount: number;
    unpaidCustomersCount: number;
    newConnectionsCount: number;
    disconnectionsCount: number;
    failedOrPendingCount: number;
  };
  customerLedger: Array<{
    customerId: number;
    customerCode: string;
    customerName: string;
    phone: string;
    area: string;
    customerStatus: string;
    openingBalancePaise: number;
    cableChargePaise: number;
    internetChargePaise: number;
    adjustmentsPaise: number;
    currentBillPaise: number;
    totalPayablePaise: number;
    totalPaidPaise: number;
    closingOutstandingPaise: number;
    paymentStatus: string;
  }>;
  paidCustomers: Array<{
    customerCode: string;
    customerName: string;
    area: string;
    totalPaidPaise: number;
  }>;
  unpaidCustomers: Array<{
    customerCode: string;
    customerName: string;
    phone: string;
    area: string;
    previousDuePaise: number;
    currentBillPaise: number;
    totalPaidPaise: number;
    closingOutstandingPaise: number;
    status: string;
  }>;
  dailySummary: Array<{
    date: string;
    label: string;
    transactionCount: number;
    cashPaise: number;
    upiPaise: number;
    totalPaise: number;
  }>;
  workerPerformance: Array<{
    workerId: number;
    workerName: string;
    transactionCount: number;
    cashPaise: number;
    upiPaise: number;
    totalPaise: number;
  }>;
  newConnections: Array<{
    customerCode: string;
    name: string;
    area: string;
    registrationDate: string;
    monthlyChargePaise: number;
  }>;
  disconnections: Array<{
    customerCode: string;
    name: string;
    area: string;
    status: string;
    closingOutstandingPaise: number;
  }>;
  failedAndPendingEntries: Array<{
    category: string;
    reference: string;
    customerName: string;
    amountPaise: number | null;
    status: string;
    detail: string;
    dateIST: string;
  }>;
}

interface ReconciliationReportData {
  generatedAt: string;
  currentMonthLabel: string;
  summary: {
    totalCustomers: number;
    activeCustomers: number;
    totalInvoices: number;
    unpaidInvoices: number;
    confirmedPaymentsCount: number;
    totalHistoricalPaymentsPaise: number;
    totalBilledPaise: number;
    totalAllocatedPaidPaise: number;
    totalCumulativeOutstandingPaise: number;
    pendingBuckets: { m1: number; m2: number; m3: number; m4Plus: number };
    inconsistencyCount: number;
    highSeverityCount: number;
  };
  inconsistencies: Array<{
    type: string;
    severity: string;
    customerCode: string;
    customerName: string;
    accountingMonth?: string;
    detail: string;
  }>;
  safeToProceed: boolean;
}

interface HistoricalReportsData {
  totals: {
    cableCollectionsPaise: number;
    internetCollectionsPaise: number;
    totalHistoricalCollectedPaise: number;
    historicalUnpaidPaise: number;
    totalCumulativeOutstandingPaise: number;
    deactivatedCount: number;
    manualReviewCount: number;
  };
  cableCollections: Array<{
    paymentId: number;
    receiptNumber: string;
    accountingMonth: string;
    monthLabel: string;
    customerCode: string;
    customerName: string;
    mobile: string;
    area: string;
    amountPaise: number;
    method: string;
    collectorTag: string | null;
    collectorName: string;
  }>;
  internetCollections: Array<{
    paymentId: number;
    receiptNumber: string;
    accountingMonth: string;
    monthLabel: string;
    customerCode: string;
    customerName: string;
    mobile: string;
    area: string;
    amountPaise: number;
    method: string;
    collectorTag: string | null;
    collectorName: string;
  }>;
  monthWiseSummary: Array<{
    accountingMonth: string;
    monthLabel: string;
    serviceType: string;
    paidCount: number;
    unpaidCount: number;
    deactivatedCount: number;
    totalBilledPaise: number;
    totalPaidPaise: number;
    totalUnpaidPaise: number;
  }>;
  customerOutstanding: Array<{
    customerId: number;
    customerCode: string;
    customerName: string;
    mobile: string;
    area: string;
    services: string;
    pendingMonthsCount: number;
    oldestUnpaidMonth: string;
    historicalOutstandingPaise: number;
    totalOutstandingPaise: number;
    pendingMonthsList: string[];
  }>;
  collectorSummary: Array<{
    collectorTag: string;
    collectorName: string;
    transactionsCount: number;
    cableAmountPaise: number;
    internetAmountPaise: number;
    totalAmountPaise: number;
  }>;
  deactivatedRecords: Array<{
    source: string;
    serviceType: string;
    accountingMonth: string;
    monthLabel: string;
    customerCode: string;
    customerName: string;
    mobile: string;
    area: string;
    collectorName: string;
    batchCode: string;
  }>;
  manualReviewRecords: Array<{
    entryId: number;
    batchId: number;
    batchCode: string;
    batchStatus: string;
    serviceType: string;
    accountingMonth: string;
    monthLabel: string;
    rawCustomerName: string;
    rawAmountCol: string | null;
    rawMonthValue: string | null;
    collectorName: string | null;
    matchStatus: string;
    matchedCustomerName: string | null;
    reviewReason: string;
  }>;
}

type ReportSectionTab = 'overview' | 'ledger' | 'paid_unpaid' | 'events' | 'historical';

export const ClosingAndReportsPage: React.FC<{
  initialTab: 'closing' | 'approvals' | 'reports';
}> = ({ initialTab }) => {
  const istNow = getISTParts();
  const defaultMonth = initialTab === 'reports' ? shiftYearMonth(istNow.yearMonth, -1) : istNow.yearMonth;

  const [closings, setClosings] = useState<ClosingSummary[]>([]);
  const [cycleStatus, setCycleStatus] = useState<CronStatusResponse | null>(null);
  const [selectedMonth, setSelectedMonth] = useState(defaultMonth);
  const [detail, setDetail] = useState<ClosingDetailResponse | null>(null);
  const [report, setReport] = useState<MonthlyReportData | null>(null);
  const [recon, setRecon] = useState<ReconciliationReportData | null>(null);
  const [reportTab, setReportTab] = useState<ReportSectionTab>('overview');
  const [ledgerFilter, setLedgerFilter] = useState<'ALL' | 'PAID' | 'PARTIAL' | 'UNPAID'>('ALL');
  const [ledgerServiceFilter, setLedgerServiceFilter] = useState<'ALL' | 'CABLE' | 'INTERNET'>('ALL');
  const [ledgerSearch, setLedgerSearch] = useState('');

  const [histReports, setHistReports] = useState<HistoricalReportsData | null>(null);
  const [histLoading, setHistLoading] = useState(false);
  const [histServiceFilter, setHistServiceFilter] = useState<'ALL' | 'CABLE' | 'INTERNET'>('ALL');
  const [histMonthFilter, setHistMonthFilter] = useState<string>('ALL');
  const [histCollectorFilter, setHistCollectorFilter] = useState<'ALL' | 'B' | 'N' | 'UNASSIGNED'>('ALL');

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [confirmApprove, setConfirmApprove] = useState(false);
  const [confirmFinalize, setConfirmFinalize] = useState(false);
  const [confirmReopen, setConfirmReopen] = useState(false);
  const [reopenReason, setReopenReason] = useState('');

  const loadListAndCycle = async () => {
    const [closingsRes, cycleRes] = await Promise.all([
      apiFetch<{ closings: ClosingSummary[] }>('/api/closings'),
      apiFetch<CronStatusResponse>('/api/cron/status').catch(() => null),
    ]);
    setClosings(closingsRes?.closings || []);
    if (cycleRes) setCycleStatus(cycleRes);
    return closingsRes?.closings || [];
  };

  const loadDetailAndReport = async (month: string) => {
    setLoading(true);
    setError('');
    try {
      const [detailRes, reportRes, reconRes] = await Promise.all([
        apiFetch<ClosingDetailResponse>(`/api/closings/${month}`),
        apiFetch<{ report: MonthlyReportData }>(`/api/reports/monthly?month=${month}&format=json`),
        apiFetch<{ report: ReconciliationReportData }>('/api/ledger/reconciliation').catch(() => null),
      ]);
      setDetail(detailRes);
      setReport(reportRes?.report || null);
      if (reconRes?.report) setRecon(reconRes.report);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load closing & report details');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadListAndCycle().then((list) => {
      if (initialTab === 'reports') {
        const finalized = list.find((c) => c.status === 'FINALIZED');
        if (finalized) setSelectedMonth(finalized.accountingMonth);
      }
    });
  }, [initialTab]);

  useEffect(() => {
    loadDetailAndReport(selectedMonth);
  }, [selectedMonth]);

  const loadHistoricalReports = async () => {
    setHistLoading(true);
    try {
      const qs = new URLSearchParams({
        serviceType: histServiceFilter,
        collector: histCollectorFilter,
      });
      if (histMonthFilter !== 'ALL') qs.set('month', histMonthFilter);
      const res = await apiFetch<{ reports: HistoricalReportsData }>(`/api/historical-import/reports?${qs.toString()}`);
      setHistReports(res.reports);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load historical reports');
    } finally {
      setHistLoading(false);
    }
  };

  useEffect(() => {
    loadHistoricalReports();
  }, [histServiceFilter, histMonthFilter, histCollectorFilter]);

  const runAction = async (endpoint: string, body?: unknown, msg?: string) => {
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      await apiFetch(endpoint, {
        method: 'POST',
        body: body ? JSON.stringify(body) : JSON.stringify({}),
      });
      if (msg) setSuccess(msg);
      await Promise.all([loadListAndCycle(), loadDetailAndReport(selectedMonth)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Operation failed');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadExcel = async (month: string, monthLabel: string, isFinalized: boolean) => {
    setBusy(true);
    setError('');
    try {
      const safeName = `CableNet_Monthly_Report_${monthLabel.replace(/\s+/g, '_')}.xlsx`;
      const url = isFinalized
        ? `/api/closings/${month}/export`
        : `/api/reports/monthly?month=${month}&format=xlsx`;
      await downloadFile(url, safeName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Excel export failed');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadPdf = async (month: string, monthLabel: string) => {
    setBusy(true);
    setError('');
    try {
      const safeName = `CableNet_Monthly_Report_${monthLabel.replace(/\s+/g, '_')}.pdf`;
      await downloadFile(`/api/reports/monthly?month=${month}&format=pdf`, safeName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF export failed');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadHistoricalExcel = async () => {
    setBusy(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        serviceType: histServiceFilter,
        collector: histCollectorFilter,
      });
      if (histMonthFilter !== 'ALL') qs.set('month', histMonthFilter);
      await downloadFile(`/api/historical-import/reports/export?${qs.toString()}`, 'CableNet_Historical_Reports_Jun_Nov_2026.xlsx');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Historical Excel export failed');
    } finally {
      setBusy(false);
    }
  };

  const filteredLedger = useMemo(() => {
    const rows = report?.customerLedger || [];
    const q = ledgerSearch.trim().toLowerCase();
    return rows.filter((r) => {
      if (ledgerServiceFilter === 'CABLE' && r.cableChargePaise <= 0) return false;
      if (ledgerServiceFilter === 'INTERNET' && r.internetChargePaise <= 0) return false;
      if (ledgerFilter !== 'ALL' && r.paymentStatus !== ledgerFilter) return false;
      if (!q) return true;
      return (
        r.customerName.toLowerCase().includes(q) ||
        r.customerCode.toLowerCase().includes(q) ||
        r.area.toLowerCase().includes(q) ||
        r.phone.toLowerCase().includes(q)
      );
    });
  }, [report, ledgerFilter, ledgerServiceFilter, ledgerSearch]);

  const closing = detail?.closing;
  const activeMonthLabel = report?.monthLabel || detail?.monthLabel || selectedMonth;

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {initialTab === 'reports'
              ? 'Monthly Business Reports (PDF & Excel)'
              : initialTab === 'approvals'
              ? 'Owner Approval Center'
              : 'Monthly Cycle, Closing & Reports'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Month-end cutoff → Previous-month report → Owner approval lock → New month separate bills (unpaid dues never reset) → PDF &amp; Excel export
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="month"
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
          />
          <button
            type="button"
            disabled={busy || loading}
            onClick={() => handleDownloadPdf(selectedMonth, activeMonthLabel)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer disabled:opacity-50"
          >
            <FileText className="w-3.5 h-3.5" />
            Download PDF Report
          </button>
          <button
            type="button"
            disabled={busy || loading}
            onClick={() => handleDownloadExcel(selectedMonth, activeMonthLabel, closing?.status === 'FINALIZED')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer disabled:opacity-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            {closing?.status === 'FINALIZED' ? 'Download Official Excel' : 'Download Excel (.xlsx)'}
          </button>
        </div>
      </div>

      {error && <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">{error}</div>}
      {success && <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800">{success}</div>}

      {/* Automated Monthly Cycle & Carry-Forward Control Panel */}
      {cycleStatus && (
        <div className="bg-slate-900 text-white rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-blue-600/20 border border-blue-500/30 flex items-center justify-center">
                <CalendarCheck2 className="w-5 h-5 text-blue-300" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-white">Automated Monthly Billing &amp; Closing Cycle</h2>
                <p className="text-xs text-slate-300">
                  Customers, phone numbers, plans &amp; historical payments are always preserved; unpaid balances carry forward automatically.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  runAction(
                    '/api/cron/catch-up',
                    {},
                    'Monthly cycle catch-up completed: previous period checked and current billing period initialized.'
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Run Cycle Catch-Up
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  runAction(
                    '/api/cron/monthly-close',
                    { billingPeriod: selectedMonth, reason: `Manual closing cutoff triggered by Owner for ${activeMonthLabel}` },
                    `${activeMonthLabel} closed for new entries and report prepared for Owner approval.`
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-amber-600 hover:bg-amber-500 text-white rounded-lg cursor-pointer disabled:opacity-50"
              >
                <Lock className="w-3.5 h-3.5" />
                Close {selectedMonth} Cutoff
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  runAction(
                    '/api/cron/monthly-start',
                    { billingPeriod: cycleStatus.currentMonth },
                    `${cycleStatus.currentMonthLabel} monthly bills generated; all prior unpaid bills preserved.`
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg cursor-pointer disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                Start {cycleStatus.currentMonthLabel}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            <div className="bg-slate-800/80 border border-slate-700/80 rounded-lg px-4 py-3 flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] uppercase tracking-wider text-slate-400">Previous Period</p>
                <p className="text-sm font-semibold text-white mt-0.5">{cycleStatus.previousMonthLabel}</p>
                <p className="text-xs text-slate-300 mt-0.5">
                  Closing: {cycleStatus.previousClosing?.status || 'NOT PREPARED'}
                  {cycleStatus.previousClosing?.snapshotRef ? ` · ${cycleStatus.previousClosing.snapshotRef}` : ''}
                </p>
              </div>
              <div className="text-right">
                <span
                  className={`inline-block px-2.5 py-1 rounded text-[11px] font-bold ${
                    cycleStatus.previousPeriod?.status === 'CLOSED'
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-amber-500/20 text-amber-300'
                  }`}
                >
                  {cycleStatus.previousPeriod?.status || 'OPEN'}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedMonth(cycleStatus.previousMonth)}
                  className="block ml-auto mt-1.5 text-[11px] text-blue-300 hover:underline cursor-pointer"
                >
                  Inspect {cycleStatus.previousMonth} →
                </button>
              </div>
            </div>

            <div className="bg-slate-800/80 border border-slate-700/80 rounded-lg px-4 py-3 flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] uppercase tracking-wider text-slate-400">Active Billing Period</p>
                <p className="text-sm font-semibold text-white mt-0.5">{cycleStatus.currentMonthLabel}</p>
                <p className="text-xs text-slate-300 mt-0.5">
                  Invoices: {cycleStatus.currentPeriod?.totalInvoicesCreated ?? 0} · Reminders:{' '}
                  {cycleStatus.currentPeriod?.remindersTriggeredAt ? 'Sent' : 'Scheduled'}
                </p>
              </div>
              <div className="text-right">
                <span
                  className={`inline-block px-2.5 py-1 rounded text-[11px] font-bold ${
                    cycleStatus.currentPeriod?.status === 'CLOSED'
                      ? 'bg-red-500/20 text-red-300'
                      : 'bg-blue-500/20 text-blue-300'
                  }`}
                >
                  {cycleStatus.currentPeriod?.status || 'OPEN'}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedMonth(cycleStatus.currentMonth)}
                  className="block ml-auto mt-1.5 text-[11px] text-blue-300 hover:underline cursor-pointer"
                >
                  Inspect {cycleStatus.currentMonth} →
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Workflow Stepper & Owner Approval Action Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-base font-bold text-slate-900">{activeMonthLabel}</h2>
            <StatusText status={closing?.status || 'DRAFT'} />
            {report?.closingStatus.periodStatus === 'CLOSED' && (
              <span className="px-2 py-0.5 text-[11px] font-semibold bg-slate-100 text-slate-700 rounded border border-slate-200">
                Cutoff Closed
              </span>
            )}
            {closing?.snapshotRef && (
              <span className="text-xs font-mono text-slate-500">· Snapshot {closing.snapshotRef}</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(!closing || closing.status === 'DRAFT' || closing.status === 'READY_FOR_APPROVAL' || closing.status === 'REOPENED') && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  runAction(
                    `/api/closings/${selectedMonth}/prepare`,
                    {},
                    'Monthly bills generated, payments reconciled, and exceptions updated.'
                  )
                }
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {closing ? 'Re-Run Reconciliation' : '1. Prepare & Reconcile Month'}
              </button>
            )}

            {closing && (closing.status === 'READY_FOR_APPROVAL' || closing.status === 'REOPENED') && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmApprove(true)}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                2. Approve Month
              </button>
            )}

            {closing && closing.status === 'APPROVED' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmFinalize(true)}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                3. Finalize Immutable Snapshot
              </button>
            )}

            {closing && closing.status === 'FINALIZED' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmReopen(true)}
                className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-300 rounded-lg hover:bg-amber-100 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Controlled Reopen
              </button>
            )}
          </div>
        </div>

        {/* Monthly Business Report Top Summary Cards + Cash/UPI Split */}
        {report && (
          <div className="space-y-4 pt-2 border-t border-slate-100">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5">
                <p className="text-[11px] font-medium text-slate-500">Total Monthly Billing</p>
                <p className="text-lg font-bold font-mono text-slate-900 tabular-nums mt-1">
                  {formatINR(report.summary.totalBillingPaise)}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Prev Outstanding: {formatINR(report.summary.totalOpeningPaise)}
                </p>
              </div>
              <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg p-3.5">
                <p className="text-[11px] font-medium text-emerald-700">Total Collected</p>
                <p className="text-lg font-bold font-mono text-emerald-800 tabular-nums mt-1">
                  {formatINR(report.summary.totalCollectedPaise)}
                </p>
                <p className="text-[11px] text-emerald-700 mt-0.5">
                  {report.summary.transactionCount} receipts recorded
                </p>
              </div>
              <div className="bg-red-50/70 border border-red-200 rounded-lg p-3.5">
                <p className="text-[11px] font-medium text-red-700">Closing Outstanding (Carried Forward)</p>
                <p className="text-lg font-bold font-mono text-red-800 tabular-nums mt-1">
                  {formatINR(report.summary.outstandingPaise)}
                </p>
                <p className="text-[11px] text-red-700 mt-0.5">
                  {report.summary.unpaidCustomersCount + report.summary.partialCustomersCount} accounts due
                </p>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5">
                <p className="text-[11px] font-medium text-slate-500">Customers &amp; Payment Status</p>
                <p className="text-lg font-bold font-mono text-slate-900 tabular-nums mt-1">
                  {report.summary.totalCustomers}{' '}
                  <span className="text-xs font-sans font-normal text-slate-500">
                    ({report.summary.activeCustomers} active)
                  </span>
                </p>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  Paid {report.summary.paidCustomersCount} · Partial {report.summary.partialCustomersCount} · Unpaid{' '}
                  {report.summary.unpaidCustomersCount}
                </p>
              </div>
            </div>

            {/* Collection Breakdown Table (Cash vs UPI) */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-800">
                  Collection Breakdown ({activeMonthLabel})
                </div>
                <table className="w-full text-xs">
                  <tbody className="divide-y divide-slate-100">
                    <tr>
                      <td className="px-4 py-2 text-slate-600">Cash Collections</td>
                      <td className="px-4 py-2 text-right font-mono font-semibold text-slate-900 tabular-nums">
                        {formatINR(report.summary.cashCollectedPaise)}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2 text-slate-600">UPI Collections</td>
                      <td className="px-4 py-2 text-right font-mono font-semibold text-slate-900 tabular-nums">
                        {formatINR(report.summary.upiCollectedPaise)}
                      </td>
                    </tr>
                    {report.summary.creditAppliedPaise > 0 && (
                      <tr>
                        <td className="px-4 py-2 text-slate-600">Advance Credit Applied</td>
                        <td className="px-4 py-2 text-right font-mono font-semibold text-slate-900 tabular-nums">
                          {formatINR(report.summary.creditAppliedPaise)}
                        </td>
                      </tr>
                    )}
                    <tr className="bg-emerald-50/50">
                      <td className="px-4 py-2.5 font-bold text-slate-900">Total Collected</td>
                      <td className="px-4 py-2.5 text-right font-mono font-bold text-emerald-700 tabular-nums">
                        {formatINR(report.summary.totalCollectedPaise)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="lg:col-span-2 border border-slate-200 rounded-lg p-4 flex flex-col justify-between">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <p className="text-slate-500">Cable Connections</p>
                    <p className="font-mono font-bold text-slate-900 text-sm mt-0.5">{report.summary.cableConnections}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">Internet Connections</p>
                    <p className="font-mono font-bold text-slate-900 text-sm mt-0.5">{report.summary.internetConnections}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">New Connections</p>
                    <p className="font-mono font-bold text-blue-700 text-sm mt-0.5">{report.summary.newConnectionsCount}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">Failed / Pending Alerts</p>
                    <p className={`font-mono font-bold text-sm mt-0.5 ${report.summary.failedOrPendingCount > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                      {report.summary.failedOrPendingCount}
                    </p>
                  </div>
                </div>
                <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                  <span>
                    {report.closingStatus.isLocked
                      ? `Locked & Approved by ${report.closingStatus.approvedBy || 'Owner'} (${report.closingStatus.finalizedAtIST || report.closingStatus.approvedAtIST || ''})`
                      : 'Draft / Open preview — Approve & Finalize to lock report permanently against accidental edits.'}
                  </span>
                  <span className="font-mono">Generated {report.generatedAtIST} IST</span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {recon && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Cumulative Billing &amp; Data Reconciliation Audit
              </h3>
              <p className="text-xs text-slate-500">
                {recon.summary.totalCustomers} customers · {recon.summary.totalInvoices} monthly bills · {recon.summary.unpaidInvoices} unpaid bills · Cumulative due{' '}
                <strong className="font-mono text-red-700">{formatINR(recon.summary.totalCumulativeOutstandingPaise)}</strong>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="font-mono text-slate-600">
                1mo: {recon.summary.pendingBuckets.m1} · 2mo: {recon.summary.pendingBuckets.m2} · 3mo: {recon.summary.pendingBuckets.m3} · 4+mo: {recon.summary.pendingBuckets.m4Plus}
              </span>
              <span className={`font-semibold ${recon.safeToProceed ? 'text-emerald-700' : 'text-amber-700'}`}>
                {recon.summary.inconsistencyCount === 0
                  ? 'Zero inconsistencies'
                  : `${recon.summary.inconsistencyCount} notice(s) (${recon.summary.highSeverityCount} high)`}
              </span>
            </div>
          </div>
          {recon.inconsistencies.length > 0 && (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-40 overflow-y-auto text-xs">
              {recon.inconsistencies.slice(0, 12).map((inc, idx) => (
                <div key={idx} className="px-3.5 py-2 flex items-center justify-between gap-3">
                  <div>
                    <span className="font-mono font-semibold text-slate-800">{inc.customerCode}</span> ·{' '}
                    <span className="text-slate-700">{inc.detail}</span>
                  </div>
                  <span className={`font-mono font-semibold ${inc.severity === 'HIGH' ? 'text-red-700' : 'text-amber-700'}`}>
                    {inc.severity}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Report Section Switcher */}
      {!loading && report && (
        <div className="space-y-4">
          <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
            {[
              { id: 'overview' as const, label: 'Workers, Daily Summary & Audit' },
              { id: 'ledger' as const, label: `Customer-Wise Ledger (${report.customerLedger.length})` },
              { id: 'paid_unpaid' as const, label: `Paid (${report.paidCustomers.length}) & Unpaid (${report.unpaidCustomers.length})` },
              { id: 'events' as const, label: `Connections & Pending (${report.failedAndPendingEntries.length})` },
              { id: 'historical' as const, label: 'Historical Reports (Jun–Nov 2026)' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setReportTab(t.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  reportTab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Tab 1: Workers, Daily Summary, Audit Exceptions */}
          {reportTab === 'overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200">
                    <h3 className="text-sm font-semibold text-slate-900">Worker-Wise Collection Performance ({activeMonthLabel})</h3>
                  </div>
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-4 py-2 font-semibold">Worker</th>
                        <th className="px-4 py-2 font-semibold text-right">Txns</th>
                        <th className="px-4 py-2 font-semibold text-right">Cash</th>
                        <th className="px-4 py-2 font-semibold text-right">UPI</th>
                        <th className="px-4 py-2 font-semibold text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {report.workerPerformance.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                            No collections recorded in this month.
                          </td>
                        </tr>
                      ) : (
                        report.workerPerformance.map((wt) => (
                          <tr key={wt.workerId}>
                            <td className="px-4 py-2.5 font-medium text-slate-900">{wt.workerName}</td>
                            <td className="px-4 py-2.5 text-right font-mono">{wt.transactionCount}</td>
                            <td className="px-4 py-2.5 text-right font-mono">{formatINR(wt.cashPaise)}</td>
                            <td className="px-4 py-2.5 text-right font-mono">{formatINR(wt.upiPaise)}</td>
                            <td className="px-4 py-2.5 text-right font-mono font-bold text-emerald-700">{formatINR(wt.totalPaise)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200">
                    <h3 className="text-sm font-semibold text-slate-900">Audit Exceptions &amp; Verification Checks</h3>
                  </div>
                  <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                    {!detail || detail.exceptions.length === 0 ? (
                      <p className="px-5 py-6 text-xs text-slate-500">
                        {closing ? 'No exceptions detected. All accounts reconciled cleanly.' : 'Run "Prepare & Reconcile Month" to scan for exceptions.'}
                      </p>
                    ) : (
                      detail.exceptions.map((ex, i) => (
                        <div key={i} className="px-5 py-3 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">{ex.title}</span>
                            <span
                              className={`font-semibold ${
                                ex.severity === 'CRITICAL'
                                  ? 'text-red-700'
                                  : ex.severity === 'WARNING'
                                  ? 'text-amber-700'
                                  : 'text-blue-700'
                              }`}
                            >
                              {ex.severity}
                            </span>
                          </div>
                          <p className="text-slate-600 mt-0.5">{ex.detail}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200">
                  <h3 className="text-sm font-semibold text-slate-900">Daily Collection Summary ({activeMonthLabel})</h3>
                </div>
                <div className="overflow-x-auto max-h-72 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                      <tr>
                        <th className="px-4 py-2 font-semibold">Date (IST)</th>
                        <th className="px-4 py-2 font-semibold text-right">Receipts</th>
                        <th className="px-4 py-2 font-semibold text-right">Cash</th>
                        <th className="px-4 py-2 font-semibold text-right">UPI</th>
                        <th className="px-4 py-2 font-semibold text-right">Daily Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {report.dailySummary.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                            No daily collection entries recorded in this month.
                          </td>
                        </tr>
                      ) : (
                        report.dailySummary.map((d) => (
                          <tr key={d.date}>
                            <td className="px-4 py-2 font-mono text-slate-900">{d.label}</td>
                            <td className="px-4 py-2 text-right font-mono">{d.transactionCount}</td>
                            <td className="px-4 py-2 text-right font-mono">{formatINR(d.cashPaise)}</td>
                            <td className="px-4 py-2 text-right font-mono">{formatINR(d.upiPaise)}</td>
                            <td className="px-4 py-2 text-right font-mono font-semibold text-emerald-700">{formatINR(d.totalPaise)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Tab 2: Customer-Wise Monthly Ledger & Carried Forward Balances */}
          {reportTab === 'ledger' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  Customer-Wise Bill, Payment &amp; Carried-Forward Balance ({activeMonthLabel})
                </h3>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg border border-slate-200">
                    {[
                      { id: 'ALL' as const, label: 'All' },
                      { id: 'CABLE' as const, label: 'Cable TV' },
                      { id: 'INTERNET' as const, label: 'Internet' },
                    ].map((sOpt) => (
                      <button
                        key={sOpt.id}
                        type="button"
                        onClick={() => setLedgerServiceFilter(sOpt.id)}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                          ledgerServiceFilter === sOpt.id
                            ? sOpt.id === 'INTERNET'
                              ? 'bg-blue-700 text-white'
                              : 'bg-slate-900 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {sOpt.label}
                      </button>
                    ))}
                  </div>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                    <input
                      type="text"
                      value={ledgerSearch}
                      onChange={(e) => setLedgerSearch(e.target.value)}
                      placeholder="Search code, name, area..."
                      className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg w-52"
                    />
                  </div>
                  <select
                    value={ledgerFilter}
                    onChange={(e) => setLedgerFilter(e.target.value as 'ALL' | 'PAID' | 'PARTIAL' | 'UNPAID')}
                    className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="ALL">All Statuses</option>
                    <option value="PAID">Paid</option>
                    <option value="PARTIAL">Partial</option>
                    <option value="UNPAID">Unpaid</option>
                  </select>
                </div>
              </div>
              <div className="overflow-x-auto max-h-[480px] overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Code</th>
                      <th className="px-4 py-2.5 font-semibold">Customer</th>
                      <th className="px-4 py-2.5 font-semibold">Area</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Prev Outstanding</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Cable</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Internet</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Current Bill</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Total Payable</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Paid</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Closing Due (Carry Fwd)</th>
                      <th className="px-4 py-2.5 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredLedger.map((r) => (
                      <tr key={r.customerId} className="hover:bg-slate-50">
                        <td className="px-4 py-2 font-mono text-slate-600">{r.customerCode}</td>
                        <td className="px-4 py-2 font-medium text-slate-900">
                          {r.customerName}
                          <span className="block text-[11px] text-slate-400 font-mono">{r.phone}</span>
                        </td>
                        <td className="px-4 py-2 text-slate-600">{r.area}</td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums">{formatINR(r.openingBalancePaise)}</td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-700">{r.cableChargePaise > 0 ? formatINR(r.cableChargePaise) : '—'}</td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums text-blue-700">{r.internetChargePaise > 0 ? formatINR(r.internetChargePaise) : '—'}</td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums">{formatINR(r.currentBillPaise)}</td>
                        <td className="px-4 py-2 text-right font-mono font-semibold tabular-nums">{formatINR(r.totalPayablePaise)}</td>
                        <td className="px-4 py-2 text-right font-mono text-emerald-700 tabular-nums">{formatINR(r.totalPaidPaise)}</td>
                        <td
                          className={`px-4 py-2 text-right font-mono font-bold tabular-nums ${
                            r.closingOutstandingPaise > 0 ? 'text-red-700' : 'text-slate-600'
                          }`}
                        >
                          {formatINR(r.closingOutstandingPaise)}
                        </td>
                        <td className="px-4 py-2">
                          <StatusText status={r.paymentStatus} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Tab 3: Paid vs Unpaid Customers */}
          {reportTab === 'paid_unpaid' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900">Unpaid / Outstanding Customers ({report.unpaidCustomers.length})</h3>
                  <span className="text-xs font-mono font-semibold text-red-700">{formatINR(report.summary.outstandingPaise)}</span>
                </div>
                <div className="overflow-x-auto max-h-96 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                      <tr>
                        <th className="px-4 py-2 font-semibold">Customer</th>
                        <th className="px-4 py-2 font-semibold text-right">Prev Due</th>
                        <th className="px-4 py-2 font-semibold text-right">Bill</th>
                        <th className="px-4 py-2 font-semibold text-right">Balance Due</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {report.unpaidCustomers.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                            All customers have cleared their dues!
                          </td>
                        </tr>
                      ) : (
                        report.unpaidCustomers.map((u) => (
                          <tr key={u.customerCode}>
                            <td className="px-4 py-2">
                              <span className="font-medium text-slate-900">{u.customerName}</span>
                              <span className="block text-[11px] text-slate-400 font-mono">
                                {u.customerCode} · {u.area}
                              </span>
                            </td>
                            <td className="px-4 py-2 text-right font-mono">{formatINR(u.previousDuePaise)}</td>
                            <td className="px-4 py-2 text-right font-mono">{formatINR(u.currentBillPaise)}</td>
                            <td className="px-4 py-2 text-right font-mono font-bold text-red-700">{formatINR(u.closingOutstandingPaise)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900">Paid Customers ({report.paidCustomers.length})</h3>
                  <span className="text-xs font-semibold text-emerald-700">Zero Balance</span>
                </div>
                <div className="overflow-x-auto max-h-96 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                      <tr>
                        <th className="px-4 py-2 font-semibold">Code</th>
                        <th className="px-4 py-2 font-semibold">Customer</th>
                        <th className="px-4 py-2 font-semibold">Area</th>
                        <th className="px-4 py-2 font-semibold text-right">Total Paid</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {report.paidCustomers.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                            No fully paid customers in this period yet.
                          </td>
                        </tr>
                      ) : (
                        report.paidCustomers.map((p) => (
                          <tr key={p.customerCode}>
                            <td className="px-4 py-2 font-mono text-slate-600">{p.customerCode}</td>
                            <td className="px-4 py-2 font-medium text-slate-900">{p.customerName}</td>
                            <td className="px-4 py-2 text-slate-600">{p.area}</td>
                            <td className="px-4 py-2 text-right font-mono font-semibold text-emerald-700">{formatINR(p.totalPaidPaise)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Tab 4: New Connections, Disconnections, Failed & Pending */}
          {reportTab === 'events' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
                    <UserPlus className="w-4 h-4 text-blue-700" />
                    <h3 className="text-sm font-semibold text-slate-900">New Connections ({report.newConnections.length})</h3>
                  </div>
                  <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto text-xs">
                    {report.newConnections.length === 0 ? (
                      <p className="px-5 py-6 text-slate-500">No new customer connections registered in {activeMonthLabel}.</p>
                    ) : (
                      report.newConnections.map((nc) => (
                        <div key={nc.customerCode} className="px-5 py-2.5 flex items-center justify-between gap-2">
                          <div>
                            <p className="font-semibold text-slate-900">{nc.name}</p>
                            <p className="text-slate-500 font-mono">{nc.customerCode} · {nc.area} · {nc.registrationDate}</p>
                          </div>
                          <span className="font-mono font-semibold text-slate-900">{formatINR(nc.monthlyChargePaise)}/mo</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
                    <UserMinus className="w-4 h-4 text-red-700" />
                    <h3 className="text-sm font-semibold text-slate-900">Disconnections &amp; Inactive ({report.disconnections.length})</h3>
                  </div>
                  <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto text-xs">
                    {report.disconnections.length === 0 ? (
                      <p className="px-5 py-6 text-slate-500">No disconnections or inactive changes recorded in {activeMonthLabel}.</p>
                    ) : (
                      report.disconnections.map((dc) => (
                        <div key={dc.customerCode} className="px-5 py-2.5 flex items-center justify-between gap-2">
                          <div>
                            <p className="font-semibold text-slate-900">{dc.name}</p>
                            <p className="text-slate-500 font-mono">{dc.customerCode} · {dc.area} · {dc.status}</p>
                          </div>
                          <span className="font-mono font-semibold text-red-700">Due {formatINR(dc.closingOutstandingPaise)}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    Failed &amp; Pending Entries ({report.failedAndPendingEntries.length})
                  </h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-4 py-2 font-semibold">Type</th>
                        <th className="px-4 py-2 font-semibold">Reference</th>
                        <th className="px-4 py-2 font-semibold">Customer / Worker</th>
                        <th className="px-4 py-2 font-semibold">Detail</th>
                        <th className="px-4 py-2 font-semibold">Status</th>
                        <th className="px-4 py-2 font-semibold text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {report.failedAndPendingEntries.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                            No failed payments, pending corrections, or unverified worker sessions.
                          </td>
                        </tr>
                      ) : (
                        report.failedAndPendingEntries.map((item, idx) => (
                          <tr key={idx}>
                            <td className="px-4 py-2 font-mono text-slate-600">{item.category}</td>
                            <td className="px-4 py-2 font-mono text-slate-900">{item.reference}</td>
                            <td className="px-4 py-2 font-medium text-slate-900">{item.customerName}</td>
                            <td className="px-4 py-2 text-slate-600">{item.detail}</td>
                            <td className="px-4 py-2"><StatusText status={item.status} /></td>
                            <td className="px-4 py-2 text-right font-mono">{item.amountPaise !== null ? formatINR(item.amountPaise) : '—'}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
          {/* Tab 5: Historical Billing & Collection Reports (Jun–Nov 2026) + Excel Export */}
          {reportTab === 'historical' && (
            <div className="space-y-6">
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Historical Billing &amp; Collection Reports (June–November 2026)
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Cable (Aug–Nov 2026) and Internet (Jun–Nov 2026) collections, outstanding balances, Balaji (B) vs Nitheesh (N) totals, DA records, and manual review queue.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={histServiceFilter}
                      onChange={(e) => setHistServiceFilter(e.target.value as 'ALL' | 'CABLE' | 'INTERNET')}
                      className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="ALL">All Services</option>
                      <option value="CABLE">Cable (Aug–Nov 2026)</option>
                      <option value="INTERNET">Internet (Jun–Nov 2026)</option>
                    </select>
                    <select
                      value={histMonthFilter}
                      onChange={(e) => setHistMonthFilter(e.target.value)}
                      className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="ALL">All Historical Months</option>
                      <option value="2026-06">June 2026 (Internet)</option>
                      <option value="2026-07">July 2026 (Internet)</option>
                      <option value="2026-08">August 2026</option>
                      <option value="2026-09">September 2026</option>
                      <option value="2026-10">October 2026</option>
                      <option value="2026-11">November 2026</option>
                    </select>
                    <select
                      value={histCollectorFilter}
                      onChange={(e) => setHistCollectorFilter(e.target.value as 'ALL' | 'B' | 'N' | 'UNASSIGNED')}
                      className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="ALL">All Collectors</option>
                      <option value="B">Balaji (B)</option>
                      <option value="N">Nitheesh (N)</option>
                      <option value="UNASSIGNED">Direct / Unassigned</option>
                    </select>
                    <button
                      type="button"
                      disabled={busy || histLoading}
                      onClick={handleDownloadHistoricalExcel}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer disabled:opacity-50"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      Export Historical Excel (.xlsx)
                    </button>
                  </div>
                </div>

                {histLoading || !histReports ? (
                  <p className="text-xs text-slate-500 py-4">Loading historical reports...</p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-1">
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                      <p className="text-[11px] text-slate-500">Cable Collected</p>
                      <p className="font-mono font-bold text-slate-900 text-sm tabular-nums mt-0.5">
                        {formatINR(histReports.totals.cableCollectionsPaise)}
                      </p>
                    </div>
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                      <p className="text-[11px] text-slate-500">Internet Collected</p>
                      <p className="font-mono font-bold text-slate-900 text-sm tabular-nums mt-0.5">
                        {formatINR(histReports.totals.internetCollectionsPaise)}
                      </p>
                    </div>
                    <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg p-3">
                      <p className="text-[11px] text-emerald-700">Total Historical Paid</p>
                      <p className="font-mono font-bold text-emerald-800 text-sm tabular-nums mt-0.5">
                        {formatINR(histReports.totals.totalHistoricalCollectedPaise)}
                      </p>
                    </div>
                    <div className="bg-red-50/70 border border-red-200 rounded-lg p-3">
                      <p className="text-[11px] text-red-700">Historical Unpaid</p>
                      <p className="font-mono font-bold text-red-800 text-sm tabular-nums mt-0.5">
                        {formatINR(histReports.totals.historicalUnpaidPaise)}
                      </p>
                    </div>
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                      <p className="text-[11px] text-slate-500">Deactivated (DA)</p>
                      <p className="font-mono font-bold text-slate-900 text-sm tabular-nums mt-0.5">
                        {histReports.totals.deactivatedCount}
                      </p>
                    </div>
                    <div className="bg-amber-50/70 border border-amber-200 rounded-lg p-3">
                      <p className="text-[11px] text-amber-800">Manual Review</p>
                      <p className="font-mono font-bold text-amber-900 text-sm tabular-nums mt-0.5">
                        {histReports.totals.manualReviewCount}
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {histReports && (
                <>
                  {/* 3 & 5: Month-wise Paid/Unpaid Summary + Collector-wise Collections */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                      <div className="px-5 py-3.5 border-b border-slate-200">
                        <h4 className="text-sm font-semibold text-slate-900">
                          Month-Wise Paid &amp; Unpaid Summary ({histReports.monthWiseSummary.length})
                        </h4>
                      </div>
                      <div className="overflow-x-auto max-h-80 overflow-y-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                            <tr>
                              <th className="px-4 py-2 font-semibold">Month</th>
                              <th className="px-4 py-2 font-semibold">Service</th>
                              <th className="px-4 py-2 font-semibold text-right">Paid</th>
                              <th className="px-4 py-2 font-semibold text-right">Unpaid</th>
                              <th className="px-4 py-2 font-semibold text-right">DA</th>
                              <th className="px-4 py-2 font-semibold text-right">Collected</th>
                              <th className="px-4 py-2 font-semibold text-right">Pending Due</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {histReports.monthWiseSummary.length === 0 ? (
                              <tr>
                                <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                                  No imported historical bills yet.
                                </td>
                              </tr>
                            ) : (
                              histReports.monthWiseSummary.map((m, idx) => (
                                <tr key={`${m.accountingMonth}-${m.serviceType}-${idx}`}>
                                  <td className="px-4 py-2 font-medium text-slate-900">{m.monthLabel}</td>
                                  <td className="px-4 py-2 font-mono text-slate-600">{m.serviceType}</td>
                                  <td className="px-4 py-2 text-right font-mono text-emerald-700">{m.paidCount}</td>
                                  <td className="px-4 py-2 text-right font-mono text-red-700">{m.unpaidCount}</td>
                                  <td className="px-4 py-2 text-right font-mono text-slate-500">{m.deactivatedCount}</td>
                                  <td className="px-4 py-2 text-right font-mono font-semibold text-emerald-700 tabular-nums">
                                    {formatINR(m.totalPaidPaise)}
                                  </td>
                                  <td className="px-4 py-2 text-right font-mono font-semibold text-red-700 tabular-nums">
                                    {formatINR(m.totalUnpaidPaise)}
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                      <div className="px-5 py-3.5 border-b border-slate-200">
                        <h4 className="text-sm font-semibold text-slate-900">
                          Collector-Wise Historical Collections (Balaji vs Nitheesh)
                        </h4>
                      </div>
                      <div className="overflow-x-auto max-h-80 overflow-y-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                            <tr>
                              <th className="px-4 py-2 font-semibold">Collector</th>
                              <th className="px-4 py-2 font-semibold">Tag</th>
                              <th className="px-4 py-2 font-semibold text-right">Receipts</th>
                              <th className="px-4 py-2 font-semibold text-right">Cable</th>
                              <th className="px-4 py-2 font-semibold text-right">Internet</th>
                              <th className="px-4 py-2 font-semibold text-right">Total</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {histReports.collectorSummary.length === 0 ? (
                              <tr>
                                <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                                  No historical collections attributed yet.
                                </td>
                              </tr>
                            ) : (
                              histReports.collectorSummary.map((cs) => (
                                <tr key={cs.collectorTag}>
                                  <td className="px-4 py-2 font-semibold text-slate-900">{cs.collectorName}</td>
                                  <td className="px-4 py-2 font-mono text-slate-600">{cs.collectorTag}</td>
                                  <td className="px-4 py-2 text-right font-mono">{cs.transactionsCount}</td>
                                  <td className="px-4 py-2 text-right font-mono tabular-nums">{formatINR(cs.cableAmountPaise)}</td>
                                  <td className="px-4 py-2 text-right font-mono tabular-nums">{formatINR(cs.internetAmountPaise)}</td>
                                  <td className="px-4 py-2 text-right font-mono font-bold text-emerald-700 tabular-nums">
                                    {formatINR(cs.totalAmountPaise)}
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>

                  {/* 1 & 2: Historical Cable Collections + Historical Internet Collections */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                      <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                        <h4 className="text-sm font-semibold text-slate-900">
                          Historical Cable Collections ({histReports.cableCollections.length})
                        </h4>
                        <span className="font-mono text-xs font-bold text-emerald-700">
                          {formatINR(histReports.totals.cableCollectionsPaise)}
                        </span>
                      </div>
                      <div className="overflow-x-auto max-h-80 overflow-y-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                            <tr>
                              <th className="px-4 py-2 font-semibold">Month</th>
                              <th className="px-4 py-2 font-semibold">Customer</th>
                              <th className="px-4 py-2 font-semibold">Collector</th>
                              <th className="px-4 py-2 font-semibold text-right">Amount</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {histReports.cableCollections.length === 0 ? (
                              <tr>
                                <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                                  No historical Cable payments recorded.
                                </td>
                              </tr>
                            ) : (
                              histReports.cableCollections.map((r) => (
                                <tr key={r.paymentId}>
                                  <td className="px-4 py-2 font-mono text-slate-600">{r.monthLabel}</td>
                                  <td className="px-4 py-2">
                                    <span className="font-medium text-slate-900">{r.customerName}</span>
                                    <span className="block font-mono text-[11px] text-slate-400">{r.customerCode} · {r.area}</span>
                                  </td>
                                  <td className="px-4 py-2 text-slate-700">{r.collectorName}</td>
                                  <td className="px-4 py-2 text-right font-mono font-semibold text-emerald-700 tabular-nums">
                                    {formatINR(r.amountPaise)}
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                      <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                        <h4 className="text-sm font-semibold text-slate-900">
                          Historical Internet Collections ({histReports.internetCollections.length})
                        </h4>
                        <span className="font-mono text-xs font-bold text-emerald-700">
                          {formatINR(histReports.totals.internetCollectionsPaise)}
                        </span>
                      </div>
                      <div className="overflow-x-auto max-h-80 overflow-y-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                            <tr>
                              <th className="px-4 py-2 font-semibold">Month</th>
                              <th className="px-4 py-2 font-semibold">Customer</th>
                              <th className="px-4 py-2 font-semibold">Collector</th>
                              <th className="px-4 py-2 font-semibold text-right">Amount</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {histReports.internetCollections.length === 0 ? (
                              <tr>
                                <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                                  No historical Internet payments recorded.
                                </td>
                              </tr>
                            ) : (
                              histReports.internetCollections.map((r) => (
                                <tr key={r.paymentId}>
                                  <td className="px-4 py-2 font-mono text-slate-600">{r.monthLabel}</td>
                                  <td className="px-4 py-2">
                                    <span className="font-medium text-slate-900">{r.customerName}</span>
                                    <span className="block font-mono text-[11px] text-slate-400">{r.customerCode} · {r.area}</span>
                                  </td>
                                  <td className="px-4 py-2 text-slate-700">{r.collectorName}</td>
                                  <td className="px-4 py-2 text-right font-mono font-semibold text-emerald-700 tabular-nums">
                                    {formatINR(r.amountPaise)}
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>

                  {/* 4: Customer-wise Cumulative Outstanding Balances */}
                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                      <h4 className="text-sm font-semibold text-slate-900">
                        Customer-Wise Cumulative Outstanding Balances ({histReports.customerOutstanding.length})
                      </h4>
                      <span className="font-mono text-xs font-bold text-red-700">
                        Total Due {formatINR(histReports.totals.totalCumulativeOutstandingPaise)}
                      </span>
                    </div>
                    <div className="overflow-x-auto max-h-80 overflow-y-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                          <tr>
                            <th className="px-4 py-2 font-semibold">Customer</th>
                            <th className="px-4 py-2 font-semibold">Services</th>
                            <th className="px-4 py-2 font-semibold">Pending Months Breakdown</th>
                            <th className="px-4 py-2 font-semibold text-right">Historical Due</th>
                            <th className="px-4 py-2 font-semibold text-right">Total Outstanding</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {histReports.customerOutstanding.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                                Zero unpaid balances across historical and current bills.
                              </td>
                            </tr>
                          ) : (
                            histReports.customerOutstanding.slice(0, 100).map((co) => (
                              <tr key={co.customerId}>
                                <td className="px-4 py-2">
                                  <span className="font-medium text-slate-900">{co.customerName}</span>
                                  <span className="block font-mono text-[11px] text-slate-400">
                                    {co.customerCode} · {co.mobile} · {co.area}
                                  </span>
                                </td>
                                <td className="px-4 py-2 text-slate-600">{co.services}</td>
                                <td className="px-4 py-2 font-mono text-[11px] text-slate-600">
                                  {co.pendingMonthsCount} mo ({co.pendingMonthsList.join(', ')})
                                </td>
                                <td className="px-4 py-2 text-right font-mono tabular-nums text-amber-800">
                                  {formatINR(co.historicalOutstandingPaise)}
                                </td>
                                <td className="px-4 py-2 text-right font-mono font-bold tabular-nums text-red-700">
                                  {formatINR(co.totalOutstandingPaise)}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* 6 & 7: Deactivated Customers (DA) + Manual Review Queue */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                      <div className="px-5 py-3.5 border-b border-slate-200">
                        <h4 className="text-sm font-semibold text-slate-900">
                          Deactivated Customers in History (DA) ({histReports.deactivatedRecords.length})
                        </h4>
                      </div>
                      <div className="overflow-x-auto max-h-72 overflow-y-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                            <tr>
                              <th className="px-4 py-2 font-semibold">Month</th>
                              <th className="px-4 py-2 font-semibold">Service</th>
                              <th className="px-4 py-2 font-semibold">Customer</th>
                              <th className="px-4 py-2 font-semibold">Batch</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {histReports.deactivatedRecords.length === 0 ? (
                              <tr>
                                <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                                  No deactivated (DA) historical records.
                                </td>
                              </tr>
                            ) : (
                              histReports.deactivatedRecords.map((da, idx) => (
                                <tr key={`${da.customerCode}-${da.accountingMonth}-${idx}`}>
                                  <td className="px-4 py-2 font-mono text-slate-600">{da.monthLabel}</td>
                                  <td className="px-4 py-2 font-mono text-slate-600">{da.serviceType}</td>
                                  <td className="px-4 py-2">
                                    <span className="font-medium text-slate-900">{da.customerName}</span>
                                    <span className="block font-mono text-[11px] text-slate-400">
                                      {da.customerCode} · {da.area}
                                    </span>
                                  </td>
                                  <td className="px-4 py-2 font-mono text-slate-500">{da.batchCode}</td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                      <div className="px-5 py-3.5 border-b border-slate-200">
                        <h4 className="text-sm font-semibold text-slate-900">
                          Records Requiring Manual Review ({histReports.manualReviewRecords.length})
                        </h4>
                      </div>
                      <div className="overflow-x-auto max-h-72 overflow-y-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                            <tr>
                              <th className="px-4 py-2 font-semibold">Month</th>
                              <th className="px-4 py-2 font-semibold">Customer / Raw</th>
                              <th className="px-4 py-2 font-semibold">Cell</th>
                              <th className="px-4 py-2 font-semibold">Review Reason</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {histReports.manualReviewRecords.length === 0 ? (
                              <tr>
                                <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                                  No historical records requiring manual review.
                                </td>
                              </tr>
                            ) : (
                              histReports.manualReviewRecords.map((mr) => (
                                <tr key={mr.entryId}>
                                  <td className="px-4 py-2 font-mono text-slate-600">
                                    {mr.monthLabel}
                                    <span className="block text-[10px] text-slate-400">{mr.serviceType}</span>
                                  </td>
                                  <td className="px-4 py-2">
                                    <span className="font-medium text-slate-900">{mr.matchedCustomerName || mr.rawCustomerName}</span>
                                    <span className="block font-mono text-[11px] text-slate-400">{mr.batchCode}</span>
                                  </td>
                                  <td className="px-4 py-2 font-mono text-slate-700">
                                    {mr.rawMonthValue || '—'} / Amt: {mr.rawAmountCol || '—'}
                                  </td>
                                  <td className="px-4 py-2 text-amber-800">{mr.reviewReason}</td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Historical Finalized Monthly Reports & PDF/Excel Archive */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
            <h3 className="text-sm font-semibold text-slate-900">Monthly Closing History &amp; Official PDF / Excel Archive</h3>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Month</th>
                <th className="px-4 py-2.5 font-semibold">Snapshot Ref</th>
                <th className="px-4 py-2.5 font-semibold">Status</th>
                <th className="px-4 py-2.5 font-semibold text-right">Billed</th>
                <th className="px-4 py-2.5 font-semibold text-right">Collected</th>
                <th className="px-4 py-2.5 font-semibold text-right">Outstanding</th>
                <th className="px-4 py-2.5 font-semibold">Finalized</th>
                <th className="px-4 py-2.5 font-semibold text-right">Downloads</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {closings.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                    No monthly closings generated yet.
                  </td>
                </tr>
              ) : (
                closings.map((cl) => (
                  <tr key={cl.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-semibold text-slate-900">
                      <button type="button" onClick={() => setSelectedMonth(cl.accountingMonth)} className="hover:text-blue-700 cursor-pointer">
                        {cl.monthLabel}
                      </button>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-600">{cl.snapshotRef}</td>
                    <td className="px-4 py-2.5"><StatusText status={cl.status} /></td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatINR(cl.totalMonthlyBillingPaise)}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-emerald-700 font-semibold tabular-nums">{formatINR(cl.totalCollectionsPaise)}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-red-700 tabular-nums">{formatINR(cl.totalClosingOutstandingPaise)}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-500">
                      {cl.finalizedAt ? `${formatDateTimeIST(cl.finalizedAt)} (${cl.approvedBy?.fullName || 'Owner'})` : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleDownloadPdf(cl.accountingMonth, cl.monthLabel)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-800 text-white font-semibold rounded hover:bg-slate-900 cursor-pointer"
                        >
                          <FileText className="w-3 h-3" />
                          PDF
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadExcel(cl.accountingMonth, cl.monthLabel, cl.status === 'FINALIZED')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-700 text-white font-semibold rounded hover:bg-emerald-800 cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
                          XLSX
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Confirm Dialogs */}
      <ConfirmDialog
        open={confirmApprove}
        title={`Approve ${activeMonthLabel} Accounts`}
        description="Confirm that you have reviewed customer-wise balances, cash vs UPI totals, and exceptions. Once approved, proceed to Finalize to lock the immutable monthly snapshot."
        confirmLabel="Approve Month"
        loading={busy}
        onConfirm={async () => {
          setConfirmApprove(false);
          await runAction(`/api/closings/${selectedMonth}/approve`, {}, 'Month approved by Owner. Click "Finalize Immutable Snapshot" to lock records.');
        }}
        onCancel={() => setConfirmApprove(false)}
      />

      <ConfirmDialog
        open={confirmFinalize}
        title={`Finalize ${activeMonthLabel} Snapshot`}
        description="This creates an immutable snapshot of all customer accounts and transactions and locks invoices for this period. Official 8-sheet Excel workbooks and locked PDF reports will be generated from this snapshot."
        confirmLabel="Finalize & Lock Month"
        loading={busy}
        onConfirm={async () => {
          setConfirmFinalize(false);
          await runAction(`/api/closings/${selectedMonth}/finalize`, {}, 'Immutable snapshot created! Official PDF & Excel reports are locked and ready.');
        }}
        onCancel={() => setConfirmFinalize(false)}
      />

      <ConfirmDialog
        open={confirmReopen}
        title={`Controlled Reopen: ${activeMonthLabel}`}
        description="Reopening a finalized month unlocks invoices for audited adjustments and logs an audit entry. Provide a formal business reason below."
        confirmLabel="Reopen Month"
        variant="danger"
        loading={busy}
        onConfirm={async () => {
          if (reopenReason.trim().length < 5) return;
          setConfirmReopen(false);
          await runAction(`/api/closings/${selectedMonth}/reopen`, { reason: reopenReason }, 'Month reopened under audit trail.');
          setReopenReason('');
        }}
        onCancel={() => setConfirmReopen(false)}
      >
        <input
          type="text"
          value={reopenReason}
          onChange={(e) => setReopenReason(e.target.value)}
          placeholder="Mandatory reason (min 5 chars)..."
          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
        />
      </ConfirmDialog>
    </div>
  );
};
