import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, FileSpreadsheet, Lock, RefreshCw, RotateCcw, ShieldCheck } from 'lucide-react';
import { apiFetch, downloadFile } from '../../lib/api.ts';
import { formatDateTimeIST, formatINR, getISTParts } from '../../shared/date.ts';
import { StatusText } from '../../components/ui/StatusText.tsx';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog.tsx';

interface ClosingSummary {
  id: number;
  accountingMonth: string;
  monthLabel: string;
  snapshotRef: string;
  status: string;
  totalCustomers: number;
  activeCustomers: number;
  cableConnections: number;
  internetConnections: number;
  totalOpeningPaise: number;
  totalMonthlyBillingPaise: number;
  totalCollectionsPaise: number;
  totalCashPaise: number;
  totalUpiPaise: number;
  totalCreditPaise: number;
  totalClosingOutstandingPaise: number;
  transactionCount: number;
  exceptionCount: number;
  approvedAt: string | null;
  finalizedAt: string | null;
  approvedBy: { fullName: string } | null;
}

interface ClosingDetailResponse {
  accountingMonth: string;
  monthLabel: string;
  closing: (ClosingSummary & {
    customerSnapshots: Array<{
      id: number;
      customerCode: string;
      customerName: string;
      openingBalancePaise: number;
      currentMonthlyBillPaise: number;
      totalPayablePaise: number;
      totalPaidPaise: number;
      closingOutstandingPaise: number;
    }>;
  }) | null;
  exceptions: Array<{ type: string; severity: string; title: string; detail: string }>;
  workerTotals: Array<{ workerId: number; workerName: string; cashPaise: number; upiPaise: number; totalPaise: number; count: number }>;
  liveTransactionsCount: number;
}

