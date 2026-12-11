import React, { useEffect, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Eye,
  Flag,
  KeyRound,
  Layers,
  LogOut,
  Printer,
  RotateCcw,
  Send,
  Trash2,
  Tv,
  Wifi,
  X,
} from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatDateTimeIST, formatINR, getISTParts } from '../../shared/date.ts';
import { StatusText } from '../../components/ui/StatusText.tsx';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog.tsx';
import { useAuth } from '../../context/AuthContext.tsx';
import { PWAInstallButton } from '../../components/PWAInstallButton.tsx';

interface ReversalRecord {
  id: number;
  reversalTransactionId: string;
  originalTransactionId: string;
  amountPaise: number;
  method: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  reasonCategory: string | null;
  reason: string;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
  initiatedBy?: { id: number; fullName: string };
  reviewedBy?: { id: number; fullName: string } | null;
}

interface WorkerPayment {
  id: number;
  transactionId: string;
  receiptNumber: string;
  amountPaise: number;
  method: 'CASH' | 'UPI';
  upiReference: string | null;
  paymentDate: string;
  status: string;
  reversalStatus?: string;
  cancelReason?: string | null;
  cancelledAt?: string | null;
  reversalReason?: string | null;
  reversedAt?: string | null;
  reversalTransactionId?: string | null;
  customer: {
    customerCode: string;
    name: string;
    area: string;
    cableEnabled?: boolean;
    internetEnabled?: boolean;
  };
  cancelledBy?: { fullName: string } | null;
  approvedBy?: { fullName: string } | null;
  reversedBy?: { fullName: string } | null;
  reversals?: ReversalRecord[];
}

type ServiceFilter = 'ALL' | 'CABLE' | 'INTERNET';

const REASON_CATEGORIES = [
  { value: 'WRONG_CUSTOMER', label: 'Wrong Customer Selected' },
  { value: 'WRONG_AMOUNT', label: 'Incorrect Payment Amount' },
  { value: 'DUPLICATE_ENTRY', label: 'Duplicate Payment Entry' },
  { value: 'WRONG_METHOD', label: 'Wrong Payment Method (Cash/UPI)' },
  { value: 'OTHER', label: 'Other Reason' },
] as const;

