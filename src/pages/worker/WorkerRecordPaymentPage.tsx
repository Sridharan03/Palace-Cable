import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock, IndianRupee, Layers, MessageSquare, Search, Tv, Wifi } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatDateDDMMYYYY, formatINR, formatMonthLabel, getISTParts } from '../../shared/date.ts';
import { type WhatsAppCustomerContext, type WhatsAppTemplateId } from '../../shared/whatsapp.ts';
import { useOnlineStatus } from '../../hooks/useOnlineStatus.ts';
import { enqueueOfflineCollection } from '../../lib/offlineQueue.ts';
import { ReceiptView } from '../../components/ReceiptView.tsx';
import { WhatsAppComposerModal } from '../../components/WhatsAppComposerModal.tsx';

type ServiceFilter = 'ALL' | 'CABLE' | 'INTERNET';

interface PendingMonthBreakdownItem {
  accountingMonth: string;
  monthLabel: string;
  totalPayablePaise: number;
  paidAmountPaise: number;
  remainingDuePaise: number;
  status: string;
}

interface SelectedCustomer {
  id: number;
  customerCode: string;
  name: string;
  mobile: string;
  area: string;
  cableEnabled?: boolean;
  cableChargePaise?: number;
  internetEnabled?: boolean;
  internetChargePaise?: number;
  setTopBoxNo?: string | null;
  internetPlanName?: string | null;
  monthlyBillPaise: number;
  remainingDuePaise: number;
  pendingMonthsCount?: number;
  pendingMonthsList?: PendingMonthBreakdownItem[];
  totalPayablePaise: number;
  paidAmountPaise: number;
  lastPaymentDate?: string | null;
  nextPaymentDueDate?: string | null;
  previousPayment?: {
    paymentDate: string;
    amountPaise: number;
    method: string;
  } | null;
}

