import React, { useEffect, useState } from 'react';
import { ArrowLeft, Edit, FileText, MessageSquare, Power } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatDateDDMMYYYY, formatDateTimeIST, formatINR, formatMonthLabel } from '../../shared/date.ts';
import { type WhatsAppTemplateId } from '../../shared/whatsapp.ts';
import { StatusText } from '../../components/ui/StatusText.tsx';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog.tsx';
import { WhatsAppComposerModal } from '../../components/WhatsAppComposerModal.tsx';

interface CustomerDetailResponse {
  customer: {
    id: number;
    customerCode: string;
    name: string;
    mobile: string;
    alternateMobile: string | null;
    address: string;
    area: string;
    registrationDate: string;
    status: string;
    remarks: string | null;
    cableEnabled: boolean;
    cableChargePaise: number;
    cableConnectionNo: string | null;
    setTopBoxNo: string | null;
    internetEnabled: boolean;
    internetChargePaise: number;
    internetUsername: string | null;
    internetPlanName: string | null;
    internetSpeed: string | null;
    openingBalancePaise: number;
    assignedWorker?: { id: number; fullName: string; username: string } | null;
    lastPaymentDate?: string | null;
    nextPaymentDueDate?: string | null;
    whatsappConsent?: boolean;
    whatsappConsentAt?: string | null;
    whatsappConsentSource?: string | null;
    whatsappConsentRevokedAt?: string | null;
    consentHistory?: Array<{
      id: number;
      consented: boolean;
      source: string;
      notes: string | null;
      createdAt: string;
    }>;
    invoices: Array<{
      id: number;
      invoiceNumber: string;
      accountingMonth: string;
      serviceScope?: string;
      isHistorical?: boolean;
      historicalServiceType?: string | null;
      historicalSource?: string | null;
      collectorTag?: string | null;
      collectorName?: string | null;
      amountSource?: string | null;
      isDeactivatedInHistory?: boolean;
      dueDate: string;
      openingBalancePaise: number;
      cableChargePaise: number;
      internetChargePaise: number;
      adjustmentPaise: number;
      currentBillPaise: number;
      totalPayablePaise: number;
      paidAmountPaise: number;
      creditAppliedPaise: number;
      remainingDuePaise: number;
      status: string;
      isFinalized: boolean;
      allocations?: Array<{
        id: number;
        allocatedAmountPaise: number;
        createdAt: string;
        payment: {
          id: number;
          receiptNumber: string;
          paymentDate: string;
          method: string;
          amountPaise: number;
          status: string;
        };
      }>;
    }>;
    payments: Array<{
      id: number;
      receiptNumber: string;
      amountPaise: number;
      method: string;
      paymentDate: string;
      status: string;
      isHistorical?: boolean;
      historicalServiceType?: string | null;
      collectorTag?: string | null;
      collectorName?: string | null;
      historicalSource?: string | null;
      collectedBy: { fullName: string };
      allocations?: Array<{
        id: number;
        allocatedAmountPaise: number;
        invoice: { id: number; invoiceNumber: string; accountingMonth: string };
      }>;
    }>;
    adjustments: Array<{
      id: number;
      accountingMonth: string;
      adjustmentType: string;
      amountPaise: number;
      reason: string;
      createdAt: string;
      createdBy: { fullName: string };
    }>;
  };
  currentLedger: {
    accountingMonth: string;
    openingBalancePaise: number;
    priorUnpaidPaise?: number;
    cableChargePaise: number;
    internetChargePaise: number;
    adjustmentPaise: number;
    currentBillPaise: number;
    totalPayablePaise: number;
    paidAmountPaise: number;
    creditAppliedPaise?: number;
    remainingDuePaise: number;
    cumulativeOutstandingPaise?: number;
    pendingMonthsCount?: number;
    oldestUnpaidMonth?: string | null;
    latestPaymentDate?: string | null;
    totalBilledAllMonthsPaise?: number;
    totalPaidAllMonthsPaise?: number;
    creditBalancePaise: number;
    status: string;
  };
  auditHistory: Array<{
    id: number;
    eventId: string;
    actionType: string;
    reason: string | null;
    createdAt: string;
    user: { fullName: string } | null;
  }>;
}

