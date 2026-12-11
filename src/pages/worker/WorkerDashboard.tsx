import React, { useEffect, useState } from 'react';
import { AlertCircle, CalendarCheck, CalendarClock, CheckCircle2, Clock, CloudUpload, Database, IndianRupee, Layers, MessageSquare, Search, Send, SplitSquareVertical, Tv, Wifi } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatDateTimeIST, formatINR, getISTParts } from '../../shared/date.ts';
import { type WhatsAppCustomerContext } from '../../shared/whatsapp.ts';
import {
  getOfflineQueue,
  markOfflineQueueError,
  removeFromOfflineQueue,
  type QueuedCollection,
} from '../../lib/offlineQueue.ts';
import { useOnlineStatus } from '../../hooks/useOnlineStatus.ts';
import { StatusText } from '../../components/ui/StatusText.tsx';
import { WhatsAppComposerModal } from '../../components/WhatsAppComposerModal.tsx';

type ViewMode = 'SEPARATED' | 'CABLE' | 'INTERNET' | 'ALL';

interface WorkerCollectionRow {
  id: number;
  receiptNumber: string;
  amountPaise: number;
  method: string;
  paymentDate: string;
  customer: {
    id: number;
    customerCode: string;
    name: string;
    area: string;
    cableEnabled?: boolean;
    internetEnabled?: boolean;
  };
}

interface ServiceBreakdownStats {
  totalCustomers: number;
  activeCustomers: number;
  inactiveCustomers: number;
  totalPlanAmountPaise: number;
  activeAmountPaise: number;
  inactiveAmountPaise: number;
  outstandingPaise: number;
  todayTotalPaise: number;
  todayCashPaise: number;
  todayUpiPaise: number;
  todayTransactionsCount: number;
  monthTotalPaise: number;
  pendingCount: number;
  recentCollections?: WorkerCollectionRow[];
}

interface WorkerDashboardData {
  service?: 'ALL' | 'CABLE' | 'INTERNET';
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
  };
  serviceBreakdown?: {
    cable: ServiceBreakdownStats;
    internet: ServiceBreakdownStats;
  };
  kpis: {
    totalCustomers?: number;
    activeCustomers?: number;
    totalPlanAmountPaise?: number;
    activeAmountPaise?: number;
    totalOutstandingPaise?: number;
    todayTotalPaise: number;
    todayCashPaise: number;
    todayUpiPaise: number;
    todayTransactionsCount: number;
    remainingAssignedCustomers: number;
    monthTotalPaise: number;
  };
  sessionStatus: string;
  todaySession?: {
    id: number | null;
    sessionDate: string;
    status: string;
    cashTotalPaise: number;
    upiTotalPaise: number;
    transactionCount: number;
    pendingApprovalCount: number;
    pendingApprovalAmountPaise: number;
    totalEnteredCount: number;
    totalEnteredPaise: number;
    submittedAt: string | null;
    verifiedAt: string | null;
    verifiedBy: { id: number; fullName: string } | null;
    notes: string | null;
  };
  recentCollections: WorkerCollectionRow[];
}

interface RollingDueCustomerItem {
  id: number;
  customerCode: string;
  name: string;
  mobile: string;
  area: string;
  whatsappConsent: boolean;
  lastPaymentAmountPaise: number | null;
  lastPaymentMethod: string | null;
  lastPaymentFormatted: string;
  nextPaymentDueFormatted: string;
  dueBucket: 'OVERDUE' | 'DUE_TODAY' | 'DUE_SOON' | 'DUE_IN_3_DAYS';
  remainingDuePaise: number;
  serviceLabel?: string;
  messageText: string;
  clickToChatUrl: string | null;
}

interface RollingDueResponse {
  dueToday: RollingDueCustomerItem[];
  dueIn3Days: RollingDueCustomerItem[];
  upcomingCollectionDue: RollingDueCustomerItem[];
}

interface MonthlyPendingPreviewRow {
  customerId: number;
  customerCode: string;
  customerName: string;
  mobile: string;
  area: string;
  remainingDuePaise: number;
  pendingMonths: number;
  pendingMonthsList?: Array<{ accountingMonth: string; monthLabel: string; remainingDuePaise: number }>;
  status: string;
}