export const WorkerRecordPaymentPage: React.FC<{
  initialCustomerId?: number;
  initialService?: ServiceFilter;
  onNavigate: (path: string) => void;
}> = ({ initialCustomerId, initialService = 'ALL', onNavigate }) => {
  const isOnline = useOnlineStatus();
  const ist = getISTParts();

  const [service, setService] = useState<ServiceFilter>(initialService);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SelectedCustomer[]>([]);
  const [selected, setSelected] = useState<SelectedCustomer | null>(null);

  useEffect(() => {
    setService(initialService);
  }, [initialService]);

  const [amountRupees, setAmountRupees] = useState<string>('');
  const [method, setMethod] = useState<'CASH' | 'UPI'>('CASH');
  const [upiReference, setUpiReference] = useState('');
  const [paymentDate, setPaymentDate] = useState(ist.isoDate);
  const [remarks, setRemarks] = useState('');
  const [requiresApproval, setRequiresApproval] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successPaymentId, setSuccessPaymentId] = useState<number | null>(null);
  const [successReceiptNo, setSuccessReceiptNo] = useState<string | null>(null);
  const [successPaidPaise, setSuccessPaidPaise] = useState<number>(0);
  const [successPendingReceipt, setSuccessPendingReceipt] = useState<string | null>(null);
  const [queuedNotice, setQueuedNotice] = useState(false);
  const [waState, setWaState] = useState<{
    customer: WhatsAppCustomerContext;
    template: WhatsAppTemplateId;
  } | null>(null);

  useEffect(() => {
    if (initialCustomerId) {
      apiFetch<{
        customer: {
          id: number;
          customerCode: string;
          name: string;
          mobile: string;
          area: string;
          cableEnabled?: boolean;
          cableChargePaise?: number;
          internetEnabled?: boolean;
          internetChargePaise?: number;
          setTopBoxNo?: string | null;
          internetPlanName?: string | null;
          lastPaymentDate?: string | null;
          nextPaymentDueDate?: string | null;
          payments?: Array<{ paymentDate: string; amountPaise: number; method: string; status: string }>;
        };
        currentLedger: {
          currentBillPaise: number;
          remainingDuePaise: number;
          cumulativeOutstandingPaise?: number;
          pendingMonthsCount?: number;
          pendingMonthsList?: PendingMonthBreakdownItem[];
          totalPayablePaise: number;
          paidAmountPaise: number;
        };
      }>(`/api/customers/${initialCustomerId}`).then((res) => {
        const latestPay = (res.customer.payments || []).find((p) => p.status === 'CONFIRMED' || p.status === 'FLAGGED') || res.customer.payments?.[0];
        const cust: SelectedCustomer = {
          id: res.customer.id,
          customerCode: res.customer.customerCode,
          name: res.customer.name,
          mobile: res.customer.mobile,
          area: res.customer.area,
          cableEnabled: res.customer.cableEnabled,
          cableChargePaise: res.customer.cableChargePaise,
          internetEnabled: res.customer.internetEnabled,
          internetChargePaise: res.customer.internetChargePaise,
          setTopBoxNo: res.customer.setTopBoxNo,
          internetPlanName: res.customer.internetPlanName,
          monthlyBillPaise: res.currentLedger.currentBillPaise,
          remainingDuePaise: res.currentLedger.cumulativeOutstandingPaise ?? res.currentLedger.remainingDuePaise,
          pendingMonthsCount: res.currentLedger.pendingMonthsCount,
          pendingMonthsList: res.currentLedger.pendingMonthsList || [],
          totalPayablePaise: res.currentLedger.totalPayablePaise,
          paidAmountPaise: res.currentLedger.paidAmountPaise,
          lastPaymentDate: res.customer.lastPaymentDate,
          nextPaymentDueDate: res.customer.nextPaymentDueDate,
          previousPayment: latestPay
            ? { paymentDate: latestPay.paymentDate, amountPaise: latestPay.amountPaise, method: latestPay.method }
            : null,
        };
        setSelected(cust);
        if (cust.remainingDuePaise > 0) {
          setAmountRupees(String(cust.remainingDuePaise / 100));
        } else if (cust.monthlyBillPaise > 0) {
          setAmountRupees(String(cust.monthlyBillPaise / 100));
        }
      });
    }
  }, [initialCustomerId]);

  useEffect(() => {
    if (!selected && query.trim().length >= 1) {
      const q = new URLSearchParams({ search: query, service, pageSize: '25' });
      apiFetch<{ customers: SelectedCustomer[] }>(`/api/customers?${q.toString()}`)
        .then((r) => setResults(r.customers))
        .catch(() => {});
    } else if (!query.trim()) {
      const q = new URLSearchParams({ service, pageSize: '15' });
      apiFetch<{ customers: SelectedCustomer[] }>(`/api/customers?${q.toString()}`)
        .then((r) => setResults(r.customers))
        .catch(() => {});
    }
  }, [query, selected, service]);

  const selectCustomer = (c: SelectedCustomer) => {
    setSelected(c);
    setAmountRupees(String((c.remainingDuePaise > 0 ? c.remainingDuePaise : c.monthlyBillPaise) / 100 || ''));
    setIdempotencyKey(crypto.randomUUID());

    // Hydrate full ledger breakdown (including exact pendingMonthsList) from customer detail endpoint
    apiFetch<{
      customer: {
        lastPaymentDate?: string | null;
        nextPaymentDueDate?: string | null;
        payments?: Array<{ paymentDate: string; amountPaise: number; method: string; status: string }>;
      };
      currentLedger: {
        currentBillPaise: number;
        remainingDuePaise: number;
        cumulativeOutstandingPaise?: number;
        pendingMonthsCount?: number;
        pendingMonthsList?: PendingMonthBreakdownItem[];
        totalPayablePaise: number;
        paidAmountPaise: number;
      };
    }>(`/api/customers/${c.id}`)
      .then((res) => {
        const latestPay = (res.customer.payments || []).find((p) => p.status === 'CONFIRMED' || p.status === 'FLAGGED') || res.customer.payments?.[0];
        const hydratedRemaining = res.currentLedger.cumulativeOutstandingPaise ?? res.currentLedger.remainingDuePaise;
        setSelected((prev) => {
          if (!prev || prev.id !== c.id) return prev;
          return {
            ...prev,
            monthlyBillPaise: res.currentLedger.currentBillPaise,
            remainingDuePaise: hydratedRemaining,
            pendingMonthsCount: res.currentLedger.pendingMonthsCount,
            pendingMonthsList: res.currentLedger.pendingMonthsList || prev.pendingMonthsList || [],
            totalPayablePaise: res.currentLedger.totalPayablePaise,
            paidAmountPaise: res.currentLedger.paidAmountPaise,
            lastPaymentDate: res.customer.lastPaymentDate,
            nextPaymentDueDate: res.customer.nextPaymentDueDate,
            previousPayment: latestPay
              ? { paymentDate: latestPay.paymentDate, amountPaise: latestPay.amountPaise, method: latestPay.method }
              : prev.previousPayment,
          };
        });
      })
      .catch(() => {});
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!selected) {
      setError('Please select a customer.');
      return;
    }
    const amt = Number(amountRupees);
    if (!Number.isFinite(amt) || amt <= 0) {
      setError('Enter a valid amount greater than ₹0.');
      return;
    }

    if (!isOnline) {
      enqueueOfflineCollection({
        idempotencyKey,
        customerId: selected.id,
        customerCode: selected.customerCode,
        customerName: selected.name,
        amountRupees: amt,
        method,
        upiReference: method === 'UPI' ? upiReference : null,
        paymentDate,
        remarks,
      });
      setQueuedNotice(true);
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{ payment: { id: number; status: string; receiptNumber: string } }>('/api/payments', {
        method: 'POST',
        body: JSON.stringify({
          customerId: selected.id,
          amountRupees: amt,
          method,
          upiReference: method === 'UPI' ? upiReference : null,
          paymentDate,
          remarks,
          requiresApproval,
          idempotencyKey,
        }),
      });
      if (res.payment.status === 'PENDING_APPROVAL') {
        setSuccessPendingReceipt(res.payment.receiptNumber);
      } else {
        setSuccessPaymentId(res.payment.id);
        setSuccessReceiptNo(res.payment.receiptNumber);
        setSuccessPaidPaise(Math.round(amt * 100));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record payment');
    } finally {
      setSubmitting(false);
    }
  };

  if (queuedNotice) {
    return (
      <div className="bg-white border border-amber-300 rounded-2xl p-6 text-center space-y-4 max-w-md mx-auto">
        <Clock className="w-12 h-12 text-amber-700 mx-auto" />
        <h2 className="text-lg font-bold text-slate-900">Queued Locally (Pending Sync)</h2>
        <p className="text-sm text-slate-600">
          You are currently offline. This collection for <strong>{selected?.name}</strong> (₹{amountRupees} · {method}) is saved locally with idempotency key{' '}
          <span className="font-mono text-xs">{idempotencyKey.slice(0, 8)}</span> and will NOT be marked confirmed until synced with the server.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('/worker/dashboard')}
          className="w-full min-h-[48px] bg-slate-900 text-white font-semibold rounded-xl cursor-pointer"
        >
          Return to Worker Dashboard
        </button>
      </div>
    );
  }

  if (successPendingReceipt) {
    return (
      <div className="bg-white border border-amber-300 rounded-2xl p-6 text-center space-y-4 max-w-md mx-auto">
        <Clock className="w-12 h-12 text-amber-700 mx-auto" />
        <h2 className="text-lg font-bold text-slate-900">Submitted for Owner Approval</h2>
        <p className="text-sm text-slate-600">
          Entry <span className="font-mono font-semibold">{successPendingReceipt}</span> for <strong>{selected?.name}</strong> (₹{amountRupees} · {method}) is saved as{' '}
          <strong>Pending Approval</strong>. Customer balance will update once the Owner approves it, and you can cancel it anytime before approval.
        </p>
        <div className="flex flex-col sm:flex-row gap-2">
          <button
            type="button"
            onClick={() => onNavigate('/worker/history')}
            className="flex-1 min-h-[44px] border border-slate-300 text-slate-700 font-semibold text-xs rounded-xl cursor-pointer"
          >
            View My History
          </button>
          <button
            type="button"
            onClick={() => {
              setSuccessPendingReceipt(null);
              setSelected(null);
              setAmountRupees('');
              setUpiReference('');
              setRemarks('');
              setRequiresApproval(false);
              setIdempotencyKey(crypto.randomUUID());
            }}
            className="flex-1 min-h-[44px] bg-slate-900 text-white font-semibold text-xs rounded-xl cursor-pointer"
          >
            Record Next Entry
          </button>
        </div>
      </div>
    );
  }

  if (successPaymentId) {
    const svcLabel =
      selected?.cableEnabled && selected?.internetEnabled
        ? 'Cable TV & Internet'
        : selected?.internetEnabled
        ? 'Internet Broadband'
        : 'Cable TV';
    const remainingAfter = selected
      ? Math.max(0, selected.remainingDuePaise - successPaidPaise)
      : 0;
    return (
      <div className="space-y-4">
        <div className="no-print bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
            <div>
              <p className="text-sm font-bold text-emerald-900">Payment Confirmed &amp; Receipt Generated</p>
              <p className="text-xs text-emerald-800">Saved to central database and visible to Owner.</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selected && (
              <button
                type="button"
                onClick={() =>
                  setWaState({
                    template: 'PAYMENT_CONFIRMATION',
                    customer: {
                      id: selected.id,
                      customerCode: selected.customerCode,
                      name: selected.name,
                      mobile: selected.mobile,
                      area: selected.area,
                      remainingDuePaise: remainingAfter,
                      lastPaymentAmountPaise: successPaidPaise,
                      lastPaymentMethod: method,
                      lastPaymentDateText: formatDateDDMMYYYY(paymentDate),
                      receiptNumber: successReceiptNo,
                      serviceLabel: svcLabel,
                    },
                  })
                }
                className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 bg-white border border-emerald-300 text-emerald-800 text-xs font-semibold rounded-xl hover:bg-emerald-100 cursor-pointer"
              >
                <MessageSquare className="w-4 h-4" />
                Send WhatsApp Confirmation
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setSuccessPaymentId(null);
                setSuccessReceiptNo(null);
                setSuccessPaidPaise(0);
                setSelected(null);
                setAmountRupees('');
                setUpiReference('');
                setRemarks('');
                setRequiresApproval(false);
                setIdempotencyKey(crypto.randomUUID());
              }}
              className="min-h-[44px] px-4 py-2 bg-emerald-700 text-white text-xs font-semibold rounded-xl cursor-pointer"
            >
              Record Next Payment
            </button>
          </div>
        </div>

        <ReceiptView paymentId={successPaymentId} />

        <WhatsAppComposerModal
          open={Boolean(waState)}
          customer={waState?.customer || null}
          initialTemplate={waState?.template || 'PAYMENT_CONFIRMATION'}
          onClose={() => setWaState(null)}
        />
      </div>
    );
  }

  return (
    <div className="max-w-xl mx-auto space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Record Daily Collection</h1>
        <p className="text-xs text-slate-500">Select customer, verify balance, and record Cash or UPI payment</p>
      </div>

      {!selected ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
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
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="relative">
            <Search className="w-5 h-5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search customer by name, ID, or mobile..."
              className="w-full min-h-[48px] pl-11 pr-4 text-base border border-slate-300 rounded-xl"
            />
          </div>
          <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
            {results.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                {service === 'INTERNET' ? 'No Internet customers found.' : 'No matching customers found.'}
              </p>
            ) : (
              results.map((c) => {
                const svc =
                  c.cableEnabled && c.internetEnabled
                    ? 'Cable + Internet'
                    : c.internetEnabled
                    ? 'Internet'
                    : c.cableEnabled
                    ? 'Cable TV'
                    : '';
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => selectCustomer(c)}
                    className="w-full text-left py-3 px-2 flex items-center justify-between gap-3 hover:bg-slate-50 cursor-pointer"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="font-semibold text-sm text-slate-900">{c.name}</p>
                        {svc && <span className="text-[11px] font-semibold text-blue-700">{svc}</span>}
                      </div>
                      <p className="text-xs text-slate-500 font-mono">{c.customerCode} · {c.mobile} · {c.area}</p>
                      {c.previousPayment && (
                        <p className="text-[11px] text-slate-500">
                          Previous: <span className="font-mono">{formatDateDDMMYYYY(c.previousPayment.paymentDate)} ({formatINR(c.previousPayment.amountPaise)})</span>
                        </p>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      <span className={`font-mono text-sm font-bold block ${c.remainingDuePaise > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                        {c.remainingDuePaise > 0 ? `Due ${formatINR(c.remainingDuePaise)}` : 'Paid · ₹0'}
                      </span>
                      {c.remainingDuePaise > 0 && (
                        <span className="text-[11px] font-semibold text-red-700">
                          {c.pendingMonthsCount || 1} {(c.pendingMonthsCount || 1) === 1 ? 'Month' : 'Months'} Pending
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <p className="text-base font-bold text-slate-900">{selected.name}</p>
              <p className="text-xs font-mono text-slate-500">
                {selected.customerCode} · {selected.mobile} · {selected.area}
                {selected.cableEnabled && selected.internetEnabled
                  ? ` · Cable ${formatINR(selected.cableChargePaise || 0)} + Net ${formatINR(selected.internetChargePaise || 0)}`
                  : selected.internetEnabled
                  ? ` · Internet ${formatINR(selected.internetChargePaise || selected.monthlyBillPaise)}`
                  : selected.cableEnabled
                  ? ` · Cable TV ${formatINR(selected.cableChargePaise || selected.monthlyBillPaise)}`
                  : ''}
              </p>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() =>
                  setWaState({
                    template: 'MONTHLY_REMINDER',
                    customer: {
                      id: selected.id,
                      customerCode: selected.customerCode,
                      name: selected.name,
                      mobile: selected.mobile,
                      area: selected.area,
                      remainingDuePaise: selected.remainingDuePaise,
                      monthlyBillPaise: selected.monthlyBillPaise,
                      pendingMonthsCount: selected.pendingMonthsCount,
                      pendingMonthsLabels: selected.pendingMonthsList?.map((m) => m.monthLabel) || null,
                      dueDateText: selected.nextPaymentDueDate ? formatDateDDMMYYYY(selected.nextPaymentDueDate) : null,
                      serviceLabel:
                        selected.cableEnabled && selected.internetEnabled
                          ? 'Cable TV & Internet'
                          : selected.internetEnabled
                          ? 'Internet Broadband'
                          : 'Cable TV',
                    },
                  })
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 cursor-pointer"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                WhatsApp
              </button>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
              >
                Change
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 p-3 bg-slate-50 rounded-xl text-xs">
            <div>
              <p className="text-slate-500">Monthly Bill</p>
              <p className="font-mono font-semibold text-slate-900 text-sm">{formatINR(selected.monthlyBillPaise)}</p>
            </div>
            <div>
              <p className="text-slate-500">Total Outstanding Due</p>
              <p className={`font-mono font-bold text-sm ${selected.remainingDuePaise > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                {formatINR(selected.remainingDuePaise)}
                {selected.remainingDuePaise > 0 ? (
                  <span className="text-[11px] font-semibold text-red-700">
                    {' '}
                    ({selected.pendingMonthsCount || selected.pendingMonthsList?.length || 1}{' '}
                    {(selected.pendingMonthsCount || selected.pendingMonthsList?.length || 1) === 1 ? 'Month' : 'Months'} Pending)
                  </span>
                ) : (
                  <span className="text-[11px] font-semibold text-emerald-700"> (Paid)</span>
                )}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Previous Payment</p>
              <p className="font-mono font-medium text-slate-800">
                {selected.previousPayment
                  ? `${formatDateDDMMYYYY(selected.previousPayment.paymentDate)} · ${formatINR(selected.previousPayment.amountPaise)}`
                  : selected.lastPaymentDate
                  ? formatDateDDMMYYYY(selected.lastPaymentDate)
                  : 'No previous payment'}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Next 30-Day Due</p>
              <p className="font-mono font-medium text-slate-800">
                {selected.nextPaymentDueDate ? formatDateDDMMYYYY(selected.nextPaymentDueDate) : 'Starts on payment'}
              </p>
            </div>
          </div>

          {/* Pending Months Quick-Select Options (1 Month, 2 Months, 3 Months, ...) */}
          {(() => {
            let pendingMonths: PendingMonthBreakdownItem[] =
              selected.pendingMonthsList && selected.pendingMonthsList.length > 0
                ? selected.pendingMonthsList
                : [];

            if (pendingMonths.length === 0 && selected.remainingDuePaise > 0) {
              const rate = selected.monthlyBillPaise > 0 ? selected.monthlyBillPaise : selected.remainingDuePaise;
              const derivedCount = Math.min(
                24,
                Math.max(1, selected.pendingMonthsCount || Math.ceil(selected.remainingDuePaise / rate))
              );
              let rem = selected.remainingDuePaise;
              const derived: PendingMonthBreakdownItem[] = [];
              for (let idx = 0; idx < derivedCount && rem > 0; idx++) {
                const slice = idx === derivedCount - 1 ? rem : Math.min(rate, rem);
                rem -= slice;
                derived.push({
                  accountingMonth: `${ist.yearMonth}-m${idx + 1}`,
                  monthLabel: derivedCount === 1 ? formatMonthLabel(ist.yearMonth) : `Pending Month ${idx + 1}`,
                  totalPayablePaise: slice,
                  paidAmountPaise: 0,
                  remainingDuePaise: slice,
                  status: 'UNPAID',
                });
              }
              pendingMonths = derived;
            }

            if (pendingMonths.length === 0) {
              return (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800">
                  All months are paid (0 months pending). Any collection entered below will be saved as advance credit.
                </div>
              );
            }

            let runningPaise = 0;
            const options = pendingMonths.map((pm, idx) => {
              runningPaise += pm.remainingDuePaise;
              const monthCount = idx + 1;
              const rangeLabel =
                monthCount === 1
                  ? pm.monthLabel
                  : `${pendingMonths[0].monthLabel} – ${pm.monthLabel}`;
              const isAllMonths = monthCount === pendingMonths.length;
              return {
                monthCount,
                cumulativePaise: runningPaise,
                rangeLabel,
                isAllMonths,
              };
            });

            const enteredPaise = Math.round((Number(amountRupees) || 0) * 100);
            const matchedOpt = options.find((o) => o.cumulativePaise === enteredPaise);
            const remainingAfterPaise = Math.max(0, selected.remainingDuePaise - enteredPaise);
            const monthsCleared = matchedOpt
              ? matchedOpt.monthCount
              : options.filter((o) => enteredPaise >= o.cumulativePaise).length;
            const monthsLeft = Math.max(0, pendingMonths.length - monthsCleared);

            return (
              <div className="rounded-xl border border-red-200 bg-red-50/40 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-slate-900">
                      Pending Months Payment Option ({pendingMonths.length}{' '}
                      {pendingMonths.length === 1 ? 'Month' : 'Months'} Pending)
                    </p>
                    <p className="text-[11px] text-slate-600">
                      Choose how many pending months the customer is paying now (oldest month cleared first)
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5 text-[11px] font-mono text-red-800">
                  {pendingMonths.map((pm) => (
                    <span
                      key={pm.accountingMonth}
                      className="px-2 py-0.5 rounded bg-white border border-red-200"
                    >
                      {pm.monthLabel}: {formatINR(pm.remainingDuePaise)}
                    </span>
                  ))}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {options.map((opt) => {
                    const isActive = enteredPaise === opt.cumulativePaise;
                    return (
                      <button
                        key={opt.monthCount}
                        type="button"
                        onClick={() => {
                          setAmountRupees(String(opt.cumulativePaise / 100));
                          setRemarks(
                            `${opt.monthCount} ${
                              opt.monthCount === 1 ? 'Month' : 'Months'
                            } Pending Payment (${opt.rangeLabel})`
                          );
                        }}
                        className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-blue-700 text-white border-blue-700 shadow-sm'
                            : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <p className="text-xs font-bold">
                            {opt.monthCount} {opt.monthCount === 1 ? 'Month' : 'Months'}
                          </p>
                          {opt.isAllMonths && pendingMonths.length > 1 && (
                            <span
                              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                                isActive ? 'bg-blue-600 text-white' : 'bg-red-50 text-red-700'
                              }`}
                            >
                              Full
                            </span>
                          )}
                        </div>
                        <p className={`text-sm font-mono font-bold mt-0.5 ${isActive ? 'text-white' : 'text-slate-900'}`}>
                          {formatINR(opt.cumulativePaise)}
                        </p>
                        <p className={`text-[10px] truncate mt-0.5 ${isActive ? 'text-blue-100' : 'text-slate-500'}`}>
                          {opt.rangeLabel}
                        </p>
                      </button>
                    );
                  })}
                </div>

                {enteredPaise > 0 && (
                  <div
                    className={`rounded-lg px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2 ${
                      remainingAfterPaise === 0
                        ? 'bg-emerald-50 border border-emerald-200 text-emerald-900'
                        : 'bg-white border border-slate-200 text-slate-700'
                    }`}
                  >
                    <span>
                      {matchedOpt
                        ? `Paying ${matchedOpt.monthCount} of ${pendingMonths.length} pending ${
                            pendingMonths.length === 1 ? 'month' : 'months'
                          }`
                        : `Custom amount (${formatINR(enteredPaise)})`}
                    </span>
                    <span className="font-mono font-bold">
                      {remainingAfterPaise === 0
                        ? 'Clears all pending (₹0 left)'
                        : `Remaining: ${formatINR(remainingAfterPaise)}${
                            monthsLeft > 0 ? ` (${monthsLeft} ${monthsLeft === 1 ? 'mo' : 'mos'} left)` : ''
                          }`}
                    </span>
                  </div>
                )}
              </div>
            );
          })()}

          {error && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700">{error}</div>}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Amount Collected (₹) *</label>
            <input
              type="number"
              required
              min={1}
              step="1"
              value={amountRupees}
              onChange={(e) => setAmountRupees(e.target.value)}
              className="w-full min-h-[48px] px-4 text-lg font-mono font-bold border border-slate-300 rounded-xl"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Payment Method *</label>
            <div className="grid grid-cols-2 gap-3">
              {(['CASH', 'UPI'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMethod(m)}
                  className={`min-h-[48px] rounded-xl font-semibold text-sm border transition-colors cursor-pointer ${
                    method === m
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          {method === 'UPI' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">UPI Reference / UTR (Optional)</label>
              <input
                type="text"
                value={upiReference}
                onChange={(e) => setUpiReference(e.target.value)}
                placeholder="e.g. UPI40928172"
                className="w-full min-h-[44px] px-3 text-sm font-mono border border-slate-300 rounded-xl"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Collection Date</label>
            <input
              type="date"
              value={paymentDate}
              onChange={(e) => setPaymentDate(e.target.value)}
              className="w-full min-h-[44px] px-3 text-sm border border-slate-300 rounded-xl"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Remarks (Optional)</label>
            <input
              type="text"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Partial payment, advance, etc."
              className="w-full min-h-[44px] px-3 text-sm border border-slate-300 rounded-xl"
            />
          </div>

          {isOnline && (
            <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer text-xs">
              <input
                type="checkbox"
                checked={requiresApproval}
                onChange={(e) => setRequiresApproval(e.target.checked)}
                className="mt-0.5 rounded border-slate-300"
              />
              <div>
                <span className="font-semibold text-slate-800">Submit as Pending Owner Approval</span>
                <p className="text-slate-500 mt-0.5">
                  Check this if you want the Owner to verify before applying to the customer&apos;s balance (you can cancel before approval).
                </p>
              </div>
            </label>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[52px] flex items-center justify-center gap-2 bg-blue-700 hover:bg-blue-800 text-white font-bold text-sm rounded-xl cursor-pointer disabled:opacity-60"
          >
            <IndianRupee className="w-4 h-4" />
            {submitting
              ? 'Saving Collection...'
              : !isOnline
              ? 'Queue Offline (Pending Sync)'
              : requiresApproval
              ? 'Submit for Owner Approval'
              : 'Confirm & Generate Receipt'}
          </button>
        </form>
      )}

      <WhatsAppComposerModal
        open={Boolean(waState)}
        customer={waState?.customer || null}
        initialTemplate={waState?.template || 'MONTHLY_REMINDER'}
        onClose={() => setWaState(null)}
      />
    </div>
  );
};