export const CustomerDetailPage: React.FC<{
  customerId: number;
  onNavigate: (route: string) => void;
}> = ({ customerId, onNavigate }) => {
  const [data, setData] = useState<CustomerDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusModal, setStatusModal] = useState(false);
  const [newStatus, setNewStatus] = useState('INACTIVE');
  const [waOpen, setWaOpen] = useState(false);
  const [waTemplate, setWaTemplate] = useState<WhatsAppTemplateId>('MONTHLY_REMINDER');
  const [waPaymentOverride, setWaPaymentOverride] = useState<{
    amountPaise: number;
    method: string;
    paymentDate: string;
    receiptNumber: string;
  } | null>(null);

  const load = () => {
    setLoading(true);
    apiFetch<CustomerDetailResponse>(`/api/customers/${customerId}`)
      .then((res) => {
        setData(res);
        setNewStatus(res.customer.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE');
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [customerId]);

  const handleToggleStatus = async () => {
    await apiFetch(`/api/customers/${customerId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status: newStatus, reason: 'Updated by owner from customer detail' }),
    });
    setStatusModal(false);
    load();
  };

  if (loading) return <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500">Loading customer profile...</div>;
  if (error || !data) return <div className="bg-white border border-red-200 rounded-xl p-6 text-sm text-red-700">{error || 'Not found'}</div>;

  const { customer: c, currentLedger: l, auditHistory } = data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('/owner/customers')}
            className="p-2 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 text-slate-700" />
          </button>
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-xl font-bold text-slate-900">{c.name}</h1>
              <span className="font-mono text-sm text-slate-500">{c.customerCode}</span>
              <StatusText status={c.status} />
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {c.area} · Registered {formatDateDDMMYYYY(c.registrationDate)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setWaPaymentOverride(null);
              setWaTemplate('MONTHLY_REMINDER');
              setWaOpen(true);
            }}
            className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 cursor-pointer"
          >
            <MessageSquare className="w-4 h-4" />
            WhatsApp Reminder
          </button>
          {c.payments.some((p) => p.status === 'CONFIRMED' || p.status === 'FLAGGED') && (
            <button
              type="button"
              onClick={() => {
                setWaPaymentOverride(null);
                setWaTemplate('PAYMENT_CONFIRMATION');
                setWaOpen(true);
              }}
              className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-emerald-900 bg-white border border-emerald-300 rounded-lg hover:bg-emerald-50 cursor-pointer"
            >
              <MessageSquare className="w-4 h-4 text-emerald-700" />
              Payment Confirmation
            </button>
          )}
          <a
            href={`/api/ledger/invoice-pdf/${c.id}?month=${encodeURIComponent(data.currentLedger.accountingMonth)}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            <FileText className="w-4 h-4" />
            Download PDF Bill
          </a>
          <button
            type="button"
            onClick={() => onNavigate(`/owner/statement/${c.id}`)}
            className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <FileText className="w-4 h-4" />
            Monthly Statement
          </button>
          <button
            type="button"
            onClick={() => setStatusModal(true)}
            className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <Power className="w-4 h-4" />
            {c.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
          </button>
          <button
            type="button"
            onClick={() => onNavigate(`/owner/customers/${c.id}/edit`)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
          >
            <Edit className="w-4 h-4" />
            Edit Customer
          </button>
        </div>
      </div>

      {/* Top Grid: Contact + Services + Current Ledger */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-sm">
          <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Personal &amp; Contact</h3>
          <div>
            <p className="text-xs text-slate-500">Mobile</p>
            <p className="font-mono font-medium text-slate-900">{c.mobile}</p>
          </div>
          {c.alternateMobile && (
            <div>
              <p className="text-xs text-slate-500">Alternate Mobile</p>
              <p className="font-mono text-slate-700">{c.alternateMobile}</p>
            </div>
          )}
          <div>
            <p className="text-xs text-slate-500">Address</p>
            <p className="text-slate-800">{c.address}</p>
          </div>
          {c.assignedWorker && (
            <div>
              <p className="text-xs text-slate-500">Assigned Collector</p>
              <p className="text-xs font-medium text-slate-800">{c.assignedWorker.fullName}</p>
            </div>
          )}
          {c.remarks && (
            <div>
              <p className="text-xs text-slate-500">Notes</p>
              <p className="text-slate-700 text-xs">{c.remarks}</p>
            </div>
          )}
          <div className="pt-2 border-t border-slate-100">
            <p className="text-xs text-slate-500">WhatsApp Opt-In Consent</p>
            <p className={`text-xs font-semibold ${c.whatsappConsent ? 'text-emerald-700' : 'text-slate-600'}`}>
              {c.whatsappConsent ? 'Opted In (Recorded)' : 'Not Recorded'}
            </p>
            {c.whatsappConsentAt && (
              <p className="text-[11px] text-slate-500">
                Opted in {formatDateTimeIST(c.whatsappConsentAt)} ({c.whatsappConsentSource || 'OWNER_FORM'})
              </p>
            )}
            {c.whatsappConsentRevokedAt && (
              <p className="text-[11px] text-red-700">
                Revoked {formatDateTimeIST(c.whatsappConsentRevokedAt)}
              </p>
            )}
          </div>
          <div className="pt-2 border-t border-slate-100 space-y-1">
            <p className="text-xs text-slate-500">Rolling 30-Day Payment Cycle</p>
            {c.nextPaymentDueDate ? (
              <div className="text-xs text-slate-700 space-y-0.5">
                <p>
                  Last Paid: <span className="font-mono font-medium">{formatDateDDMMYYYY(c.lastPaymentDate)}</span>
                </p>
                <p>
                  Next Due (+30d):{' '}
                  <span className="font-mono font-semibold text-slate-900">
                    {formatDateDDMMYYYY(c.nextPaymentDueDate)}
                  </span>
                </p>
              </div>
            ) : (
              <p className="text-xs text-slate-500">Starts automatically on next confirmed payment</p>
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-sm">
          <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Active Subscriptions</h3>
          <div className="space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <div>
                <p className="font-medium text-slate-900">Cable TV</p>
                <p className="text-xs text-slate-500 font-mono">
                  {c.cableEnabled ? `${c.cableConnectionNo || 'STB Active'}` : 'Not subscribed'}
                </p>
              </div>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {c.cableEnabled ? formatINR(c.cableChargePaise) : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <div>
                <p className="font-medium text-slate-900">Internet Broadband</p>
                <p className="text-xs text-slate-500">
                  {c.internetEnabled ? `${c.internetPlanName || 'Broadband'} ${c.internetSpeed ? `(${c.internetSpeed})` : ''}` : 'Not subscribed'}
                </p>
              </div>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {c.internetEnabled ? formatINR(c.internetChargePaise) : '—'}
              </span>
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2 text-sm">
          <div className="flex items-center justify-between mb-1">
            <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Cumulative Balance &amp; {formatMonthLabel(l.accountingMonth)}
            </h3>
            <StatusText status={l.status} />
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Prior Unpaid Months Due</span>
            <span className="font-mono tabular-nums text-red-700 font-medium">
              {formatINR((l.priorUnpaidPaise ?? 0) + l.openingBalancePaise)}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">{formatMonthLabel(l.accountingMonth)} Bill</span>
            <span className="font-mono tabular-nums">{formatINR(l.currentBillPaise)}</span>
          </div>
          <div className="flex justify-between font-semibold border-t border-slate-100 pt-2">
            <span>Combined Payable</span>
            <span className="font-mono tabular-nums">
              {formatINR((l.priorUnpaidPaise ?? 0) + l.totalPayablePaise)}
            </span>
          </div>
          <div className="flex justify-between text-emerald-700">
            <span>Applied to {formatMonthLabel(l.accountingMonth)}</span>
            <span className="font-mono tabular-nums">
              − {formatINR(l.paidAmountPaise + (l.creditAppliedPaise ?? 0))}
            </span>
          </div>
          <div className="flex justify-between font-bold border-t border-slate-100 pt-2 text-base">
            <span>Total Cumulative Due</span>
            <span
              className={`font-mono tabular-nums ${
                (l.cumulativeOutstandingPaise ?? l.remainingDuePaise) > 0 ? 'text-red-700' : 'text-emerald-700'
              }`}
            >
              {formatINR(l.cumulativeOutstandingPaise ?? l.remainingDuePaise)}
            </span>
          </div>
          {(l.pendingMonthsCount ?? 0) > 0 && (
            <div className="flex justify-between text-xs text-slate-600 pt-1">
              <span>Unpaid Months</span>
              <span className="font-mono font-medium">
                {l.pendingMonthsCount} {l.pendingMonthsCount === 1 ? 'month' : 'months'}
                {l.oldestUnpaidMonth ? ` · Since ${formatMonthLabel(l.oldestUnpaidMonth)}` : ''}
              </span>
            </div>
          )}
          {l.creditBalancePaise > 0 && (
            <div className="flex justify-between text-blue-700 text-xs font-semibold">
              <span>Customer Credit</span>
              <span className="font-mono tabular-nums">{formatINR(l.creditBalancePaise)}</span>
            </div>
          )}
        </div>
      </div>

      {/* Monthly Billing History (Separate Monthly Bills & Payment Allocations) */}
      {(() => {
        const histInvoices = c.invoices.filter((inv) => inv.isHistorical);
        const cableHist = histInvoices.filter((inv) => (inv.historicalServiceType || inv.serviceScope) === 'CABLE');
        const netHist = histInvoices.filter((inv) => (inv.historicalServiceType || inv.serviceScope) === 'INTERNET');
        const cablePaid = cableHist.reduce((s, i) => s + i.paidAmountPaise, 0);
        const cableDue = cableHist.reduce((s, i) => s + i.remainingDuePaise, 0);
        const netPaid = netHist.reduce((s, i) => s + i.paidAmountPaise, 0);
        const netDue = netHist.reduce((s, i) => s + i.remainingDuePaise, 0);

        return (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Monthly Billing History ({c.invoices.length} {c.invoices.length === 1 ? 'record' : 'records'})
                </h3>
                <p className="text-xs text-slate-500">
                  Each monthly bill retains its own balance and FIFO payment allocations without resetting across months.
                </p>
                {histInvoices.length > 0 && (
                  <p className="text-[11px] font-mono text-slate-600 mt-1">
                    {cableHist.length > 0 && `Cable Hist (${cableHist.length}m): ${formatINR(cablePaid)} paid / ${formatINR(cableDue)} due`}
                    {cableHist.length > 0 && netHist.length > 0 ? '  ·  ' : ''}
                    {netHist.length > 0 && `Internet Hist (${netHist.length}m): ${formatINR(netPaid)} paid / ${formatINR(netDue)} due`}
                  </p>
                )}
              </div>
              <span className="text-xs font-mono font-semibold text-slate-700">
                Total Unpaid: <strong className="text-red-700">{formatINR(l.cumulativeOutstandingPaise ?? l.remainingDuePaise)}</strong>
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Billing Month &amp; Origin</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Monthly Bill</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Amount Received</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Remaining Balance</th>
                    <th className="px-4 py-2.5 font-semibold">Payment Date</th>
                    <th className="px-4 py-2.5 font-semibold">Payment Allocation &amp; Collector</th>
                    <th className="px-4 py-2.5 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {c.invoices.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                        No monthly bills generated yet.
                      </td>
                    </tr>
                  ) : (
                    c.invoices.map((inv) => {
                      const allocs = inv.allocations || [];
                      const totalReceived = inv.paidAmountPaise + (inv.creditAppliedPaise || 0);
                      const svcLabel = inv.historicalServiceType || (inv.serviceScope && inv.serviceScope !== 'COMBINED' ? inv.serviceScope : null);
                      return (
                        <tr key={inv.id} className="hover:bg-slate-50 align-top">
                          <td className="px-4 py-2.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-slate-900">{formatMonthLabel(inv.accountingMonth)}</span>
                              {inv.isHistorical && (
                                <span className="text-[11px] font-mono font-semibold text-blue-700">
                                  · Historical{svcLabel ? ` (${svcLabel === 'CABLE' ? 'Cable' : 'Internet'})` : ''}
                                </span>
                              )}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500">
                              {inv.invoiceNumber} · Due {formatDateDDMMYYYY(inv.dueDate)}
                              {inv.isFinalized ? ' · Locked' : ''}
                            </div>
                            {inv.amountSource === 'CUSTOMER_MONTHLY_FALLBACK' && (
                              <div className="text-[11px] text-amber-700 mt-0.5">
                                Existing customer monthly charge – fallback
                              </div>
                            )}
                            {inv.isDeactivatedInHistory && (
                              <div className="text-[11px] text-slate-600 mt-0.5">
                                Deactivated in sheet (DA)
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                            <div className="font-semibold text-slate-900">{formatINR(inv.totalPayablePaise)}</div>
                            <div className="text-[10px] text-slate-400">
                              {inv.cableChargePaise > 0 ? `Cable ${formatINR(inv.cableChargePaise)}` : ''}
                              {inv.cableChargePaise > 0 && inv.internetChargePaise > 0 ? ' · ' : ''}
                              {inv.internetChargePaise > 0 ? `Net ${formatINR(inv.internetChargePaise)}` : ''}
                              {inv.openingBalancePaise > 0 ? ` · Open ${formatINR(inv.openingBalancePaise)}` : ''}
                              {inv.adjustmentPaise !== 0 ? ` · Adj ${formatINR(inv.adjustmentPaise)}` : ''}
                            </div>
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono text-emerald-700 font-medium tabular-nums">
                            <div>{formatINR(totalReceived)}</div>
                            {(inv.creditAppliedPaise || 0) > 0 && (
                              <div className="text-[10px] text-blue-700">
                                incl. credit {formatINR(inv.creditAppliedPaise)}
                              </div>
                            )}
                          </td>
                          <td
                            className={`px-4 py-2.5 text-right font-mono font-bold tabular-nums ${
                              inv.remainingDuePaise > 0 ? 'text-red-700' : 'text-emerald-700'
                            }`}
                          >
                            {formatINR(inv.remainingDuePaise)}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-slate-600 tabular-nums">
                            {allocs.length === 0 ? (
                              '—'
                            ) : (
                              <div className="space-y-1">
                                {allocs.map((a) => (
                                  <div key={a.id}>{formatDateDDMMYYYY(a.payment.paymentDate)}</div>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-2.5">
                            {inv.collectorName && (
                              <div className="text-[11px] font-medium text-slate-700 mb-0.5">
                                Collector: {inv.collectorName}{inv.collectorTag ? ` (${inv.collectorTag})` : ''}
                              </div>
                            )}
                            {allocs.length === 0 ? (
                              <span className="text-slate-400">
                                {inv.creditAppliedPaise > 0
                                  ? `Advance credit (${formatINR(inv.creditAppliedPaise)})`
                                  : inv.isDeactivatedInHistory
                                  ? 'Deactivated (no bill)'
                                  : 'No allocation'}
                              </span>
                            ) : (
                              <div className="space-y-1">
                                {allocs.map((a) => (
                                  <div key={a.id} className="font-mono text-[11px] text-slate-700">
                                    <button
                                      type="button"
                                      onClick={() => onNavigate(`/owner/receipt/${a.payment.id}`)}
                                      className="text-blue-700 font-semibold hover:underline cursor-pointer"
                                    >
                                      {a.payment.receiptNumber}
                                    </button>
                                    {' · '}
                                    <span className="text-emerald-700 font-semibold">{formatINR(a.allocatedAmountPaise)}</span>
                                    {' '}({a.payment.method})
                                  </div>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-2.5">
                            <StatusText status={inv.status} />
                          </td>
                        </tr>
                      );
                    })
                  )}
            </tbody>
          </table>
        </div>
      </div>
        );
      })()}

      {/* Payment & Worker Collection History */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">Payment &amp; Worker Collection History</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
              <tr>
                <th className="px-4 py-2 font-semibold">Receipt</th>
                <th className="px-4 py-2 font-semibold">Date</th>
                <th className="px-4 py-2 font-semibold">Method &amp; Collector</th>
                <th className="px-4 py-2 font-semibold">Allocated Months</th>
                <th className="px-4 py-2 font-semibold">Status</th>
                <th className="px-4 py-2 font-semibold text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {c.payments.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-xs text-slate-500">No payments recorded yet.</td>
                </tr>
              ) : (
                c.payments.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2">
                      <button
                        type="button"
                        onClick={() => onNavigate(`/owner/receipt/${p.id}`)}
                        className="font-mono text-xs text-blue-700 hover:underline cursor-pointer"
                      >
                        {p.receiptNumber}
                      </button>
                    </td>
                    <td className="px-4 py-2 font-mono text-xs text-slate-600 tabular-nums">{formatDateTimeIST(p.paymentDate)}</td>
                    <td className="px-4 py-2 text-xs text-slate-700">
                      {p.method} ·{' '}
                      {p.collectorName
                        ? `${p.collectorName}${p.collectorTag ? ` (${p.collectorTag})` : ''}`
                        : p.collectedBy.fullName}
                      {p.isHistorical && (
                        <span className="block text-[11px] font-mono text-blue-700">
                          Historical {p.historicalServiceType || ''}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-xs font-mono text-slate-600">
                      {p.allocations && p.allocations.length > 0
                        ? p.allocations
                            .map((a) => `${formatMonthLabel(a.invoice.accountingMonth)} (${formatINR(a.allocatedAmountPaise)})`)
                            .join(', ')
                        : '—'}
                    </td>
                    <td className="px-4 py-2"><StatusText status={p.status} /></td>
                    <td className={`px-4 py-2 text-right font-mono font-semibold tabular-nums ${['REVERSED', 'CANCELLED', 'REJECTED', 'VOIDED'].includes(p.status) ? 'text-slate-400 line-through' : ''}`}>
                      <div className="inline-flex items-center justify-end gap-2">
                        <span>{formatINR(p.amountPaise)}</span>
                        {(p.status === 'CONFIRMED' || p.status === 'FLAGGED') && (
                          <button
                            type="button"
                            title="Send WhatsApp Payment Confirmation"
                            onClick={() => {
                              setWaPaymentOverride({
                                amountPaise: p.amountPaise,
                                method: p.method,
                                paymentDate: p.paymentDate,
                                receiptNumber: p.receiptNumber,
                              });
                              setWaTemplate('PAYMENT_CONFIRMATION');
                              setWaOpen(true);
                            }}
                            className="p-1 text-emerald-700 bg-emerald-50 border border-emerald-200 rounded hover:bg-emerald-100 cursor-pointer"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                          </button>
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

      {/* Audit History */}
      {auditHistory.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-3">Customer Audit History</h3>
          <div className="divide-y divide-slate-100 text-xs">
            {auditHistory.map((a) => (
              <div key={a.id} className="py-2 flex items-center justify-between gap-4">
                <div>
                  <span className="font-mono font-semibold text-slate-800">{a.actionType}</span>
                  {a.reason && <span className="text-slate-600"> · {a.reason}</span>}
                </div>
                <span className="text-slate-500 font-mono">
                  {a.user?.fullName || 'System'} · {formatDateTimeIST(a.createdAt)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={statusModal}
        title={`${newStatus === 'ACTIVE' ? 'Activate' : 'Deactivate'} Customer`}
        description={`Change ${c.name} (${c.customerCode}) account status from ${c.status} to ${newStatus}?`}
        confirmLabel="Update Status"
        onConfirm={handleToggleStatus}
        onCancel={() => setStatusModal(false)}
      />

      {(() => {
        const latestValidPayment =
          waPaymentOverride ||
          c.payments.find((p) => p.status === 'CONFIRMED' || p.status === 'FLAGGED') ||
          c.payments[0];
        const unpaidMonthLabels = c.invoices
          .filter((inv) => inv.remainingDuePaise > 0)
          .sort((a, b) => a.accountingMonth.localeCompare(b.accountingMonth))
          .map((inv) => formatMonthLabel(inv.accountingMonth));
        const serviceLabel =
          c.cableEnabled && c.internetEnabled
            ? 'Cable TV & Internet'
            : c.internetEnabled
            ? 'Internet Broadband'
            : 'Cable TV';
        return (
          <WhatsAppComposerModal
            open={waOpen}
            initialTemplate={waTemplate}
            onClose={() => {
              setWaOpen(false);
              setWaPaymentOverride(null);
            }}
            customer={{
              id: c.id,
              customerCode: c.customerCode,
              name: c.name,
              mobile: c.mobile,
              area: c.area,
              remainingDuePaise: l.cumulativeOutstandingPaise ?? l.remainingDuePaise,
              monthlyBillPaise: l.currentBillPaise,
              pendingMonthsCount: l.pendingMonthsCount,
              pendingMonthsLabels: unpaidMonthLabels.length > 0 ? unpaidMonthLabels : null,
              dueDateText: c.nextPaymentDueDate ? formatDateDDMMYYYY(c.nextPaymentDueDate) : null,
              lastPaymentAmountPaise: latestValidPayment?.amountPaise ?? null,
              lastPaymentMethod: latestValidPayment?.method ?? null,
              lastPaymentDateText: latestValidPayment ? formatDateDDMMYYYY(latestValidPayment.paymentDate) : null,
              receiptNumber: latestValidPayment?.receiptNumber ?? null,
              serviceLabel,
            }}
          />
        );
      })()}
    </div>
  );
};