export const WorkerDashboard: React.FC<{ onNavigate: (path: string) => void }> = ({ onNavigate }) => {
  const isOnline = useOnlineStatus();
  const [viewMode, setViewMode] = useState<ViewMode>('SEPARATED');
  const [data, setData] = useState<WorkerDashboardData | null>(null);
  const [rollingDue, setRollingDue] = useState<RollingDueResponse | null>(null);
  const [pendingPreview, setPendingPreview] = useState<MonthlyPendingPreviewRow[]>([]);
  const [pendingCounts, setPendingCounts] = useState({ allCount: 0, pendingCount: 0, paidCount: 0 });
  const [pendingQuickFilter, setPendingQuickFilter] = useState<'ALL' | 'PENDING' | 'PAID'>('ALL');
  const [queue, setQueue] = useState<QueuedCollection[]>(getOfflineQueue());
  const [syncing, setSyncing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [waCustomer, setWaCustomer] = useState<WhatsAppCustomerContext | null>(null);
  const [handoverNote, setHandoverNote] = useState('');
  const [submittingDay, setSubmittingDay] = useState(false);
  const [submitNotice, setSubmitNotice] = useState('');

  const apiService = viewMode === 'SEPARATED' ? 'ALL' : viewMode;

  const load = () => {
    setLoading(true);
    setError('');
    const currMonth = getISTParts().yearMonth;
    Promise.all([
      apiFetch<WorkerDashboardData>(`/api/dashboard/worker?service=${apiService}`),
      apiFetch<RollingDueResponse>(`/api/whatsapp/rolling-due-reminders?service=${apiService}`).catch(() => null),
      apiFetch<{
        records: MonthlyPendingPreviewRow[];
        summaryCounts?: { allCount: number; pendingCount: number; paidCount: number };
      }>(`/api/ledger/outstanding?month=${currMonth}&filter=ALL&sortBy=highest_due&service=${apiService}`).catch(() => ({
        records: [],
        summaryCounts: { allCount: 0, pendingCount: 0, paidCount: 0 },
      })),
    ])
      .then(([res, rollingRes, pendingRes]) => {
        if (!res || typeof res !== 'object' || !res.kpis) {
          throw new Error('Invalid worker dashboard response');
        }
        setData(res);
        setRollingDue(rollingRes);
        setPendingPreview(pendingRes?.records || []);
        if (pendingRes?.summaryCounts) setPendingCounts(pendingRes.summaryCounts);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load dashboard');
      })
      .finally(() => setLoading(false));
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
    load();
  }, [apiService, istDateKey]);

  const syncQueue = async () => {
    if (!isOnline || queue.length === 0) return;
    setSyncing(true);
    for (const item of queue) {
      try {
        await apiFetch('/api/payments', {
          method: 'POST',
          body: JSON.stringify({
            customerId: item.customerId,
            amountRupees: item.amountRupees,
            method: item.method,
            upiReference: item.upiReference,
            paymentDate: item.paymentDate,
            remarks: item.remarks,
            idempotencyKey: item.idempotencyKey,
          }),
        });
        removeFromOfflineQueue(item.idempotencyKey);
      } catch (err) {
        markOfflineQueueError(item.idempotencyKey, err instanceof Error ? err.message : 'Sync failed');
      }
    }
    setQueue(getOfflineQueue());
    setSyncing(false);
    load();
  };

  const submitTodayCollection = async () => {
    setSubmittingDay(true);
    setError('');
    setSubmitNotice('');
    try {
      await apiFetch('/api/payments/sessions/submit-today', {
        method: 'POST',
        body: JSON.stringify({
          date: data?.todaySession?.sessionDate,
          notes: handoverNote.trim() || undefined,
        }),
      });
      setSubmitNotice("Today's collection submitted to Owner for acceptance.");
      setHandoverNote('');
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit today's collection");
    } finally {
      setSubmittingDay(false);
    }
  };

  if (loading && !data) {
    return <div className="bg-white border border-slate-200 rounded-2xl p-8 text-sm text-slate-500">Loading worker dashboard...</div>;
  }

  if (error && !data) {
    return (
      <div className="bg-white border border-red-200 rounded-2xl p-6 text-sm text-red-700 flex items-center justify-between gap-3">
        <span>{error}</span>
        <button
          type="button"
          onClick={load}
          className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer shrink-0"
        >
          Retry
        </button>
      </div>
    );
  }

  const recentCollections = data?.recentCollections ?? [];
  const cableStats = data?.serviceBreakdown?.cable;
  const internetStats = data?.serviceBreakdown?.internet;

  const renderWorkerServiceCard = (kind: 'CABLE' | 'INTERNET', stats: ServiceBreakdownStats) => {
    const isCable = kind === 'CABLE';
    return (
      <div
        className={`bg-white border rounded-2xl overflow-hidden ${
          isCable ? 'border-slate-300' : 'border-blue-200'
        }`}
      >
        <div
          className={`px-4 py-3 flex items-center justify-between text-white ${
            isCable ? 'bg-slate-900' : 'bg-blue-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {isCable ? <Tv className="w-4 h-4" /> : <Wifi className="w-4 h-4" />}
            <div>
              <h2 className="text-sm font-bold">
                {isCable ? 'Cable TV Section' : 'Internet Broadband Section'}
              </h2>
              <p className="text-[11px] opacity-80">
                {stats.totalCustomers} total · {stats.activeCustomers} active · {stats.inactiveCustomers} inactive
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setViewMode(isCable ? 'CABLE' : 'INTERNET')}
            className="px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-white/15 hover:bg-white/25 cursor-pointer"
          >
            Focus →
          </button>
        </div>

        <div className="p-4 grid grid-cols-2 sm:grid-cols-3 gap-3">
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
            <p className="text-[11px] text-slate-500">
              {isCable ? 'Total Box Amount' : 'Total Plan Amount'}
            </p>
            <p className="mt-0.5 text-base font-bold font-mono text-slate-900 tabular-nums">
              {formatINR(stats.totalPlanAmountPaise)}
            </p>
          </div>
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
            <p className="text-[11px] text-slate-500">
              {isCable ? 'Active Box Amount' : 'Active Plan Amount'}
            </p>
            <p className="mt-0.5 text-base font-bold font-mono text-slate-900 tabular-nums">
              {formatINR(stats.activeAmountPaise)}
            </p>
          </div>
          <div className="rounded-xl bg-red-50/50 border border-red-200 p-3">
            <p className="text-[11px] text-red-800">Pending Due ({stats.pendingCount})</p>
            <p className="mt-0.5 text-base font-bold font-mono text-red-700 tabular-nums">
              {formatINR(stats.outstandingPaise)}
            </p>
          </div>

          <div className="rounded-xl bg-emerald-50/50 border border-emerald-200 p-3">
            <p className="text-[11px] text-emerald-800">Today&apos;s Collection</p>
            <p className="mt-0.5 text-base font-bold font-mono text-emerald-700 tabular-nums">
              {formatINR(stats.todayTotalPaise)}
            </p>
            <p className="text-[10px] font-mono text-slate-500 mt-0.5">
              Cash {formatINR(stats.todayCashPaise)} · UPI {formatINR(stats.todayUpiPaise)}
            </p>
          </div>

          <div className="rounded-xl bg-white border border-slate-200 p-3">
            <p className="text-[11px] text-slate-500">This Month Collected</p>
            <p className="mt-0.5 text-base font-bold font-mono text-slate-900 tabular-nums">
              {formatINR(stats.monthTotalPaise)}
            </p>
          </div>

          <div className="rounded-xl bg-white border border-slate-200 p-3">
            <p className="text-[11px] text-slate-500">Today&apos;s Txns</p>
            <p className="mt-0.5 text-base font-bold font-mono text-slate-900 tabular-nums">
              {stats.todayTransactionsCount}
            </p>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-xs text-red-700 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button type="button" onClick={load} className="font-semibold underline cursor-pointer shrink-0">
            Retry
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Field Collection Home{' '}
            {viewMode === 'CABLE'
              ? '— Cable TV'
              : viewMode === 'INTERNET'
              ? '— Internet'
              : viewMode === 'SEPARATED'
              ? '— Cable & Internet Separated'
              : ''}
          </h1>
          <p className="text-xs text-slate-500">
            {data?.accountingMonthLabel} · Today {data?.todayFormatted} (IST)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {data?.connections?.postgres?.connected && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
              <Database className="w-3.5 h-3.5" />
              {data.connections.postgres.provider} Connected
            </span>
          )}
          {data && <StatusText status={data.sessionStatus} />}
        </div>
      </div>

      {/* Cable TV vs Internet Section Tabs */}
      <div className="bg-white border border-slate-200 rounded-2xl p-2 flex flex-wrap items-center gap-1.5">
        {[
          { id: 'SEPARATED' as const, label: 'Cable & Internet Separated', Icon: SplitSquareVertical },
          { id: 'CABLE' as const, label: `Cable TV (${cableStats?.totalCustomers ?? 0})`, Icon: Tv },
          { id: 'INTERNET' as const, label: `Internet (${internetStats?.totalCustomers ?? 0})`, Icon: Wifi },
          { id: 'ALL' as const, label: 'Combined Totals', Icon: Layers },
        ].map((tab) => {
          const Icon = tab.Icon;
          const active = viewMode === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setViewMode(tab.id)}
              className={`min-h-[40px] inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-xl cursor-pointer transition-colors ${
                active
                  ? tab.id === 'INTERNET'
                    ? 'bg-blue-700 text-white'
                    : 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Offline Pending Sync Queue Banner */}
      {queue.length > 0 && (
        <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-amber-900">
              {queue.length} Offline Collection(s) Pending Sync
            </p>
            <p className="text-xs text-amber-800">
              Stored locally with unique idempotency keys. Not confirmed until synced to the server.
            </p>
          </div>
          <button
            type="button"
            disabled={!isOnline || syncing}
            onClick={syncQueue}
            className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-amber-700 rounded-xl hover:bg-amber-800 disabled:opacity-50 cursor-pointer"
          >
            <CloudUpload className="w-4 h-4" />
            {syncing ? 'Syncing...' : isOnline ? 'Sync Now' : 'Waiting for Network'}
          </button>
        </div>
      )}

      {/* Submit Today's Collection to Owner Card */}
      {submitNotice && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl px-4 py-3 text-xs font-medium text-emerald-800">
          {submitNotice}
        </div>
      )}
      {data?.todaySession && (
        <div
          className={`rounded-2xl border p-4 space-y-3 ${
            data.todaySession.status === 'VERIFIED'
              ? 'bg-emerald-50/60 border-emerald-300'
              : data.todaySession.status === 'SUBMITTED'
              ? 'bg-blue-50/60 border-blue-300'
              : 'bg-white border-slate-300'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                {data.todaySession.status === 'VERIFIED' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                ) : data.todaySession.status === 'SUBMITTED' ? (
                  <Clock className="w-4 h-4 text-blue-700" />
                ) : (
                  <Send className="w-4 h-4 text-slate-700" />
                )}
                <h2 className="text-sm font-bold text-slate-900">
                  Today&apos;s Collection Submission ({data.todayFormatted})
                </h2>
                <StatusText status={data.todaySession.status} />
              </div>
              <p className="text-xs text-slate-600 font-mono">
                Cash {formatINR(data.todaySession.cashTotalPaise)} · UPI {formatINR(data.todaySession.upiTotalPaise)} · Total{' '}
                <strong>{formatINR(data.todaySession.totalEnteredPaise)}</strong> ({data.todaySession.totalEnteredCount} entries)
                {data.todaySession.pendingApprovalCount > 0 && (
                  <span className="text-amber-800 font-semibold">
                    {' '}
                    · {data.todaySession.pendingApprovalCount} awaiting approval
                  </span>
                )}
              </p>
              {data.todaySession.status === 'SUBMITTED' && data.todaySession.submittedAt && (
                <p className="text-xs text-blue-800">
                  Submitted to Owner at {formatDateTimeIST(data.todaySession.submittedAt)} — waiting for Owner acceptance.
                </p>
              )}
              {data.todaySession.status === 'VERIFIED' && (
                <p className="text-xs text-emerald-800">
                  Accepted &amp; Verified by {data.todaySession.verifiedBy?.fullName || 'Owner'}
                  {data.todaySession.verifiedAt ? ` on ${formatDateTimeIST(data.todaySession.verifiedAt)}` : ''}.
                </p>
              )}
              {data.todaySession.notes && (
                <p className="text-xs text-slate-600">Note: {data.todaySession.notes}</p>
              )}
            </div>

            {data.todaySession.totalEnteredCount > 0 && data.todaySession.status !== 'VERIFIED' && (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={handoverNote}
                  onChange={(e) => setHandoverNote(e.target.value)}
                  placeholder="Optional cash handover note..."
                  className="min-h-[40px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl w-52"
                />
                <button
                  type="button"
                  disabled={submittingDay}
                  onClick={submitTodayCollection}
                  className={`min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white rounded-xl cursor-pointer disabled:opacity-50 ${
                    data.todaySession.status === 'SUBMITTED'
                      ? 'bg-blue-700 hover:bg-blue-800'
                      : 'bg-slate-900 hover:bg-slate-800'
                  }`}
                >
                  <Send className="w-3.5 h-3.5" />
                  {submittingDay
                    ? 'Submitting...'
                    : data.todaySession.status === 'SUBMITTED'
                    ? 'Re-submit Today Collection'
                    : "Submit Today's Collection"}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* DEFAULT SEPARATED VIEW: Full Cable TV Card + Full Internet Broadband Card */}
      {viewMode === 'SEPARATED' && cableStats && internetStats ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {renderWorkerServiceCard('CABLE', cableStats)}
          {renderWorkerServiceCard('INTERNET', internetStats)}
        </div>
      ) : (
        data?.kpis && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <p className="text-xs text-slate-500">
                {viewMode === 'CABLE' ? 'Total Box Amount' : viewMode === 'INTERNET' ? 'Total Plan Amount' : 'Total Plan Amount'}
              </p>
              <p className="mt-1 text-xl font-bold font-mono text-slate-900 tabular-nums">
                {formatINR(data.kpis.totalPlanAmountPaise ?? 0)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <p className="text-xs text-slate-500">
                {viewMode === 'CABLE' ? 'Active Box Amount' : viewMode === 'INTERNET' ? 'Active Plan Amount' : 'Active Monthly Billing'}
              </p>
              <p className="mt-1 text-xl font-bold font-mono text-slate-900 tabular-nums">
                {formatINR(data.kpis.activeAmountPaise ?? 0)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <p className="text-xs text-slate-500">Pending Due ({data.kpis.remainingAssignedCustomers})</p>
              <p className="mt-1 text-xl font-bold font-mono text-red-700 tabular-nums">
                {formatINR(data.kpis.totalOutstandingPaise ?? 0)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <p className="text-xs text-slate-500">Today&apos;s Collection</p>
              <p className="mt-1 text-xl font-bold font-mono text-emerald-700 tabular-nums">
                {formatINR(data.kpis.todayTotalPaise ?? 0)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <p className="text-xs text-slate-500">Cash Collected</p>
              <p className="mt-1 text-xl font-bold font-mono text-slate-900 tabular-nums">
                {formatINR(data.kpis.todayCashPaise ?? 0)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <p className="text-xs text-slate-500">UPI Collected</p>
              <p className="mt-1 text-xl font-bold font-mono text-blue-700 tabular-nums">
                {formatINR(data.kpis.todayUpiPaise ?? 0)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <p className="text-xs text-slate-500">Today&apos;s Transactions</p>
              <p className="mt-1 text-xl font-bold font-mono text-slate-900 tabular-nums">
                {data.kpis.todayTransactionsCount ?? 0}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <p className="text-xs text-slate-500">Monthly Total</p>
              <p className="mt-1 text-xl font-bold font-mono text-slate-900 tabular-nums">
                {formatINR(data.kpis.monthTotalPaise ?? 0)}
              </p>
            </div>
          </div>
        )
      )}

      {/* Main Quick Actions (>= 48px touch targets) */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <button
          type="button"
          onClick={() => onNavigate('/worker/collect')}
          className="min-h-[56px] flex items-center justify-center gap-2 px-3 py-3 bg-blue-700 text-white font-semibold text-sm rounded-2xl hover:bg-blue-800 cursor-pointer"
        >
          <IndianRupee className="w-5 h-5" />
          Record Payment
        </button>
        <button
          type="button"
          onClick={() => onNavigate('/worker/pending')}
          className="min-h-[56px] flex items-center justify-center gap-2 px-3 py-3 bg-red-50 border border-red-300 text-red-900 font-semibold text-sm rounded-2xl hover:bg-red-100 cursor-pointer"
        >
          <AlertCircle className="w-5 h-5 text-red-700" />
          Monthly Pending
        </button>
        <button
          type="button"
          onClick={() => onNavigate('/worker/search')}
          className="min-h-[56px] flex items-center justify-center gap-2 px-3 py-3 bg-white border border-slate-300 text-slate-900 font-semibold text-sm rounded-2xl hover:bg-slate-50 cursor-pointer"
        >
          <Search className="w-5 h-5 text-blue-700" />
          Search Customer
        </button>
        <button
          type="button"
          onClick={() => onNavigate('/worker/whatsapp')}
          className="min-h-[56px] flex items-center justify-center gap-2 px-3 py-3 bg-emerald-50 border border-emerald-300 text-emerald-900 font-semibold text-sm rounded-2xl hover:bg-emerald-100 cursor-pointer"
        >
          <MessageSquare className="w-5 h-5 text-emerald-700" />
          WhatsApp Pending
        </button>
        <button
          type="button"
          onClick={() => onNavigate('/worker/today')}
          className="min-h-[56px] flex items-center justify-center gap-2 px-3 py-3 bg-white border border-slate-300 text-slate-900 font-semibold text-sm rounded-2xl hover:bg-slate-50 cursor-pointer col-span-2 lg:col-span-1"
        >
          <CalendarCheck className="w-5 h-5 text-emerald-700" />
          Today&apos;s List
        </button>
      </div>

      {/* Monthly Pending Balance — All Customers Section */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-700" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Monthly Pending Balance — All Customers ({pendingCounts.allCount})
              </h2>
              <p className="text-[11px] text-slate-500">
                Shows paid status and how many months are pending for every customer
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'ALL' as const, label: `All (${pendingCounts.allCount})` },
              { id: 'PENDING' as const, label: `Pending (${pendingCounts.pendingCount})` },
              { id: 'PAID' as const, label: `Paid (${pendingCounts.paidCount})` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setPendingQuickFilter(t.id)}
                className={`px-2.5 py-1 text-xs font-semibold rounded-lg cursor-pointer ${
                  pendingQuickFilter === t.id
                    ? t.id === 'PENDING'
                      ? 'bg-red-700 text-white'
                      : t.id === 'PAID'
                      ? 'bg-emerald-700 text-white'
                      : 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {t.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => onNavigate('/worker/pending')}
              className="ml-1 text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
            >
              Open Full List →
            </button>
          </div>
        </div>

        <div className="divide-y divide-slate-100">
          {(() => {
            const visibleRows = pendingPreview
              .filter((r) => {
                if (pendingQuickFilter === 'PENDING') return r.remainingDuePaise > 0;
                if (pendingQuickFilter === 'PAID') return r.remainingDuePaise <= 0;
                return true;
              })
              .slice(0, 10);

            if (visibleRows.length === 0) {
              return (
                <div className="px-5 py-6 text-center text-xs text-slate-500">
                  No customers match this filter.
                </div>
              );
            }

            return visibleRows.map((r) => {
              const isPaid = r.remainingDuePaise <= 0;
              const pendingCount = isPaid ? 0 : Math.max(1, r.pendingMonths || r.pendingMonthsList?.length || 1);
              return (
                <div
                  key={r.customerId}
                  className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50"
                >
                  <div
                    onClick={() => onNavigate(`/worker/customers/${r.customerId}`)}
                    className="min-w-0 flex-1 cursor-pointer"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900 truncate">{r.customerName}</span>
                      <span className="font-mono text-xs text-slate-500">{r.customerCode}</span>
                      {isPaid ? (
                        <span className="text-xs font-semibold text-emerald-700">Paid · No Pending</span>
                      ) : (
                        <span className="text-xs font-bold text-red-700">
                          {pendingCount} {pendingCount === 1 ? 'Month' : 'Months'} Pending
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 font-mono">
                      {r.mobile} · {r.area}
                      {!isPaid && r.pendingMonthsList && r.pendingMonthsList.length > 0
                        ? ` · ${r.pendingMonthsList.map((pm) => pm.monthLabel).join(', ')}`
                        : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`font-mono text-sm font-bold tabular-nums ${
                        isPaid ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {isPaid ? 'Paid (₹0)' : formatINR(r.remainingDuePaise)}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setWaCustomer({
                          id: r.customerId,
                          customerCode: r.customerCode,
                          name: r.customerName,
                          mobile: r.mobile,
                          area: r.area,
                          remainingDuePaise: r.remainingDuePaise,
                          pendingMonthsCount: pendingCount,
                          pendingMonthsLabels: r.pendingMonthsList?.map((pm) => pm.monthLabel) || null,
                        })
                      }
                      className="min-h-[38px] inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-xl hover:bg-emerald-100 cursor-pointer"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      WhatsApp
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate(`/worker/collect/${r.customerId}`)}
                      className="min-h-[38px] px-3 py-1.5 bg-blue-700 text-white text-xs font-semibold rounded-xl hover:bg-blue-800 cursor-pointer"
                    >
                      Collect
                    </button>
                  </div>
                </div>
              );
            });
          })()}
        </div>
      </div>

      {/* Rolling 30-Day Due & Previous Payment Reminders */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarClock className="w-4 h-4 text-blue-700" />
            <h2 className="text-sm font-semibold text-slate-900">
              Previous Payment &amp; 30-Day Due Reminders ({rollingDue?.upcomingCollectionDue?.length ?? 0})
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('/worker/pending')}
            className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
          >
            All Customers Monthly Pending →
          </button>
        </div>

        <div className="divide-y divide-slate-100">
          {!rollingDue || rollingDue.upcomingCollectionDue.length === 0 ? (
            <div className="px-5 py-5 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2">
              <span>No active customers are due within the next 3 days on the 30-day rolling cycle.</span>
              <button
                type="button"
                onClick={() => onNavigate('/worker/pending')}
                className="font-semibold text-blue-700 hover:underline cursor-pointer"
              >
                View All Customers Monthly Pending →
              </button>
            </div>
          ) : (
            rollingDue.upcomingCollectionDue.slice(0, 8).map((item) => (
              <div key={item.id} className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50">
                <div
                  onClick={() => onNavigate(`/worker/customers/${item.id}`)}
                  className="min-w-0 flex-1 cursor-pointer space-y-0.5"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900 truncate">{item.name}</span>
                    <span className="font-mono text-xs text-slate-500">{item.customerCode}</span>
                    <span
                      className={`text-[11px] font-semibold uppercase ${
                        item.dueBucket === 'OVERDUE' || item.dueBucket === 'DUE_TODAY'
                          ? 'text-red-700'
                          : 'text-amber-700'
                      }`}
                    >
                      {item.dueBucket === 'OVERDUE'
                        ? 'Overdue'
                        : item.dueBucket === 'DUE_TODAY'
                        ? 'Due Today'
                        : item.dueBucket === 'DUE_IN_3_DAYS'
                        ? 'Due in 3 Days'
                        : 'Due Soon'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 font-mono">
                    {item.mobile} · {item.area}
                    {item.serviceLabel ? ` · ${item.serviceLabel}` : ''}
                  </p>
                  <p className="text-xs text-slate-600">
                    Previous Payment: <span className="font-mono font-medium">{item.lastPaymentFormatted}</span>
                    {item.lastPaymentAmountPaise != null && (
                      <span className="font-mono"> ({formatINR(item.lastPaymentAmountPaise)})</span>
                    )}{' '}
                    · Due: <span className="font-mono font-semibold text-slate-900">{item.nextPaymentDueFormatted}</span>
                    {item.remainingDuePaise > 0 && (
                      <>
                        {' '}· Balance:{' '}
                        <span className="font-mono font-bold text-red-700">{formatINR(item.remainingDuePaise)}</span>
                      </>
                    )}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setWaCustomer({
                        id: item.id,
                        customerCode: item.customerCode,
                        name: item.name,
                        mobile: item.mobile,
                        area: item.area,
                        remainingDuePaise: item.remainingDuePaise,
                        dueDateText: item.nextPaymentDueFormatted,
                        lastPaymentAmountPaise: item.lastPaymentAmountPaise,
                        lastPaymentMethod: item.lastPaymentMethod,
                        lastPaymentDateText: item.lastPaymentFormatted !== '—' ? item.lastPaymentFormatted : null,
                        serviceLabel: item.serviceLabel || null,
                      })
                    }
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-xl hover:bg-emerald-100 cursor-pointer"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    WhatsApp
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate(`/worker/collect/${item.id}`)}
                    className="min-h-[44px] px-3.5 py-2 bg-blue-700 text-white text-xs font-semibold rounded-xl hover:bg-blue-800 cursor-pointer"
                  >
                    Collect
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Recent Collection Activity: Separated in SEPARATED view */}
      {viewMode === 'SEPARATED' && cableStats && internetStats ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {[
            { title: 'Cable TV Recent Collections Today', rows: cableStats.recentCollections ?? [] },
            { title: 'Internet Recent Collections Today', rows: internetStats.recentCollections ?? [] },
          ].map((sec) => (
            <div key={sec.title} className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">{sec.title}</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('/worker/pending')}
                  className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                >
                  Monthly Pending →
                </button>
              </div>
              <div className="divide-y divide-slate-100">
                {sec.rows.length === 0 ? (
                  <p className="px-5 py-6 text-center text-xs text-slate-500">
                    No collections recorded today in this section.
                  </p>
                ) : (
                  sec.rows.map((c) => (
                    <div
                      key={c.id}
                      onClick={() => onNavigate(`/worker/receipt/${c.id}`)}
                      className="px-5 py-3 min-h-[56px] flex items-center justify-between gap-4 hover:bg-slate-50 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 truncate">{c.customer.name}</p>
                        <p className="text-xs text-slate-500 font-mono truncate">
                          {c.receiptNumber} · {c.method} · {formatDateTimeIST(c.paymentDate)}
                        </p>
                      </div>
                      <span className="font-mono text-sm font-bold text-emerald-700 tabular-nums shrink-0">
                        {formatINR(c.amountPaise)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Recent Collections Today</h2>
            <button
              type="button"
              onClick={() => onNavigate('/worker/pending')}
              className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
            >
              Monthly Pending →
            </button>
          </div>

          <div className="divide-y divide-slate-100">
            {recentCollections.length === 0 ? (
              <p className="px-5 py-8 text-center text-xs text-slate-500">
                No collections recorded today yet. Tap &quot;Record Payment&quot; when visiting a customer.
              </p>
            ) : (
              recentCollections.map((c) => {
                const svc =
                  c.customer.cableEnabled && c.customer.internetEnabled
                    ? 'Cable + Internet'
                    : c.customer.internetEnabled
                    ? 'Internet'
                    : c.customer.cableEnabled
                    ? 'Cable TV'
                    : '';
                return (
                  <div
                    key={c.id}
                    onClick={() => onNavigate(`/worker/receipt/${c.id}`)}
                    className="px-5 py-3.5 min-h-[60px] flex items-center justify-between gap-4 hover:bg-slate-50 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">{c.customer.name}</p>
                      <p className="text-xs text-slate-500 font-mono truncate">
                        {c.receiptNumber} · {c.method}
                        {svc ? ` · ${svc}` : ''} · {formatDateTimeIST(c.paymentDate)}
                      </p>
                    </div>
                    <span className="font-mono text-base font-bold text-emerald-700 tabular-nums shrink-0">
                      {formatINR(c.amountPaise)}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
      <WhatsAppComposerModal
        open={Boolean(waCustomer)}
        customer={waCustomer}
        onClose={() => setWaCustomer(null)}
      />
    </div>
  );
};
