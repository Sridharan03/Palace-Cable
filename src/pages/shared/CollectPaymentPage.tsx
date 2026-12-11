import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  FileSpreadsheet,
  IndianRupee,
  MessageSquare,
  Printer,
  Search,
  Tv,
  Wifi,
} from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatDateDDMMYYYY, formatINR, getISTParts } from '../../shared/date.ts';
import { type WhatsAppCustomerContext, type WhatsAppTemplateId } from '../../shared/whatsapp.ts';
import { enqueueOfflineCollection } from '../../lib/offlineQueue.ts';
import { useOnlineStatus } from '../../hooks/useOnlineStatus.ts';
import { WhatsAppComposerModal } from '../../components/WhatsAppComposerModal.tsx';

interface PendingMonthItem {
  accountingMonth: string;
  monthLabel: string;
  remainingDuePaise: number;
}

interface CustomerOption {
  id: number;
  customerCode: string;
  name: string;
  mobile: string;
  area: string;
  setTopBoxNo?: string | null;
  internetUsername?: string | null;
  status: string;
  cableEnabled: boolean;
  cableChargePaise: number;
  internetEnabled: boolean;
  internetChargePaise: number;
  monthlyBillPaise: number;
  remainingDuePaise: number;
  pendingMonthsCount?: number;
  pendingMonthsList?: PendingMonthItem[];
  invoiceStatus?: string;
}

interface SavedPaymentResult {
  payment: {
    id: number;
    receiptNumber: string;
    transactionId: string;
    amountPaise: number;
    method: string;
    paymentDate: string;
    accountingMonth: string;
    customer: {
      id: number;
      customerCode: string;
      name: string;
      mobile: string;
    };
  };
  updatedBalance?: {
    remainingDuePaise: number;
    pendingMonthsCount: number;
    creditBalancePaise: number;
    status: 'PAID' | 'PARTIAL';
  } | null;
  sheetsSync?: {
    configured: boolean;
    synced: boolean;
    queued: boolean;
    status: 'SYNCED' | 'QUEUED' | 'UNCONFIGURED';
    message: string;
    error?: string | null;
  } | null;
  queuedOffline?: boolean;
}

function generateIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `PAY-${crypto.randomUUID()}`;
  }
  return `PAY-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export const CollectPaymentPage: React.FC<{
  role: 'OWNER' | 'WORKER';
  initialCustomerId?: number;
  initialService?: 'CABLE' | 'INTERNET';
  onNavigate: (path: string) => void;
}> = ({ role, initialCustomerId, initialService, onNavigate }) => {
  const isOnline = useOnlineStatus();
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [loadingCustomers, setLoadingCustomers] = useState(true);

  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [customerServiceFilter, setCustomerServiceFilter] = useState<'ALL' | 'CABLE' | 'INTERNET'>(
    initialService || 'ALL'
  );
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerOption | null>(null);

  const [serviceType, setServiceType] = useState<'CABLE' | 'INTERNET'>(initialService || 'CABLE');
  const [amountRupees, setAmountRupees] = useState('');
  const [paymentDate, setPaymentDate] = useState(() => getISTParts().isoDate);
  const [method, setMethod] = useState<'CASH' | 'UPI'>('CASH');
  const [upiReference, setUpiReference] = useState('');
  const [remarks, setRemarks] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [savedResult, setSavedResult] = useState<SavedPaymentResult | null>(null);
  const [waState, setWaState] = useState<{
    customer: WhatsAppCustomerContext;
    template: WhatsAppTemplateId;
  } | null>(null);

  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (initialService) {
      setCustomerServiceFilter(initialService);
      setServiceType(initialService);
    }
  }, [initialService]);

  const loadCustomers = async () => {
    setLoadingCustomers(true);
    try {
      const res = await apiFetch<{ customers: CustomerOption[] }>('/api/customers?pageSize=500');
      const list = res.customers || [];
      setCustomers(list);
      if (initialCustomerId) {
        const match = list.find((c) => c.id === initialCustomerId);
        if (match) {
          applyCustomerSelection(match);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load customers');
    } finally {
      setLoadingCustomers(false);
    }
  };

  useEffect(() => {
    void loadCustomers();
  }, [initialCustomerId]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const applyCustomerSelection = (c: CustomerOption) => {
    setSelectedCustomer(c);
    setSearchQuery(`${c.name} (${c.customerCode})`);
    setDropdownOpen(false);
    setSavedResult(null);
    setError('');

    if (c.cableEnabled && !c.internetEnabled) {
      setServiceType('CABLE');
    } else if (!c.cableEnabled && c.internetEnabled) {
      setServiceType('INTERNET');
    } else {
      setServiceType('CABLE');
    }

    const defaultPaise = c.remainingDuePaise > 0 ? c.remainingDuePaise : c.monthlyBillPaise;
    if (defaultPaise > 0) {
      setAmountRupees(String(Math.round(defaultPaise / 100)));
    } else {
      setAmountRupees('');
    }
  };

  const filteredCustomers = useMemo(() => {
    const serviceScoped = customers.filter((c) => {
      if (customerServiceFilter === 'CABLE') return c.cableEnabled;
      if (customerServiceFilter === 'INTERNET') return c.internetEnabled;
      return true;
    });
    const q = searchQuery.trim().toLowerCase();
    if (!q || (selectedCustomer && q === `${selectedCustomer.name} (${selectedCustomer.customerCode})`.toLowerCase())) {
      return serviceScoped.slice(0, 60);
    }
    return serviceScoped
      .filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.customerCode.toLowerCase().includes(q) ||
          c.mobile.toLowerCase().includes(q) ||
          (c.setTopBoxNo || '').toLowerCase().includes(q) ||
          (c.internetUsername || '').toLowerCase().includes(q) ||
          c.area.toLowerCase().includes(q)
      )
      .slice(0, 60);
  }, [customers, searchQuery, selectedCustomer, customerServiceFilter]);

  const enteredAmountPaise = useMemo(() => {
    const num = Number(amountRupees);
    if (!Number.isFinite(num) || num <= 0) return 0;
    return Math.round(num * 100);
  }, [amountRupees]);

  const projectedRemainingPaise = useMemo(() => {
    if (!selectedCustomer) return 0;
    return Math.max(0, selectedCustomer.remainingDuePaise - enteredAmountPaise);
  }, [selectedCustomer, enteredAmountPaise]);

  const isPartialPreview = Boolean(
    selectedCustomer &&
      selectedCustomer.remainingDuePaise > 0 &&
      enteredAmountPaise > 0 &&
      enteredAmountPaise < selectedCustomer.remainingDuePaise
  );

  const pendingMonthPresets = useMemo(() => {
    if (!selectedCustomer || !selectedCustomer.pendingMonthsList || selectedCustomer.pendingMonthsList.length <= 1) {
      return [];
    }
    const list = selectedCustomer.pendingMonthsList;
    const presets: Array<{ label: string; paise: number }> = [];
    let cumulative = 0;
    for (let i = 0; i < Math.min(list.length, 4); i++) {
      cumulative += list[i].remainingDuePaise;
      presets.push({
        label: i === list.length - 1 ? `Full (${list.length} mo)` : `${i + 1} Month${i > 0 ? 's' : ''}`,
        paise: cumulative,
      });
    }
    if (list.length > 4) {
      presets.push({
        label: `Full (${list.length} mo)`,
        paise: selectedCustomer.remainingDuePaise,
      });
    }
    return presets;
  }, [selectedCustomer]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSavedResult(null);

    if (!selectedCustomer) {
      setError('Please select a customer first.');
      return;
    }

    const amt = Number(amountRupees);
    if (!Number.isFinite(amt) || amt <= 0) {
      setError('Please enter a valid payment amount greater than ₹0.');
      return;
    }

    const idempotencyKey = generateIdempotencyKey();

    if (!isOnline) {
      enqueueOfflineCollection({
        idempotencyKey,
        customerId: selectedCustomer.id,
        customerName: selectedCustomer.name,
        customerCode: selectedCustomer.customerCode,
        amountRupees: amt,
        method,
        upiReference: method === 'UPI' ? upiReference.trim() || undefined : undefined,
        paymentDate,
        remarks: remarks.trim() || undefined,
      });
      setSavedResult({
        queuedOffline: true,
        payment: {
          id: 0,
          receiptNumber: 'OFFLINE-QUEUED',
          transactionId: idempotencyKey,
          amountPaise: Math.round(amt * 100),
          method,
          paymentDate,
          accountingMonth: paymentDate.slice(0, 7),
          customer: {
            id: selectedCustomer.id,
            customerCode: selectedCustomer.customerCode,
            name: selectedCustomer.name,
            mobile: selectedCustomer.mobile,
          },
        },
        updatedBalance: {
          remainingDuePaise: Math.max(0, selectedCustomer.remainingDuePaise - Math.round(amt * 100)),
          pendingMonthsCount: selectedCustomer.pendingMonthsCount || 0,
          creditBalancePaise: 0,
          status:
            selectedCustomer.remainingDuePaise - Math.round(amt * 100) <= 0 ? 'PAID' : 'PARTIAL',
        },
        sheetsSync: {
          configured: true,
          synced: false,
          queued: true,
          status: 'QUEUED',
          message: 'Saved offline on this device. Will sync to PostgreSQL and Google Sheets when network reconnects.',
        },
      });
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<SavedPaymentResult>('/api/payments', {
        method: 'POST',
        body: JSON.stringify({
          customerId: selectedCustomer.id,
          serviceType,
          amountRupees: amt,
          method,
          upiReference: method === 'UPI' ? upiReference.trim() || undefined : undefined,
          paymentDate,
          remarks: remarks.trim() || undefined,
          idempotencyKey,
        }),
      });
      setSavedResult(res);
      setUpiReference('');
      setRemarks('');
      // Refresh customer list so balances immediately reflect the recorded payment
      const refreshed = await apiFetch<{ customers: CustomerOption[] }>('/api/customers?pageSize=500').catch(() => null);
      if (refreshed?.customers) {
        setCustomers(refreshed.customers);
        const updatedCust = refreshed.customers.find((c) => c.id === selectedCustomer.id);
        if (updatedCust) {
          setSelectedCustomer(updatedCust);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save payment. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetForm = () => {
    setSelectedCustomer(null);
    setSearchQuery('');
    setAmountRupees('');
    setUpiReference('');
    setRemarks('');
    setPaymentDate(getISTParts().isoDate);
    setSavedResult(null);
    setError('');
  };

  const receiptBasePath = role === 'OWNER' ? '/owner/receipt' : '/worker/receipt';
  const dashboardPath = role === 'OWNER' ? '/owner/dashboard' : '/worker/dashboard';

  return (
    <div className="max-w-2xl mx-auto space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Collect Payment</h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Record a customer payment. Balances, dashboard totals, and your connected spreadsheet report update automatically.
        </p>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-xs text-red-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {savedResult && (
        <div className="bg-white border border-emerald-200 rounded-xl p-5 space-y-4">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-bold text-slate-900">
                {savedResult.queuedOffline ? 'Payment Saved Offline' : 'Payment Recorded Successfully'}
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                {savedResult.payment.customer.name} ({savedResult.payment.customer.customerCode}) ·{' '}
                <span className="font-mono font-semibold text-emerald-700">
                  {formatINR(savedResult.payment.amountPaise)}
                </span>{' '}
                via {savedResult.payment.method} · Receipt{' '}
                <span className="font-mono font-semibold">{savedResult.payment.receiptNumber}</span>
              </p>
            </div>
          </div>

          {savedResult.updatedBalance && (
            <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-100">
              <div>
                <p className="text-[11px] text-slate-500">Remaining Pending Balance</p>
                <p
                  className={`text-base font-bold font-mono tabular-nums mt-0.5 ${
                    savedResult.updatedBalance.remainingDuePaise > 0 ? 'text-red-700' : 'text-emerald-700'
                  }`}
                >
                  {formatINR(savedResult.updatedBalance.remainingDuePaise)}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Updated Payment Status</p>
                <p
                  className={`text-sm font-bold mt-1 ${
                    savedResult.updatedBalance.remainingDuePaise > 0 ? 'text-amber-700' : 'text-emerald-700'
                  }`}
                >
                  {savedResult.updatedBalance.remainingDuePaise > 0 ? 'Partially Paid' : 'Fully Paid'}
                </p>
              </div>
            </div>
          )}

          {savedResult.sheetsSync && (
            <div
              className={`flex items-start gap-2 rounded-lg px-3 py-2 text-xs border ${
                savedResult.sheetsSync.synced
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              <FileSpreadsheet className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{savedResult.sheetsSync.message}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() =>
                setWaState({
                  template: 'PAYMENT_CONFIRMATION',
                  customer: {
                    id: savedResult.payment.customer.id,
                    customerCode: savedResult.payment.customer.customerCode,
                    name: savedResult.payment.customer.name,
                    mobile: savedResult.payment.customer.mobile,
                    remainingDuePaise: savedResult.updatedBalance?.remainingDuePaise ?? 0,
                    lastPaymentAmountPaise: savedResult.payment.amountPaise,
                    lastPaymentMethod: savedResult.payment.method,
                    lastPaymentDateText: formatDateDDMMYYYY(savedResult.payment.paymentDate),
                    receiptNumber: savedResult.payment.receiptNumber,
                    serviceLabel: serviceType === 'INTERNET' ? 'Internet Broadband' : 'Cable TV',
                  },
                })
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              Send WhatsApp Confirmation
            </button>
            {!savedResult.queuedOffline && savedResult.payment.id > 0 && (
              <button
                type="button"
                onClick={() => onNavigate(`${receiptBasePath}/${savedResult.payment.id}`)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                View / Print Receipt
              </button>
            )}
            <button
              type="button"
              onClick={handleResetForm}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer whitespace-nowrap"
            >
              Collect Another Payment
            </button>
            <button
              type="button"
              onClick={() => onNavigate(dashboardPath)}
              className="px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer whitespace-nowrap"
            >
              Back to Dashboard
            </button>
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
        {/* 1. Searchable Customer Dropdown */}
        <div ref={dropdownRef} className="relative">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Customer Name <span className="text-red-600">*</span>
            </label>
            <div className="inline-flex items-center gap-1">
              {(['ALL', 'CABLE', 'INTERNET'] as const).map((svc) => (
                <button
                  key={svc}
                  type="button"
                  onClick={() => {
                    setCustomerServiceFilter(svc);
                    if (svc === 'CABLE' || svc === 'INTERNET') setServiceType(svc);
                  }}
                  className={`px-2 py-0.5 text-[11px] font-semibold rounded-md cursor-pointer ${
                    customerServiceFilter === svc
                      ? svc === 'INTERNET'
                        ? 'bg-blue-700 text-white'
                        : 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {svc === 'ALL' ? 'All' : svc === 'CABLE' ? 'Cable TV' : 'Internet'}
                </button>
              ))}
            </div>
          </div>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onFocus={() => setDropdownOpen(true)}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setDropdownOpen(true);
                if (selectedCustomer && e.target.value.trim() === '') {
                  setSelectedCustomer(null);
                }
              }}
              placeholder={
                loadingCustomers
                  ? 'Loading customers...'
                  : 'Search by customer name, mobile number, or box number...'
              }
              className="w-full min-h-[44px] pl-10 pr-9 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
            <button
              type="button"
              onClick={() => setDropdownOpen((o) => !o)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              aria-label="Toggle customer list"
            >
              <ChevronDown className="w-4 h-4" />
            </button>
          </div>

          {dropdownOpen && (
            <div className="absolute z-30 mt-1 w-full bg-white border border-slate-200 rounded-xl shadow-lg max-h-64 overflow-y-auto divide-y divide-slate-100">
              {loadingCustomers ? (
                <div className="px-4 py-3 text-xs text-slate-500">Loading customers...</div>
              ) : filteredCustomers.length === 0 ? (
                <div className="px-4 py-3 text-xs text-slate-500">No matching customer found.</div>
              ) : (
                filteredCustomers.map((c) => {
                  const svcText =
                    c.cableEnabled && c.internetEnabled
                      ? 'Cable + Internet'
                      : c.internetEnabled
                      ? 'Internet'
                      : 'Cable';
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => applyCustomerSelection(c)}
                      className="w-full px-4 py-2.5 text-left hover:bg-slate-50 flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 truncate">
                          {c.name}{' '}
                          <span className="font-mono text-xs font-normal text-slate-500">
                            {c.customerCode}
                          </span>
                        </p>
                        <p className="text-[11px] text-slate-500 font-mono truncate">
                          {c.mobile} · {svcText}
                          {c.setTopBoxNo ? ` · Box ${c.setTopBoxNo}` : ''}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p
                          className={`text-xs font-mono font-bold tabular-nums ${
                            c.remainingDuePaise > 0 ? 'text-red-700' : 'text-emerald-700'
                          }`}
                        >
                          {c.remainingDuePaise > 0 ? `${formatINR(c.remainingDuePaise)} due` : 'Paid'}
                        </p>
                        <p className="text-[11px] font-mono text-slate-400">
                          {formatINR(c.monthlyBillPaise)}/mo
                        </p>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Selected Customer Balance Summary */}
        {selectedCustomer && (
          <div className="rounded-lg bg-slate-50 border border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-slate-900">
                {selectedCustomer.name}{' '}
                <span className="font-mono text-xs font-normal text-slate-500">
                  · {selectedCustomer.mobile}
                  {selectedCustomer.setTopBoxNo ? ` · Box ${selectedCustomer.setTopBoxNo}` : ''}
                </span>
              </p>
              <p className="text-xs text-slate-600 mt-0.5">
                Monthly Charge:{' '}
                <span className="font-mono font-semibold text-slate-900">
                  {formatINR(selectedCustomer.monthlyBillPaise)}
                </span>{' '}
                · Pending Months:{' '}
                <span className="font-mono font-semibold text-slate-900">
                  {selectedCustomer.remainingDuePaise > 0 ? selectedCustomer.pendingMonthsCount || 1 : 0}
                </span>
              </p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() =>
                  setWaState({
                    template: 'MONTHLY_REMINDER',
                    customer: {
                      id: selectedCustomer.id,
                      customerCode: selectedCustomer.customerCode,
                      name: selectedCustomer.name,
                      mobile: selectedCustomer.mobile,
                      area: selectedCustomer.area,
                      remainingDuePaise: selectedCustomer.remainingDuePaise,
                      monthlyBillPaise: selectedCustomer.monthlyBillPaise,
                      pendingMonthsCount: selectedCustomer.pendingMonthsCount,
                      pendingMonthsLabels: selectedCustomer.pendingMonthsList?.map((m) => m.monthLabel) || null,
                      serviceLabel:
                        selectedCustomer.cableEnabled && selectedCustomer.internetEnabled
                          ? 'Cable TV & Internet'
                          : selectedCustomer.internetEnabled
                          ? 'Internet Broadband'
                          : 'Cable TV',
                    },
                  })
                }
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 cursor-pointer"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                WhatsApp Reminder
              </button>
              <div className="text-right">
                <p className="text-[11px] text-slate-500">Current Pending</p>
                <p
                  className={`text-lg font-bold font-mono tabular-nums ${
                    selectedCustomer.remainingDuePaise > 0 ? 'text-red-700' : 'text-emerald-700'
                  }`}
                >
                  {formatINR(selectedCustomer.remainingDuePaise)}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* 2. Service Type (Cable / Internet) */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            Service Type <span className="text-red-600">*</span>
          </label>
          <div className="grid grid-cols-2 gap-2.5">
            {[
              { id: 'CABLE' as const, label: 'Cable', Icon: Tv },
              { id: 'INTERNET' as const, label: 'Internet', Icon: Wifi },
            ].map((opt) => {
              const Icon = opt.Icon;
              const active = serviceType === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setServiceType(opt.id)}
                  className={`min-h-[44px] flex items-center justify-center gap-2 px-3 py-2 text-sm font-semibold rounded-lg border cursor-pointer transition-colors ${
                    active
                      ? 'bg-blue-700 border-blue-700 text-white'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 3. Amount Collected + Multi-Month Quick Fill */}
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Amount Collected (₹) <span className="text-red-600">*</span>
            </label>
            {selectedCustomer && selectedCustomer.remainingDuePaise > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {pendingMonthPresets.length > 0 ? (
                  pendingMonthPresets.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => setAmountRupees(String(Math.round(p.paise / 100)))}
                      className="px-2 py-0.5 text-[11px] font-mono font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 cursor-pointer"
                    >
                      {p.label} ({formatINR(p.paise)})
                    </button>
                  ))
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      setAmountRupees(String(Math.round(selectedCustomer.remainingDuePaise / 100)))
                    }
                    className="px-2 py-0.5 text-[11px] font-mono font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 cursor-pointer"
                  >
                    Fill Full Due ({formatINR(selectedCustomer.remainingDuePaise)})
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="relative">
            <IndianRupee className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="number"
              min="1"
              step="1"
              required
              value={amountRupees}
              onChange={(e) => setAmountRupees(e.target.value)}
              placeholder="Enter amount collected"
              className="w-full min-h-[44px] pl-10 pr-4 py-2 text-base font-mono font-bold text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 tabular-nums"
            />
          </div>
          {isPartialPreview && (
            <p className="mt-1.5 text-xs text-amber-700 font-medium">
              Partial payment: {formatINR(projectedRemainingPaise)} will remain pending (customer stays Partially Paid).
            </p>
          )}
        </div>

        {/* 4. Payment Date & 5. Payment Method */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Payment Date <span className="text-red-600">*</span>
            </label>
            <input
              type="date"
              required
              value={paymentDate}
              onChange={(e) => setPaymentDate(e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Payment Method <span className="text-red-600">*</span>
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(['CASH', 'UPI'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMethod(m)}
                  className={`min-h-[44px] px-3 py-2 text-sm font-semibold rounded-lg border cursor-pointer transition-colors ${
                    method === m
                      ? 'bg-slate-900 border-slate-900 text-white'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {m === 'CASH' ? 'Cash' : 'UPI'}
                </button>
              ))}
            </div>
          </div>
        </div>

        {method === 'UPI' && (
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              UPI Reference / UTR (Optional)
            </label>
            <input
              type="text"
              value={upiReference}
              onChange={(e) => setUpiReference(e.target.value)}
              placeholder="e.g. GPay / PhonePe transaction ID"
              className="w-full min-h-[42px] px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
          </div>
        )}

        {/* 6. Optional Remarks */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            Remarks (Optional)
          </label>
          <input
            type="text"
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder="Optional note (e.g. received at shop, partial payment)"
            className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
          />
        </div>

        <div className="pt-2 flex flex-wrap items-center justify-end gap-3">
          <button
            type="button"
            onClick={() => onNavigate(dashboardPath)}
            className="px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || !selectedCustomer}
            className="min-h-[44px] inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
          >
            <IndianRupee className="w-4 h-4" />
            {submitting ? 'Saving & Syncing...' : 'Save Payment'}
          </button>
        </div>
      </form>

      <WhatsAppComposerModal
        open={Boolean(waState)}
        customer={waState?.customer || null}
        initialTemplate={waState?.template || 'MONTHLY_REMINDER'}
        onClose={() => setWaState(null)}
      />
    </div>
  );
};
