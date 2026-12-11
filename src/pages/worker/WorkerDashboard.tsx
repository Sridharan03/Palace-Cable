import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CloudUpload,
  IndianRupee,
  RefreshCw,
  Send,
  Trash2,
  Tv,
  Users,
  Wifi,
} from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatDateTimeIST, formatINR, getISTParts } from '../../shared/date.ts';
import {
  getOfflineQueue,
  markOfflineQueueError,
  removeFromOfflineQueue,
  type QueuedCollection,
} from '../../lib/offlineQueue.ts';
import { useOnlineStatus } from '../../hooks/useOnlineStatus.ts';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog.tsx';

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

interface WorkerDashboardData {
  accountingMonthLabel: string;
  todayFormatted: string;
  kpis: {
    totalCustomers?: number;
    activeCustomers?: number;
    totalCableConnections?: number;
    totalInternetConnections?: number;
    totalOutstandingPaise?: number;
    todayTotalPaise: number;
    todayCashPaise: number;
    todayUpiPaise: number;
    todayTransactionsCount: number;
    remainingAssignedCustomers: number;
    monthTotalPaise: number;
  };
  todaySession?: {
    id?: number | null;
    sessionDate: string;
    status: string;
    totalEnteredCount: number;
    totalEnteredPaise: number;
  };
  recentCollections: WorkerCollectionRow[];
}

