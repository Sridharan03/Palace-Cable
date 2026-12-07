import React, { useEffect, useState } from 'react';
import { Flag, Printer, Search, ShieldAlert, X } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatDateTimeIST, formatINR, getISTParts } from '../../shared/date.ts';
import { StatusText } from '../../components/ui/StatusText.tsx';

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
  flagReason: string | null;
  customer: { id: number; customerCode: string; name: string; mobile: string; area: string };
  collectedBy: { id: number; fullName: string };
}

export const PaymentsRegisterPage: React.FC<{
  mode: 'daily' | 'history' | 'receipts';
  onOpenReceipt: (paymentId: number) => void;
}> = ({ mode, onOpenReceipt }) => {
  const ist = getISTParts();
  const [date, setDate] = useState(mode === 'daily' ? ist.isoDate : '');
  const [month, setMonth] = useState(mode === 'history' ? ist.yearMonth : '');
  const [search, setSearch] = useState('');
  const [method, setMethod] = useState('ALL');
  const [status, setStatus] = useState('ALL');
  const [page, setPage] = useState(1);

  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [summary, setSummary] = useState({ cashTotalPaise: 0, upiTotalPaise: 0, totalCollectedPaise: 0, validCount: 0 });
  const [loading, setLoading] = useState(true);

  const [actionTarget, setActionTarget] = useState<PaymentRow | null>(null);
  const [actionType, setActionType] = useState<'FLAG' | 'UNFLAG' | 'CORRECT' | 'VOID'>('FLAG');
  const [actionReason, setActionReason] = useState('');
  const [newAmountRupees, setNewAmountRupees] = useState(0);
  const [newMethod, setNewMethod] = useState<'CASH' | 'UPI'>('CASH');
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState('');

  const load = () => {
    setLoading(true);
    const params = new URLSearchParams({
      search,
      method,
      status,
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
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [mode, date, month, search, method, status, page]);

  const openActionModal = (p: PaymentRow, type: 'FLAG' | 'UNFLAG' | 'CORRECT' | 'VOID') => {
    setActionTarget(p);
    setActionType(type);
    setActionReason('');
    setNewAmountRupees(p.amountPaise / 100);
    setNewMethod(p.method);
    setActionError('');
  };

  const handleActionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionTarget) return;
    setActionError('');
    setSubmitting(true);
    try {
      await apiFetch(`/api/payments/${actionTarget.id}/action`, {
        method: 'POST',
        body: JSON.stringify({
          action: actionType,
          reason: actionReason,
          newAmountRupees: actionType === 'CORRECT' ? Number(newAmountRupees) : undefined,
          newMethod: actionType === 'CORRECT' ? newMethod : undefined,
        }),
      });
      setActionTarget(null);
      load();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setSubmitting(false);
    }
  };

  const title =
    mode === 'daily'
      ? 'Daily Collections'
      : mode === 'receipts'
      ? 'Receipt Management'
      : 'Payment Register & History';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{title}</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            All worker and owner collections with audited Flag / Correction / Void controls (never silently deleted)
          </p>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Total Collected</p>
          <p className="mt-1 text-lg font-bold font-mono text-slate-900 tabular-nums">{formatINR(summary.totalCollectedPaise)}</p>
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
          <p className="text-xs text-slate-500">Confirmed Receipts</p>
          <p className="mt-1 text-lg font-bold font-mono text-slate-900 tabular-nums">{summary.validCount}</p>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder="Search receipt #, customer name, ID, UPI ref..."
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
          <option value="CONFIRMED">Confirmed</option>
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
                payments.map((p) => (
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
                      <div className="text-xs font-mono text-slate-500">{p.customer.customerCode} · {p.customer.area}</div>
                    </td>
                    <td className="px-4 py-2.5 text-xs">
                      <span className="font-semibold text-slate-800">{p.method}</span>
                      {p.upiReference && <div className="font-mono text-[11px] text-slate-500">{p.upiReference}</div>}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-700">{p.collectedBy.fullName}</td>
                    <td className="px-4 py-2.5">
                      <StatusText status={p.status} />
                      {p.flagReason && <div className="text-[11px] text-slate-500 max-w-[160px] truncate">{p.flagReason}</div>}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono font-bold text-slate-900 tabular-nums">
                      {formatINR(p.amountPaise)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenReceipt(p.id)}
                          className="p-1.5 text-slate-600 hover:text-blue-700 border border-slate-200 rounded cursor-pointer"
                          title="View / Print Receipt"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                        {mode !== 'receipts' && p.status === 'CONFIRMED' && (
                          <>
                            <button
                              type="button"
                              onClick={() => openActionModal(p, 'FLAG')}
                              className="p-1.5 text-amber-700 hover:bg-amber-50 border border-slate-200 rounded cursor-pointer"
                              title="Flag Entry"
                            >
                              <Flag className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openActionModal(p, 'CORRECT')}
                              className="px-2 py-1 text-xs text-slate-700 border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                            >
                              Correct
                            </button>
                            <button
                              type="button"
                              onClick={() => openActionModal(p, 'VOID')}
                              className="px-2 py-1 text-xs text-red-700 border border-red-200 rounded hover:bg-red-50 cursor-pointer"
                            >
                              Void
                            </button>
                          </>
                        )}
                        {mode !== 'receipts' && p.status === 'FLAGGED' && (
                          <>
                            <button
                              type="button"
                              onClick={() => openActionModal(p, 'UNFLAG')}
                              className="px-2 py-1 text-xs text-emerald-700 border border-emerald-200 rounded cursor-pointer"
                            >
                              Clear Flag
                            </button>
                            <button
                              type="button"
                              onClick={() => openActionModal(p, 'CORRECT')}
                              className="px-2 py-1 text-xs text-slate-700 border border-slate-200 rounded cursor-pointer"
                            >
                              Correct
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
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

      {/* Audited Payment Correction / Void / Flag Modal */}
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
                </h3>
              </div>
              <button type="button" onClick={() => setActionTarget(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 bg-slate-50 rounded-lg text-xs space-y-1">
              <p className="font-mono font-semibold text-slate-900">{actionTarget.receiptNumber}</p>
              <p className="text-slate-600">{actionTarget.customer.name} · Original: {formatINR(actionTarget.amountPaise)} ({actionTarget.method})</p>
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

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Mandatory Audit Reason *</label>
              <textarea
                required
                rows={3}
                value={actionReason}
                onChange={(e) => setActionReason(e.target.value)}
                placeholder="Explain original vs corrected value or reason for action..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setActionTarget(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer">
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className={`px-4 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer ${
                  actionType === 'VOID' ? 'bg-red-700 hover:bg-red-800' : 'bg-blue-700 hover:bg-blue-800'
                }`}
              >
                {submitting ? 'Saving Audit...' : 'Confirm Action'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
