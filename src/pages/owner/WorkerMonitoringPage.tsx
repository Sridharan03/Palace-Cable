import React, { useEffect, useState } from 'react';
import { CheckCircle2, Megaphone, RotateCcw, ShieldCheck, Trash2, X, XCircle } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatDateTimeIST, formatINR } from '../../shared/date.ts';
import { StatusText } from '../../components/ui/StatusText.tsx';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog.tsx';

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
    cableTotalPaise?: number;
    internetTotalPaise?: number;
    pendingApprovalCount?: number;
    pendingAmountPaise?: number;
    transactionCount: number;
    status: string;
    submittedAt?: string | null;
    verifiedAt?: string | null;
    notes?: string | null;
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
  reversalRequests?: Array<{
    id: number;
    reversalTransactionId: string;
    originalTransactionId: string;
    amountPaise: number;
    method: string;
    status: 'PENDING' | 'APPROVED' | 'REJECTED';
    reasonCategory: string | null;
    reason: string;
    reviewNote: string | null;
    createdAt: string;
    reviewedAt: string | null;
    originalPayment: {
      id: number;
      receiptNumber: string;
      customer: { id: number; customerCode: string; name: string };
    };
    initiatedBy: { id: number; fullName: string };
    reviewedBy?: { id: number; fullName: string } | null;
  }>;
}

