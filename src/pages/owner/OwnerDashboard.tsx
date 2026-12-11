import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CalendarRange,
  CheckCircle2,
  Clock,
  Database,
  FileSpreadsheet,
  IndianRupee,
  Layers,
  RefreshCw,
  SplitSquareVertical,
  Tv,
  Upload,
  Wifi,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatDateTimeIST, formatINR, getISTParts } from '../../shared/date.ts';
import { StatusText } from '../../components/ui/StatusText.tsx';

type ViewMode = 'SEPARATED' | 'CABLE' | 'INTERNET' | 'ALL';

interface RecentTransactionRow {
  id: number;
  receiptNumber: string;
  amountPaise: number;
  serviceAmountPaise?: number;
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

interface PendingCustomerRow {
  customerId: number;
  customerCode: string;
  name: string;
  mobile: string;
  area: string;
  cableEnabled?: boolean;
  internetEnabled?: boolean;
  setTopBoxNo?: string | null;
  internetPlanName?: string | null;
  internetUsername?: string | null;
  pendingMonths?: number;
  oldestUnpaidMonth?: string;
  oldestUnpaidMonthLabel?: string;
  latestPaymentDate?: string | null;
  totalPayablePaise: number;
  paidAmountPaise: number;
  remainingDuePaise: number;
  totalOutstandingPaise?: number;
  status: string;
}

interface OverdueCustomerRow {
  customerId: number;
  customerCode: string;
  name: string;
  mobile: string;
  area: string;
  cableEnabled?: boolean;
  internetEnabled?: boolean;
  pendingMonths: number;
  oldestUnpaidMonth: string;
  oldestUnpaidMonthLabel: string;
  latestPaymentDate: string | null;
  totalOutstandingPaise: number;
  status: string;
}

interface ServiceBreakdownSection {
  totalCustomers: number;
  activeCustomers: number;
  inactiveCustomers: number;
  totalPlanAmountPaise: number;
  activeAmountPaise: number;
  inactiveAmountPaise: number;
  billedPaise: number;
  collectedThisMonthPaise: number;
  collectedTodayPaise: number;
  periodTotalPaise: number;
  periodCashPaise: number;
  periodUpiPaise: number;
  outstandingPaise: number;
  pendingCustomersCount: number;
  paidCustomersCount: number;
  upcomingRenewalsCount?: number;
  recentTransactions?: RecentTransactionRow[];
  pendingCustomers?: PendingCustomerRow[];
}

interface OwnerDashboardData {
  service?: 'ALL' | 'CABLE' | 'INTERNET';
  accountingMonth: string;
  accountingMonthLabel: string;
  todayFormatted: string;
  connections?: {
    postgres: {
      connected: boolean;
      persistent?: boolean;
      mocked?: boolean;
      provider: string;
      checkedAt: string;
    };
    googleSheets: {
      configured: boolean;
      status: string;
      lastSuccessAt: string | null;
      lastAttemptAt: string | null;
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
  submittedSessions?: Array<{
    id: number;
    sessionDate: string;
    status: string;
    submittedAt: string | null;
    notes: string | null;
    worker: { id: number; fullName: string; username: string };
    cashTotalPaise: number;
    upiTotalPaise: number;
    transactionCount: number;
    pendingApprovalCount: number;
    pendingAmountPaise: number;
  }>;
  kpis: {
    totalCustomers: number;
    activeCustomers: number;
    inactiveCustomers: number;
    totalCableConnections: number;
    totalInternetConnections: number;
    totalPlanAmountPaise?: number;
    activeAmountPaise?: number;
    inactiveAmountPaise?: number;
    monthlyBillingValuePaise: number;
    todaysCollectionsPaise: number;
    thisMonthCollectionsPaise: number;
    totalOutstandingPaise: number;
    cashCollectedPaise: number;
    upiCollectedPaise: number;
    pendingCustomersCount?: number;
    pendingApprovalsCount: number;
  };
  charts: {
    dailyCollections: Array<{ date: string; label: string; cash: number; upi: number; total: number }>;
    monthlyTrend: Array<{ month: string; billed: number; collected: number; outstanding: number }>;
    cashVsUpi: Array<{ name: string; value: number }>;
    cableVsInternet: Array<{ name: string; value: number }>;
    cableVsInternetComparison?: Array<{ metric: string; cable: number; internet: number }>;
    paymentStatusChart: Array<{ status: string; count: number }>;
  };
  recentTransactions: RecentTransactionRow[];
  workerActivity: Array<{
    id: number;
    fullName: string;
    todayCount: number;
    todayTotalPaise: number;
    todayCashPaise: number;
    todayUpiPaise: number;
    monthTotalPaise: number;
    cableTodayCount?: number;
    cableTodayPaise?: number;
    cableMonthPaise?: number;
    internetTodayCount?: number;
    internetTodayPaise?: number;
    internetMonthPaise?: number;
  }>;
  pendingCustomers: PendingCustomerRow[];
  overdueCustomers?: OverdueCustomerRow[];
  overdueSummary?: {
    all: number;
    m1: number;
    m2: number;
    m3: number;
    m4Plus: number;
    totalOutstandingPaise: number;
  };
  previousMonthsSummary?: {
    months: Array<{
      accountingMonth: string;
      monthLabel: string;
      shortLabel: string;
      cableAllowed: boolean;
      cableBilledPaise: number;
      cablePaidPaise: number;
      cableUnpaidPaise: number;
      internetBilledPaise: number;
      internetPaidPaise: number;
      internetUnpaidPaise: number;
      totalBilledPaise: number;
      totalPaidPaise: number;
      totalUnpaidPaise: number;
      paidCount: number;
      unpaidCount: number;
      partialCount: number;
      deactivatedCount: number;
      billsCount: number;
      balajiPaidPaise: number;
      nitheeshPaidPaise: number;
    }>;
    totalBilledPaise: number;
    totalPaidPaise: number;
    totalUnpaidPaise: number;
    cablePaidPaise: number;
    cableUnpaidPaise: number;
    internetPaidPaise: number;
    internetUnpaidPaise: number;
    balajiPaidPaise: number;
    nitheeshPaidPaise: number;
    paidCount: number;
    unpaidCount: number;
    deactivatedCount: number;
    importedBillsCount: number;
    pendingBatchesCount: number;
    completedBatchesCount: number;
    latestPreviewBatchId: number | null;
  };
  recentRegistrations: Array<{
    id: number;
    customerCode: string;
    name: string;
    area: string;
    cableEnabled?: boolean;
    internetEnabled?: boolean;
    registrationDate: string;
    monthlyTotalPaise: number;
  }>;
  upcomingRenewals: Array<{
    id: number;
    customerCode: string;
    name: string;
    planName: string;
    renewalDate: string;
    monthlyTotalPaise: number;
  }>;
}

const CHART_COLORS = ['#1D4ED8', '#059669', '#D97706', '#DC2626', '#475569'];

function renderServiceBadge(cableEnabled?: boolean, internetEnabled?: boolean) {
  if (cableEnabled && internetEnabled) return 'Cable + Internet';
  if (internetEnabled) return 'Internet';
  if (cableEnabled) return 'Cable TV';
  return '';
}

export const OwnerDashboard: React.FC<{
  onNavigate: (route: string) => void;
}> = ({ onNavigate }) => {
  const [viewMode, setViewMode] = useState<ViewMode>('SEPARATED');
  const [range, setRange] = useState('month');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [data, setData] = useState<OwnerDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sessionBusyId, setSessionBusyId] = useState<number | null>(null);
  const [sessionNotice, setSessionNotice] = useState('');
  const [syncingSheets, setSyncingSheets] = useState(false);
  const [sheetsNotice, setSheetsNotice] = useState('');
  const [overdueFilter, setOverdueFilter] = useState<'ALL' | '1' | '2' | '3' | '4+'>('ALL');

  const apiService = viewMode === 'SEPARATED' ? 'ALL' : viewMode;

  const handleQuickSyncSheets = async () => {
    setSyncingSheets(true);
    setSheetsNotice('');
    setError('');
    try {
      const res = await apiFetch<{ message?: string }>('/api/admin/google-sheets/sync-now', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setSheetsNotice(res.message || 'Google Sheets backup synchronization completed.');
      setTimeout(() => setSheetsNotice(''), 5000);
      loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Sheets sync failed');
    } finally {
      setSyncingSheets(false);
    }
  };

  const acceptSubmittedSession = async (sessionId: number, workerName: string) => {
    setSessionBusyId(sessionId);
    setError('');
    try {
      await apiFetch(`/api/admin/sessions/${sessionId}/verify`, {
        method: 'POST',
        body: JSON.stringify({ approvePending: true }),
      });
      setSessionNotice(`Accepted & verified ${workerName}'s daily collection.`);
      setTimeout(() => setSessionNotice(''), 5000);
      loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to accept collection');
    } finally {
      setSessionBusyId(null);
    }
  };

  const loadData = async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ range, service: apiService });
      if (range === 'custom' && customFrom && customTo) {
        params.set('from', customFrom);
        params.set('to', customTo);
      }
      const res = await apiFetch<OwnerDashboardData>(`/api/dashboard/owner?${params.toString()}`);
      if (!res || typeof res !== 'object' || !res.kpis || !res.charts) {
        throw new Error('Dashboard data format was invalid. Please try again.');
      }
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard');
    } finally {
      setLoading(false);
    }
  };

  const [istDateKey, setIstDateKey] = useState(() => getISTParts().isoDate);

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
    if (range !== 'custom' || (customFrom && customTo)) {
      loadData();
    }
  }, [range, customFrom, customTo, apiService, istDateKey]);

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {[0, 1].map((i) => (
            <div key={i} className="h-72 bg-white border border-slate-200 rounded-xl p-5 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (!data || !data.kpis || !data.charts) {
    return (
      <div className="bg-white border border-red-200 rounded-xl p-6 text-sm text-red-700 flex items-center justify-between gap-4">
        <span>{error || 'Unable to load owner dashboard data.'}</span>
        <button
          type="button"
          onClick={loadData}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Retry
        </button>
      </div>
    );
  }

  const { kpis, charts, serviceBreakdown } = data;
  const dailyCollections = charts.dailyCollections ?? [];
  const monthlyTrend = charts.monthlyTrend ?? [];
  const cashVsUpi = charts.cashVsUpi ?? [];
  const cableVsInternet = charts.cableVsInternet ?? [];
  const cableVsInternetComparison = charts.cableVsInternetComparison ?? [];
  const paymentStatusChart = charts.paymentStatusChart ?? [];
  const recentTransactions = data.recentTransactions ?? [];
  const workerActivity = data.workerActivity ?? [];
  const pendingCustomers = data.pendingCustomers ?? [];
  const overdueCustomers = data.overdueCustomers ?? [];
  const overdueSummary = data.overdueSummary ?? {
    all: overdueCustomers.length,
    m1: overdueCustomers.filter((c) => c.pendingMonths === 1).length,
    m2: overdueCustomers.filter((c) => c.pendingMonths === 2).length,
    m3: overdueCustomers.filter((c) => c.pendingMonths === 3).length,
    m4Plus: overdueCustomers.filter((c) => c.pendingMonths >= 4).length,
    totalOutstandingPaise: overdueCustomers.reduce((s, c) => s + c.totalOutstandingPaise, 0),
  };
  const filteredOverdueCustomers = overdueCustomers.filter((c) => {
    if (overdueFilter === '1') return c.pendingMonths === 1;
    if (overdueFilter === '2') return c.pendingMonths === 2;
    if (overdueFilter === '3') return c.pendingMonths === 3;
    if (overdueFilter === '4+') return c.pendingMonths >= 4;
    return true;
  });
  const upcomingRenewals = data.upcomingRenewals ?? [];
  const recentRegistrations = data.recentRegistrations ?? [];
  const previousMonthsSummary = data.previousMonthsSummary;

  const cableSummary = serviceBreakdown?.cable;
  const internetSummary = serviceBreakdown?.internet;

  const sectionLabel =
    viewMode === 'CABLE'
      ? 'Cable TV Only'
      : viewMode === 'INTERNET'
      ? 'Internet Broadband Only'
      : viewMode === 'ALL'
      ? 'Combined Overview'
      : 'Cable TV & Internet Separated';

  const renderServiceSectionPanel = (
    kind: 'CABLE' | 'INTERNET',
    stats: ServiceBreakdownSection
  ) => {
    const isCable = kind === 'CABLE';
    const title = isCable ? 'Cable TV Section' : 'Internet Broadband Section';
    const unitLabel = isCable ? 'Boxes' : 'Connections';
    const activeUnitLabel = isCable ? 'Active Boxes' : 'Active Connections';
    const inactiveUnitLabel = isCable ? 'Inactive / DA Boxes' : 'Inactive / Suspended';
    const totalAmountLabel = isCable ? 'Total Box Amount (All)' : 'Total Plan Amount (All)';
    const activeAmountLabel = isCable ? 'Active Box Total Amount' : 'Active Plan Total Amount';
    const inactiveAmountLabel = isCable ? 'Inactive / DA Box Amount' : 'Inactive Plan Amount';
    const txList = stats.recentTransactions ?? [];
    const pendingList = stats.pendingCustomers ?? [];
    const collectionPct =
      stats.billedPaise > 0
        ? Math.min(100, Math.round((stats.collectedThisMonthPaise / stats.billedPaise) * 100))
        : 0;

    return (
      <section
        className={`bg-white rounded-2xl border overflow-hidden ${
          isCable ? 'border-slate-300' : 'border-blue-200'
        }`}
      >
        {/* Distinct Service Header */}
        <div
          className={`px-5 py-4 flex flex-wrap items-center justify-between gap-3 ${
            isCable ? 'bg-slate-900 text-white' : 'bg-blue-800 text-white'
          }`}
        >
          <div className="flex items-center gap-3">
            <div className={`p-2.5 rounded-xl ${isCable ? 'bg-white/10' : 'bg-white/15'}`}>
              {isCable ? <Tv className="w-5 h-5" /> : <Wifi className="w-5 h-5" />}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold">{title}</h2>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-white/15">
                  Collection {collectionPct}%
                </span>
              </div>
              <p className={`text-xs mt-0.5 ${isCable ? 'text-slate-300' : 'text-blue-100'}`}>
                {stats.totalCustomers} total {unitLabel.toLowerCase()} · {stats.activeCustomers} active ·{' '}
                {stats.inactiveCustomers} inactive/DA
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate(isCable ? '/owner/cable-customers' : '/owner/internet-customers')}
              className="px-3 py-1.5 text-xs font-semibold bg-white text-slate-900 rounded-lg hover:bg-slate-100 cursor-pointer"
            >
              {isCable ? `Cable Customers (${stats.totalCustomers})` : `Internet Customers (${stats.totalCustomers})`}
            </button>
            <button
              type="button"
              onClick={() =>
                onNavigate(isCable ? '/owner/customers/import?service=CABLE' : '/owner/customers/import?service=INTERNET')
              }
              className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer ${
                isCable
                  ? 'border-white/25 text-white hover:bg-white/10'
                  : 'border-white/25 text-white hover:bg-white/10'
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              Import {isCable ? 'Cable' : 'Internet'}
            </button>
            <button
              type="button"
              onClick={() => setViewMode(isCable ? 'CABLE' : 'INTERNET')}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-white/25 text-white hover:bg-white/10 cursor-pointer"
            >
              Full {isCable ? 'Cable' : 'Internet'} View →
            </button>
          </div>
        </div>

        <div className="p-5 space-y-5">
          {/* Separated KPI Grid for this Service */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <p className="text-[11px] font-medium text-slate-500">Total {unitLabel}</p>
              <p className="mt-1 text-xl font-bold font-mono text-slate-900 tabular-nums">
                {stats.totalCustomers}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">All registered</p>
            </div>

            <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5">
              <p className="text-[11px] font-medium text-emerald-800">{activeUnitLabel}</p>
              <p className="mt-1 text-xl font-bold font-mono text-emerald-700 tabular-nums">
                {stats.activeCustomers}
              </p>
              <p className="mt-0.5 text-[11px] text-emerald-700/80">Billed monthly</p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <p className="text-[11px] font-medium text-slate-500">{inactiveUnitLabel}</p>
              <p className="mt-1 text-xl font-bold font-mono text-slate-700 tabular-nums">
                {stats.inactiveCustomers}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">Disconnected / hold</p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <p className="text-[11px] font-medium text-slate-500">{totalAmountLabel}</p>
              <p className="mt-1 text-xl font-bold font-mono text-slate-900 tabular-nums">
                {formatINR(stats.totalPlanAmountPaise)}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">Active + Inactive rates</p>
            </div>

            <div className={`rounded-xl border p-3.5 ${isCable ? 'border-slate-900/20 bg-slate-50' : 'border-blue-200 bg-blue-50/60'}`}>
              <p className={`text-[11px] font-semibold ${isCable ? 'text-slate-800' : 'text-blue-900'}`}>
                {activeAmountLabel}
              </p>
              <p className={`mt-1 text-xl font-bold font-mono tabular-nums ${isCable ? 'text-slate-900' : 'text-blue-800'}`}>
                {formatINR(stats.activeAmountPaise)}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">Active billing value</p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <p className="text-[11px] font-medium text-slate-500">{inactiveAmountLabel}</p>
              <p className="mt-1 text-xl font-bold font-mono text-slate-600 tabular-nums">
                {formatINR(stats.inactiveAmountPaise)}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">Non-billed inactive</p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <p className="text-[11px] font-medium text-slate-500">Today&apos;s Collection</p>
              <p className="mt-1 text-xl font-bold font-mono text-blue-700 tabular-nums">
                {formatINR(stats.collectedTodayPaise)}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">{data.todayFormatted}</p>
            </div>

            <div className="rounded-xl border border-emerald-200 bg-white p-3.5">
              <p className="text-[11px] font-medium text-slate-500">This Month Collected</p>
              <p className="mt-1 text-xl font-bold font-mono text-emerald-700 tabular-nums">
                {formatINR(stats.collectedThisMonthPaise)}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">{data.accountingMonthLabel}</p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <p className="text-[11px] font-medium text-slate-500">Cash Collected</p>
              <p className="mt-1 text-xl font-bold font-mono text-slate-900 tabular-nums">
                {formatINR(stats.periodCashPaise)}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">Selected period</p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <p className="text-[11px] font-medium text-slate-500">UPI Collected</p>
              <p className="mt-1 text-xl font-bold font-mono text-blue-700 tabular-nums">
                {formatINR(stats.periodUpiPaise)}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">Selected period</p>
            </div>

            <div className="rounded-xl border border-red-200 bg-red-50/40 p-3.5">
              <p className="text-[11px] font-medium text-red-800">Total Outstanding</p>
              <p className="mt-1 text-xl font-bold font-mono text-red-700 tabular-nums">
                {formatINR(stats.outstandingPaise)}
              </p>
              <p className="mt-0.5 text-[11px] text-red-700/80">Pending recovery</p>
            </div>

            <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-3.5">
              <p className="text-[11px] font-medium text-amber-900">Pending / Paid Boxes</p>
              <p className="mt-1 text-xl font-bold font-mono text-amber-800 tabular-nums">
                {stats.pendingCustomersCount}{' '}
                <span className="text-sm font-semibold text-emerald-700">/ {stats.paidCustomersCount}</span>
              </p>
              <p className="mt-0.5 text-[11px] text-amber-800/80">Unpaid / Fully Paid</p>
            </div>
          </div>

          {/* Empty CTA if Internet has 0 customers */}
          {!isCable && stats.totalCustomers === 0 && (
            <div className="rounded-xl bg-blue-50 border border-blue-200 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-blue-900">
              <span>No Internet subscribers uploaded yet. Import your Internet CSV/Excel or add subscribers here.</span>
              <button
                type="button"
                onClick={() => onNavigate('/owner/customers/new?service=INTERNET')}
                className="font-semibold underline cursor-pointer"
              >
                + Add Internet Customer
              </button>
            </div>
          )}

          {/* Service-Specific Operational Lists: Recent Collections + Top Pending Payments */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                  {isCable ? 'Cable TV Recent Collections' : 'Internet Recent Collections'}
                </h3>
                <button
                  type="button"
                  onClick={() => onNavigate('/owner/payments')}
                  className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                >
                  Payment Register →
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-white border-b border-slate-100 text-slate-500">
                    <tr>
                      <th className="px-3.5 py-2 font-semibold">Receipt</th>
                      <th className="px-3.5 py-2 font-semibold">Customer</th>
                      <th className="px-3.5 py-2 font-semibold">Method</th>
                      <th className="px-3.5 py-2 font-semibold text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {txList.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-3.5 py-6 text-center text-slate-500">
                          No {isCable ? 'Cable TV' : 'Internet'} payments in selected period.
                        </td>
                      </tr>
                    ) : (
                      txList.map((tx) => (
                        <tr key={tx.id} className="hover:bg-slate-50">
                          <td className="px-3.5 py-2">
                            <button
                              type="button"
                              onClick={() => onNavigate(`/owner/receipt/${tx.id}`)}
                              className="font-mono font-semibold text-blue-700 hover:underline cursor-pointer"
                            >
                              {tx.receiptNumber}
                            </button>
                            <div className="text-[10px] text-slate-400 font-mono">
                              {formatDateTimeIST(tx.paymentDate)}
                            </div>
                          </td>
                          <td className="px-3.5 py-2">
                            <div className="font-medium text-slate-900">{tx.customer.name}</div>
                            <div className="text-[11px] text-slate-500 font-mono">
                              {tx.customer.customerCode} · {tx.collectedBy.fullName}
                            </div>
                          </td>
                          <td className="px-3.5 py-2 font-medium text-slate-700">{tx.method}</td>
                          <td className="px-3.5 py-2 text-right font-mono font-bold text-emerald-700 tabular-nums">
                            {formatINR(tx.serviceAmountPaise ?? tx.amountPaise)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                  {isCable ? 'Cable TV Top Pending Due' : 'Internet Top Pending Due'} ({stats.pendingCustomersCount})
                </h3>
                <button
                  type="button"
                  onClick={() => onNavigate('/owner/outstanding')}
                  className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                >
                  All Outstanding →
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-white border-b border-slate-100 text-slate-500">
                    <tr>
                      <th className="px-3.5 py-2 font-semibold">Customer</th>
                      <th className="px-3.5 py-2 font-semibold">
                        {isCable ? 'Box / Area' : 'Plan / Area'}
                      </th>
                      <th className="px-3.5 py-2 font-semibold text-right">Due Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pendingList.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="px-3.5 py-6 text-center text-slate-500">
                          No pending {isCable ? 'Cable TV' : 'Internet'} dues.
                        </td>
                      </tr>
                    ) : (
                      pendingList.slice(0, 6).map((pc) => (
                        <tr
                          key={pc.customerId}
                          onClick={() => onNavigate(`/owner/customers/${pc.customerId}`)}
                          className="hover:bg-slate-50 cursor-pointer"
                        >
                          <td className="px-3.5 py-2">
                            <div className="font-medium text-slate-900">{pc.name}</div>
                            <div className="text-[11px] text-slate-500 font-mono">
                              {pc.customerCode} · {pc.mobile}
                            </div>
                          </td>
                          <td className="px-3.5 py-2 text-slate-600">
                            <div>{pc.area}</div>
                            <div className="text-[11px] font-mono text-slate-400">
                              {isCable
                                ? pc.setTopBoxNo || 'No Box #'
                                : pc.internetPlanName || pc.internetUsername || 'Broadband'}
                            </div>
                          </td>
                          <td className="px-3.5 py-2 text-right font-mono font-bold text-red-700 tabular-nums">
                            <div>{formatINR(pc.remainingDuePaise)}</div>
                            {(pc.pendingMonths ?? 0) > 1 && (
                              <div className="text-[10px] font-normal text-slate-500">
                                {pc.pendingMonths} mo pending
                              </div>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </section>
    );
  };

  const kpiCards = [
    {
      label: viewMode === 'CABLE' ? 'Total Cable Boxes' : viewMode === 'INTERNET' ? 'Total Internet Connections' : 'Total Customers',
      value: String(kpis.totalCustomers ?? 0),
      sub: `${sectionLabel} subscribers`,
    },
    {
      label: viewMode === 'CABLE' ? 'Active Boxes' : viewMode === 'INTERNET' ? 'Active Connections' : 'Active Customers',
      value: String(kpis.activeCustomers ?? 0),
      sub: 'Billed monthly',
      tone: 'text-emerald-700',
    },
    {
      label: viewMode === 'CABLE' ? 'Inactive / DA Boxes' : 'Inactive / Suspended',
      value: String(kpis.inactiveCustomers ?? 0),
      sub: 'Non-active accounts',
    },
    {
      label: viewMode === 'CABLE' ? 'Total Box Amount (All)' : viewMode === 'INTERNET' ? 'Total Plan Amount (All)' : 'Total Plan Amount (All)',
      value: formatINR(kpis.totalPlanAmountPaise ?? kpis.monthlyBillingValuePaise ?? 0),
      sub: 'Active + Inactive rates',
    },
    {
      label: viewMode === 'CABLE' ? 'Active Box Total Amount' : viewMode === 'INTERNET' ? 'Active Plan Total Amount' : 'Active Monthly Billing',
      value: formatINR(kpis.activeAmountPaise ?? kpis.monthlyBillingValuePaise ?? 0),
      sub: `${data.accountingMonthLabel} · Active only`,
      tone: 'text-slate-900',
    },
    {
      label: viewMode === 'CABLE' ? 'Inactive / DA Box Amount' : 'Inactive Plan Amount',
      value: formatINR(kpis.inactiveAmountPaise ?? 0),
      sub: 'Non-billed inactive',
    },
    {
      label: "Today's Collections",
      value: formatINR(kpis.todaysCollectionsPaise ?? 0),
      sub: data.todayFormatted,
      tone: 'text-blue-700',
    },
    {
      label: "This Month's Collections",
      value: formatINR(kpis.thisMonthCollectionsPaise ?? 0),
      sub: data.accountingMonthLabel,
      tone: 'text-emerald-700',
    },
    {
      label: 'Total Outstanding',
      value: formatINR(kpis.totalOutstandingPaise ?? 0),
      sub: `${kpis.pendingCustomersCount ?? 0} pending accounts`,
      tone: 'text-red-700',
    },
    {
      label: 'Cash Collected',
      value: formatINR(kpis.cashCollectedPaise ?? 0),
      sub: 'Selected period',
    },
    {
      label: 'UPI Collected',
      value: formatINR(kpis.upiCollectedPaise ?? 0),
      sub: 'Selected period',
      tone: 'text-blue-700',
    },
    {
      label: 'Pending Month Approvals',
      value: String(kpis.pendingApprovalsCount ?? 0),
      sub: 'Awaiting sign-off',
      tone: (kpis.pendingApprovalsCount ?? 0) > 0 ? 'text-amber-700' : 'text-slate-900',
    },
  ];

  const collectionRate =
    (kpis.monthlyBillingValuePaise ?? 0) > 0
      ? Math.min(
          100,
          Math.round(
            ((kpis.thisMonthCollectionsPaise ?? 0) /
              ((kpis.monthlyBillingValuePaise ?? 0) + (kpis.totalOutstandingPaise ?? 0))) *
              100
          )
        )
      : 0;

  return (
    <div className="space-y-6">
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-xs text-red-700 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={loadData}
            className="font-semibold underline cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Header & Date Range Filter */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Owner Dashboard — {sectionLabel}</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {data.accountingMonthLabel} · Today {data.todayFormatted} (IST) · Collection Efficiency {collectionRate}%
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
            {[
              { id: 'today', label: 'Today' },
              { id: 'yesterday', label: 'Yesterday' },
              { id: 'week', label: 'This Week' },
              { id: 'month', label: 'This Month' },
              { id: 'prev_month', label: 'Prev Month' },
              { id: 'custom', label: 'Custom' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRange(opt.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  range === opt.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {range === 'custom' && (
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              />
              <span className="text-xs text-slate-400">to</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              />
            </div>
          )}

          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* PostgreSQL & Google Sheets Connection Status Bar */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${
                data.connections?.postgres?.connected
                  ? 'bg-emerald-50 border-emerald-200'
                  : 'bg-amber-50 border-amber-200'
              }`}
            >
              <Database
                className={`w-4 h-4 ${
                  data.connections?.postgres?.connected ? 'text-emerald-700' : 'text-amber-700'
                }`}
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-900">
                  {data.connections?.postgres?.provider || 'PostgreSQL'}
                </span>
                {data.connections?.postgres?.connected ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                    Connected
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                    Preview Memory
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 font-mono truncate">
                {data.connections?.postgres?.connected
                  ? 'Permanent PostgreSQL verified '
                  : 'Non-persistent preview checked '}
                {data.connections?.postgres?.checkedAt
                  ? formatDateTimeIST(data.connections.postgres.checkedAt)
                  : 'on load'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('/owner/backup')}
            className="text-xs font-semibold text-slate-600 hover:text-slate-900 hover:underline cursor-pointer shrink-0"
          >
            DB Monitor →
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${
                data.connections?.googleSheets?.configured
                  ? data.connections.googleSheets.status === 'FAILED'
                    ? 'bg-red-50 border-red-200 text-red-700'
                    : 'bg-blue-50 border-blue-200 text-blue-700'
                  : 'bg-amber-50 border-amber-200 text-amber-700'
              }`}
            >
              <FileSpreadsheet className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-900">Google Sheets Backup</span>
                <span
                  className={`text-[11px] font-semibold font-mono ${
                    !data.connections?.googleSheets?.configured
                      ? 'text-amber-700'
                      : data.connections.googleSheets.status === 'FAILED'
                      ? 'text-red-700'
                      : data.connections.googleSheets.status === 'SUCCESS'
                      ? 'text-emerald-700'
                      : 'text-blue-700'
                  }`}
                >
                  {data.connections?.googleSheets?.configured
                    ? data.connections.googleSheets.status
                    : 'CREDENTIALS NOT SET'}
                </span>
                {data.connections?.googleSheets?.maskedSpreadsheetId && (
                  <span className="text-[10px] font-mono text-slate-400">
                    ({data.connections.googleSheets.maskedSpreadsheetId})
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 font-mono truncate">
                {data.connections?.googleSheets?.lastSuccessAt
                  ? `Last backup: ${formatDateTimeIST(data.connections.googleSheets.lastSuccessAt)}`
                  : 'No backup run yet'}
                {(data.connections?.googleSheets?.pendingCount ?? 0) > 0 &&
                  ` · ${data.connections?.googleSheets?.pendingCount} queued`}
                {(data.connections?.googleSheets?.failedCount ?? 0) > 0 &&
                  ` · ${data.connections?.googleSheets?.failedCount} failed`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {data.connections?.googleSheets?.configured && (
              <button
                type="button"
                disabled={syncingSheets}
                onClick={handleQuickSyncSheets}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${syncingSheets ? 'animate-spin' : ''}`} />
                {syncingSheets ? 'Syncing...' : 'Sync Now'}
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('/owner/backup')}
              className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
            >
              Backup &amp; Sync →
            </button>
          </div>
        </div>
      </div>

      {sheetsNotice && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2.5 text-xs font-medium text-emerald-800">
          {sheetsNotice}
        </div>
      )}

      {/* Dedicated Service Switcher */}
      <div className="bg-white border border-slate-200 rounded-xl p-2 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'SEPARATED' as const, label: 'Cable & Internet Separated', Icon: SplitSquareVertical },
            {
              id: 'CABLE' as const,
              label: `Cable TV Only (${cableSummary?.totalCustomers ?? 0})`,
              Icon: Tv,
            },
            {
              id: 'INTERNET' as const,
              label: `Internet Only (${internetSummary?.totalCustomers ?? 0})`,
              Icon: Wifi,
            },
            { id: 'ALL' as const, label: 'Combined Totals', Icon: Layers },
          ].map((tab) => {
            const Icon = tab.Icon;
            const active = viewMode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setViewMode(tab.id)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                  active
                    ? tab.id === 'CABLE'
                      ? 'bg-slate-900 text-white'
                      : tab.id === 'INTERNET'
                      ? 'bg-blue-700 text-white'
                      : 'bg-slate-800 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 px-2 text-xs">
          <button
            type="button"
            onClick={() => onNavigate('/owner/cable-customers')}
            className="font-semibold text-slate-700 hover:text-slate-900 hover:underline cursor-pointer"
          >
            Cable Customers →
          </button>
          <span className="text-slate-300">|</span>
          <button
            type="button"
            onClick={() => onNavigate('/owner/internet-customers')}
            className="font-semibold text-blue-700 hover:text-blue-900 hover:underline cursor-pointer"
          >
            Internet Customers →
          </button>
        </div>
      </div>

      {/* Submitted Worker Daily Collections Awaiting Owner Acceptance */}
      {sessionNotice && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 text-xs font-semibold text-emerald-800">
          {sessionNotice}
        </div>
      )}
      {data.submittedSessions && data.submittedSessions.length > 0 && (
        <div className="bg-blue-50/70 border border-blue-300 rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-blue-700" />
              <h2 className="text-sm font-bold text-slate-900">
                Worker Daily Collections Submitted for Acceptance ({data.submittedSessions.length})
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('/owner/workers')}
              className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
            >
              Open Worker Monitoring →
            </button>
          </div>
          <div className="divide-y divide-blue-200/60 bg-white border border-blue-200 rounded-xl">
            {data.submittedSessions.map((s) => (
              <div key={s.id} className="p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-sm text-slate-900">{s.worker.fullName}</span>
                    <span className="font-mono text-slate-600">Date: {s.sessionDate}</span>
                    <StatusText status={s.status} />
                  </div>
                  <p className="font-mono text-slate-700">
                    Cash {formatINR(s.cashTotalPaise)} · UPI {formatINR(s.upiTotalPaise)} · Total{' '}
                    <strong className="text-emerald-700">
                      {formatINR(s.cashTotalPaise + s.upiTotalPaise + s.pendingAmountPaise)}
                    </strong>{' '}
                    ({s.transactionCount + s.pendingApprovalCount} entries)
                    {s.pendingApprovalCount > 0 && (
                      <span className="text-amber-800 font-semibold">
                        {' '}
                        · Includes {s.pendingApprovalCount} pending entry(s)
                      </span>
                    )}
                  </p>
                  {s.notes && <p className="text-slate-600">Worker note: &ldquo;{s.notes}&rdquo;</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={sessionBusyId === s.id}
                    onClick={() => acceptSubmittedSession(s.id, s.worker.fullName)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {sessionBusyId === s.id ? 'Accepting...' : 'Accept Collection'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('/owner/workers')}
                    className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5 text-slate-500" />
                    Review
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* DEFAULT VIEW: Fully Separated Cable TV Dashboard + Internet Broadband Dashboard */}
      {viewMode === 'SEPARATED' && cableSummary && internetSummary ? (
        <div className="space-y-6">
          {renderServiceSectionPanel('CABLE', cableSummary)}
          {renderServiceSectionPanel('INTERNET', internetSummary)}
        </div>
      ) : (
        /* Focused Single-Service View (CABLE ONLY, INTERNET ONLY, or COMBINED) */
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
            {kpiCards.map((c) => (
              <div key={c.label} className="bg-white border border-slate-200 rounded-xl p-4">
                <p className="text-xs font-medium text-slate-500">{c.label}</p>
                <p className={`mt-1.5 text-xl font-bold font-mono tabular-nums ${c.tone || 'text-slate-900'}`}>
                  {c.value}
                </p>
                <p className="mt-1 text-xs text-slate-400">{c.sub}</p>
              </div>
            ))}
          </div>

          {/* Operational Sections for focused view */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Recent Collections ({sectionLabel})</h3>
                <button
                  type="button"
                  onClick={() => onNavigate('/owner/payments')}
                  className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                >
                  View Payment Register →
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Receipt</th>
                      <th className="px-4 py-2.5 font-semibold">Customer</th>
                      <th className="px-4 py-2.5 font-semibold">Method</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {recentTransactions.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-8 text-center text-xs text-slate-500">
                          No transactions in selected date range.
                        </td>
                      </tr>
                    ) : (
                      recentTransactions.map((tx) => {
                        const svcTag = renderServiceBadge(tx.customer.cableEnabled, tx.customer.internetEnabled);
                        return (
                          <tr key={tx.id} className="hover:bg-slate-50">
                            <td className="px-4 py-2.5">
                              <button
                                type="button"
                                onClick={() => onNavigate(`/owner/receipt/${tx.id}`)}
                                className="font-mono text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                              >
                                {tx.receiptNumber}
                              </button>
                              <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                                {formatDateTimeIST(tx.paymentDate)}
                              </div>
                            </td>
                            <td className="px-4 py-2.5">
                              <div className="font-medium text-slate-900">{tx.customer.name}</div>
                              <div className="text-xs text-slate-500 font-mono">
                                {tx.customer.customerCode}
                                {svcTag ? ` · ${svcTag}` : ''}
                              </div>
                            </td>
                            <td className="px-4 py-2.5 text-xs font-medium text-slate-700">{tx.method}</td>
                            <td className="px-4 py-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                              {formatINR(tx.amountPaise)}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Top Pending Payments ({sectionLabel})</h3>
                <button
                  type="button"
                  onClick={() => onNavigate('/owner/outstanding')}
                  className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                >
                  View All Outstanding →
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Customer</th>
                      <th className="px-4 py-2.5 font-semibold">Area</th>
                      <th className="px-4 py-2.5 font-semibold">Status</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Due Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pendingCustomers.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-8 text-center text-xs text-slate-500">
                          No pending payments in {sectionLabel}.
                        </td>
                      </tr>
                    ) : (
                      pendingCustomers.map((pc) => {
                        const svcTag = renderServiceBadge(pc.cableEnabled, pc.internetEnabled);
                        return (
                          <tr
                            key={pc.customerId}
                            onClick={() => onNavigate(`/owner/customers/${pc.customerId}`)}
                            className="hover:bg-slate-50 cursor-pointer"
                          >
                            <td className="px-4 py-2.5">
                              <div className="font-medium text-slate-900">{pc.name}</div>
                              <div className="text-xs text-slate-500 font-mono">
                                {pc.customerCode} · {pc.mobile}
                                {svcTag ? ` · ${svcTag}` : ''}
                              </div>
                            </td>
                            <td className="px-4 py-2.5 text-xs text-slate-600">{pc.area}</td>
                            <td className="px-4 py-2.5"><StatusText status={pc.status} /></td>
                            <td className="px-4 py-2.5 text-right font-mono font-bold text-red-700 tabular-nums">
                              <div>{formatINR(pc.remainingDuePaise)}</div>
                              {(pc.pendingMonths ?? 0) > 1 && (
                                <div className="text-[10px] font-normal text-slate-500">
                                  {pc.pendingMonths} mo pending
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Previous Monthly Accounts (June–November 2026) Dashboard Section */}
      {previousMonthsSummary && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center shrink-0 mt-0.5">
                <CalendarRange className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Previous Monthly Accounts — June–November 2026 ({sectionLabel})
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Cable TV (Aug–Nov 2026) &amp; Internet (Jun–Nov 2026) · {previousMonthsSummary.importedBillsCount} imported bill records ·{' '}
                  {previousMonthsSummary.completedBatchesCount} completed batch(es)
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigate('/owner/historical-import')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                Sync / Import Sheets
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/owner/previous-monthly-accounts')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
              >
                Open Previous Monthly Accounts
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {previousMonthsSummary.pendingBatchesCount > 0 && (
            <div className="mx-5 mt-4 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs text-slate-800 flex flex-wrap items-center justify-between gap-2">
              <span>
                <strong>{previousMonthsSummary.pendingBatchesCount} preview batch(es)</strong> awaiting Owner approval in Historical Import before posting into June–November 2026 accounts.
              </span>
              <button
                type="button"
                onClick={() => onNavigate('/owner/historical-import')}
                className="font-semibold text-blue-700 hover:underline cursor-pointer"
              >
                Review &amp; Approve →
              </button>
            </div>
          )}

          {previousMonthsSummary.importedBillsCount === 0 && previousMonthsSummary.pendingBatchesCount === 0 && (
            <div className="mx-5 mt-4 rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>
                  No June–November 2026 accounts imported yet. Open <strong>Sync / Import Sheets</strong>, click{' '}
                  <strong>Refresh &amp; Preview Cable Sheet</strong> (or upload Internet/Cable sheets), and approve the preview to populate all 6 previous months here.
                </span>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('/owner/historical-import')}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer shrink-0"
              >
                Import Google Sheets →
              </button>
            </div>
          )}

          <div className="p-5 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                <p className="text-[11px] font-medium text-slate-500">Total Billed (Jun–Nov)</p>
                <p className="mt-1 text-base font-bold font-mono text-slate-900 tabular-nums">
                  {formatINR(previousMonthsSummary.totalBilledPaise)}
                </p>
              </div>
              <div className="rounded-lg bg-emerald-50/60 border border-emerald-200 p-3">
                <p className="text-[11px] font-medium text-emerald-800">Total Collected</p>
                <p className="mt-1 text-base font-bold font-mono text-emerald-700 tabular-nums">
                  {formatINR(previousMonthsSummary.totalPaidPaise)}
                </p>
              </div>
              <div className="rounded-lg bg-red-50/60 border border-red-200 p-3">
                <p className="text-[11px] font-medium text-red-800">Unpaid Carried Forward</p>
                <p className="mt-1 text-base font-bold font-mono text-red-700 tabular-nums">
                  {formatINR(previousMonthsSummary.totalUnpaidPaise)}
                </p>
              </div>
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                <p className="text-[11px] font-medium text-slate-500">Cable (Aug–Nov)</p>
                <p className="mt-1 text-xs font-bold font-mono text-slate-900 tabular-nums">
                  Paid {formatINR(previousMonthsSummary.cablePaidPaise)}
                </p>
                <p className="text-[11px] font-mono text-red-700 tabular-nums">
                  Due {formatINR(previousMonthsSummary.cableUnpaidPaise)}
                </p>
              </div>
              <div className="rounded-lg bg-blue-50/60 border border-blue-200 p-3">
                <p className="text-[11px] font-medium text-blue-900">Internet (Jun–Nov)</p>
                <p className="mt-1 text-xs font-bold font-mono text-blue-900 tabular-nums">
                  Paid {formatINR(previousMonthsSummary.internetPaidPaise)}
                </p>
                <p className="text-[11px] font-mono text-red-700 tabular-nums">
                  Due {formatINR(previousMonthsSummary.internetUnpaidPaise)}
                </p>
              </div>
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                <p className="text-[11px] font-medium text-slate-500">Collectors &amp; DA</p>
                <p className="mt-1 text-[11px] font-mono text-slate-800 tabular-nums">
                  B: {formatINR(previousMonthsSummary.balajiPaidPaise)}
                </p>
                <p className="text-[11px] font-mono text-slate-800 tabular-nums">
                  N: {formatINR(previousMonthsSummary.nitheeshPaidPaise)} · DA: {previousMonthsSummary.deactivatedCount}
                </p>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Month</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Cable Paid / Due</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Internet Paid / Due</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Total Collected</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Unpaid Due</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Bills (Paid / Unpaid / DA)</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Drill-Down</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {previousMonthsSummary.months.map((m) => (
                    <tr
                      key={m.accountingMonth}
                      onClick={() => onNavigate(`/owner/previous-monthly-accounts?month=${encodeURIComponent(m.accountingMonth)}`)}
                      className="hover:bg-slate-50 cursor-pointer"
                    >
                      <td className="px-4 py-2.5 font-semibold text-slate-900">{m.monthLabel}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {!m.cableAllowed ? (
                          <span className="text-slate-400">Not included (Aug–Nov)</span>
                        ) : (
                          <span>
                            <span className="text-emerald-700">{formatINR(m.cablePaidPaise)}</span>
                            <span className="text-slate-400"> / </span>
                            <span className="text-red-700">{formatINR(m.cableUnpaidPaise)}</span>
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        <span className="text-emerald-700">{formatINR(m.internetPaidPaise)}</span>
                        <span className="text-slate-400"> / </span>
                        <span className="text-red-700">{formatINR(m.internetUnpaidPaise)}</span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold text-emerald-700 tabular-nums">
                        {formatINR(m.totalPaidPaise)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-bold text-red-700 tabular-nums">
                        {formatINR(m.totalUnpaidPaise)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-slate-600 tabular-nums">
                        {m.billsCount} ({m.paidCount}P / {m.unpaidCount}U / {m.deactivatedCount}DA)
                      </td>
                      <td className="px-4 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() =>
                            onNavigate(`/owner/previous-monthly-accounts?month=${encodeURIComponent(m.accountingMonth)}`)
                          }
                          className="px-2.5 py-1 text-xs font-medium text-blue-700 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                        >
                          View Month →
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* Overdue Customers Section with Pending Month Filters (1 / 2 / 3 / 4+ months) */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Overdue Customers — Cumulative Balances ({sectionLabel})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Unpaid balances accumulate across months · Showing {filteredOverdueCustomers.length} of {overdueSummary.all} overdue accounts · Total{' '}
              <span className="font-mono font-semibold text-red-700 tabular-nums">
                {formatINR(filteredOverdueCustomers.reduce((s, c) => s + c.totalOutstandingPaise, 0))}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
              {[
                { id: 'ALL' as const, label: `All (${overdueSummary.all})` },
                { id: '1' as const, label: `1 month (${overdueSummary.m1})` },
                { id: '2' as const, label: `2 months (${overdueSummary.m2})` },
                { id: '3' as const, label: `3 months (${overdueSummary.m3})` },
                { id: '4+' as const, label: `4+ months (${overdueSummary.m4Plus})` },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setOverdueFilter(opt.id)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    overdueFilter === opt.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => onNavigate('/owner/outstanding')}
              className="text-xs font-semibold text-blue-700 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              Manage Outstanding →
            </button>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[380px] overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Customer</th>
                <th className="px-4 py-2.5 font-semibold">Phone Number</th>
                <th className="px-4 py-2.5 font-semibold">Pending Months</th>
                <th className="px-4 py-2.5 font-semibold">Oldest Unpaid Month</th>
                <th className="px-4 py-2.5 font-semibold">Latest Payment Date</th>
                <th className="px-4 py-2.5 font-semibold text-right">Total Outstanding</th>
                <th className="px-4 py-2.5 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredOverdueCustomers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    {overdueFilter === 'ALL'
                      ? `No overdue customers in ${sectionLabel}.`
                      : `No customers with ${overdueFilter === '4+' ? '4 or more' : overdueFilter} pending month(s).`}
                  </td>
                </tr>
              ) : (
                filteredOverdueCustomers.slice(0, 50).map((oc) => {
                  const svcTag = renderServiceBadge(oc.cableEnabled, oc.internetEnabled);
                  return (
                    <tr
                      key={oc.customerId}
                      onClick={() => onNavigate(`/owner/customers/${oc.customerId}`)}
                      className="hover:bg-slate-50 cursor-pointer"
                    >
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-slate-900">{oc.name}</div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {oc.customerCode} · {oc.area}
                          {svcTag ? ` · ${svcTag}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-700 tabular-nums">{oc.mobile}</td>
                      <td className="px-4 py-2.5 font-mono font-semibold text-slate-900 tabular-nums">
                        {oc.pendingMonths} {oc.pendingMonths === 1 ? 'month' : 'months'}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700">{oc.oldestUnpaidMonthLabel}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-600 tabular-nums">
                        {oc.latestPaymentDate ? formatDateTimeIST(oc.latestPaymentDate).split(',')[0] : 'No payments yet'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-bold text-red-700 tabular-nums">
                        {formatINR(oc.totalOutstandingPaise)}
                      </td>
                      <td className="px-4 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => onNavigate(`/owner/customers/${oc.customerId}`)}
                          className="px-2.5 py-1 text-xs font-medium text-blue-700 border border-slate-300 rounded hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Profile
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Charts Row: Cable vs Internet Comparison + Daily Collections */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {cableVsInternetComparison.length > 0 && viewMode !== 'CABLE' && viewMode !== 'INTERNET' ? (
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Cable TV vs Internet Financial Comparison</h3>
                <p className="text-xs text-slate-500">Side-by-side Total Amount, Active Amount, Collected &amp; Due (₹)</p>
              </div>
              <IndianRupee className="w-4 h-4 text-slate-400" />
            </div>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={cableVsInternetComparison}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="metric" tick={{ fontSize: 11, fill: '#64748B' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                  <Tooltip formatter={(val: unknown) => `₹${Number(val).toLocaleString('en-IN')}`} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="cable" name="Cable TV" fill="#0F172A" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="internet" name="Internet" fill="#1D4ED8" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Monthly Billing, Collections &amp; Outstanding</h3>
                <p className="text-xs text-slate-500">Month-over-month financial trajectory (₹)</p>
              </div>
              <IndianRupee className="w-4 h-4 text-slate-400" />
            </div>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={monthlyTrend}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748B' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                  <Tooltip formatter={(val: unknown) => `₹${Number(val).toLocaleString('en-IN')}`} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Line type="monotone" dataKey="billed" name="Billed" stroke="#1D4ED8" strokeWidth={2} dot={{ r: 4 }} />
                  <Line type="monotone" dataKey="collected" name="Collected" stroke="#059669" strokeWidth={2} dot={{ r: 4 }} />
                  <Line type="monotone" dataKey="outstanding" name="Outstanding" stroke="#DC2626" strokeWidth={2} dot={{ r: 4 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Daily Collections (14 Days)</h3>
              <p className="text-xs text-slate-500">Cash vs UPI collected in ₹ ({sectionLabel})</p>
            </div>
            <Calendar className="w-4 h-4 text-slate-400" />
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dailyCollections}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748B' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                <Tooltip formatter={(val: unknown) => `₹${Number(val).toLocaleString('en-IN')}`} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="cash" name="Cash" stackId="a" fill="#059669" radius={[0, 0, 0, 0]} />
                <Bar dataKey="upi" name="UPI" stackId="a" fill="#1D4ED8" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Secondary Breakdown Charts Row */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h3 className="text-sm font-semibold text-slate-900">Cash vs UPI Share</h3>
          <p className="text-xs text-slate-500 mb-3">Selected period split (₹)</p>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={cashVsUpi} dataKey="value" nameKey="name" innerRadius={46} outerRadius={72} paddingAngle={3}>
                  {cashVsUpi.map((_, i) => (
                    <Cell key={i} fill={i === 0 ? '#059669' : '#1D4ED8'} />
                  ))}
                </Pie>
                <Tooltip formatter={(val: unknown) => `₹${Number(val).toLocaleString('en-IN')}`} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h3 className="text-sm font-semibold text-slate-900">Cable vs Internet Billed Mix</h3>
          <p className="text-xs text-slate-500 mb-3">{data.accountingMonthLabel} active billing (₹)</p>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={cableVsInternet} dataKey="value" nameKey="name" innerRadius={46} outerRadius={72} paddingAngle={3}>
                  {cableVsInternet.map((_, i) => (
                    <Cell key={i} fill={i === 0 ? '#0F172A' : '#1D4ED8'} />
                  ))}
                </Pie>
                <Tooltip formatter={(val: unknown) => `₹${Number(val).toLocaleString('en-IN')}`} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h3 className="text-sm font-semibold text-slate-900">Customer Payment Status</h3>
          <p className="text-xs text-slate-500 mb-3">Invoice status counts ({sectionLabel})</p>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={paymentStatusChart} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis type="number" tick={{ fontSize: 11, fill: '#64748B' }} />
                <YAxis dataKey="status" type="category" width={72} tick={{ fontSize: 11, fill: '#475569' }} />
                <Tooltip />
                <Bar dataKey="count" name="Customers" radius={[0, 4, 4, 0]}>
                  {paymentStatusChart.map((_, i) => (
                    <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Bottom Row: Worker Activity (Cable vs Internet Separated) + Renewals & Registrations */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Worker Activity — Cable TV vs Internet</h3>
              <p className="text-xs text-slate-500">Collections split by service for today and {data.accountingMonthLabel}</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('/owner/workers')}
              className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
            >
              Monitor →
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {workerActivity.map((w) => (
              <div key={w.id} className="py-3 first:pt-0 last:pb-0 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900">{w.fullName}</span>
                  <div className="text-xs text-slate-500 font-mono tabular-nums">
                    Today Total: <span className="font-bold text-emerald-700">{formatINR(w.todayTotalPaise)}</span> · Month:{' '}
                    <span className="font-semibold text-slate-800">{formatINR(w.monthTotalPaise)}</span>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                      <Tv className="w-3.5 h-3.5" /> Cable TV
                    </span>
                    <span className="font-mono text-slate-700 tabular-nums">
                      Today {formatINR(w.cableTodayPaise ?? 0)} ({w.cableTodayCount ?? 0}) · Mo {formatINR(w.cableMonthPaise ?? 0)}
                    </span>
                  </div>
                  <div className="rounded-lg bg-blue-50/60 border border-blue-200 px-3 py-2 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-blue-900">
                      <Wifi className="w-3.5 h-3.5" /> Internet
                    </span>
                    <span className="font-mono text-blue-900 tabular-nums">
                      Today {formatINR(w.internetTodayPaise ?? 0)} ({w.internetTodayCount ?? 0}) · Mo {formatINR(w.internetMonthPaise ?? 0)}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 mb-2">Upcoming Internet Renewals</h3>
            <div className="divide-y divide-slate-100 text-xs">
              {upcomingRenewals.length === 0 ? (
                <p className="text-slate-500 py-2">No internet renewals due in the next 15 days.</p>
              ) : (
                upcomingRenewals.map((r) => (
                  <div key={r.id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-medium text-slate-900">{r.name}</p>
                      <p className="text-slate-500">{r.planName} · {r.renewalDate}</p>
                    </div>
                    <span className="font-mono font-semibold text-slate-800 tabular-nums">
                      {formatINR(r.monthlyTotalPaise)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900 mb-2">Recent Registrations</h3>
            <div className="divide-y divide-slate-100 text-xs">
              {recentRegistrations.length === 0 ? (
                <p className="text-slate-500 py-2">No recent registrations in {sectionLabel}.</p>
              ) : (
                recentRegistrations.slice(0, 4).map((reg) => {
                  const svcTag = renderServiceBadge(reg.cableEnabled, reg.internetEnabled);
                  return (
                    <div key={reg.id} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <p className="font-medium text-slate-900">{reg.name}</p>
                        <p className="text-slate-500 font-mono">
                          {reg.customerCode} · {reg.area}
                          {svcTag ? ` · ${svcTag}` : ''}
                        </p>
                      </div>
                      <span className="text-slate-500 font-mono">{reg.registrationDate}</span>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
