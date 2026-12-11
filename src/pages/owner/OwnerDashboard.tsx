import React, { useEffect, useState } from 'react';
import {
  FileSpreadsheet,
  IndianRupee,
  RefreshCw,
} from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatDateTimeIST, formatINR, getISTParts } from '../../shared/date.ts';

interface RecentTransactionRow {
  id: number;
  receiptNumber: string;
  amountPaise: number;
  method: string;
  paymentDate: string;
  status: string;
  customer: {
    id: number;
    customerCode: string;
    name: string;
    cableEnabled?: boolean;
    internetEnabled?: boolean;
  };
  collectedBy: { fullName: string };
}

interface ServiceBreakdownSection {
  totalCustomers: number;
  activeCustomers: number;
  inactiveCustomers: number;
  totalPlanAmountPaise: number;
  activeAmountPaise: number;
  billedPaise: number;
  currentMonthPaidPaise?: number;
  currentMonthPendingPaise?: number;
  priorMonthsPendingPaise?: number;
  collectedThisMonthPaise: number;
  collectedTodayPaise: number;
  outstandingPaise: number;
  pendingCustomersCount: number;
  paidCustomersCount: number;
}

interface OwnerDashboardData {
  accountingMonth: string;
  accountingMonthLabel: string;
  todayFormatted: string;
  connections?: {
    googleSheets: {
      configured: boolean;
      status: string;
      lastSuccessAt: string | null;
      lastError: string | null;
      maskedSpreadsheetId: string | null;
      pendingCount: number;
      failedCount: number;
    };
  };
  serviceBreakdown?: {
    cable: ServiceBreakdownSection;
    internet: ServiceBreakdownSection;
  };
  kpis: {
    totalCustomers: number;
    activeCustomers: number;
    inactiveCustomers: number;
    totalCableConnections: number;
    totalInternetConnections: number;
    monthlyBillingValuePaise: number;
    currentMonthPaidPaise?: number;
    currentMonthPendingPaise?: number;
    priorMonthsPendingPaise?: number;
    todaysCollectionsPaise: number;
    thisMonthCollectionsPaise: number;
    totalOutstandingPaise: number;
    cashCollectedPaise: number;
    upiCollectedPaise: number;
    pendingCustomersCount?: number;
  };
  recentTransactions: RecentTransactionRow[];
}

function getServiceLabel(cableEnabled?: boolean, internetEnabled?: boolean) {
  if (cableEnabled && internetEnabled) return 'Cable + Internet';
  if (internetEnabled) return 'Internet';
  return 'Cable';
}

