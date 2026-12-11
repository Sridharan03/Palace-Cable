import React, { useEffect, useState } from 'react';
import { ArrowLeft, CalendarClock, IndianRupee, Layers, MapPin, MessageSquare, Phone, Search, Tv, Wifi } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatDateDDMMYYYY, formatDateTimeIST, formatINR, getISTParts } from '../../shared/date.ts';
import { type WhatsAppCustomerContext } from '../../shared/whatsapp.ts';
import { StatusText } from '../../components/ui/StatusText.tsx';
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

interface WorkerCustomer {
  id: number;
  customerCode: string;
  name: string;
  mobile: string;
  setTopBoxNo?: string | null;
  internetPlanName?: string | null;
  internetUsername?: string | null;
  internetSpeed?: string | null;
  area: string;
  address: string;
  status: string;
  cableEnabled?: boolean;
  cableChargePaise?: number;
  internetEnabled?: boolean;
  internetChargePaise?: number;
  monthlyBillPaise: number;
  remainingDuePaise: number;
  pendingMonthsCount?: number;
  pendingMonthsList?: PendingMonthBreakdownItem[];
  invoiceStatus: string;
  lastPaymentDate?: string | null;
  nextPaymentDueDate?: string | null;
  previousPayment?: {
    paymentDate: string;
    amountPaise: number;
    method: string;
    receiptNumber: string;
  } | null;
}