export const WorkerCollectionsListPage: React.FC<{
  mode: 'today' | 'history';
  onOpenReceipt: (id: number) => void;
  onRecordReplacement?: () => void;
}> = ({ mode, onOpenReceipt, onRecordReplacement }) => {
  const ist = getISTParts();
  const [service, setService] = useState<ServiceFilter>('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [payments, setPayments] = useState<WorkerPayment[]>([]);
  const [summary, setSummary] = useState({
    cashTotalPaise: 0,
    upiTotalPaise: 0,
    totalCollectedPaise: 0,
    cableCollectedPaise: 0,
    internetCollectedPaise: 0,
    pendingApprovalCount: 0,
    reversalRequestedCount: 0,
  });
  const [session, setSession] = useState<{
    id: number;
    status: string;
    submittedAt?: string | null;
    verifiedAt?: string | null;
    verifiedBy?: { fullName: string } | null;
    notes?: string | null;
  } | null>(null);
  const [todaySummary, setTodaySummary] = useState<{
    cashTotalPaise: number;
    upiTotalPaise: number;
    transactionCount: number;
    pendingApprovalCount: number;
    totalEnteredPaise: number;
    totalEnteredCount: number;
    cableTotalPaise: number;
    internetTotalPaise: number;
  } | null>(null);
  const [handoverNote, setHandoverNote] = useState('');
  const [submittingSession, setSubmittingSession] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submittedMsg, setSubmittedMsg] = useState('');
  const [feedbackMsg, setFeedbackMsg] = useState('');
  const [feedbackError, setFeedbackError] = useState('');

  // Correction modal
  const [corrTarget, setCorrTarget] = useState<WorkerPayment | null>(null);
  const [reqAmount, setReqAmount] = useState(0);
  const [reqMethod, setReqMethod] = useState<'CASH' | 'UPI'>('CASH');
  const [reqReason, setReqReason] = useState('');

  // Cancel Pending Entry modal
  const [cancelTarget, setCancelTarget] = useState<WorkerPayment | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelSubmitting, setCancelSubmitting] = useState(false);

  // Request Reversal modal
  const [reversalTarget, setReversalTarget] = useState<WorkerPayment | null>(null);
  const [reversalCategory, setReversalCategory] = useState<string>('WRONG_CUSTOMER');
  const [reversalReason, setReversalReason] = useState('');
  const [reversalSubmitting, setReversalSubmitting] = useState(false);

  // View Reversal / Cancellation Status modal
  const [statusTarget, setStatusTarget] = useState<WorkerPayment | null>(null);

  // Delete miss-sent submission or pending payment
  const [confirmDeleteSubmission, setConfirmDeleteSubmission] = useState(false);
  const [deletingSubmission, setDeletingSubmission] = useState(false);
  const [deletePaymentTarget, setDeletePaymentTarget] = useState<WorkerPayment | null>(null);
  const [deletingPayment, setDeletingPayment] = useState(false);

  const load = () => {
    setLoading(true);
    const params = new URLSearchParams({ pageSize: '50', status: statusFilter, service });
    if (mode === 'today') params.set('date', ist.isoDate);
    Promise.all([
      apiFetch<{ payments: WorkerPayment[]; summary: typeof summary }>(`/api/payments?${params.toString()}`),
      mode === 'today'
        ? apiFetch<{
            sessions: Array<{
              id: number;
              status: string;
              submittedAt?: string | null;
              verifiedAt?: string | null;
              verifiedBy?: { fullName: string } | null;
              notes?: string | null;
            }>;
            todaySummary?: {
              cashTotalPaise: number;
              upiTotalPaise: number;
              transactionCount: number;
              pendingApprovalCount: number;
              totalEnteredPaise: number;
              totalEnteredCount: number;
              cableTotalPaise: number;
              internetTotalPaise: number;
            };
          }>(`/api/payments/sessions/today?date=${ist.isoDate}`)
        : Promise.resolve({ sessions: [], todaySummary: undefined }),
    ])
      .then(([pRes, sRes]) => {
        setPayments(pRes.payments);
        setSummary(pRes.summary);
        setSession(sRes.sessions[0] || null);
        setTodaySummary(sRes.todaySummary || null);
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [mode, statusFilter, service]);

  const showNotice = (msg: string) => {
    setFeedbackError('');
    setFeedbackMsg(msg);
    setTimeout(() => setFeedbackMsg(''), 5000);
  };

  const notifyBellRefresh = () => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('cablenet:notifications-updated'));
    }
  };

  const submitSession = async () => {
    setSubmittingSession(true);
    setFeedbackError('');
    try {
      await apiFetch('/api/payments/sessions/submit-today', {
        method: 'POST',
        body: JSON.stringify({
          date: ist.isoDate,
          notes: handoverNote.trim() || undefined,
        }),
      });
      setSubmittedMsg("Today's collection submitted to Owner for acceptance & verification.");
      setHandoverNote('');
      notifyBellRefresh();
      load();
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : "Failed to submit today's collection");
    } finally {
      setSubmittingSession(false);
    }
  };

  const handleDeleteSubmission = async () => {
    if (!session?.id) return;
    setDeletingSubmission(true);
    setFeedbackError('');
    try {
      await apiFetch(`/api/payments/sessions/${session.id}/submission`, { method: 'DELETE' });
      setConfirmDeleteSubmission(false);
      setSubmittedMsg('');
      showNotice('Miss-sent daily collection submission deleted and owner alert removed.');
      notifyBellRefresh();
      load();
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : 'Failed to delete collection submission');
      setConfirmDeleteSubmission(false);
    } finally {
      setDeletingSubmission(false);
    }
  };

  const handleDeletePendingPayment = async () => {
    if (!deletePaymentTarget) return;
    setDeletingPayment(true);
    setFeedbackError('');
    try {
      await apiFetch(`/api/payments/${deletePaymentTarget.id}`, { method: 'DELETE' });
      const receipt = deletePaymentTarget.receiptNumber;
      setDeletePaymentTarget(null);
      showNotice(`Deleted miss-sent pending entry ${receipt} and cleared owner alert.`);
      notifyBellRefresh();
      load();
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : 'Failed to delete pending entry');
      setDeletePaymentTarget(null);
    } finally {
      setDeletingPayment(false);
    }
  };

  const handleRequestCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!corrTarget) return;
    try {
      await apiFetch(`/api/payments/${corrTarget.id}/correction-request`, {
        method: 'POST',
        body: JSON.stringify({
          requestedAmountRupees: Number(reqAmount),
          requestedMethod: reqMethod,
          reason: reqReason,
        }),
      });
      setCorrTarget(null);
      showNotice('Correction request submitted to Owner for audit review.');
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : 'Failed to submit correction request');
    }
  };

  const handleCancelEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget) return;
    setCancelSubmitting(true);
    setFeedbackError('');
    try {
      await apiFetch(`/api/payments/${cancelTarget.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: cancelReason }),
      });
      setCancelTarget(null);
      setCancelReason('');
      showNotice(`Pending entry ${cancelTarget.receiptNumber} cancelled successfully.`);
      notifyBellRefresh();
      load();
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : 'Failed to cancel pending entry');
    } finally {
      setCancelSubmitting(false);
    }
  };

  const handleRequestReversal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reversalTarget) return;
    setReversalSubmitting(true);
    setFeedbackError('');
    try {
      const res = await apiFetch<{ reversal: ReversalRecord }>(`/api/payments/${reversalTarget.id}/request-reversal`, {
        method: 'POST',
        body: JSON.stringify({
          reasonCategory: reversalCategory,
          reason: reversalReason,
        }),
      });
      setReversalTarget(null);
      setReversalReason('');
      showNotice(`Reversal request ${res.reversal.reversalTransactionId} sent to Owner for approval.`);
      load();
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : 'Failed to submit reversal request');
    } finally {
      setReversalSubmitting(false);
    }
  };

  const renderRowStatus = (p: WorkerPayment) => {
    const latestRev = p.reversals?.[0];
    return (
      <div className="flex flex-wrap items-center gap-2">
        <StatusText status={p.status} />
        {p.status === 'CONFIRMED' && p.reversalStatus === 'REVERSAL_REQUESTED' && (
          <StatusText status="REVERSAL_REQUESTED" />
        )}
        {p.status === 'CONFIRMED' && p.reversalStatus === 'REVERSAL_REJECTED' && latestRev?.status === 'REJECTED' && (
          <StatusText status="REVERSAL_REJECTED" />
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">
            {mode === 'today' ? "Today's Collections" : 'My Payment History'}
          </h1>
          <p className="text-xs text-slate-500">
            Confirmed {formatINR(summary.totalCollectedPaise)} · Cable {formatINR(summary.cableCollectedPaise ?? 0)} · Internet {formatINR(summary.internetCollectedPaise ?? 0)} · Cash {formatINR(summary.cashTotalPaise)} · UPI {formatINR(summary.upiTotalPaise)}
          </p>
        </div>

        {mode === 'today' && todaySummary && todaySummary.totalEnteredCount > 0 && session?.status !== 'VERIFIED' && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={handoverNote}
              onChange={(e) => setHandoverNote(e.target.value)}
              placeholder="Optional handover note..."
              className="min-h-[40px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl w-48"
            />
            <button
              type="button"
              disabled={submittingSession}
              onClick={submitSession}
              className={`min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-white text-xs font-semibold rounded-xl cursor-pointer disabled:opacity-50 ${
                session?.status === 'SUBMITTED' ? 'bg-blue-700 hover:bg-blue-800' : 'bg-slate-900 hover:bg-slate-800'
              }`}
            >
                <Send className="w-3.5 h-3.5" />
                {submittingSession
                  ? 'Submitting...'
                  : session?.status === 'SUBMITTED'
                  ? 'Re-submit Collection'
                  : "Submit Today's Collection"}
              </button>
              {session?.status === 'SUBMITTED' && (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteSubmission(true)}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 bg-white border border-red-300 hover:bg-red-50 rounded-xl cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete Submission
                </button>
              )}
            </div>
          )}
      </div>

      {mode === 'today' && todaySummary && (
        <div
          className={`rounded-2xl border p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs ${
            session?.status === 'VERIFIED'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : session?.status === 'SUBMITTED'
              ? 'bg-blue-50 border-blue-200 text-blue-900'
              : 'bg-slate-50 border-slate-200 text-slate-800'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">End-of-Day Handover Status:</span>
            <StatusText status={session?.status || 'OPEN'} />
            <span className="font-mono">
              · {todaySummary.totalEnteredCount} entries · Total {formatINR(todaySummary.totalEnteredPaise)} (Cable{' '}
              {formatINR(todaySummary.cableTotalPaise)} · Internet {formatINR(todaySummary.internetTotalPaise)})
            </span>
          </div>
          {session?.status === 'VERIFIED' && (
            <span className="font-medium">
              Accepted by {session.verifiedBy?.fullName || 'Owner'}
              {session.verifiedAt ? ` · ${formatDateTimeIST(session.verifiedAt)}` : ''}
            </span>
          )}
          {session?.status === 'SUBMITTED' && session.submittedAt && (
            <span>Submitted {formatDateTimeIST(session.submittedAt)} — awaiting Owner acceptance</span>
          )}
        </div>
      )}

      {/* Cable TV vs Internet Service Tabs */}
      <div className="bg-white border border-slate-200 rounded-2xl p-2 flex flex-wrap items-center gap-1.5">
        {[
          { id: 'ALL' as const, label: 'All Services', Icon: Layers },
          { id: 'CABLE' as const, label: 'Cable TV', Icon: Tv },
          { id: 'INTERNET' as const, label: 'Internet', Icon: Wifi },
        ].map((tab) => {
          const Icon = tab.Icon;
          const active = service === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setService(tab.id)}
              className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl cursor-pointer ${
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

      {/* Status Filter Strip */}
      <div className="flex flex-wrap gap-1.5">
        {[
          { id: 'ALL', label: 'All Entries' },
          { id: 'PENDING_APPROVAL', label: `Pending Approval${summary.pendingApprovalCount ? ` (${summary.pendingApprovalCount})` : ''}` },
          { id: 'CONFIRMED', label: 'Approved / Confirmed' },
          { id: 'REVERSAL_REQUESTED', label: `Reversal Pending${summary.reversalRequestedCount ? ` (${summary.reversalRequestedCount})` : ''}` },
          { id: 'REVERSED', label: 'Reversed' },
          { id: 'CANCELLED', label: 'Cancelled' },
          { id: 'REJECTED', label: 'Rejected' },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setStatusFilter(tab.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-xl border transition-colors cursor-pointer ${
              statusFilter === tab.id
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {submittedMsg && <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800">{submittedMsg}</div>}
      {feedbackMsg && <div className="rounded-xl bg-blue-50 border border-blue-200 p-3 text-xs text-blue-800">{feedbackMsg}</div>}
      {feedbackError && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700">{feedbackError}</div>}

      <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100">
        {loading ? (
          <div className="p-6 text-center text-xs text-slate-500">Loading collections...</div>
        ) : payments.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">No collections recorded for this filter.</div>
        ) : (
          payments.map((p) => {
            const canCancelPending = p.status === 'PENDING_APPROVAL';
            const canRequestReversal =
              (p.status === 'CONFIRMED' || p.status === 'FLAGGED') && p.reversalStatus !== 'REVERSAL_REQUESTED';
            const hasReversalOrCancelInfo =
              (p.reversals && p.reversals.length > 0) ||
              p.status === 'CANCELLED' ||
              p.status === 'REJECTED' ||
              p.status === 'REVERSED';

            return (
              <div key={p.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-sm text-slate-900">{p.customer.name}</span>
                    <span className="text-xs font-mono text-slate-500">({p.customer.customerCode})</span>
                    {(p.customer.cableEnabled || p.customer.internetEnabled) && (
                      <span className="text-[11px] font-semibold text-blue-700">
                        {p.customer.cableEnabled && p.customer.internetEnabled
                          ? 'Cable + Internet'
                          : p.customer.internetEnabled
                          ? 'Internet'
                          : 'Cable TV'}
                      </span>
                    )}
                    {renderRowStatus(p)}
                  </div>
                  <p className="text-xs text-slate-500 font-mono">
                    {p.receiptNumber} · {p.transactionId} · {p.method} · {formatDateTimeIST(p.paymentDate)}
                  </p>
                  {p.reversalTransactionId && (
                    <p className="text-[11px] font-mono text-red-700">
                      Reversal Ref: {p.reversalTransactionId} · {p.reversalReason}
                    </p>
                  )}
                  {p.cancelReason && (
                    <p className="text-[11px] text-slate-600">
                      Reason: {p.cancelReason}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`font-mono font-bold tabular-nums mr-1 ${
                      p.status === 'REVERSED' || p.status === 'CANCELLED' || p.status === 'REJECTED'
                        ? 'text-slate-400 line-through'
                        : 'text-slate-900'
                    }`}
                  >
                    {formatINR(p.amountPaise)}
                  </span>

                  <button
                    type="button"
                    onClick={() => onOpenReceipt(p.id)}
                    className="min-w-[38px] min-h-[38px] flex items-center justify-center border border-slate-300 rounded-xl hover:bg-slate-50 cursor-pointer"
                    title="Print Receipt"
                  >
                    <Printer className="w-4 h-4 text-slate-700" />
                  </button>

                  {canCancelPending && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setCancelTarget(p);
                          setCancelReason('');
                          setFeedbackError('');
                        }}
                        className="min-h-[38px] px-3 border border-red-300 text-red-700 bg-red-50 hover:bg-red-100 rounded-xl text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        Cancel Entry
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDeletePaymentTarget(p);
                          setFeedbackError('');
                        }}
                        className="min-h-[38px] px-3 border border-red-300 text-red-700 bg-white hover:bg-red-50 rounded-xl text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
                        title="Delete miss-sent pending entry"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
                      </button>
                    </>
                  )}

                  {canRequestReversal && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setReversalTarget(p);
                          setReversalCategory('WRONG_CUSTOMER');
                          setReversalReason('');
                          setFeedbackError('');
                        }}
                        className="min-h-[38px] px-3 border border-amber-300 text-amber-800 bg-amber-50 hover:bg-amber-100 rounded-xl text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Request Reversal
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCorrTarget(p);
                          setReqAmount(p.amountPaise / 100);
                          setReqMethod(p.method);
                          setReqReason('');
                        }}
                        className="min-h-[38px] px-2.5 border border-slate-300 rounded-xl text-xs text-slate-700 hover:bg-slate-50 cursor-pointer inline-flex items-center gap-1"
                      >
                        <Flag className="w-3.5 h-3.5 text-amber-700" />
                        Correction
                      </button>
                    </>
                  )}

                  {hasReversalOrCancelInfo && (
                    <button
                      type="button"
                      onClick={() => setStatusTarget(p)}
                      className="min-h-[38px] px-3 border border-slate-300 text-slate-700 bg-white hover:bg-slate-50 rounded-xl text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
                    >
                      <Eye className="w-3.5 h-3.5 text-blue-700" />
                      View Reversal Status
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Cancel Own Pending Entry Modal */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleCancelEntry} className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Cancel Pending Entry</h3>
              <button type="button" onClick={() => setCancelTarget(null)} className="text-slate-400 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-3 bg-slate-50 rounded-xl text-xs space-y-1">
              <p className="font-mono font-semibold text-slate-900">{cancelTarget.receiptNumber}</p>
              <p className="text-slate-600">{cancelTarget.customer.name} · {formatINR(cancelTarget.amountPaise)} ({cancelTarget.method})</p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Mandatory Reason for Cancellation *</label>
              <textarea
                required
                minLength={3}
                rows={3}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="e.g. Selected wrong customer or entered wrong amount before approval..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
              />
            </div>
            <p className="text-[11px] text-slate-500">This entry will be preserved in audit history as Cancelled and will not be deleted.</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setCancelTarget(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-xl cursor-pointer">Keep Pending</button>
              <button type="submit" disabled={cancelSubmitting} className="px-4 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-xl cursor-pointer disabled:opacity-50">
                {cancelSubmitting ? 'Cancelling...' : 'Confirm Cancel Entry'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Request Reversal Modal */}
      {reversalTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleRequestReversal} className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Request Payment Reversal</h3>
              <button type="button" onClick={() => setReversalTarget(null)} className="text-slate-400 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-3 bg-slate-50 rounded-xl text-xs space-y-1">
              <p className="font-mono font-semibold text-slate-900">{reversalTarget.receiptNumber} · {reversalTarget.transactionId}</p>
              <p className="text-slate-600">{reversalTarget.customer.name} ({reversalTarget.customer.customerCode}) · {formatINR(reversalTarget.amountPaise)} ({reversalTarget.method})</p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Reversal Reason Category</label>
              <select
                value={reversalCategory}
                onChange={(e) => setReversalCategory(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-xl"
              >
                {REASON_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Mandatory Explanation for Owner *</label>
              <textarea
                required
                minLength={3}
                rows={3}
                value={reversalReason}
                onChange={(e) => setReversalReason(e.target.value)}
                placeholder="Explain why this approved entry needs to be reversed (e.g. recorded under CN-0012 instead of CN-0021)..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
              />
            </div>
            <p className="text-[11px] text-slate-500">
              Approved records are never deleted. Your reversal request will go to the Owner for verification and balance adjustment.
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReversalTarget(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-xl cursor-pointer">Close</button>
              <button type="submit" disabled={reversalSubmitting} className="px-4 py-2 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-xl cursor-pointer disabled:opacity-50">
                {reversalSubmitting ? 'Submitting...' : 'Submit Reversal Request'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* View Reversal / Cancellation Status Modal */}
      {statusTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Payment Reversal &amp; Audit Status</h3>
              <button type="button" onClick={() => setStatusTarget(null)} className="text-slate-400 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>

            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold text-slate-900">{statusTarget.receiptNumber}</span>
                <StatusText status={statusTarget.status} />
              </div>
              <p className="text-slate-700">
                Customer: <strong>{statusTarget.customer.name}</strong> ({statusTarget.customer.customerCode})
              </p>
              <p className="font-mono text-slate-600">
                Original TXN: {statusTarget.transactionId} · {formatINR(statusTarget.amountPaise)} ({statusTarget.method})
              </p>
            </div>

            {(statusTarget.status === 'CANCELLED' || statusTarget.status === 'REJECTED') && (
              <div className="p-3.5 rounded-xl border border-slate-200 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">Entry {statusTarget.status === 'CANCELLED' ? 'Cancelled' : 'Rejected'}</span>
                  <StatusText status={statusTarget.status} />
                </div>
                <p className="text-slate-700">Reason: {statusTarget.cancelReason || '—'}</p>
                {statusTarget.cancelledBy && (
                  <p className="text-slate-500">
                    By {statusTarget.cancelledBy.fullName} {statusTarget.cancelledAt ? `· ${formatDateTimeIST(statusTarget.cancelledAt)}` : ''}
                  </p>
                )}
              </div>
            )}

            {statusTarget.reversals && statusTarget.reversals.length > 0 && (
              <div className="space-y-2.5">
                <p className="text-xs font-semibold text-slate-700">Reversal Request History</p>
                {statusTarget.reversals.map((rv) => (
                  <div key={rv.id} className="p-3.5 rounded-xl border border-slate-200 text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-slate-900">{rv.reversalTransactionId}</span>
                      <StatusText status={rv.status} />
                    </div>
                    <p className="text-slate-700">
                      <span className="font-semibold">Reason{rv.reasonCategory ? ` (${rv.reasonCategory.replace('_', ' ')})` : ''}:</span> {rv.reason}
                    </p>
                    <p className="text-slate-500">
                      Requested by {rv.initiatedBy?.fullName || 'User'} · {formatDateTimeIST(rv.createdAt)}
                    </p>
                    {rv.reviewedBy && (
                      <p className="text-slate-600 pt-1 border-t border-slate-100">
                        Owner Decision by <strong>{rv.reviewedBy.fullName}</strong> ({rv.reviewedAt ? formatDateTimeIST(rv.reviewedAt) : ''})
                        {rv.reviewNote ? ` — "${rv.reviewNote}"` : ''}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              {(statusTarget.status === 'REVERSED' || statusTarget.status === 'CANCELLED') && onRecordReplacement && (
                <button
                  type="button"
                  onClick={() => {
                    setStatusTarget(null);
                    onRecordReplacement();
                  }}
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl cursor-pointer"
                >
                  Record for Correct Customer
                </button>
              )}
              <button type="button" onClick={() => setStatusTarget(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-xl cursor-pointer">
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Existing Correction Modal */}
      {corrTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleRequestCorrection} className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Request Payment Correction</h3>
              <button type="button" onClick={() => setCorrTarget(null)} className="text-slate-400 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-slate-600 font-mono">{corrTarget.receiptNumber} · {corrTarget.customer.name}</p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Correct Amount (₹)</label>
                <input type="number" required min={1} value={reqAmount} onChange={(e) => setReqAmount(Number(e.target.value))} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Correct Method</label>
                <select value={reqMethod} onChange={(e) => setReqMethod(e.target.value as 'CASH' | 'UPI')} className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-xl">
                  <option value="CASH">Cash</option>
                  <option value="UPI">UPI</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Reason for Owner Review *</label>
              <textarea required rows={3} value={reqReason} onChange={(e) => setReqReason(e.target.value)} placeholder="Explain what needs correction..." className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setCorrTarget(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-xl cursor-pointer">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-xl cursor-pointer">Submit Request</button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={confirmDeleteSubmission}
        title="Delete Today's Collection Submission"
        description="Withdraw this miss-sent daily collection submission and remove its approval alert from the Owner's notifications? Your recorded entries remain open so you can correct them and re-submit."
        confirmLabel="Delete Submission"
        variant="danger"
        loading={deletingSubmission}
        onConfirm={handleDeleteSubmission}
        onCancel={() => setConfirmDeleteSubmission(false)}
      />

      <ConfirmDialog
        open={Boolean(deletePaymentTarget)}
        title="Delete Miss-Sent Pending Entry"
        description={
          deletePaymentTarget
            ? `Permanently delete pending entry ${deletePaymentTarget.receiptNumber} (${formatINR(deletePaymentTarget.amountPaise)}) for ${deletePaymentTarget.customer.name} and remove its Owner approval alert?`
            : ''
        }
        confirmLabel="Delete Pending Entry"
        variant="danger"
        loading={deletingPayment}
        onConfirm={handleDeletePendingPayment}
        onCancel={() => setDeletePaymentTarget(null)}
      />
    </div>
  );
};

export const WorkerProfilePage: React.FC = () => {
  const { user, logout } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('');
    setError('');
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setMsg(res.message);
      setCurrentPassword('');
      setNewPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed');
    }
  };

  return (
    <div className="max-w-lg mx-auto space-y-5">
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
        <h1 className="text-lg font-bold text-slate-900">{user?.fullName}</h1>
        <p className="text-xs font-mono text-slate-500">@{user?.username} · {user?.email}</p>
        <p className="text-xs text-slate-600">Role: Field Collection Worker</p>
        <div className="pt-2 flex flex-wrap gap-3">
          <PWAInstallButton />
          <button
            type="button"
            onClick={logout}
            className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-red-700 border border-red-300 rounded-xl hover:bg-red-50 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </div>

      <form onSubmit={handlePasswordChange} className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-blue-700" />
          <h2 className="text-sm font-semibold text-slate-900">Change Password</h2>
        </div>
        {msg && (
          <div className="flex items-center gap-2 rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{msg}</span>
          </div>
        )}
        {error && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700">{error}</div>}
        <input type="password" required placeholder="Current Password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className="w-full min-h-[44px] px-3 text-sm border border-slate-300 rounded-xl" />
        <input type="password" required minLength={8} placeholder="New Password (min 8 chars)" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="w-full min-h-[44px] px-3 text-sm border border-slate-300 rounded-xl" />
        <button type="submit" className="w-full min-h-[44px] bg-slate-900 text-white text-xs font-semibold rounded-xl cursor-pointer">
          Update Password
        </button>
      </form>
    </div>
  );
};
