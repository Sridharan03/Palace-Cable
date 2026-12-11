import React, { useEffect, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Flag,
  History,
  Layers,
  MessageSquare,
  Printer,
  RotateCcw,
  Search,
  ShieldAlert,
  Trash2,
  Tv,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatDateDDMMYYYY, formatDateTimeIST, formatINR, getISTParts } from '../../shared/date.ts';
import { type WhatsAppCustomerContext } from '../../shared/whatsapp.ts';
import { StatusText } from '../../components/ui/StatusText.tsx';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog.tsx';
import { WhatsAppComposerModal } from '../../components/WhatsAppComposerModal.tsx';

type ServiceFilter = 'ALL' | 'CABLE' | 'INTERNET';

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

interface AuditEntry {
  id: number;
  actionType: string;
  userRole: string;
  reason: string | null;
  createdAt: string;
  user?: { fullName: string } | null;
}

interface PaymentRow {
  id: number;
  transactionId: string;
  receiptNumber: string;
  amountPaise: number;
  method: 'CASH' | 'UPI';
  upiReference: string | null;
  paymentDate: string;
  remarks: string | null;
  status: string;
  reversalStatus?: string;
  flagReason: string | null;
  cancelReason?: string | null;
  cancelledAt?: string | null;
  approvedAt?: string | null;
  reversalReason?: string | null;
  reversedAt?: string | null;
  reversalTransactionId?: string | null;
  customer: {
    id: number;
    customerCode: string;
    name: string;
    mobile: string;
    area: string;
    cableEnabled?: boolean;
    internetEnabled?: boolean;
    setTopBoxNo?: string | null;
    internetPlanName?: string | null;
    internetUsername?: string | null;
  };
  collectedBy: { id: number; fullName: string };
  cancelledBy?: { id: number; fullName: string } | null;
  approvedBy?: { id: number; fullName: string } | null;
  reversedBy?: { id: number; fullName: string } | null;
  reversals?: ReversalRecord[];
}

type ModalMode =
  | 'FLAG'
  | 'UNFLAG'
  | 'CORRECT'
  | 'VOID'
  | 'APPROVE_PENDING'
  | 'CANCEL_PENDING'
  | 'REJECT_PENDING'
  | 'REVERSE_DIRECT'
  | 'APPROVE_REVERSAL'
  | 'REJECT_REVERSAL';

const REASON_CATEGORIES = [
  { value: 'WRONG_CUSTOMER', label: 'Wrong Customer Selected' },
  { value: 'WRONG_AMOUNT', label: 'Incorrect Payment Amount' },
  { value: 'DUPLICATE_ENTRY', label: 'Duplicate Payment Entry' },
  { value: 'WRONG_METHOD', label: 'Wrong Payment Method (Cash/UPI)' },
  { value: 'OTHER', label: 'Other Reason' },
] as const;