export const WorkerCustomerSearch: React.FC<{
  initialService?: ServiceFilter;
  onNavigate: (path: string) => void;
}> = ({ initialService = 'ALL', onNavigate }) => {
  const [search, setSearch] = useState('');
  const [service, setService] = useState<ServiceFilter>(initialService);
  const [area, setArea] = useState('ALL');
  const [areas, setAreas] = useState<string[]>([]);
  const [customers, setCustomers] = useState<WorkerCustomer[]>([]);
  const [counts, setCounts] = useState({ all: 0, cable: 0, internet: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);
  const [waCustomer, setWaCustomer] = useState<WhatsAppCustomerContext | null>(null);

  useEffect(() => {
    setService(initialService);
  }, [initialService]);

  useEffect(() => {
    apiFetch<{ areas: string[] }>('/api/customers/areas').then((r) => setAreas(r.areas)).catch(() => {});
  }, []);

  useEffect(() => {
    setLoading(true);
    setError('');
    const q = new URLSearchParams({ search, service, area, pageSize: '500' });
    apiFetch<{
      customers: WorkerCustomer[];
      counts?: { all: number; cable: number; internet: number };
    }>(`/api/customers?${q.toString()}`)
      .then((r) => {
        setCustomers(r.customers);
        if (r.counts) setCounts(r.counts);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load customers');
      })
      .finally(() => setLoading(false));
  }, [search, service, area, reloadTick]);

  const sectionTitle =
    service === 'CABLE'
      ? `Cable TV Customers (${customers.length})`
      : service === 'INTERNET'
      ? `Internet Broadband Customers (${customers.length})`
      : `All Customers (${customers.length})`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-slate-900">{sectionTitle}</h1>
          <p className="text-xs text-slate-500">
            {service === 'CABLE'
              ? 'Cable TV subscribers, Set-Top Box numbers, and pending dues'
              : service === 'INTERNET'
              ? 'Internet Broadband subscribers, plans, usernames, and pending dues'
              : 'All Cable TV & Internet customers assigned for collection'}
          </p>
        </div>
        {service !== 'ALL' && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate(`/worker/pending?service=${service}`)}
              className="px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-xl hover:bg-red-100 cursor-pointer"
            >
              {service === 'CABLE' ? 'Cable' : 'Internet'} Pending List →
            </button>
            <button
              type="button"
              onClick={() => onNavigate(`/worker/collect?service=${service}`)}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-xl hover:bg-blue-800 cursor-pointer"
            >
              Collect {service === 'CABLE' ? 'Cable' : 'Internet'}
            </button>
          </div>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'CABLE' as const, path: '/worker/cable-customers', label: `Cable TV (${counts.cable})`, Icon: Tv },
            { id: 'INTERNET' as const, path: '/worker/internet-customers', label: `Internet (${counts.internet})`, Icon: Wifi },
            { id: 'ALL' as const, path: '/worker/search', label: `All (${counts.all})`, Icon: Layers },
          ].map((tab) => {
            const Icon = tab.Icon;
            const active = service === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setService(tab.id);
                  onNavigate(tab.path);
                }}
                className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl cursor-pointer ${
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
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              service === 'INTERNET'
                ? 'Search customer name, username, plan, ID, or mobile...'
                : 'Search customer name, Box No, ID, or mobile...'
            }
            className="w-full min-h-[48px] pl-11 pr-4 text-base border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-700/20"
          />
        </div>
        <select
          value={area}
          onChange={(e) => setArea(e.target.value)}
          className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-300 rounded-xl"
        >
          <option value="ALL">All Areas</option>
          {areas.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100">
        {loading ? (
          <div className="p-6 text-center text-xs text-slate-500">Searching customers...</div>
        ) : error ? (
          <div className="p-6 text-center text-xs text-red-700 space-y-2">
            <p>{error}</p>
            <button
              type="button"
              onClick={() => setReloadTick((t) => t + 1)}
              className="px-3 py-1.5 font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : customers.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            {service === 'INTERNET' ? 'No Internet Broadband customers yet.' : 'No customers match your search.'}
          </div>
        ) : (
          customers.map((c) => {
            const serviceLabel =
              c.cableEnabled && c.internetEnabled
                ? 'Cable TV & Internet'
                : c.internetEnabled
                ? 'Internet Broadband'
                : 'Cable TV';
            return (
              <div key={c.id} className="p-4 flex items-center justify-between gap-3 hover:bg-slate-50">
                <div
                  onClick={() => onNavigate(`/worker/customers/${c.id}`)}
                  className="min-w-0 flex-1 cursor-pointer"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-sm text-slate-900 truncate">{c.name}</span>
                    <span className="font-mono text-xs text-slate-500">{c.customerCode}</span>
                    <span className="text-[11px] font-semibold text-blue-700">{serviceLabel}</span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5 font-mono">
                    {c.mobile} · {c.area}
                    {c.setTopBoxNo ? ` · Box ${c.setTopBoxNo}` : ''}
                    {c.internetUsername ? ` · User ${c.internetUsername}` : ''}
                    {c.internetPlanName ? ` · ${c.internetPlanName}` : ''}
                  </p>
                  <p className="text-xs mt-1">
                    Bill: <span className="font-mono font-semibold">{formatINR(c.monthlyBillPaise)}</span> · Total Due:{' '}
                    <span className={`font-mono font-bold ${c.remainingDuePaise > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                      {formatINR(c.remainingDuePaise)}
                    </span>
                    {c.remainingDuePaise > 0 ? (
                      <span className="font-semibold text-red-700">
                        {' '}
                        ({c.pendingMonthsCount || 1} {(c.pendingMonthsCount || 1) === 1 ? 'Month' : 'Months'} Pending)
                      </span>
                    ) : (
                      <span className="font-semibold text-emerald-700"> (Paid · 0 Months Pending)</span>
                    )}
                  </p>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    Previous Payment:{' '}
                    <span className="font-mono font-medium">
                      {c.previousPayment
                        ? `${formatDateDDMMYYYY(c.previousPayment.paymentDate)} (${formatINR(c.previousPayment.amountPaise)} · ${c.previousPayment.method})`
                        : c.lastPaymentDate
                        ? formatDateDDMMYYYY(c.lastPaymentDate)
                        : 'No payments yet'}
                    </span>
                    {c.nextPaymentDueDate && (
                      <>
                        {' '}· Next 30d Due:{' '}
                        <span className="font-mono font-semibold text-slate-900">
                          {formatDateDDMMYYYY(c.nextPaymentDueDate)}
                        </span>
                      </>
                    )}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setWaCustomer({
                        id: c.id,
                        customerCode: c.customerCode,
                        name: c.name,
                        mobile: c.mobile,
                        area: c.area,
                        remainingDuePaise: c.remainingDuePaise,
                        monthlyBillPaise: c.monthlyBillPaise,
                        pendingMonthsCount: c.pendingMonthsCount,
                        pendingMonthsLabels: c.pendingMonthsList?.map((pm) => pm.monthLabel) || null,
                        dueDateText: c.nextPaymentDueDate ? formatDateDDMMYYYY(c.nextPaymentDueDate) : null,
                        lastPaymentAmountPaise: c.previousPayment?.amountPaise ?? null,
                        lastPaymentMethod: c.previousPayment?.method ?? null,
                        lastPaymentDateText: c.previousPayment ? formatDateDDMMYYYY(c.previousPayment.paymentDate) : null,
                        receiptNumber: c.previousPayment?.receiptNumber ?? null,
                        serviceLabel,
                      })
                    }
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-50 text-emerald-800 border border-emerald-300 text-xs font-semibold rounded-xl hover:bg-emerald-100 cursor-pointer"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    WhatsApp
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate(`/worker/collect/${c.id}`)}
                    className="min-h-[44px] px-3.5 py-2 bg-blue-700 text-white text-xs font-semibold rounded-xl hover:bg-blue-800 cursor-pointer"
                  >
                    Collect
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      <WhatsAppComposerModal
        open={Boolean(waCustomer)}
        customer={waCustomer}
        onClose={() => setWaCustomer(null)}
      />
    </div>
  );
};

export const WorkerCustomerDetail: React.FC<{
  customerId: number;
  onNavigate: (path: string) => void;
}> = ({ customerId, onNavigate }) => {
  const [data, setData] = useState<{
    customer: {
      id: number;
      customerCode: string;
      name: string;
      mobile: string;
      address: string;
      area: string;
      status: string;
      cableEnabled: boolean;
      cableChargePaise: number;
      setTopBoxNo?: string | null;
      cableConnectionNo?: string | null;
      internetEnabled: boolean;
      internetChargePaise: number;
      internetPlanName: string | null;
      internetSpeed?: string | null;
      internetUsername?: string | null;
      whatsappConsent?: boolean;
      lastPaymentDate?: string | null;
      nextPaymentDueDate?: string | null;
      payments: Array<{ id: number; receiptNumber: string; amountPaise: number; method: string; paymentDate: string; status: string }>;
    };
    currentLedger: {
      openingBalancePaise: number;
      priorUnpaidPaise?: number;
      currentBillPaise: number;
      totalPayablePaise: number;
      paidAmountPaise: number;
      remainingDuePaise: number;
      cumulativeOutstandingPaise?: number;
      pendingMonthsCount?: number;
      pendingMonthsList?: PendingMonthBreakdownItem[];
      status: string;
    };
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [waOpen, setWaOpen] = useState(false);

  useEffect(() => {
    setLoading(true);
    setError('');
    apiFetch<typeof data>(`/api/customers/${customerId}`)
      .then(setData)
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load customer details');
      })
      .finally(() => setLoading(false));
  }, [customerId]);

  if (loading) {
    return <div className="bg-white border border-slate-200 rounded-2xl p-6 text-sm text-slate-500">Loading customer...</div>;
  }

  if (error || !data) {
    return (
      <div className="bg-white border border-red-200 rounded-2xl p-6 text-sm text-red-700 flex items-center justify-between gap-3">
        <span>{error || 'Customer not found'}</span>
        <button
          type="button"
          onClick={() => onNavigate('/worker/search')}
          className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
        >
          Back to Search
        </button>
      </div>
    );
  }

  const { customer: c, currentLedger: l } = data;
  const latestValidPayment = c.payments.find((p) => p.status === 'CONFIRMED' || p.status === 'FLAGGED') || c.payments[0];
  const serviceLabel =
    c.cableEnabled && c.internetEnabled
      ? 'Cable TV & Internet'
      : c.internetEnabled
      ? 'Internet Broadband'
      : 'Cable TV';

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => onNavigate('/worker/search')}
          className="min-w-[44px] min-h-[44px] flex items-center justify-center bg-white border border-slate-300 rounded-xl cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div>
          <h1 className="text-lg font-bold text-slate-900">{c.name}</h1>
          <p className="text-xs font-mono text-slate-500">{c.customerCode}</p>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 text-sm">
        <div className="flex items-center gap-2 text-slate-700">
          <Phone className="w-4 h-4 text-slate-400" />
          <a href={`tel:${c.mobile}`} className="font-mono font-semibold text-blue-700">{c.mobile}</a>
        </div>
        <div className="flex items-start gap-2 text-slate-700">
          <MapPin className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
          <span>{c.address} ({c.area})</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100 text-xs">
          <div className={`p-3 rounded-xl border ${c.cableEnabled ? 'bg-slate-50 border-slate-200' : 'bg-slate-50/40 border-slate-100 text-slate-400'}`}>
            <div className="flex items-center justify-between font-semibold">
              <span>Cable TV Service</span>
              <span className="font-mono">{c.cableEnabled ? formatINR(c.cableChargePaise) : 'Off'}</span>
            </div>
            {c.cableEnabled && (
              <p className="font-mono text-slate-600 mt-1">
                {c.setTopBoxNo ? `Box: ${c.setTopBoxNo}` : c.cableConnectionNo ? `Conn: ${c.cableConnectionNo}` : 'Active'}
              </p>
            )}
          </div>
          <div className={`p-3 rounded-xl border ${c.internetEnabled ? 'bg-blue-50/60 border-blue-200' : 'bg-slate-50/40 border-slate-100 text-slate-400'}`}>
            <div className="flex items-center justify-between font-semibold">
              <span>Internet Broadband</span>
              <span className="font-mono">{c.internetEnabled ? formatINR(c.internetChargePaise) : 'Off'}</span>
            </div>
            {c.internetEnabled && (
              <p className="text-slate-700 mt-1">
                {c.internetPlanName || 'Broadband'}
                {c.internetSpeed ? ` (${c.internetSpeed})` : ''}
                {c.internetUsername ? ` · ${c.internetUsername}` : ''}
              </p>
            )}
          </div>
        </div>

        <div className="border-t border-slate-100 pt-3 space-y-1.5">
          <div className="flex justify-between">
            <span className="text-slate-500">Current Monthly Bill</span>
            <span className="font-mono font-semibold">{formatINR(l.currentBillPaise)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Prior Months Unpaid</span>
            <span className="font-mono">{formatINR((l.priorUnpaidPaise ?? 0) + l.openingBalancePaise)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Paid This Month</span>
            <span className="font-mono text-emerald-700">{formatINR(l.paidAmountPaise)}</span>
          </div>
          <div className="flex justify-between pt-2 border-t border-slate-100 text-base font-bold">
            <span>
              Total Cumulative Due
              {(l.cumulativeOutstandingPaise ?? l.remainingDuePaise) > 0 ? (
                <span className="text-xs font-semibold text-red-700 ml-1.5">
                  ({l.pendingMonthsCount || 1} {(l.pendingMonthsCount || 1) === 1 ? 'Month' : 'Months'} Pending)
                </span>
              ) : (
                <span className="text-xs font-semibold text-emerald-700 ml-1.5">(Paid · No Pending)</span>
              )}
            </span>
            <span className={`font-mono ${(l.cumulativeOutstandingPaise ?? l.remainingDuePaise) > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
              {formatINR(l.cumulativeOutstandingPaise ?? l.remainingDuePaise)}
            </span>
          </div>
          {l.pendingMonthsList && l.pendingMonthsList.length > 0 && (
            <div className="pt-2 space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Pending Months Breakdown
              </p>
              <div className="flex flex-wrap gap-1.5">
                {l.pendingMonthsList.map((pm) => (
                  <span
                    key={pm.accountingMonth}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-red-50 border border-red-200 text-xs font-mono text-red-800"
                  >
                    <span>{pm.monthLabel}:</span>
                    <strong>{formatINR(pm.remainingDuePaise)}</strong>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
          <button
            type="button"
            onClick={() => onNavigate(`/worker/collect/${c.id}`)}
            className="w-full min-h-[48px] flex items-center justify-center gap-2 bg-blue-700 text-white font-semibold rounded-xl hover:bg-blue-800 cursor-pointer"
          >
            <IndianRupee className="w-4 h-4" />
            Record Payment
          </button>
          <button
            type="button"
            onClick={() => setWaOpen(true)}
            className="w-full min-h-[48px] flex items-center justify-center gap-2 bg-emerald-50 border border-emerald-300 text-emerald-800 font-semibold rounded-xl hover:bg-emerald-100 cursor-pointer"
          >
            <MessageSquare className="w-4 h-4" />
            WhatsApp Message
          </button>
        </div>
      </div>

      {/* Previous Payment & Rolling 30-Day Cycle Card */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2.5 text-sm">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarClock className="w-4 h-4 text-blue-700" />
            <h2 className="text-sm font-semibold text-slate-900">Previous Payment &amp; 30-Day Due Cycle</h2>
          </div>
          <button
            type="button"
            onClick={() => setWaOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 cursor-pointer"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            WhatsApp Reminder
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 rounded-xl p-3">
          <div>
            <p className="text-slate-500">Previous Payment</p>
            {latestValidPayment ? (
              <p className="font-mono font-semibold text-slate-900 mt-0.5">
                {formatDateDDMMYYYY(latestValidPayment.paymentDate)} · {formatINR(latestValidPayment.amountPaise)} ({latestValidPayment.method})
              </p>
            ) : (
              <p className="text-slate-500 mt-0.5">No previous payments recorded</p>
            )}
          </div>
          <div>
            <p className="text-slate-500">Next Rolling 30-Day Due</p>
            <p className="font-mono font-semibold text-slate-900 mt-0.5">
              {c.nextPaymentDueDate ? formatDateDDMMYYYY(c.nextPaymentDueDate) : 'Starts on next payment'}
            </p>
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">Recent Payments</h2>
        </div>
        <div className="divide-y divide-slate-100">
          {c.payments.length === 0 ? (
            <p className="p-5 text-xs text-slate-500">No payments yet.</p>
          ) : (
            c.payments.slice(0, 8).map((p) => (
              <div
                key={p.id}
                onClick={() => onNavigate(`/worker/receipt/${p.id}`)}
                className="px-5 py-3 flex items-center justify-between text-xs hover:bg-slate-50 cursor-pointer"
              >
                <div>
                  <p className="font-mono font-semibold text-blue-700">{p.receiptNumber}</p>
                  <p className="text-slate-500">{p.method} · {formatDateTimeIST(p.paymentDate)}</p>
                </div>
                <span className="font-mono font-bold text-slate-900">{formatINR(p.amountPaise)}</span>
              </div>
            ))
          )}
        </div>
      </div>

      <WhatsAppComposerModal
        open={waOpen}
        onClose={() => setWaOpen(false)}
        customer={{
          id: c.id,
          customerCode: c.customerCode,
          name: c.name,
          mobile: c.mobile,
          area: c.area,
          remainingDuePaise: l.cumulativeOutstandingPaise ?? l.remainingDuePaise,
          monthlyBillPaise: l.currentBillPaise,
          pendingMonthsCount: l.pendingMonthsCount,
          pendingMonthsLabels: l.pendingMonthsList?.map((pm) => pm.monthLabel) || null,
          dueDateText: c.nextPaymentDueDate ? formatDateDDMMYYYY(c.nextPaymentDueDate) : null,
          lastPaymentAmountPaise: latestValidPayment?.amountPaise ?? null,
          lastPaymentMethod: latestValidPayment?.method ?? null,
          lastPaymentDateText: latestValidPayment ? formatDateDDMMYYYY(latestValidPayment.paymentDate) : null,
          receiptNumber: latestValidPayment?.receiptNumber ?? null,
          serviceLabel,
        }}
      />
    </div>
  );
};

export const WorkerPendingCollections: React.FC<{
  initialService?: ServiceFilter;
  onNavigate: (path: string) => void;
}> = ({ initialService = 'ALL', onNavigate }) => {
  const [service, setService] = useState<ServiceFilter>(initialService);
  const [statusTab, setStatusTab] = useState<'ALL' | 'ALL_OUTSTANDING' | 'PAID'>('ALL');
  const [search, setSearch] = useState('');

  useEffect(() => {
    setService(initialService);
  }, [initialService]);
  const [records, setRecords] = useState<Array<{
    customerId: number;
    customerCode: string;
    customerName: string;
    mobile: string;
    area: string;
    cableEnabled?: boolean;
    internetEnabled?: boolean;
    setTopBoxNo?: string | null;
    internetPlanName?: string | null;
    remainingDuePaise: number;
    pendingMonths: number;
    pendingMonthsList?: PendingMonthBreakdownItem[];
    creditBalancePaise?: number;
    lastPaymentDate: string;
    lastPaymentAmountPaise?: number | null;
    lastPaymentMethod?: string | null;
    nextPaymentDueDate?: string | null;
    nextPaymentDueIso?: string | null;
    dueDate: string;
    status: string;
  }>>([]);
  const [summaryCounts, setSummaryCounts] = useState({
    allCount: 0,
    pendingCount: 0,
    paidCount: 0,
  });
  const [serviceBreakdown, setServiceBreakdown] = useState({
    allCount: 0,
    cableCount: 0,
    internetCount: 0,
    cableOutstandingPaise: 0,
    internetOutstandingPaise: 0,
  });
  const [upcomingDue, setUpcomingDue] = useState<Array<{
    id: number;
    customerCode: string;
    name: string;
    mobile: string;
    area: string;
    lastPaymentFormatted: string;
    lastPaymentAmountPaise: number | null;
    lastPaymentMethod?: string | null;
    nextPaymentDueFormatted: string;
    dueBucket: 'OVERDUE' | 'DUE_TODAY' | 'DUE_SOON' | 'DUE_IN_3_DAYS';
    remainingDuePaise: number;
    monthlyChargePaise?: number;
    serviceLabel?: string;
    messageText: string;
    clickToChatUrl: string | null;
  }>>([]);
  const [filterMode, setFilterMode] = useState<'ALL' | 'HAS_PREV' | 'ROLLING_DUE'>('ALL');
  const [monthsFilter, setMonthsFilter] = useState<'ALL' | '1' | '2' | '3_PLUS'>('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);
  const [waCustomer, setWaCustomer] = useState<WhatsAppCustomerContext | null>(null);

  useEffect(() => {
    setLoading(true);
    setError('');
    const m = getISTParts().yearMonth;
    const q = new URLSearchParams({
      month: m,
      filter: statusTab,
      sortBy: 'highest_due',
      service,
      search,
    });
    Promise.all([
      apiFetch<{
        records: typeof records;
        summaryCounts?: typeof summaryCounts;
        serviceBreakdown?: typeof serviceBreakdown;
      }>(`/api/ledger/outstanding?${q.toString()}`),
      apiFetch<{ upcomingCollectionDue: typeof upcomingDue }>(`/api/whatsapp/rolling-due-reminders?service=${service}`).catch(() => ({
        upcomingCollectionDue: [],
      })),
    ])
      .then(([outRes, rollingRes]) => {
        setRecords(outRes.records || []);
        if (outRes.summaryCounts) setSummaryCounts(outRes.summaryCounts);
        if (outRes.serviceBreakdown) setServiceBreakdown(outRes.serviceBreakdown);
        setUpcomingDue(rollingRes?.upcomingCollectionDue || []);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load monthly pending balances');
      })
      .finally(() => setLoading(false));
  }, [service, statusTab, search, reloadTick]);

  const filteredRecords = records.filter((r) => {
    if (filterMode === 'HAS_PREV' && (!r.lastPaymentDate || r.lastPaymentDate === '—')) return false;
    if (filterMode === 'ROLLING_DUE' && !r.nextPaymentDueDate) return false;
    if (monthsFilter !== 'ALL') {
      const pmCount = r.remainingDuePaise <= 0 ? 0 : Math.max(1, r.pendingMonths || r.pendingMonthsList?.length || 1);
      if (monthsFilter === '1' && pmCount !== 1) return false;
      if (monthsFilter === '2' && pmCount !== 2) return false;
      if (monthsFilter === '3_PLUS' && pmCount < 3) return false;
    }
    return true;
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Monthly Pending Balance — All Customers ({filteredRecords.length})</h1>
          <p className="text-xs text-slate-500">
            See every customer&apos;s payment status, how many months are pending, and previous 30-day collection cycles
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'ALL', label: 'All' },
            { id: 'HAS_PREV', label: 'With Previous Payment' },
            { id: 'ROLLING_DUE', label: 'On 30-Day Cycle' },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilterMode(f.id as 'ALL' | 'HAS_PREV' | 'ROLLING_DUE')}
              className={`min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-xl border cursor-pointer ${
                filterMode === f.id
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Status Filter Tabs + Search */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'ALL' as const, label: `All Customers (${summaryCounts.allCount})` },
              { id: 'ALL_OUTSTANDING' as const, label: `Pending (${summaryCounts.pendingCount})` },
              { id: 'PAID' as const, label: `Paid (${summaryCounts.paidCount})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusTab(tab.id)}
                className={`min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-xl cursor-pointer ${
                  statusTab === tab.id
                    ? tab.id === 'ALL_OUTSTANDING'
                      ? 'bg-red-700 text-white'
                      : tab.id === 'PAID'
                      ? 'bg-emerald-700 text-white'
                      : 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, ID, mobile, area..."
              className="w-full min-h-[38px] pl-9 pr-3 text-xs border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-700/20"
            />
          </div>
        </div>

        {statusTab !== 'PAID' && (
          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-slate-500 mr-1">Pending Months:</span>
              {[
                { id: 'ALL' as const, label: 'Any' },
                { id: '1' as const, label: '1 Month' },
                { id: '2' as const, label: '2 Months' },
                { id: '3_PLUS' as const, label: '3+ Months' },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMonthsFilter(m.id)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-lg cursor-pointer ${
                    monthsFilter === m.id
                      ? 'bg-red-700 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => onNavigate('/worker/whatsapp')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 cursor-pointer"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              Message All Pending via WhatsApp →
            </button>
          </div>
        )}
      </div>

      {/* Cable TV vs Internet Pending Switcher */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'ALL' as const, label: `All (${serviceBreakdown.allCount})`, Icon: Layers },
            { id: 'CABLE' as const, label: `Cable TV (${serviceBreakdown.cableCount})`, Icon: Tv },
            { id: 'INTERNET' as const, label: `Internet (${serviceBreakdown.internetCount})`, Icon: Wifi },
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
        <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
          <span>
            Cable Due: <strong className="text-red-700">{formatINR(serviceBreakdown.cableOutstandingPaise)}</strong>
          </span>
          <span>
            Internet Due: <strong className="text-blue-700">{formatINR(serviceBreakdown.internetOutstandingPaise)}</strong>
          </span>
        </div>
      </div>

      {upcomingDue.length > 0 && (
        <div className="bg-amber-50/60 border border-amber-200 rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-amber-800" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-amber-950">
                Due Today / In 3 Days / Overdue (30-Day Cycle)
              </h2>
            </div>
            <span className="font-mono text-xs font-bold text-amber-900">{upcomingDue.length}</span>
          </div>
          <div className="space-y-2">
            {upcomingDue.map((item) => (
              <div key={item.id} className="bg-white border border-amber-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
                <div onClick={() => onNavigate(`/worker/customers/${item.id}`)} className="min-w-0 flex-1 cursor-pointer">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-sm text-slate-900 truncate">{item.name}</span>
                    <span className="text-[11px] font-semibold uppercase text-red-700">
                      {item.dueBucket === 'OVERDUE'
                        ? 'Overdue'
                        : item.dueBucket === 'DUE_TODAY'
                        ? 'Due Today'
                        : item.dueBucket === 'DUE_IN_3_DAYS'
                        ? 'Due in 3 Days'
                        : 'Due Soon'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 font-mono">
                    {item.customerCode} · {item.area} · {item.mobile}
                  </p>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Previous Payment: <span className="font-mono">{item.lastPaymentFormatted}</span>
                    {item.lastPaymentAmountPaise != null && ` (${formatINR(item.lastPaymentAmountPaise)})`} · Due:{' '}
                    <span className="font-mono font-semibold text-slate-900">{item.nextPaymentDueFormatted}</span>
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setWaCustomer({
                        id: item.id,
                        customerCode: item.customerCode,
                        name: item.name,
                        mobile: item.mobile,
                        area: item.area,
                        remainingDuePaise: item.remainingDuePaise,
                        monthlyBillPaise: item.monthlyChargePaise ?? null,
                        dueDateText: item.nextPaymentDueFormatted,
                        lastPaymentAmountPaise: item.lastPaymentAmountPaise,
                        lastPaymentMethod: item.lastPaymentMethod ?? null,
                        lastPaymentDateText: item.lastPaymentFormatted !== '—' ? item.lastPaymentFormatted : null,
                        serviceLabel: item.serviceLabel || null,
                      })
                    }
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-xl hover:bg-emerald-100 cursor-pointer"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    WhatsApp
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate(`/worker/collect/${item.id}`)}
                    className="min-h-[44px] px-3.5 py-2 bg-blue-700 text-white text-xs font-semibold rounded-xl hover:bg-blue-800 cursor-pointer"
                  >
                    Collect
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100">
        {loading ? (
          <div className="p-6 text-center text-xs text-slate-500">Loading pending list...</div>
        ) : error ? (
          <div className="p-6 text-center text-xs text-red-700 space-y-2">
            <p>{error}</p>
            <button
              type="button"
              onClick={() => setReloadTick((t) => t + 1)}
              className="px-3 py-1.5 font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : filteredRecords.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">No customers match this collection filter.</div>
        ) : (
          filteredRecords.map((r) => {
            const isPaid = r.remainingDuePaise <= 0;
            const pendingCount = isPaid ? 0 : Math.max(1, r.pendingMonths || r.pendingMonthsList?.length || 1);
            return (
              <div key={r.customerId} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div onClick={() => onNavigate(`/worker/customers/${r.customerId}`)} className="min-w-0 flex-1 cursor-pointer">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-sm text-slate-900 truncate">{r.customerName}</span>
                    <StatusText status={r.status} />
                    {isPaid ? (
                      <span className="text-xs font-semibold text-emerald-700">
                        {(r.creditBalancePaise ?? 0) > 0
                          ? `Paid · Credit ${formatINR(r.creditBalancePaise || 0)}`
                          : 'Paid · 0 Months Pending'}
                      </span>
                    ) : (
                      <span className="text-xs font-bold text-red-700">
                        {pendingCount} {pendingCount === 1 ? 'Month' : 'Months'} Pending
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 font-mono">
                    {r.customerCode} · {r.area} · {r.mobile}
                    {r.cableEnabled && r.internetEnabled
                      ? ' · Cable + Internet'
                      : r.internetEnabled
                      ? ' · Internet'
                      : r.cableEnabled
                      ? ' · Cable TV'
                      : ''}
                  </p>
                  {!isPaid && r.pendingMonthsList && r.pendingMonthsList.length > 0 && (
                    <p className="text-[11px] text-red-800 mt-1 font-mono">
                      Pending Months:{' '}
                      {r.pendingMonthsList.map((pm) => `${pm.monthLabel} (${formatINR(pm.remainingDuePaise)})`).join(' · ')}
                    </p>
                  )}
                  <p className="text-xs text-slate-600 mt-1">
                    Previous Payment:{' '}
                    <span className="font-mono font-medium">
                      {r.lastPaymentDate}
                      {r.lastPaymentAmountPaise != null
                        ? ` (${formatINR(r.lastPaymentAmountPaise)}${r.lastPaymentMethod ? ` · ${r.lastPaymentMethod}` : ''})`
                        : ''}
                    </span>
                    {' '}·{' '}
                    {r.nextPaymentDueDate ? (
                      <>
                        30d Due: <span className="font-mono font-semibold text-slate-900">{r.nextPaymentDueDate}</span>
                      </>
                    ) : (
                      <>
                        Bill Due: <span className="font-mono">{r.dueDate}</span>
                      </>
                    )}
                  </p>
                </div>
                <div className="text-right shrink-0 flex items-center gap-2">
                  <span className={`font-mono font-bold tabular-nums ${isPaid ? 'text-emerald-700' : 'text-red-700'}`}>
                    {isPaid ? 'Paid (₹0)' : formatINR(r.remainingDuePaise)}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setWaCustomer({
                        id: r.customerId,
                        customerCode: r.customerCode,
                        name: r.customerName,
                        mobile: r.mobile,
                        area: r.area,
                        remainingDuePaise: r.remainingDuePaise,
                        pendingMonthsCount: pendingCount,
                        pendingMonthsLabels: r.pendingMonthsList?.map((pm) => pm.monthLabel) || null,
                        dueDateText: r.nextPaymentDueDate || r.dueDate,
                        lastPaymentAmountPaise: r.lastPaymentAmountPaise ?? null,
                        lastPaymentMethod: r.lastPaymentMethod ?? null,
                        lastPaymentDateText: r.lastPaymentDate !== '—' ? r.lastPaymentDate : null,
                      })
                    }
                    className="min-h-[44px] inline-flex items-center gap-1 px-2.5 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-xl hover:bg-emerald-100 cursor-pointer"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    WhatsApp
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate(`/worker/collect/${r.customerId}`)}
                    className="min-h-[44px] px-3.5 py-2 bg-blue-700 text-white text-xs font-semibold rounded-xl hover:bg-blue-800 cursor-pointer"
                  >
                    Collect
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      <WhatsAppComposerModal
        open={Boolean(waCustomer)}
        customer={waCustomer}
        onClose={() => setWaCustomer(null)}
      />
    </div>
  );
};
