import React, { useEffect, useState } from 'react';
import { CalendarCheck, CloudUpload, History, IndianRupee, Search } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatDateTimeIST, formatINR } from '../../shared/date.ts';
import {
  getOfflineQueue,
  markOfflineQueueError,
  removeFromOfflineQueue,
  type QueuedCollection,
} from '../../lib/offlineQueue.ts';
import { useOnlineStatus } from '../../hooks/useOnlineStatus.ts';
import { StatusText } from '../../components/ui/StatusText.tsx';

interface WorkerDashboardData {
  accountingMonthLabel: string;
  todayFormatted: string;
  kpis: {
    todayTotalPaise: number;
    todayCashPaise: number;
    todayUpiPaise: number;
    todayTransactionsCount: number;
    remainingAssignedCustomers: number;
    monthTotalPaise: number;
  };
  sessionStatus: string;
  recentCollections: Array<{
    id: number;
    receiptNumber: string;
    amountPaise: number;
    method: string;
    paymentDate: string;
    customer: { id: number; customerCode: string; name: string; area: string };
  }>;
}

export const WorkerDashboard: React.FC<{ onNavigate: (path: string) => void }> = ({ onNavigate }) => {
  const isOnline = useOnlineStatus();
  const [data, setData] = useState<WorkerDashboardData | null>(null);
  const [queue, setQueue] = useState<QueuedCollection[]>(getOfflineQueue());
  const [syncing, setSyncing] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    apiFetch<WorkerDashboardData>('/api/dashboard/worker')
      .then(setData)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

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

  if (loading && !data) {
    return <div className="bg-white border border-slate-200 rounded-2xl p-8 text-sm text-slate-500">Loading worker dashboard...</div>;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Field Collection Home</h1>
          <p className="text-xs text-slate-500">
            {data?.accountingMonthLabel} · Today {data?.todayFormatted} (IST)
          </p>
        </div>
        {data && <StatusText status={data.sessionStatus} />}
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

      {/* 6 Worker Dashboard Cards */}
      {data && (
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <p className="text-xs text-slate-500">Today&apos;s Collection</p>
            <p className="mt-1 text-2xl font-bold font-mono text-emerald-700 tabular-nums">
              {formatINR(data.kpis.todayTotalPaise)}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <p className="text-xs text-slate-500">Cash Collected</p>
            <p className="mt-1 text-2xl font-bold font-mono text-slate-900 tabular-nums">
              {formatINR(data.kpis.todayCashPaise)}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <p className="text-xs text-slate-500">UPI Collected</p>
            <p className="mt-1 text-2xl font-bold font-mono text-blue-700 tabular-nums">
              {formatINR(data.kpis.todayUpiPaise)}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <p className="text-xs text-slate-500">Today&apos;s Transactions</p>
            <p className="mt-1 text-2xl font-bold font-mono text-slate-900 tabular-nums">
              {data.kpis.todayTransactionsCount}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <p className="text-xs text-slate-500">Pending Customers</p>
            <p className="mt-1 text-2xl font-bold font-mono text-amber-700 tabular-nums">
              {data.kpis.remainingAssignedCustomers}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <p className="text-xs text-slate-500">Monthly Total</p>
            <p className="mt-1 text-2xl font-bold font-mono text-slate-900 tabular-nums">
              {formatINR(data.kpis.monthTotalPaise)}
            </p>
          </div>
        </div>
      )}

      {/* 4 Main Quick Actions (>= 48px touch targets) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => onNavigate('/worker/collect')}
          className="min-h-[56px] flex items-center justify-center gap-2.5 px-4 py-3 bg-blue-700 text-white font-semibold text-sm rounded-2xl hover:bg-blue-800 cursor-pointer"
        >
          <IndianRupee className="w-5 h-5" />
          Record Payment
        </button>
        <button
          type="button"
          onClick={() => onNavigate('/worker/search')}
          className="min-h-[56px] flex items-center justify-center gap-2.5 px-4 py-3 bg-white border border-slate-300 text-slate-900 font-semibold text-sm rounded-2xl hover:bg-slate-50 cursor-pointer"
        >
          <Search className="w-5 h-5 text-blue-700" />
          Search Customer
        </button>
        <button
          type="button"
          onClick={() => onNavigate('/worker/today')}
          className="min-h-[56px] flex items-center justify-center gap-2.5 px-4 py-3 bg-white border border-slate-300 text-slate-900 font-semibold text-sm rounded-2xl hover:bg-slate-50 cursor-pointer"
        >
          <CalendarCheck className="w-5 h-5 text-emerald-700" />
          Today&apos;s List
        </button>
        <button
          type="button"
          onClick={() => onNavigate('/worker/history')}
          className="min-h-[56px] flex items-center justify-center gap-2.5 px-4 py-3 bg-white border border-slate-300 text-slate-900 font-semibold text-sm rounded-2xl hover:bg-slate-50 cursor-pointer"
        >
          <History className="w-5 h-5 text-slate-700" />
          Payment History
        </button>
      </div>

      {/* Recent Collection Activity */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Recent Collections Today</h2>
          <button
            type="button"
            onClick={() => onNavigate('/worker/pending')}
            className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
          >
            Pending Route →
          </button>
        </div>

        <div className="divide-y divide-slate-100">
          {!data || data.recentCollections.length === 0 ? (
            <p className="px-5 py-8 text-center text-xs text-slate-500">
              No collections recorded today yet. Tap &quot;Record Payment&quot; when visiting a customer.
            </p>
          ) : (
            data.recentCollections.map((c) => (
              <div
                key={c.id}
                onClick={() => onNavigate(`/worker/receipt/${c.id}`)}
                className="px-5 py-3.5 min-h-[60px] flex items-center justify-between gap-4 hover:bg-slate-50 cursor-pointer"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 truncate">{c.customer.name}</p>
                  <p className="text-xs text-slate-500 font-mono truncate">
                    {c.receiptNumber} · {c.method} · {formatDateTimeIST(c.paymentDate)}
                  </p>
                </div>
                <span className="font-mono text-base font-bold text-emerald-700 tabular-nums shrink-0">
                  {formatINR(c.amountPaise)}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