export const PaymentsRegisterPage: React.FC<{
  mode: 'daily' | 'history' | 'receipts';
  onOpenReceipt: (paymentId: number) => void;
  onNavigate?: (path: string) => void;
}> = ({ mode, onOpenReceipt, onNavigate }) => {
  const ist = getISTParts();
  const [date, setDate] = useState(mode === 'daily' ? ist.isoDate : '');
  const [month, setMonth] = useState(mode === 'history' ? ist.yearMonth : '');
  const [search, setSearch] = useState('');
  const [method, setMethod] = useState('ALL');
  const [status, setStatus] = useState('ALL');
  const [service, setService] = useState<ServiceFilter>('ALL');
  const [page, setPage] = useState(1);

  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [summary, setSummary] = useState({
    cashTotalPaise: 0,
    upiTotalPaise: 0,
    totalCollectedPaise: 0,
    cableCollectedPaise: 0,
    internetCollectedPaise: 0,
    validCount: 0,
    pendingApprovalCount: 0,
    reversalRequestedCount: 0,
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [bannerMsg, setBannerMsg] = useState('');

  // Action modal
  const [actionTarget, setActionTarget] = useState<PaymentRow | null>(null);
  const [actionReversalTarget, setActionReversalTarget] = useState<ReversalRecord | null>(null);
  const [actionType, setActionType] = useState<ModalMode>('FLAG');
  const [actionReason, setActionReason] = useState('');
  const [reasonCategory, setReasonCategory] = useState('WRONG_CUSTOMER');
  const [newAmountRupees, setNewAmountRupees] = useState(0);
  const [newMethod, setNewMethod] = useState<'CASH' | 'UPI'>('CASH');
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState('');

  // History modal
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyData, setHistoryData] = useState<{
    payment: PaymentRow;
    auditLogs: AuditEntry[];
  } | null>(null);
  const [waCustomer, setWaCustomer] = useState<WhatsAppCustomerContext | null>(null);
  const [deletePendingTarget, setDeletePendingTarget] = useState<PaymentRow | null>(null);
  const [deletingPending, setDeletingPending] = useState(false);

  const load = () => {
    setLoading(true);
    setLoadError('');
    const params = new URLSearchParams({
      search,
      method,
      status,
      service,
      page: String(page),
      pageSize: '30',
    });
    if (mode === 'daily' && date) params.set('date', date);
    if (mode === 'history' && month) params.set('month', month);

    apiFetch<{
      payments: PaymentRow[];
      total: number;
      totalPages: number;
      summary: typeof summary;
    }>(`/api/payments?${params.toString()}`)
      .then((res) => {
        setPayments(res.payments);
        setTotal(res.total);
        setTotalPages(Math.max(1, res.totalPages));
        setSummary(res.summary);
      })
      .catch((err) => {
        setLoadError(err instanceof Error ? err.message : 'Failed to load payment records');
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [mode, date, month, search, method, status, service, page]);

  const openActionModal = (p: PaymentRow, type: ModalMode, rev?: ReversalRecord | null) => {
    setActionTarget(p);
    setActionReversalTarget(rev ?? null);
    setActionType(type);
    setActionReason('');
    setReasonCategory(rev?.reasonCategory || 'WRONG_CUSTOMER');
    setNewAmountRupees(p.amountPaise / 100);
    setNewMethod(p.method);
    setActionError('');
  };

  const openHistoryModal = async (p: PaymentRow) => {
    setHistoryLoading(true);
    setHistoryData({ payment: p, auditLogs: [] });
    try {
      const res = await apiFetch<{ payment: PaymentRow; auditLogs: AuditEntry[] }>(`/api/payments/${p.id}`);
      setHistoryData({ payment: res.payment, auditLogs: res.auditLogs || [] });
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleActionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionTarget) return;
    setActionError('');
    setSubmitting(true);
    try {
      let notice = '';
      if (actionType === 'APPROVE_PENDING') {
        await apiFetch(`/api/payments/${actionTarget.id}/approve`, { method: 'POST', body: JSON.stringify({}) });
        notice = `Approved pending entry ${actionTarget.receiptNumber}. Customer balance updated.`;
      } else if (actionType === 'CANCEL_PENDING') {
        await apiFetch(`/api/payments/${actionTarget.id}/cancel`, {
          method: 'POST',
          body: JSON.stringify({ reason: actionReason }),
        });
        notice = `Cancelled pending entry ${actionTarget.receiptNumber}.`;
      } else if (actionType === 'REJECT_PENDING') {
        await apiFetch(`/api/payments/${actionTarget.id}/reject`, {
          method: 'POST',
          body: JSON.stringify({ reason: actionReason }),
        });
        notice = `Rejected pending entry ${actionTarget.receiptNumber}.`;
      } else if (actionType === 'REVERSE_DIRECT') {
        const res = await apiFetch<{ reversal: ReversalRecord }>(`/api/payments/${actionTarget.id}/reverse`, {
          method: 'POST',
          body: JSON.stringify({ reasonCategory, reason: actionReason }),
        });
        notice = `Reversed ${actionTarget.receiptNumber} (${res.reversal.reversalTransactionId}). Customer balance recalculated.`;
      } else if (actionType === 'APPROVE_REVERSAL') {
        if (!actionReversalTarget) throw new Error('Reversal request record not found');
        const res = await apiFetch<{ reversal: ReversalRecord }>(
          `/api/payments/reversals/${actionReversalTarget.id}/approve`,
          {
            method: 'POST',
            body: JSON.stringify({ reviewNote: actionReason || 'Approved by owner' }),
          }
        );
        notice = `Approved reversal ${res.reversal.reversalTransactionId} for ${actionTarget.receiptNumber}.`;
      } else if (actionType === 'REJECT_REVERSAL') {
        if (!actionReversalTarget) throw new Error('Reversal request record not found');
        await apiFetch(`/api/payments/reversals/${actionReversalTarget.id}/reject`, {
          method: 'POST',
          body: JSON.stringify({ reviewNote: actionReason }),
        });
        notice = `Rejected reversal request for ${actionTarget.receiptNumber}.`;
      } else {
        await apiFetch(`/api/payments/${actionTarget.id}/action`, {
          method: 'POST',
          body: JSON.stringify({
            action: actionType,
            reason: actionReason,
            newAmountRupees: actionType === 'CORRECT' ? Number(newAmountRupees) : undefined,
            newMethod: actionType === 'CORRECT' ? newMethod : undefined,
          }),
        });
        notice = `Updated ${actionTarget.receiptNumber} (${actionType}).`;
      }

      setActionTarget(null);
      setActionReversalTarget(null);
      setBannerMsg(notice);
      setTimeout(() => setBannerMsg(''), 5000);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('cablenet:notifications-updated'));
      }
      load();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeletePending = async () => {
    if (!deletePendingTarget) return;
    setDeletingPending(true);
    try {
      await apiFetch(`/api/payments/${deletePendingTarget.id}`, { method: 'DELETE' });
      const receipt = deletePendingTarget.receiptNumber;
      setDeletePendingTarget(null);
      setBannerMsg(`Deleted miss-sent pending entry ${receipt} and removed its owner alert.`);
      setTimeout(() => setBannerMsg(''), 5000);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('cablenet:notifications-updated'));
      }
      load();
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to delete pending entry');
      setDeletePendingTarget(null);
    } finally {
      setDeletingPending(false);
    }
  };

  const title =
    mode === 'daily'
      ? 'Daily Collections'
      : mode === 'receipts'
      ? 'Receipt Management'
      : 'Payment Register & History';

  const requiresReason = actionType !== 'APPROVE_PENDING' && actionType !== 'APPROVE_REVERSAL';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{title}</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Audited payment approvals, cancellations, and reversals (original records are always preserved)
          </p>
        </div>
      </div>

      {/* Service Section Switcher */}
      <div className="bg-white border border-slate-200 rounded-xl p-2 flex flex-wrap items-center gap-1.5">
        {[
          { id: 'ALL' as const, label: 'All Services', Icon: Layers },
          { id: 'CABLE' as const, label: 'Cable TV Only', Icon: Tv },
          { id: 'INTERNET' as const, label: 'Internet Broadband Only', Icon: Wifi },
        ].map((tab) => {
          const Icon = tab.Icon;
          const active = service === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setService(tab.id);
                setPage(1);
              }}
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg cursor-pointer transition-colors ${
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

      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Confirmed Collected</p>
          <p className="mt-1 text-lg font-bold font-mono text-slate-900 tabular-nums">{formatINR(summary.totalCollectedPaise)}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Cable TV Total</p>
          <p className="mt-1 text-lg font-bold font-mono text-slate-900 tabular-nums">{formatINR(summary.cableCollectedPaise ?? 0)}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Internet Total</p>
          <p className="mt-1 text-lg font-bold font-mono text-blue-700 tabular-nums">{formatINR(summary.internetCollectedPaise ?? 0)}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Cash Total</p>
          <p className="mt-1 text-lg font-bold font-mono text-emerald-700 tabular-nums">{formatINR(summary.cashTotalPaise)}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">UPI Total</p>
          <p className="mt-1 text-lg font-bold font-mono text-blue-700 tabular-nums">{formatINR(summary.upiTotalPaise)}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Pending Approvals / Reversals</p>
          <p className="mt-1 text-lg font-bold font-mono text-amber-700 tabular-nums">
            {summary.pendingApprovalCount} / {summary.reversalRequestedCount}
          </p>
        </div>
      </div>

      {/* Quick Queue Tabs */}
      {mode !== 'receipts' && (
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'ALL', label: 'All Entries' },
            { id: 'PENDING_APPROVAL', label: `Pending Approval (${summary.pendingApprovalCount})` },
            { id: 'REVERSAL_REQUESTED', label: `Reversal Requests (${summary.reversalRequestedCount})` },
            { id: 'CONFIRMED', label: 'Confirmed' },
            { id: 'REVERSED', label: 'Reversed' },
            { id: 'CANCELLED', label: 'Cancelled' },
            { id: 'REJECTED', label: 'Rejected' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setStatus(tab.id);
                setPage(1);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                status === tab.id
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      {loadError && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs text-red-700 flex items-center justify-between gap-3">
          <span>{loadError}</span>
          <button type="button" onClick={load} className="font-semibold underline cursor-pointer shrink-0">
            Retry
          </button>
        </div>
      )}

      {bannerMsg && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-2.5 text-xs font-medium text-emerald-800">
          {bannerMsg}
        </div>
      )}

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder="Search receipt #, TXN / reversal ID, customer name, ID..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>

        {mode === 'daily' && (
          <input
            type="date"
            value={date}
            onChange={(e) => { setDate(e.target.value); setPage(1); }}
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
          />
        )}

        {mode === 'history' && (
          <input
            type="month"
            value={month}
            onChange={(e) => { setMonth(e.target.value); setPage(1); }}
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
          />
        )}

        <select
          value={method}
          onChange={(e) => { setMethod(e.target.value); setPage(1); }}
          className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
        >
          <option value="ALL">All Methods</option>
          <option value="CASH">Cash</option>
          <option value="UPI">UPI</option>
        </select>

        <select
          value={status}
          onChange={(e) => { setStatus(e.target.value); setPage(1); }}
          className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
        >
          <option value="ALL">All Statuses</option>
          <option value="PENDING_APPROVAL">Pending Approval</option>
          <option value="REVERSAL_REQUESTED">Reversal Requested</option>
          <option value="CONFIRMED">Confirmed</option>
          <option value="REVERSED">Reversed</option>
          <option value="CANCELLED">Cancelled</option>
          <option value="REJECTED">Rejected</option>
          <option value="FLAGGED">Flagged</option>
          <option value="CORRECTED">Corrected</option>
          <option value="VOIDED">Voided</option>
        </select>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Receipt &amp; Date</th>
                <th className="px-4 py-2.5 font-semibold">Customer</th>
                <th className="px-4 py-2.5 font-semibold">Method</th>
                <th className="px-4 py-2.5 font-semibold">Collected By</th>
                <th className="px-4 py-2.5 font-semibold">Status</th>
                <th className="px-4 py-2.5 font-semibold text-right">Amount</th>
                <th className="px-4 py-2.5 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-xs text-slate-500">Loading payments...</td>
                </tr>
              ) : payments.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-xs text-slate-500">No payments found for the selected filter.</td>
                </tr>
              ) : (
                payments.map((p) => {
                  const pendingRev = p.reversals?.find((r) => r.status === 'PENDING') || null;
                  const isExcluded = ['REVERSED', 'CANCELLED', 'REJECTED', 'VOIDED', 'CORRECTED'].includes(p.status);
                  return (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5">
                        <button
                          type="button"
                          onClick={() => onOpenReceipt(p.id)}
                          className="font-mono text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                        >
                          {p.receiptNumber}
                        </button>
                        <div className="text-[11px] font-mono text-slate-500 tabular-nums">{formatDateTimeIST(p.paymentDate)}</div>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-slate-900">{p.customer.name}</div>
                        <div className="text-xs font-mono text-slate-500">
                          {p.customer.customerCode} · {p.customer.area}
                          {p.customer.cableEnabled && p.customer.internetEnabled
                            ? ' · Cable + Internet'
                            : p.customer.internetEnabled
                            ? ' · Internet'
                            : p.customer.cableEnabled
                            ? ' · Cable TV'
                            : ''}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-xs">
                        <span className="font-semibold text-slate-800">{p.method}</span>
                        {p.upiReference && <div className="font-mono text-[11px] text-slate-500">{p.upiReference}</div>}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-700">{p.collectedBy.fullName}</td>
                      <td className="px-4 py-2.5">
                        <div className="flex flex-col gap-1">
                          <StatusText status={p.status} />
                          {p.status === 'CONFIRMED' && p.reversalStatus === 'REVERSAL_REQUESTED' && (
                            <StatusText status="REVERSAL_REQUESTED" />
                          )}
                          {p.status === 'CONFIRMED' && p.reversalStatus === 'REVERSAL_REJECTED' && (
                            <StatusText status="REVERSAL_REJECTED" />
                          )}
                          {(p.reversalReason || p.cancelReason || p.flagReason) && (
                            <div className="text-[11px] text-slate-500 max-w-[190px] truncate" title={p.reversalReason || p.cancelReason || p.flagReason || ''}>
                              {p.reversalReason || p.cancelReason || p.flagReason}
                            </div>
                          )}
                        </div>
                      </td>
                      <td className={`px-4 py-2.5 text-right font-mono font-bold tabular-nums ${isExcluded ? 'text-slate-400 line-through' : 'text-slate-900'}`}>
                        {formatINR(p.amountPaise)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openHistoryModal(p)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-700 hover:bg-slate-100 border border-slate-200 rounded cursor-pointer"
                            title="View Payment & Reversal History"
                          >
                            <History className="w-3.5 h-3.5 text-blue-700" />
                            View History
                          </button>

                          <button
                            type="button"
                            onClick={() => onOpenReceipt(p.id)}
                            className="p-1.5 text-slate-600 hover:text-blue-700 border border-slate-200 rounded cursor-pointer"
                            title="View / Print Receipt"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>

                          {(p.status === 'CONFIRMED' || p.status === 'FLAGGED') && (
                            <button
                              type="button"
                              onClick={() =>
                                setWaCustomer({
                                  id: p.customer.id,
                                  customerCode: p.customer.customerCode,
                                  name: p.customer.name,
                                  mobile: p.customer.mobile,
                                  area: p.customer.area,
                                  lastPaymentAmountPaise: p.amountPaise,
                                  lastPaymentMethod: p.method,
                                  lastPaymentDateText: formatDateDDMMYYYY(p.paymentDate),
                                  receiptNumber: p.receiptNumber,
                                  serviceLabel:
                                    p.customer.cableEnabled && p.customer.internetEnabled
                                      ? 'Cable TV & Internet'
                                      : p.customer.internetEnabled
                                      ? 'Internet Broadband'
                                      : 'Cable TV',
                                })
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-300 rounded hover:bg-emerald-100 cursor-pointer"
                              title="Send WhatsApp Payment Confirmation"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                              WhatsApp
                            </button>
                          )}

                          {mode !== 'receipts' && p.status === 'PENDING_APPROVAL' && (
                            <>
                              <button
                                type="button"
                                onClick={() => openActionModal(p, 'APPROVE_PENDING')}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Approve Entry
                              </button>
                              <button
                                type="button"
                                onClick={() => openActionModal(p, 'CANCEL_PENDING')}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-slate-700 border border-slate-300 hover:bg-slate-100 rounded cursor-pointer"
                              >
                                <Ban className="w-3.5 h-3.5" />
                                Cancel Entry
                              </button>
                              <button
                                type="button"
                                onClick={() => openActionModal(p, 'REJECT_PENDING')}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-red-700 border border-red-200 hover:bg-red-50 rounded cursor-pointer"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                Reject Entry
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeletePendingTarget(p)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-red-700 bg-white border border-red-300 hover:bg-red-50 rounded cursor-pointer"
                                title="Delete miss-sent pending entry"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Delete
                              </button>
                            </>
                          )}

                          {mode !== 'receipts' && (p.status === 'CONFIRMED' || p.status === 'FLAGGED') && pendingRev && (
                            <>
                              <button
                                type="button"
                                onClick={() => openActionModal(p, 'APPROVE_REVERSAL', pendingRev)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Approve Reversal
                              </button>
                              <button
                                type="button"
                                onClick={() => openActionModal(p, 'REJECT_REVERSAL', pendingRev)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-red-700 border border-red-200 hover:bg-red-50 rounded cursor-pointer"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                Reject Reversal
                              </button>
                            </>
                          )}

                          {mode !== 'receipts' && (p.status === 'CONFIRMED' || p.status === 'FLAGGED') && !pendingRev && (
                            <>
                              <button
                                type="button"
                                onClick={() => openActionModal(p, 'REVERSE_DIRECT')}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-red-700 border border-red-200 bg-red-50 hover:bg-red-100 rounded cursor-pointer"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                Reverse Entry
                              </button>
                              {p.status === 'CONFIRMED' ? (
                                <button
                                  type="button"
                                  onClick={() => openActionModal(p, 'FLAG')}
                                  className="p-1.5 text-amber-700 hover:bg-amber-50 border border-slate-200 rounded cursor-pointer"
                                  title="Flag Entry"
                                >
                                  <Flag className="w-3.5 h-3.5" />
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => openActionModal(p, 'UNFLAG')}
                                  className="px-2 py-1 text-xs text-emerald-700 border border-emerald-200 rounded cursor-pointer"
                                >
                                  Clear Flag
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openActionModal(p, 'CORRECT')}
                                className="px-2 py-1 text-xs text-slate-700 border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                              >
                                Correct
                              </button>
                              {p.status === 'CONFIRMED' && (
                                <button
                                  type="button"
                                  onClick={() => openActionModal(p, 'VOID')}
                                  className="px-2 py-1 text-xs text-slate-600 border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                                >
                                  Void
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-slate-600">
          <span>Page {page} of {totalPages} · {total} entries</span>
          <div className="flex gap-2">
            <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg disabled:opacity-40 cursor-pointer">Previous</button>
            <button type="button" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg disabled:opacity-40 cursor-pointer">Next</button>
          </div>
        </div>
      )}

      {/* Owner Action Modal (Approve / Cancel / Reject / Reverse / Flag / Correct / Void) */}
      {actionTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleActionSubmit} className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-5 h-5 text-amber-700" />
                <h3 className="text-base font-semibold text-slate-900">
                  {actionType === 'FLAG' && 'Flag Suspicious Payment'}
                  {actionType === 'UNFLAG' && 'Clear Payment Flag'}
                  {actionType === 'CORRECT' && 'Audited Payment Correction'}
                  {actionType === 'VOID' && 'Void Payment Entry'}
                  {actionType === 'APPROVE_PENDING' && 'Approve Pending Entry'}
                  {actionType === 'CANCEL_PENDING' && 'Cancel Pending Entry'}
                  {actionType === 'REJECT_PENDING' && 'Reject Pending Entry'}
                  {actionType === 'REVERSE_DIRECT' && 'Reverse Approved Payment'}
                  {actionType === 'APPROVE_REVERSAL' && 'Approve Reversal Request'}
                  {actionType === 'REJECT_REVERSAL' && 'Reject Reversal Request'}
                </h3>
              </div>
              <button type="button" onClick={() => setActionTarget(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 bg-slate-50 rounded-lg text-xs space-y-1">
              <p className="font-mono font-semibold text-slate-900">{actionTarget.receiptNumber} · {actionTarget.transactionId}</p>
              <p className="text-slate-600">
                {actionTarget.customer.name} ({actionTarget.customer.customerCode}) · {formatINR(actionTarget.amountPaise)} ({actionTarget.method})
              </p>
              {actionReversalTarget && (
                <div className="pt-1.5 mt-1.5 border-t border-slate-200 text-amber-900">
                  <p className="font-semibold">Worker Reversal Request: {actionReversalTarget.reversalTransactionId}</p>
                  <p>Requested by {actionReversalTarget.initiatedBy?.fullName}: &ldquo;{actionReversalTarget.reason}&rdquo;</p>
                </div>
              )}
            </div>

            {actionError && <div className="rounded bg-red-50 border border-red-200 p-2.5 text-xs text-red-700">{actionError}</div>}

            {actionType === 'CORRECT' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Corrected Amount (₹)</label>
                  <input
                    type="number"
                    required
                    min={1}
                    value={newAmountRupees}
                    onChange={(e) => setNewAmountRupees(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Corrected Method</label>
                  <select
                    value={newMethod}
                    onChange={(e) => setNewMethod(e.target.value as 'CASH' | 'UPI')}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="CASH">Cash</option>
                    <option value="UPI">UPI</option>
                  </select>
                </div>
              </div>
            )}

            {actionType === 'REVERSE_DIRECT' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Reversal Reason Category</label>
                <select
                  value={reasonCategory}
                  onChange={(e) => setReasonCategory(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                >
                  {REASON_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {requiresReason ? 'Mandatory Audit Reason *' : 'Owner Approval Note (Optional)'}
              </label>
              <textarea
                required={requiresReason}
                minLength={requiresReason ? 3 : 0}
                rows={3}
                value={actionReason}
                onChange={(e) => setActionReason(e.target.value)}
                placeholder={
                  actionType === 'REVERSE_DIRECT'
                    ? 'Explain why this confirmed payment is being reversed...'
                    : actionType === 'REJECT_REVERSAL'
                    ? 'Explain why this reversal request is rejected...'
                    : 'Enter audit reason or verification note...'
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            {(actionType === 'REVERSE_DIRECT' || actionType === 'APPROVE_REVERSAL') && (
              <p className="text-[11px] text-slate-600 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
                Confirming reversal will preserve the original transaction, create a linked reversal record, restore the customer&apos;s unpaid invoice balance, and deduct the collection from daily/monthly totals.
              </p>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setActionTarget(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer">
                Close
              </button>
              <button
                type="submit"
                disabled={submitting}
                className={`px-4 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer disabled:opacity-50 ${
                  ['VOID', 'CANCEL_PENDING', 'REJECT_PENDING', 'REVERSE_DIRECT', 'REJECT_REVERSAL'].includes(actionType)
                    ? 'bg-red-700 hover:bg-red-800'
                    : actionType === 'APPROVE_PENDING' || actionType === 'APPROVE_REVERSAL'
                    ? 'bg-emerald-700 hover:bg-emerald-800'
                    : 'bg-blue-700 hover:bg-blue-800'
                }`}
              >
                {submitting ? 'Processing...' : 'Confirm'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* View Original Payment + Reversal + Audit History Modal */}
      {historyData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <History className="w-5 h-5 text-blue-700" />
                <h3 className="text-base font-semibold text-slate-900">Payment &amp; Reversal Audit History</h3>
              </div>
              <button type="button" onClick={() => setHistoryData(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Original Payment Details */}
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-500 uppercase tracking-wider">Original Payment Record</span>
                <StatusText status={historyData.payment.status} />
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-1">
                <div>
                  <p className="text-slate-500">Receipt / TXN ID</p>
                  <p className="font-mono font-semibold text-slate-900">{historyData.payment.receiptNumber}</p>
                  <p className="font-mono text-[11px] text-slate-500">{historyData.payment.transactionId}</p>
                </div>
                <div>
                  <p className="text-slate-500">Customer</p>
                  <p className="font-semibold text-slate-900">{historyData.payment.customer.name}</p>
                  <p className="font-mono text-[11px] text-slate-500">{historyData.payment.customer.customerCode}</p>
                </div>
                <div>
                  <p className="text-slate-500">Amount &amp; Method</p>
                  <p className="font-mono font-bold text-slate-900">{formatINR(historyData.payment.amountPaise)} ({historyData.payment.method})</p>
                  <p className="text-[11px] text-slate-500">By {historyData.payment.collectedBy.fullName}</p>
                </div>
              </div>
              <p className="text-[11px] font-mono text-slate-500 pt-1 border-t border-slate-200">
                Recorded: {formatDateTimeIST(historyData.payment.paymentDate)}
                {historyData.payment.approvedBy && ` · Approved by ${historyData.payment.approvedBy.fullName}`}
              </p>
            </div>

            {/* Cancellation / Rejection Info */}
            {(historyData.payment.status === 'CANCELLED' || historyData.payment.status === 'REJECTED') && (
              <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-red-900">
                    Entry {historyData.payment.status === 'CANCELLED' ? 'Cancelled' : 'Rejected'}
                  </span>
                  <StatusText status={historyData.payment.status} />
                </div>
                <p className="text-red-800">Reason: {historyData.payment.cancelReason || '—'}</p>
                <p className="text-red-700 font-mono text-[11px]">
                  By {historyData.payment.cancelledBy?.fullName || 'User'}
                  {historyData.payment.cancelledAt ? ` · ${formatDateTimeIST(historyData.payment.cancelledAt)}` : ''}
                </p>
              </div>
            )}

            {/* Reversal Details Together */}
            {historyData.payment.reversals && historyData.payment.reversals.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-slate-700 uppercase tracking-wider">Linked Reversal Records</h4>
                {historyData.payment.reversals.map((rv) => (
                  <div key={rv.id} className="p-4 border border-slate-200 rounded-xl text-xs space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-slate-900">{rv.reversalTransactionId}</span>
                      <StatusText status={rv.status} />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <p className="text-slate-700">
                        <span className="text-slate-500">Reversed Amount:</span>{' '}
                        <strong className="font-mono">{formatINR(rv.amountPaise)} ({rv.method})</strong>
                      </p>
                      <p className="text-slate-700">
                        <span className="text-slate-500">Category:</span>{' '}
                        <strong>{rv.reasonCategory?.replace(/_/g, ' ') || 'OTHER'}</strong>
                      </p>
                    </div>
                    <p className="text-slate-800"><span className="text-slate-500">Reason:</span> {rv.reason}</p>
                    <p className="text-slate-500 font-mono text-[11px]">
                      Initiated by {rv.initiatedBy?.fullName || 'User'} · {formatDateTimeIST(rv.createdAt)}
                    </p>
                    {rv.reviewedBy && (
                      <p className="text-slate-600 font-mono text-[11px] pt-1 border-t border-slate-100">
                        Reviewed by {rv.reviewedBy.fullName} ({rv.reviewedAt ? formatDateTimeIST(rv.reviewedAt) : ''})
                        {rv.reviewNote ? ` · Note: ${rv.reviewNote}` : ''}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Audit Trail */}
            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-slate-700 uppercase tracking-wider">Audit Log Trail</h4>
              {historyLoading ? (
                <p className="text-xs text-slate-500">Loading audit events...</p>
              ) : historyData.auditLogs.length === 0 ? (
                <p className="text-xs text-slate-500">No audit entries logged yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                  {historyData.auditLogs.map((a) => (
                    <div key={a.id} className="px-3.5 py-2.5 text-xs flex items-center justify-between gap-3">
                      <div>
                        <span className="font-mono font-semibold text-slate-900">{a.actionType}</span>
                        {a.reason && <span className="text-slate-600"> · {a.reason}</span>}
                      </div>
                      <span className="font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {a.user?.fullName || a.userRole} · {formatDateTimeIST(a.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              {(historyData.payment.status === 'REVERSED' || historyData.payment.status === 'CANCELLED') && onNavigate && (
                <button
                  type="button"
                  onClick={() => {
                    setHistoryData(null);
                    onNavigate('/owner/outstanding');
                  }}
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                >
                  Record Payment for Correct Customer
                </button>
              )}
              <button
                type="button"
                onClick={() => setHistoryData(null)}
                className="px-4 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      <WhatsAppComposerModal
        open={Boolean(waCustomer)}
        customer={waCustomer}
        initialTemplate="PAYMENT_CONFIRMATION"
        onClose={() => setWaCustomer(null)}
      />

      <ConfirmDialog
        open={Boolean(deletePendingTarget)}
        title="Delete Miss-Sent Pending Entry"
        description={
          deletePendingTarget
            ? `Permanently delete pending payment ${deletePendingTarget.receiptNumber} (${formatINR(deletePendingTarget.amountPaise)}) for ${deletePendingTarget.customer.name} and clear its approval notification?`
            : ''
        }
        confirmLabel="Delete Pending Entry"
        variant="danger"
        loading={deletingPending}
        onConfirm={handleDeletePending}
        onCancel={() => setDeletePendingTarget(null)}
      />
    </div>
  );
};
