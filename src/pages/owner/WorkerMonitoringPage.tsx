import React, { useEffect, useState } from 'react';
import { CheckCircle2, Megaphone, ShieldCheck, XCircle } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatDateTimeIST, formatINR } from '../../shared/date.ts';
import { StatusText } from '../../components/ui/StatusText.tsx';

interface WorkerData {
  workerStats: Array<{
    id: number;
    fullName: string;
    username: string;
    phone: string | null;
    todayCashPaise: number;
    todayUpiPaise: number;
    todayTotalPaise: number;
    todayCount: number;
    weekTotalPaise: number;
    monthCashPaise: number;
    monthUpiPaise: number;
    monthTotalPaise: number;
    monthCount: number;
    uniqueCustomersMonth: number;
  }>;
  sessions: Array<{
    id: number;
    sessionDate: string;
    cashTotalPaise: number;
    upiTotalPaise: number;
    transactionCount: number;
    status: string;
    worker: { fullName: string };
    verifiedBy: { fullName: string } | null;
  }>;
  correctionRequests: Array<{
    id: number;
    requestedAmountPaise: number | null;
    requestedMethod: string | null;
    reason: string;
    status: string;
    reviewNote: string | null;
    createdAt: string;
    payment: { id: number; receiptNumber: string; amountPaise: number; method: string; customer: { customerCode: string; name: string } };
    requestedBy: { fullName: string };
  }>;
}