export const OwnerDashboard: React.FC<{
  onNavigate: (route: string) => void;
}> = ({ onNavigate }) => {
  const [data, setData] = useState<OwnerDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [syncingSheets, setSyncingSheets] = useState(false);
  const [syncNotice, setSyncNotice] = useState('');
  const [istDateKey, setIstDateKey] = useState(() => getISTParts().isoDate);

  const loadData = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<OwnerDashboardData>('/api/dashboard/owner?range=month&service=ALL');
      if (!res || !res.kpis) {
        throw new Error('Dashboard response was invalid. Please retry.');
      }
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const checkMidnightIST = () => {
      const nextDate = getISTParts().isoDate;
      setIstDateKey((prev) => (prev === nextDate ? prev : nextDate));
    };
    const timer = window.setInterval(checkMidnightIST, 30_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') checkMidnightIST();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    void loadData();
  }, [istDateKey]);

  const handleSyncSheets = async () => {
    setSyncingSheets(true);
    setSyncNotice('');
    setError('');
    try {
      const res = await apiFetch<{ message?: string }>('/api/admin/google-sheets/sync-now', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setSyncNotice(res.message || 'Spreadsheet sync completed.');
      setTimeout(() => setSyncNotice(''), 5000);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Sheets sync failed');
    } finally {
      setSyncingSheets(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="h-56 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (!data || !data.kpis) {
    return (
      <div className="bg-white border border-red-200 rounded-xl p-6 text-sm text-red-700 flex items-center justify-between gap-4">
        <span>{error || 'Unable to load dashboard data.'}</span>
        <button
          type="button"
          onClick={() => void loadData()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Retry
        </button>
      </div>
    );
  }

  const { kpis, serviceBreakdown } = data;
  const cable = serviceBreakdown?.cable;
  const internet = serviceBreakdown?.internet;
  const recentTransactions = data.recentTransactions ?? [];
  const sheets = data.connections?.googleSheets;

  const totalCableCount = cable?.totalCustomers ?? kpis.totalCableConnections;
  const totalInternetCount = internet?.totalCustomers ?? kpis.totalInternetConnections;
  const currentMonthPendingPaise = kpis.currentMonthPendingPaise ?? kpis.totalOutstandingPaise;
  const priorMonthsPendingPaise = kpis.priorMonthsPendingPaise ?? 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Daily Overview</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {data.accountingMonthLabel} · Today {data.todayFormatted} (IST)
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/owner/collect')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer whitespace-nowrap"
          >
            <IndianRupee className="w-3.5 h-3.5" />
            Collect Payment
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-xs text-red-700">
          {error}
        </div>
      )}
      {syncNotice && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 text-xs text-emerald-800">
          {syncNotice}
        </div>
      )}

      {/* Primary KPI Grid — Exact Requested Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => onNavigate('/owner/customers')}
          className="text-left bg-white border border-slate-200 rounded-xl p-4 hover:border-slate-300 transition-colors cursor-pointer"
        >
          <p className="text-xs text-slate-500">Total Customers</p>
          <p className="mt-1.5 text-2xl font-bold font-mono text-slate-900 tabular-nums">
            {kpis.totalCustomers}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            {kpis.activeCustomers} active · {kpis.inactiveCustomers} inactive
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('/owner/cable-customers')}
          className="text-left bg-white border border-slate-200 rounded-xl p-4 hover:border-slate-300 transition-colors cursor-pointer"
        >
          <p className="text-xs text-slate-500">Cable Customers</p>
          <p className="mt-1.5 text-2xl font-bold font-mono text-slate-900 tabular-nums">
            {totalCableCount}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            {cable?.activeCustomers ?? 0} active · {formatINR(cable?.billedPaise ?? 0)}/mo
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('/owner/internet-customers')}
          className="text-left bg-white border border-slate-200 rounded-xl p-4 hover:border-slate-300 transition-colors cursor-pointer"
        >
          <p className="text-xs text-slate-500">Internet Customers</p>
          <p className="mt-1.5 text-2xl font-bold font-mono text-slate-900 tabular-nums">
            {totalInternetCount}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            {internet?.activeCustomers ?? 0} active · {formatINR(internet?.billedPaise ?? 0)}/mo
          </p>
        </button>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Today&apos;s Collection</p>
          <p className="mt-1.5 text-2xl font-bold font-mono text-blue-700 tabular-nums">
            {formatINR(kpis.todaysCollectionsPaise)}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 font-mono">
            {data.todayFormatted} (IST)
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Paid This Month</p>
          <p className="mt-1.5 text-2xl font-bold font-mono text-emerald-700 tabular-nums">
            {formatINR(kpis.thisMonthCollectionsPaise)}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 font-mono">
            Cash {formatINR(kpis.cashCollectedPaise)} · UPI {formatINR(kpis.upiCollectedPaise)}
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('/owner/outstanding')}
          className="text-left bg-white border border-slate-200 rounded-xl p-4 hover:border-slate-300 transition-colors cursor-pointer col-span-2 lg:col-span-2"
        >
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-xs text-slate-500">Total Pending Amount</p>
            <span className="text-[11px] font-medium text-blue-700">View Pending →</span>
          </div>
          <p className="mt-1.5 text-2xl font-bold font-mono text-red-700 tabular-nums">
            {formatINR(kpis.totalOutstandingPaise)}
          </p>
          <p className="mt-1 text-[11px] text-slate-600 font-mono">
            {data.accountingMonthLabel}: {formatINR(currentMonthPendingPaise)} · Prior Months:{' '}
            {formatINR(priorMonthsPendingPaise)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('/owner/outstanding')}
          className="text-left bg-white border border-slate-200 rounded-xl p-4 hover:border-slate-300 transition-colors cursor-pointer col-span-2 lg:col-span-1"
        >
          <p className="text-xs text-slate-500">Unpaid Customers</p>
          <p className="mt-1.5 text-2xl font-bold font-mono text-amber-700 tabular-nums">
            {kpis.pendingCustomersCount ?? 0}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            Have remaining balance due
          </p>
        </button>
      </div>

      {/* Exact Service Billing Reconciliation Table (Cable vs Internet) */}
      {cable && internet && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">
              {data.accountingMonthLabel} Billing Summary
            </h2>
            <span className="text-[11px] text-slate-500">
              Monthly Bill = Paid (This Month) + Pending (This Month)
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Service</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Active</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Monthly Bill</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Paid (Current Bill)</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Pending (Current Bill)</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Prior Months Due</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Total Pending</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {[
                  { name: 'Cable TV', path: '/owner/cable-customers', s: cable },
                  { name: 'Internet', path: '/owner/internet-customers', s: internet },
                ].map(({ name, path, s }) => {
                  const currPending = s.currentMonthPendingPaise ?? s.outstandingPaise;
                  const currPaid = s.currentMonthPaidPaise ?? Math.max(0, s.billedPaise - currPending);
                  const priorPending = s.priorMonthsPendingPaise ?? Math.max(0, s.outstandingPaise - currPending);
                  return (
                    <tr
                      key={name}
                      onClick={() => onNavigate(path)}
                      className="hover:bg-slate-50 cursor-pointer"
                    >
                      <td className="px-4 py-3 font-semibold text-blue-700 hover:underline">{name} →</td>
                      <td className="px-4 py-3 text-right font-mono text-slate-700 tabular-nums">
                        {s.activeCustomers} / {s.totalCustomers}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                        {formatINR(s.billedPaise)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-emerald-700 tabular-nums">
                        {formatINR(currPaid)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-slate-800 tabular-nums">
                        {formatINR(currPending)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-amber-700 tabular-nums">
                        {formatINR(priorPending)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-red-700 tabular-nums">
                        {formatINR(s.outstandingPaise)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Quiet Google Sheets Sync Status Strip */}
      {sheets && (
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <FileSpreadsheet className="w-4 h-4 text-slate-600 shrink-0" />
            <div className="min-w-0 text-xs">
              <span className="font-semibold text-slate-900">Google Sheets Auto-Report:</span>{' '}
              <span
                className={
                  !sheets.configured
                    ? 'text-amber-700 font-medium'
                    : sheets.status === 'ERROR' || sheets.failedCount > 0
                    ? 'text-red-700 font-semibold'
                    : 'text-emerald-700 font-semibold'
                }
              >
                {!sheets.configured
                  ? 'Credentials pending setup'
                  : sheets.status === 'SUCCESS'
                  ? 'Synced'
                  : sheets.status}
              </span>
              {sheets.lastSuccessAt && (
                <span className="text-slate-500 font-mono">
                  {' '}
                  · Last synced {formatDateTimeIST(sheets.lastSuccessAt)}
                </span>
              )}
              {sheets.pendingCount > 0 && (
                <span className="text-amber-700 font-mono"> · {sheets.pendingCount} queued</span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {sheets.configured && (
              <button
                type="button"
                disabled={syncingSheets}
                onClick={handleSyncSheets}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingSheets ? 'animate-spin' : ''}`} />
                {syncingSheets ? 'Syncing...' : 'Sync Now'}
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('/owner/settings')}
              className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer whitespace-nowrap"
            >
              Sync Settings →
            </button>
          </div>
        </div>
      )}

      {/* Recent Payment Entries */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">Recent Payment Entries</h2>
          <button
            type="button"
            onClick={() => onNavigate('/owner/reports')}
            className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer whitespace-nowrap"
          >
            Full Reports →
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Receipt</th>
                <th className="px-4 py-2.5 font-semibold">Customer</th>
                <th className="px-4 py-2.5 font-semibold">Service</th>
                <th className="px-4 py-2.5 font-semibold">Date &amp; Time</th>
                <th className="px-4 py-2.5 font-semibold">Method</th>
                <th className="px-4 py-2.5 font-semibold">Entered By</th>
                <th className="px-4 py-2.5 font-semibold text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {recentTransactions.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    No payment entries recorded in {data.accountingMonthLabel} yet.
                  </td>
                </tr>
              ) : (
                recentTransactions.map((tx) => (
                  <tr key={tx.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onNavigate(`/owner/receipt/${tx.id}`)}
                        className="font-mono font-semibold text-blue-700 hover:underline cursor-pointer"
                      >
                        {tx.receiptNumber}
                      </button>
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => onNavigate(`/owner/customers/${tx.customer.id}`)}
                        className="font-medium text-slate-900 hover:text-blue-700 cursor-pointer"
                      >
                        {tx.customer.name}
                      </button>
                      <span className="ml-1.5 font-mono text-[11px] text-slate-400">
                        {tx.customer.customerCode}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                      {getServiceLabel(tx.customer.cableEnabled, tx.customer.internetEnabled)}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-500 whitespace-nowrap">
                      {formatDateTimeIST(tx.paymentDate)}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-700 whitespace-nowrap">
                      {tx.method}
                    </td>
                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                      {tx.collectedBy.fullName}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-emerald-700 tabular-nums whitespace-nowrap">
                      {formatINR(tx.amountPaise)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