export const WorkerDashboard: React.FC<{ onNavigate: (path: string) => void }> = ({ onNavigate }) => {
  const isOnline = useOnlineStatus();
  const [data, setData] = useState<WorkerDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [queue, setQueue] = useState<QueuedCollection[]>(getOfflineQueue());
  const [syncing, setSyncing] = useState(false);
  const [submittingDay, setSubmittingDay] = useState(false);
  const [confirmDeleteSubmission, setConfirmDeleteSubmission] = useState(false);
  const [deletingSubmission, setDeletingSubmission] = useState(false);
  const [notice, setNotice] = useState('');
  const [istDateKey, setIstDateKey] = useState(() => getISTParts().isoDate);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<WorkerDashboardData>('/api/dashboard/worker?service=ALL');
      if (!res || !res.kpis) throw new Error('Unable to load dashboard');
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
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    void load();
  }, [istDateKey]);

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
    await load();
  };

  const submitTodayCollection = async () => {
    setSubmittingDay(true);
    setError('');
    setNotice('');
    try {
      await apiFetch('/api/payments/sessions/submit-today', {
        method: 'POST',
        body: JSON.stringify({ date: data?.todaySession?.sessionDate }),
      });
      setNotice("Today's collection submitted to Owner.");
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('cablenet:notifications-updated'));
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Submission failed');
    } finally {
      setSubmittingDay(false);
    }
  };

  const deleteTodaySubmission = async () => {
    const sessionId = data?.todaySession?.id;
    if (!sessionId) return;
    setDeletingSubmission(true);
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/payments/sessions/${sessionId}/submission`, {
        method: 'DELETE',
      });
      setConfirmDeleteSubmission(false);
      setNotice('Miss-sent collection submission deleted and owner alert removed.');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('cablenet:notifications-updated'));
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete submission');
      setConfirmDeleteSubmission(false);
    } finally {
      setDeletingSubmission(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
        ))}
      </div>
    );
  }

  if (!data || !data.kpis) {
    return (
      <div className="bg-white border border-red-200 rounded-xl p-6 text-sm text-red-700 flex items-center justify-between gap-3">
        <span>{error || 'Unable to load dashboard.'}</span>
        <button
          type="button"
          onClick={() => void load()}
          className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  const { kpis } = data;
  const recentCollections = data.recentCollections ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Daily Collection</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {data.accountingMonthLabel} · Today {data.todayFormatted} (IST)
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-xs text-red-700">
          {error}
        </div>
      )}
      {notice && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 text-xs text-emerald-800">
          {notice}
        </div>
      )}

      {queue.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs font-semibold text-amber-900">
            {queue.length} offline payment(s) waiting to sync.
          </p>
          <button
            type="button"
            disabled={!isOnline || syncing}
            onClick={syncQueue}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-amber-700 rounded-lg hover:bg-amber-800 disabled:opacity-50 cursor-pointer"
          >
            <CloudUpload className="w-3.5 h-3.5" />
            {syncing ? 'Syncing...' : 'Sync Now'}
          </button>
        </div>
      )}

      {/* Simple 6-Card Overview */}
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Today&apos;s Collection</p>
          <p className="mt-1 text-2xl font-bold font-mono text-blue-700 tabular-nums">
            {formatINR(kpis.todayTotalPaise)}
          </p>
          <p className="mt-1 text-[11px] font-mono text-slate-500">
            Cash {formatINR(kpis.todayCashPaise)} · UPI {formatINR(kpis.todayUpiPaise)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Collected This Month</p>
          <p className="mt-1 text-2xl font-bold font-mono text-emerald-700 tabular-nums">
            {formatINR(kpis.monthTotalPaise)}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            {kpis.todayTransactionsCount} entry(s) today
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('/worker/pending')}
          className="text-left bg-white border border-slate-200 rounded-xl p-4 hover:border-slate-300 cursor-pointer"
        >
          <p className="text-xs text-slate-500">Total Pending</p>
          <p className="mt-1 text-2xl font-bold font-mono text-red-700 tabular-nums">
            {formatINR(kpis.totalOutstandingPaise ?? 0)}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            {kpis.remainingAssignedCustomers} unpaid customers
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('/worker/search')}
          className="text-left bg-white border border-slate-200 rounded-xl p-4 hover:border-slate-300 cursor-pointer"
        >
          <p className="text-xs text-slate-500">Total Customers</p>
          <p className="mt-1 text-2xl font-bold font-mono text-slate-900 tabular-nums">
            {kpis.totalCustomers ?? 0}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            Cable {kpis.totalCableConnections ?? 0} · Internet {kpis.totalInternetConnections ?? 0}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('/worker/collect')}
          className="col-span-2 bg-blue-700 text-white rounded-xl p-4 flex items-center justify-between hover:bg-blue-800 transition-colors cursor-pointer"
        >
          <div className="text-left">
            <p className="text-sm font-bold">Collect Payment</p>
            <p className="text-xs text-blue-100 mt-0.5">
              Select customer, enter amount, and sync automatically
            </p>
          </div>
          <IndianRupee className="w-6 h-6 shrink-0" />
        </button>
      </div>

      {/* Quick Actions */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => onNavigate('/worker/cable-customers')}
          className="min-h-[48px] bg-white border border-slate-200 rounded-xl px-4 py-3 flex items-center justify-center gap-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
        >
          <Tv className="w-4 h-4 text-slate-700" />
          Cable TV ({kpis.totalCableConnections ?? 0})
        </button>
        <button
          type="button"
          onClick={() => onNavigate('/worker/internet-customers')}
          className="min-h-[48px] bg-white border border-slate-200 rounded-xl px-4 py-3 flex items-center justify-center gap-2 text-sm font-semibold text-blue-700 hover:bg-blue-50 cursor-pointer"
        >
          <Wifi className="w-4 h-4 text-blue-700" />
          Internet ({kpis.totalInternetConnections ?? 0})
        </button>
        <button
          type="button"
          onClick={() => onNavigate('/worker/pending')}
          className="min-h-[48px] bg-white border border-slate-200 rounded-xl px-4 py-3 flex items-center justify-center gap-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
        >
          <AlertCircle className="w-4 h-4 text-red-700" />
          Pending List ({kpis.remainingAssignedCustomers})
        </button>
        <button
          type="button"
          onClick={() => onNavigate('/worker/search')}
          className="min-h-[48px] bg-white border border-slate-200 rounded-xl px-4 py-3 flex items-center justify-center gap-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
        >
          <Users className="w-4 h-4 text-blue-700" />
          All Customers
        </button>
      </div>

      {/* End-of-day handover option (only when entries exist today) */}
      {data.todaySession && data.todaySession.totalEnteredCount > 0 && data.todaySession.status !== 'VERIFIED' && (
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-700">
            <span className="font-semibold text-slate-900">Today&apos;s Handover:</span>{' '}
            <span className="font-mono font-bold">{formatINR(data.todaySession.totalEnteredPaise)}</span> (
            {data.todaySession.totalEnteredCount} entries) · Status: {data.todaySession.status}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={submittingDay}
              onClick={submitTodayCollection}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white rounded-lg disabled:opacity-50 cursor-pointer whitespace-nowrap ${
                data.todaySession.status === 'SUBMITTED'
                  ? 'bg-blue-700 hover:bg-blue-800'
                  : 'bg-slate-900 hover:bg-slate-800'
              }`}
            >
              <Send className="w-3.5 h-3.5" />
              {submittingDay
                ? 'Submitting...'
                : data.todaySession.status === 'SUBMITTED'
                ? 'Re-submit Collection'
                : "Submit Today's Collection"}
            </button>
            {data.todaySession.status === 'SUBMITTED' && data.todaySession.id && (
              <button
                type="button"
                onClick={() => setConfirmDeleteSubmission(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-700 bg-white border border-red-300 rounded-lg hover:bg-red-50 cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete Submission
              </button>
            )}
          </div>
        </div>
      )}

      {/* Recent Payment Entries */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Recent Payment Entries</h2>
          <button
            type="button"
            onClick={() => onNavigate('/worker/pending')}
            className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
          >
            Pending Customers →
          </button>
        </div>
        <div className="divide-y divide-slate-100">
          {recentCollections.length === 0 ? (
            <p className="px-4 py-8 text-center text-xs text-slate-500">
              No payments recorded yet. Tap &quot;Collect Payment&quot; to record a collection.
            </p>
          ) : (
            recentCollections.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => onNavigate(`/worker/receipt/${c.id}`)}
                className="w-full px-4 py-3 flex items-center justify-between gap-4 hover:bg-slate-50 text-left cursor-pointer"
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
              </button>
            ))
          )}
        </div>
      </div>
      <ConfirmDialog
        open={confirmDeleteSubmission}
        title="Delete Today's Collection Submission"
        description="Withdraw this miss-sent daily collection submission and remove its approval notification from the Owner? Your recorded payment entries remain editable."
        confirmLabel="Delete Submission"
        variant="danger"
        loading={deletingSubmission}
        onConfirm={deleteTodaySubmission}
        onCancel={() => setConfirmDeleteSubmission(false)}
      />
    </div>
  );
};