export const WorkerMonitoringPage: React.FC = () => {
  const [data, setData] = useState<WorkerData | null>(null);
  const [loading, setLoading] = useState(true);
  const [annTitle, setAnnTitle] = useState('');
  const [annMsg, setAnnMsg] = useState('');
  const [annSent, setAnnSent] = useState('');

  const [revModal, setRevModal] = useState<{
    item: NonNullable<WorkerData['reversalRequests']>[0];
    decision: 'APPROVE' | 'REJECT';
  } | null>(null);
  const [revNote, setRevNote] = useState('');
  const [revError, setRevError] = useState('');
  const [revBusy, setRevBusy] = useState(false);

  const [sessionNotice, setSessionNotice] = useState('');
  const [returnTarget, setReturnTarget] = useState<WorkerData['sessions'][0] | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [deleteSubmissionTarget, setDeleteSubmissionTarget] = useState<WorkerData['sessions'][0] | null>(null);
  const [deletingSubmission, setDeletingSubmission] = useState(false);

  const load = () => {
    setLoading(true);
    apiFetch<WorkerData>('/api/admin/workers')
      .then(setData)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const notifyBellRefresh = () => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('cablenet:notifications-updated'));
    }
  };

  const verifySession = async (id: number) => {
    await apiFetch(`/api/admin/sessions/${id}/verify`, {
      method: 'POST',
      body: JSON.stringify({ approvePending: true }),
    });
    setSessionNotice('Worker daily collection accepted & verified.');
    setTimeout(() => setSessionNotice(''), 4000);
    notifyBellRefresh();
    load();
  };

  const submitReturnSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnTarget) return;
    await apiFetch(`/api/admin/sessions/${returnTarget.id}/return`, {
      method: 'POST',
      body: JSON.stringify({ reason: returnReason }),
    });
    setReturnTarget(null);
    setReturnReason('');
    setSessionNotice('Returned daily collection to worker for review.');
    setTimeout(() => setSessionNotice(''), 4000);
    notifyBellRefresh();
    load();
  };

  const handleDeleteSubmission = async () => {
    if (!deleteSubmissionTarget) return;
    setDeletingSubmission(true);
    try {
      await apiFetch(`/api/payments/sessions/${deleteSubmissionTarget.id}/submission`, {
        method: 'DELETE',
      });
      setDeleteSubmissionTarget(null);
      setSessionNotice('Miss-sent daily collection submission deleted and owner alert removed.');
      setTimeout(() => setSessionNotice(''), 4000);
      notifyBellRefresh();
      load();
    } finally {
      setDeletingSubmission(false);
    }
  };

  const resolveCorrection = async (id: number, decision: 'APPROVE' | 'REJECT') => {
    const note = decision === 'APPROVE' ? 'Approved by owner after verification' : 'Rejected by owner';
    await apiFetch(`/api/admin/correction-requests/${id}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ decision, reviewNote: note }),
    });
    load();
  };

  const submitReversalDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!revModal) return;
    setRevBusy(true);
    setRevError('');
    try {
      const endpoint =
        revModal.decision === 'APPROVE'
          ? `/api/payments/reversals/${revModal.item.id}/approve`
          : `/api/payments/reversals/${revModal.item.id}/reject`;
      await apiFetch(endpoint, {
        method: 'POST',
        body: JSON.stringify({ reviewNote: revNote || (revModal.decision === 'APPROVE' ? 'Approved by owner' : '') }),
      });
      setRevModal(null);
      setRevNote('');
      load();
    } catch (err) {
      setRevError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setRevBusy(false);
    }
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

  const reversalRequests = data.reversalRequests || [];
  const submittedSessions = data.sessions.filter((s) => s.status === 'SUBMITTED');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Worker Monitoring &amp; Reconciliation</h1>
        <p className="text-xs text-slate-500 mt-0.5">Accept submitted daily collections, verify cash/UPI handoffs, and review reversal &amp; correction requests</p>
      </div>

      {sessionNotice && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 text-xs font-semibold text-emerald-800">
          {sessionNotice}
        </div>
      )}

      {/* Submitted Daily Collections Awaiting Owner Acceptance */}
      {submittedSessions.length > 0 && (
        <div className="bg-blue-50/70 border border-blue-300 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-blue-200 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">
              Submitted Daily Collections Awaiting Owner Acceptance ({submittedSessions.length})
            </h2>
          </div>
          <div className="divide-y divide-blue-200/60 bg-white">
            {submittedSessions.map((s) => (
              <div key={s.id} className="p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-sm text-slate-900">{s.worker.fullName}</span>
                    <span className="font-mono text-slate-600">{s.sessionDate}</span>
                    <StatusText status={s.status} />
                  </div>
                  <p className="font-mono text-slate-700">
                    Cash {formatINR(s.cashTotalPaise)} · UPI {formatINR(s.upiTotalPaise)} · Total{' '}
                    <strong className="text-emerald-700">
                      {formatINR(s.cashTotalPaise + s.upiTotalPaise + (s.pendingAmountPaise ?? 0))}
                    </strong>{' '}
                    ({s.transactionCount + (s.pendingApprovalCount ?? 0)} entries)
                  </p>
                  <p className="text-slate-500 font-mono">
                    Cable {formatINR(s.cableTotalPaise ?? 0)} · Internet {formatINR(s.internetTotalPaise ?? 0)}
                    {s.submittedAt ? ` · Submitted ${formatDateTimeIST(s.submittedAt)}` : ''}
                  </p>
                  {s.notes && <p className="text-slate-700">Worker note: &ldquo;{s.notes}&rdquo;</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => verifySession(s.id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Accept Collection
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setReturnTarget(s);
                      setReturnReason('');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-300 rounded-lg hover:bg-amber-100 cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    Return to Worker
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteSubmissionTarget(s)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 bg-white border border-red-300 rounded-lg hover:bg-red-50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete Submission
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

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

      {/* Payment Reversal Requests */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
          <RotateCcw className="w-4 h-4 text-amber-700" />
          <h3 className="text-sm font-semibold text-slate-900">Payment Reversal Requests</h3>
        </div>
        <div className="divide-y divide-slate-100">
          {reversalRequests.length === 0 ? (
            <p className="px-5 py-6 text-xs text-slate-500">No payment reversal requests submitted.</p>
          ) : (
            reversalRequests.map((rv) => (
              <div key={rv.id} className="p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold text-slate-900">{rv.reversalTransactionId}</span>
                    <span className="font-mono text-slate-500">({rv.originalPayment.receiptNumber})</span>
                    <span className="text-slate-700 font-medium">
                      {rv.originalPayment.customer.name} ({rv.originalPayment.customer.customerCode})
                    </span>
                    <StatusText status={rv.status} />
                  </div>
                  <p className="text-slate-700">
                    Amount: <strong className="font-mono">{formatINR(rv.amountPaise)} ({rv.method})</strong>
                    {rv.reasonCategory && <span className="text-slate-500"> · {rv.reasonCategory.replace(/_/g, ' ')}</span>}
                  </p>
                  <p className="text-slate-500">
                    Reason: {rv.reason} · By {rv.initiatedBy.fullName} · {formatDateTimeIST(rv.createdAt)}
                  </p>
                  {rv.reviewNote && (
                    <p className="text-slate-600">Owner Note: {rv.reviewNote}</p>
                  )}
                </div>
                {rv.status === 'PENDING' && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setRevModal({ item: rv, decision: 'APPROVE' });
                        setRevNote('');
                        setRevError('');
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Approve Reversal
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRevModal({ item: rv, decision: 'REJECT' });
                        setRevNote('');
                        setRevError('');
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-red-700 border border-red-300 rounded-lg hover:bg-red-50 cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Reject Reversal
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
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
                  <td className="px-4 py-2.5 text-right font-mono font-bold tabular-nums">
                    {formatINR(s.cashTotalPaise + s.upiTotalPaise + (s.pendingAmountPaise ?? 0))}
                  </td>
                  <td className="px-4 py-2.5"><StatusText status={s.status} /></td>
                  <td className="px-4 py-2.5 text-right">
                    {s.status !== 'VERIFIED' ? (
                      <div className="inline-flex items-center gap-1.5 justify-end">
                        <button
                          type="button"
                          onClick={() => verifySession(s.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-emerald-700 rounded hover:bg-emerald-800 cursor-pointer"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          Accept Collection
                        </button>
                        {s.status === 'SUBMITTED' && (
                          <button
                            type="button"
                            onClick={() => {
                              setReturnTarget(s);
                              setReturnReason('');
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-amber-800 border border-amber-300 rounded hover:bg-amber-50 cursor-pointer"
                          >
                            Return
                          </button>
                        )}
                        {(s.status === 'SUBMITTED' || s.status === 'RETURNED') && (
                          <button
                            type="button"
                            onClick={() => setDeleteSubmissionTarget(s)}
                            title="Delete miss-sent submission"
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-red-700 border border-red-300 rounded hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Delete
                          </button>
                        )}
                      </div>
                    ) : (
                      <span className="text-emerald-700 font-medium">
                        Accepted by {s.verifiedBy?.fullName || 'Owner'}
                      </span>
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

      {/* Approve / Reject Reversal Confirmation Modal */}
      {revModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={submitReversalDecision} className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {revModal.decision === 'APPROVE' ? 'Approve Payment Reversal' : 'Reject Reversal Request'}
              </h3>
              <button type="button" onClick={() => setRevModal(null)} className="text-slate-400 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-3 bg-slate-50 rounded-lg text-xs space-y-1">
              <p className="font-mono font-semibold text-slate-900">{revModal.item.reversalTransactionId} · {revModal.item.originalPayment.receiptNumber}</p>
              <p className="text-slate-600">{revModal.item.originalPayment.customer.name} · {formatINR(revModal.item.amountPaise)} ({revModal.item.method})</p>
              <p className="text-slate-700">Worker Reason: &ldquo;{revModal.item.reason}&rdquo;</p>
            </div>
            {revError && <div className="rounded bg-red-50 border border-red-200 p-2.5 text-xs text-red-700">{revError}</div>}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {revModal.decision === 'REJECT' ? 'Mandatory Rejection Reason *' : 'Approval Note (Optional)'}
              </label>
              <textarea
                required={revModal.decision === 'REJECT'}
                minLength={revModal.decision === 'REJECT' ? 3 : 0}
                rows={3}
                value={revNote}
                onChange={(e) => setRevNote(e.target.value)}
                placeholder={revModal.decision === 'REJECT' ? 'Explain why this reversal is rejected...' : 'Optional approval remark...'}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRevModal(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer">Cancel</button>
              <button
                type="submit"
                disabled={revBusy}
                className={`px-4 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer disabled:opacity-50 ${
                  revModal.decision === 'APPROVE' ? 'bg-emerald-700 hover:bg-emerald-800' : 'bg-red-700 hover:bg-red-800'
                }`}
              >
                {revBusy ? 'Processing...' : revModal.decision === 'APPROVE' ? 'Confirm Reversal' : 'Confirm Reject'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Return Session Modal */}
      {returnTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={submitReturnSession} className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Return Daily Collection to Worker</h3>
              <button type="button" onClick={() => setReturnTarget(null)} className="text-slate-400 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-slate-600">
              {returnTarget.worker.fullName} · {returnTarget.sessionDate} · {formatINR(returnTarget.cashTotalPaise + returnTarget.upiTotalPaise)}
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Reason for returning *</label>
              <textarea
                required
                minLength={3}
                rows={3}
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value)}
                placeholder="e.g. Cash handover short by ₹200, please check receipt..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReturnTarget(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-lg cursor-pointer">
                Return to Worker
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Delete Submission Confirmation Modal */}
      <ConfirmDialog
        open={Boolean(deleteSubmissionTarget)}
        title="Delete Daily Collection Submission"
        description={
          deleteSubmissionTarget
            ? `Delete the submitted handover for ${deleteSubmissionTarget.worker.fullName} (${deleteSubmissionTarget.sessionDate}) and remove its owner approval alert? Saved payment receipts will remain intact.`
            : ''
        }
        confirmLabel="Delete Submission"
        variant="danger"
        loading={deletingSubmission}
        onConfirm={handleDeleteSubmission}
        onCancel={() => setDeleteSubmissionTarget(null)}
      />
    </div>
  );
};