export const WorkerMonitoringPage: React.FC = () => {
  const [data, setData] = useState<WorkerData | null>(null);
  const [loading, setLoading] = useState(true);
  const [annTitle, setAnnTitle] = useState('');
  const [annMsg, setAnnMsg] = useState('');
  const [annSent, setAnnSent] = useState('');

  const load = () => {
    setLoading(true);
    apiFetch<WorkerData>('/api/admin/workers')
      .then(setData)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const verifySession = async (id: number) => {
    await apiFetch(`/api/admin/sessions/${id}/verify`, { method: 'POST', body: JSON.stringify({}) });
    load();
  };

  const resolveCorrection = async (id: number, decision: 'APPROVE' | 'REJECT') => {
    const note = decision === 'APPROVE' ? 'Approved by owner after verification' : 'Rejected by owner';
    await apiFetch(`/api/admin/correction-requests/${id}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ decision, reviewNote: note }),
    });
    load();
  };

  const sendAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/admin/announcements', {
      method: 'POST',
      body: JSON.stringify({ title: annTitle, message: annMsg }),
    });
    setAnnTitle('');
    setAnnMsg('');
    setAnnSent('Announcement sent to all field workers.');
    setTimeout(() => setAnnSent(''), 4000);
  };

  if (loading && !data) return <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500">Loading worker telemetry...</div>;
  if (!data) return null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Worker Monitoring &amp; Reconciliation</h1>
        <p className="text-xs text-slate-500 mt-0.5">Verify daily worker cash/UPI handoffs and review correction requests</p>
      </div>

      {/* Worker Performance Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {data.workerStats.map((w) => (
          <div key={w.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900">{w.fullName}</h2>
                <p className="text-xs text-slate-500 font-mono">@{w.username} · {w.phone || 'No phone'}</p>
              </div>
              <div className="text-right">
                <p className="text-xs text-slate-500">This Month</p>
                <p className="text-lg font-bold font-mono text-emerald-700 tabular-nums">{formatINR(w.monthTotalPaise)}</p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3 text-xs border-t border-slate-100 pt-3">
              <div>
                <p className="text-slate-500">Today ({w.todayCount} txns)</p>
                <p className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">{formatINR(w.todayTotalPaise)}</p>
                <p className="text-[11px] text-slate-500 font-mono">C {formatINR(w.todayCashPaise)} · U {formatINR(w.todayUpiPaise)}</p>
              </div>
              <div>
                <p className="text-slate-500">Last 7 Days</p>
                <p className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">{formatINR(w.weekTotalPaise)}</p>
              </div>
              <div>
                <p className="text-slate-500">Customers Paid (Mo)</p>
                <p className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">{w.uniqueCustomersMonth} ({w.monthCount} txns)</p>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Correction Requests */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">Worker Payment Correction Requests</h3>
        </div>
        <div className="divide-y divide-slate-100">
          {data.correctionRequests.length === 0 ? (
            <p className="px-5 py-6 text-xs text-slate-500">No correction requests submitted.</p>
          ) : (
            data.correctionRequests.map((cr) => (
              <div key={cr.id} className="p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-slate-900">{cr.payment.receiptNumber}</span>
                    <span className="text-slate-600">{cr.payment.customer.name} ({cr.payment.customer.customerCode})</span>
                    <StatusText status={cr.status} />
                  </div>
                  <p className="text-slate-700">
                    Original: <strong className="font-mono">{formatINR(cr.payment.amountPaise)} ({cr.payment.method})</strong> → Requested:{' '}
                    <strong className="font-mono text-blue-700">
                      {cr.requestedAmountPaise ? formatINR(cr.requestedAmountPaise) : formatINR(cr.payment.amountPaise)} ({cr.requestedMethod || cr.payment.method})
                    </strong>
                  </p>
                  <p className="text-slate-500">Reason: {cr.reason} · By {cr.requestedBy.fullName} · {formatDateTimeIST(cr.createdAt)}</p>
                </div>
                {cr.status === 'PENDING' && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => resolveCorrection(cr.id, 'APPROVE')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Approve &amp; Apply
                    </button>
                    <button
                      type="button"
                      onClick={() => resolveCorrection(cr.id, 'REJECT')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-red-700 border border-red-300 rounded-lg hover:bg-red-50 cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Reject
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* Daily Collection Sessions */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">Daily Collection Sessions &amp; Cash Handoff</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Date</th>
                <th className="px-4 py-2.5 font-semibold">Worker</th>
                <th className="px-4 py-2.5 font-semibold text-right">Cash</th>
                <th className="px-4 py-2.5 font-semibold text-right">UPI</th>
                <th className="px-4 py-2.5 font-semibold text-right">Total</th>
                <th className="px-4 py-2.5 font-semibold">Status</th>
                <th className="px-4 py-2.5 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.sessions.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 font-mono">{s.sessionDate}</td>
                  <td className="px-4 py-2.5 font-medium text-slate-900">{s.worker.fullName}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatINR(s.cashTotalPaise)}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatINR(s.upiTotalPaise)}</td>
                  <td className="px-4 py-2.5 text-right font-mono font-bold tabular-nums">{formatINR(s.cashTotalPaise + s.upiTotalPaise)}</td>
                  <td className="px-4 py-2.5"><StatusText status={s.status} /></td>
                  <td className="px-4 py-2.5 text-right">
                    {s.status !== 'VERIFIED' ? (
                      <button
                        type="button"
                        onClick={() => verifySession(s.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-blue-700 rounded hover:bg-blue-800 cursor-pointer"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Verify Cash
                      </button>
                    ) : (
                      <span className="text-slate-500">Verified by {s.verifiedBy?.fullName || 'Owner'}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Send Worker Announcement */}
      <form onSubmit={sendAnnouncement} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Megaphone className="w-4 h-4 text-blue-700" />
          <h3 className="text-sm font-semibold text-slate-900">Send Announcement to Field Workers</h3>
        </div>
        {annSent && <p className="text-xs text-emerald-700 font-medium">{annSent}</p>}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="text"
            required
            value={annTitle}
            onChange={(e) => setAnnTitle(e.target.value)}
            placeholder="Title (e.g. Month-End Cut-off)"
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
          <input
            type="text"
            required
            value={annMsg}
            onChange={(e) => setAnnMsg(e.target.value)}
            placeholder="Message for collection staff..."
            className="sm:col-span-2 px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <div className="flex justify-end">
          <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer">
            Broadcast Announcement
          </button>
        </div>
      </form>
    </div>
  );
};