export const ClosingAndReportsPage: React.FC<{
  initialTab: 'closing' | 'approvals' | 'reports';
}> = ({ initialTab }) => {
  const [closings, setClosings] = useState<ClosingSummary[]>([]);
  const [selectedMonth, setSelectedMonth] = useState(getISTParts().yearMonth);
  const [detail, setDetail] = useState<ClosingDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [confirmApprove, setConfirmApprove] = useState(false);
  const [confirmFinalize, setConfirmFinalize] = useState(false);
  const [confirmReopen, setConfirmReopen] = useState(false);
  const [reopenReason, setReopenReason] = useState('');

  const loadList = async () => {
    const res = await apiFetch<{ closings: ClosingSummary[] }>('/api/closings');
    setClosings(res.closings);
  };

  const loadDetail = async (month: string) => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<ClosingDetailResponse>(`/api/closings/${month}`);
      setDetail(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load closing details');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadList();
  }, []);

  useEffect(() => {
    if (initialTab === 'reports') {
      // Pick latest finalized month if available
      apiFetch<{ closings: ClosingSummary[] }>('/api/closings').then((res) => {
        const finalized = res.closings.find((c) => c.status === 'FINALIZED');
        if (finalized) setSelectedMonth(finalized.accountingMonth);
      });
    }
  }, [initialTab]);

  useEffect(() => {
    loadDetail(selectedMonth);
  }, [selectedMonth]);

  const runAction = async (endpoint: string, body?: unknown, msg?: string) => {
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      await apiFetch(endpoint, {
        method: 'POST',
        body: body ? JSON.stringify(body) : JSON.stringify({}),
      });
      if (msg) setSuccess(msg);
      await Promise.all([loadList(), loadDetail(selectedMonth)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Operation failed');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadExcel = async (month: string, monthLabel: string) => {
    setBusy(true);
    setError('');
    try {
      const safeName = `CableNet_Manager_${monthLabel.replace(/\s+/g, '_')}.xlsx`;
      await downloadFile(`/api/closings/${month}/export`, safeName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setBusy(false);
    }
  };

  const closing = detail?.closing;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {initialTab === 'reports'
              ? 'Finalized Monthly Excel Reports'
              : initialTab === 'approvals'
              ? 'Owner Approval Center'
              : 'Month-End Account Closing'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Generate monthly bills → Reconcile Cash &amp; UPI → Review exceptions → Owner Approve → Finalize Immutable Snapshot → Export 8-sheet Excel
          </p>
        </div>

        <div className="flex items-center gap-3">
          <input
            type="month"
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
          />
          {closing?.status === 'FINALIZED' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => handleDownloadExcel(closing.accountingMonth, closing.monthLabel)}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              Download Official Excel
            </button>
          )}
        </div>
      </div>

      {error && <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">{error}</div>}
      {success && <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800">{success}</div>}

      {/* Workflow Stepper & Action Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <h2 className="text-base font-bold text-slate-900">{detail?.monthLabel || selectedMonth}</h2>
            <StatusText status={closing?.status || 'DRAFT'} />
            {closing?.snapshotRef && (
              <span className="text-xs font-mono text-slate-500">· Snapshot {closing.snapshotRef}</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(!closing || closing.status === 'DRAFT' || closing.status === 'READY_FOR_APPROVAL' || closing.status === 'REOPENED') && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  runAction(
                    `/api/closings/${selectedMonth}/prepare`,
                    {},
                    'Monthly bills generated, payments reconciled, and exceptions updated.'
                  )
                }
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {closing ? 'Re-Run Reconciliation' : '1. Prepare & Reconcile Month'}
              </button>
            )}

            {closing && (closing.status === 'READY_FOR_APPROVAL' || closing.status === 'REOPENED') && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmApprove(true)}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                2. Approve Month
              </button>
            )}

            {closing && closing.status === 'APPROVED' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmFinalize(true)}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                3. Finalize Immutable Snapshot
              </button>
            )}

            {closing && closing.status === 'FINALIZED' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmReopen(true)}
                className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-300 rounded-lg hover:bg-amber-100 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Controlled Reopen
              </button>
            )}
          </div>
        </div>

        {closing && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-2 border-t border-slate-100">
            <div>
              <p className="text-[11px] text-slate-500">Opening Balance</p>
              <p className="font-mono font-bold text-slate-900 tabular-nums">{formatINR(closing.totalOpeningPaise)}</p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500">Monthly Billing</p>
              <p className="font-mono font-bold text-slate-900 tabular-nums">{formatINR(closing.totalMonthlyBillingPaise)}</p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500">Total Collections</p>
              <p className="font-mono font-bold text-emerald-700 tabular-nums">{formatINR(closing.totalCollectionsPaise)}</p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500">Cash / UPI</p>
              <p className="font-mono text-xs font-semibold text-slate-800 tabular-nums">
                {formatINR(closing.totalCashPaise)} / {formatINR(closing.totalUpiPaise)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500">Closing Outstanding</p>
              <p className="font-mono font-bold text-red-700 tabular-nums">{formatINR(closing.totalClosingOutstandingPaise)}</p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500">Transactions / Exceptions</p>
              <p className="font-mono font-semibold text-slate-900 tabular-nums">{closing.transactionCount} / {closing.exceptionCount}</p>
            </div>
          </div>
        )}
      </div>

      {/* Review Details: Worker Reconciliation + Exceptions */}
      {!loading && detail && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">Worker Collection Reconciliation ({detail.monthLabel})</h3>
            </div>
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2 font-semibold">Worker</th>
                  <th className="px-4 py-2 font-semibold text-right">Txns</th>
                  <th className="px-4 py-2 font-semibold text-right">Cash</th>
                  <th className="px-4 py-2 font-semibold text-right">UPI</th>
                  <th className="px-4 py-2 font-semibold text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {detail.workerTotals.length === 0 ? (
                  <tr><td colSpan={5} className="px-4 py-6 text-center text-slate-500">No collections recorded in this month.</td></tr>
                ) : (
                  detail.workerTotals.map((wt) => (
                    <tr key={wt.workerId}>
                      <td className="px-4 py-2.5 font-medium text-slate-900">{wt.workerName}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{wt.count}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{formatINR(wt.cashPaise)}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{formatINR(wt.upiPaise)}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-bold text-emerald-700">{formatINR(wt.totalPaise)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">Audit Exceptions &amp; Verification Checks</h3>
            </div>
            <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
              {detail.exceptions.length === 0 ? (
                <p className="px-5 py-6 text-xs text-slate-500">
                  {closing ? 'No exceptions detected. All accounts reconciled cleanly.' : 'Run "Prepare & Reconcile Month" to scan for exceptions.'}
                </p>
              ) : (
                detail.exceptions.map((ex, i) => (
                  <div key={i} className="px-5 py-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{ex.title}</span>
                      <span className={`font-semibold ${ex.severity === 'CRITICAL' ? 'text-red-700' : ex.severity === 'WARNING' ? 'text-amber-700' : 'text-blue-700'}`}>
                        {ex.severity}
                      </span>
                    </div>
                    <p className="text-slate-600 mt-0.5">{ex.detail}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Historical Finalized Monthly Reports & Excel Archive */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
            <h3 className="text-sm font-semibold text-slate-900">Monthly Closing History &amp; Official 8-Sheet Excel Archive</h3>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Month</th>
                <th className="px-4 py-2.5 font-semibold">Snapshot Ref</th>
                <th className="px-4 py-2.5 font-semibold">Status</th>
                <th className="px-4 py-2.5 font-semibold text-right">Billed</th>
                <th className="px-4 py-2.5 font-semibold text-right">Collected</th>
                <th className="px-4 py-2.5 font-semibold text-right">Outstanding</th>
                <th className="px-4 py-2.5 font-semibold">Finalized</th>
                <th className="px-4 py-2.5 font-semibold text-right">Excel Workbook</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {closings.map((cl) => (
                <tr key={cl.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 font-semibold text-slate-900">
                    <button type="button" onClick={() => setSelectedMonth(cl.accountingMonth)} className="hover:text-blue-700 cursor-pointer">
                      {cl.monthLabel}
                    </button>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-slate-600">{cl.snapshotRef}</td>
                  <td className="px-4 py-2.5"><StatusText status={cl.status} /></td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatINR(cl.totalMonthlyBillingPaise)}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-emerald-700 font-semibold tabular-nums">{formatINR(cl.totalCollectionsPaise)}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-red-700 tabular-nums">{formatINR(cl.totalClosingOutstandingPaise)}</td>
                  <td className="px-4 py-2.5 font-mono text-slate-500">
                    {cl.finalizedAt ? `${formatDateTimeIST(cl.finalizedAt)} (${cl.approvedBy?.fullName || 'Owner'})` : '—'}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {cl.status === 'FINALIZED' ? (
                      <button
                        type="button"
                        onClick={() => handleDownloadExcel(cl.accountingMonth, cl.monthLabel)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 text-white font-semibold rounded hover:bg-emerald-800 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download XLSX
                      </button>
                    ) : (
                      <span className="text-slate-400">Finalize to export</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Confirm Dialogs */}
      <ConfirmDialog
        open={confirmApprove}
        title={`Approve ${detail?.monthLabel} Accounts`}
        description="Confirm that you have reviewed customer-wise balances, cash vs UPI totals, and exceptions. Once approved, proceed to Finalize to lock the immutable monthly snapshot."
        confirmLabel="Approve Month"
        loading={busy}
        onConfirm={async () => {
          setConfirmApprove(false);
          await runAction(`/api/closings/${selectedMonth}/approve`, {}, 'Month approved by Owner. Click "Finalize Immutable Snapshot" to lock records.');
        }}
        onCancel={() => setConfirmApprove(false)}
      />

      <ConfirmDialog
        open={confirmFinalize}
        title={`Finalize ${detail?.monthLabel} Snapshot`}
        description="This creates an immutable snapshot of all customer accounts and transactions and locks invoices for this period. Official 8-sheet Excel workbooks will be generated from this snapshot."
        confirmLabel="Finalize & Lock Month"
        loading={busy}
        onConfirm={async () => {
          setConfirmFinalize(false);
          await runAction(`/api/closings/${selectedMonth}/finalize`, {}, 'Immutable snapshot created! Official Excel workbook is ready.');
        }}
        onCancel={() => setConfirmFinalize(false)}
      />

      <ConfirmDialog
        open={confirmReopen}
        title={`Controlled Reopen: ${detail?.monthLabel}`}
        description="Reopening a finalized month unlocks invoices for audited adjustments and logs an audit entry. Provide a formal business reason below."
        confirmLabel="Reopen Month"
        variant="danger"
        loading={busy}
        onConfirm={async () => {
          if (reopenReason.trim().length < 5) return;
          setConfirmReopen(false);
          await runAction(`/api/closings/${selectedMonth}/reopen`, { reason: reopenReason }, 'Month reopened under audit trail.');
          setReopenReason('');
        }}
        onCancel={() => setConfirmReopen(false)}
      >
        <input
          type="text"
          value={reopenReason}
          onChange={(e) => setReopenReason(e.target.value)}
          placeholder="Mandatory reason (min 5 chars)..."
          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
        />
      </ConfirmDialog>
    </div>
  );
};
