import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CalendarRange,
  FileSpreadsheet,
  FileText,
  IndianRupee,
  Layers,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Tv,
  Upload,
  Wifi,
  X,
} from 'lucide-react';
import { apiFetch, downloadFile } from '../../lib/api.ts';
import { formatINR, formatMonthLabel, getISTParts } from '../../shared/date.ts';
import { type WhatsAppCustomerContext } from '../../shared/whatsapp.ts';
import { StatusText } from '../../components/ui/StatusText.tsx';
import { WhatsAppComposerModal } from '../../components/WhatsAppComposerModal.tsx';

type ServiceFilter = 'ALL' | 'CABLE' | 'INTERNET';

interface MonthlyLedgerRow {
  customerId: number;
  customerCode: string;
  customerName: string;
  mobile: string;
  area: string;
  cableEnabled?: boolean;
  internetEnabled?: boolean;
  setTopBoxNo?: string | null;
  internetPlanName?: string | null;
  internetUsername?: string | null;
  openingBalancePaise: number;
  cableChargePaise: number;
  internetChargePaise: number;
  adjustmentPaise: number;
  currentBillPaise: number;
  totalPayablePaise: number;
  totalPaidPaise: number;
  currentMonthDuePaise?: number;
  remainingDuePaise: number;
  pendingMonthsCount?: number;
  creditBalancePaise: number;
  status: string;
  isFinalized: boolean;
}

export const MonthlyAccountsPage: React.FC<{
  initialMonth?: string;
  onNavigate?: (path: string) => void;
  onOpenStatement: (customerId: number, month: string) => void;
}> = ({ initialMonth, onNavigate, onOpenStatement }) => {
  const currentYearMonth = getISTParts().yearMonth;
  const [month, setMonth] = useState(initialMonth || currentYearMonth);
  const [service, setService] = useState<ServiceFilter>('ALL');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  useEffect(() => {
    if (initialMonth && /^\d{4}-\d{2}$/.test(initialMonth)) {
      setMonth(initialMonth);
    }
  }, [initialMonth]);
  const [rows, setRows] = useState<MonthlyLedgerRow[]>([]);
  const [counts, setCounts] = useState({ all: 0, cable: 0, internet: 0 });
  const [totals, setTotals] = useState({
    openingPaise: 0,
    billedPaise: 0,
    cableTotalPaise: 0,
    internetTotalPaise: 0,
    payablePaise: 0,
    paidPaise: 0,
    remainingPaise: 0,
    creditPaise: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [generating, setGenerating] = useState(false);

  const [adjTarget, setAdjTarget] = useState<MonthlyLedgerRow | null>(null);
  const [adjType, setAdjType] = useState<'CHARGE' | 'DISCOUNT' | 'CREDIT' | 'CORRECTION'>('DISCOUNT');
  const [adjRupees, setAdjRupees] = useState(50);
  const [adjReason, setAdjReason] = useState('');
  const [adjSaving, setAdjSaving] = useState(false);

  const load = () => {
    setLoading(true);
    setError('');
    const q = new URLSearchParams({ month, search, status: statusFilter, service });
    apiFetch<{
      rows: MonthlyLedgerRow[];
      totals: typeof totals;
      counts?: { all: number; cable: number; internet: number };
    }>(`/api/ledger/monthly?${q.toString()}`)
      .then((res) => {
        setRows(res.rows);
        setTotals(res.totals);
        if (res.counts) setCounts(res.counts);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load monthly accounts');
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [month, search, statusFilter, service]);

  const handleGenerateBills = async () => {
    setGenerating(true);
    setError('');
    try {
      await apiFetch('/api/ledger/generate-bills', {
        method: 'POST',
        body: JSON.stringify({ accountingMonth: month }),
      });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate monthly bills');
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjTarget) return;
    setAdjSaving(true);
    setError('');
    try {
      await apiFetch('/api/ledger/adjustment', {
        method: 'POST',
        body: JSON.stringify({
          customerId: adjTarget.customerId,
          accountingMonth: month,
          adjustmentType: adjType,
          amountRupees: Number(adjRupees),
          reason: adjReason,
        }),
      });
      setAdjTarget(null);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save adjustment');
    } finally {
      setAdjSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Customer-Wise Monthly Accounts</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Total Payable = Opening Balance + Cable + Internet + Adjustments · Credits carry forward automatically
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
          />
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('/owner/previous-monthly-accounts')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 cursor-pointer"
            >
              <CalendarRange className="w-3.5 h-3.5" />
              Previous Monthly Accounts
            </button>
          )}
          <button
            type="button"
            onClick={handleGenerateBills}
            disabled={generating}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {generating ? 'Generating...' : 'Generate Monthly Bills'}
          </button>
        </div>
      </div>

      {/* Quick Month Switcher (Jun–Nov 2026 + Current Month) */}
      <div className="bg-white border border-slate-200 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide mr-1.5">
            Quick Month:
          </span>
          {[
            { id: '2026-06', label: 'Jun 26' },
            { id: '2026-07', label: 'Jul 26' },
            { id: '2026-08', label: 'Aug 26' },
            { id: '2026-09', label: 'Sep 26' },
            { id: '2026-10', label: 'Oct 26' },
            { id: '2026-11', label: 'Nov 26' },
            { id: currentYearMonth, label: `Current (${formatMonthLabel(currentYearMonth).split(' ')[0].slice(0, 3)})` },
          ].map((mOpt) => (
            <button
              key={mOpt.id}
              type="button"
              onClick={() => setMonth(mOpt.id)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                month === mOpt.id
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {mOpt.label}
            </button>
          ))}
        </div>
        {month < currentYearMonth && (
          <span className="text-[11px] text-slate-500">
            Viewing historical month · Showing actual recorded monthly billing amounts
          </span>
        )}
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-xs text-red-700 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button type="button" onClick={load} className="font-semibold underline cursor-pointer shrink-0">
            Retry
          </button>
        </div>
      )}

      {/* Service Section Tabs */}
      <div className="bg-white border border-slate-200 rounded-xl p-2 flex flex-wrap items-center gap-1.5">
        {[
          { id: 'ALL' as const, label: `All Services (${counts.all})`, Icon: Layers },
          { id: 'CABLE' as const, label: `Cable TV (${counts.cable})`, Icon: Tv },
          { id: 'INTERNET' as const, label: `Internet Broadband (${counts.internet})`, Icon: Wifi },
        ].map((tab) => {
          const Icon = tab.Icon;
          const active = service === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setService(tab.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                active
                  ? tab.id === 'INTERNET'
                    ? 'bg-blue-700 text-white'
                    : 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Totals strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
        {[
          { label: 'Opening', val: totals.openingPaise },
          { label: 'Cable Billed', val: totals.cableTotalPaise },
          { label: 'Internet Billed', val: totals.internetTotalPaise, cls: 'text-blue-700' },
          { label: 'Monthly Billed', val: totals.billedPaise },
          { label: 'Total Payable', val: totals.payablePaise },
          { label: 'Total Paid', val: totals.paidPaise, cls: 'text-emerald-700' },
          { label: 'Closing Due', val: totals.remainingPaise, cls: 'text-red-700' },
          { label: 'Customer Credits', val: totals.creditPaise, cls: 'text-blue-700' },
        ].map((t) => (
          <div key={t.label} className="bg-white border border-slate-200 rounded-xl p-3.5">
            <p className="text-[11px] font-medium text-slate-500">{t.label}</p>
            <p className={`mt-1 text-base font-bold font-mono tabular-nums ${t.cls || 'text-slate-900'}`}>
              {formatINR(t.val)}
            </p>
          </div>
        ))}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search customer name, ID, mobile, area..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
        >
          <option value="ALL">All Statuses</option>
          <option value="PAID">Paid</option>
          <option value="PARTIAL">Partial</option>
          <option value="UNPAID">Unpaid</option>
          <option value="OVERDUE">Overdue</option>
          <option value="CREDIT">Credit Balance</option>
        </select>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Customer</th>
                <th className="px-3 py-2.5 font-semibold text-right">Opening</th>
                <th className="px-3 py-2.5 font-semibold text-right">Cable</th>
                <th className="px-3 py-2.5 font-semibold text-right">Internet</th>
                <th className="px-3 py-2.5 font-semibold text-right">Adj.</th>
                <th className="px-3 py-2.5 font-semibold text-right">Payable</th>
                <th className="px-3 py-2.5 font-semibold text-right">Paid</th>
                <th className="px-3 py-2.5 font-semibold text-right">Remaining</th>
                <th className="px-3 py-2.5 font-semibold">Status</th>
                <th className="px-3 py-2.5 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={10} className="px-4 py-8 text-center text-slate-500">Loading ledger...</td></tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.customerId} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-slate-900">{r.customerName}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {r.customerCode} · {r.area}
                        {r.cableEnabled && r.internetEnabled
                          ? ' · Cable + Internet'
                          : r.internetEnabled
                          ? ' · Internet'
                          : r.cableEnabled
                          ? ' · Cable TV'
                          : ''}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatINR(r.openingBalancePaise)}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatINR(r.cableChargePaise)}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatINR(r.internetChargePaise)}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatINR(r.adjustmentPaise)}</td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums">{formatINR(r.totalPayablePaise)}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-emerald-700 tabular-nums">{formatINR(r.totalPaidPaise)}</td>
                    <td className={`px-3 py-2.5 text-right font-mono font-bold tabular-nums ${r.remainingDuePaise > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                      <div>{formatINR(r.remainingDuePaise)}</div>
                      {(r.pendingMonthsCount ?? 0) > 1 && (
                        <div className="text-[10px] font-normal text-slate-500">
                          {r.pendingMonthsCount} mo pending
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5"><StatusText status={r.status} /></td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap space-x-1.5">
                      <button
                        type="button"
                        onClick={() => onOpenStatement(r.customerId, month)}
                        className="px-2 py-1 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                        title="View Statement"
                      >
                        <FileText className="w-3.5 h-3.5 inline" />
                      </button>
                      {!r.isFinalized && (
                        <button
                          type="button"
                          onClick={() => { setAdjTarget(r); setAdjReason(''); }}
                          className="px-2 py-1 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                        >
                          Adjust
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {adjTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleSaveAdjustment} className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Record Account Adjustment</h3>
              <button type="button" onClick={() => setAdjTarget(null)} className="text-slate-400 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-slate-600">{adjTarget.customerName} ({adjTarget.customerCode}) · {month}</p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Type</label>
                <select value={adjType} onChange={(e) => setAdjType(e.target.value as typeof adjType)} className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg">
                  <option value="DISCOUNT">Discount (−)</option>
                  <option value="CREDIT">Credit (−)</option>
                  <option value="CHARGE">Extra Charge (+)</option>
                  <option value="CORRECTION">Correction (±)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Amount (₹)</label>
                <input type="number" required value={adjRupees} onChange={(e) => setAdjRupees(Number(e.target.value))} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Audit Reason *</label>
              <input type="text" required value={adjReason} onChange={(e) => setAdjReason(e.target.value)} placeholder="e.g. Service outage rebate for 3 days" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAdjTarget(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer">Cancel</button>
              <button type="submit" disabled={adjSaving} className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg cursor-pointer">
                {adjSaving ? 'Saving...' : 'Apply Adjustment'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export const OutstandingPaymentsPage: React.FC<{
  initialService?: ServiceFilter;
  onNavigate?: (path: string) => void;
  onOpenStatement: (customerId: number, month: string) => void;
  onPaymentRecorded: (paymentId: number) => void;
}> = ({ initialService = 'ALL', onNavigate, onOpenStatement, onPaymentRecorded }) => {
  const [month] = useState(getISTParts().yearMonth);
  const [service, setService] = useState<ServiceFilter>(initialService);
  const [filter, setFilter] = useState('ALL_OUTSTANDING');
  const [area, setArea] = useState('ALL');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('highest_due');
  const [areas, setAreas] = useState<string[]>([]);
  const [records, setRecords] = useState<Array<{
    customerId: number;
    customerCode: string;
    customerName: string;
    mobile: string;
    area: string;
    cableEnabled?: boolean;
    internetEnabled?: boolean;
    cableChargePaise?: number;
    internetChargePaise?: number;
    setTopBoxNo?: string | null;
    internetPlanName?: string | null;
    internetUsername?: string | null;
    serviceLabel?: string;
    monthlyAmountPaise: number;
    previousDuePaise: number;
    totalPayablePaise: number;
    totalPaidPaise: number;
    remainingDuePaise: number;
    pendingMonths?: number;
    pendingMonthsList?: Array<{
      accountingMonth: string;
      monthLabel: string;
      remainingDuePaise: number;
    }>;
    oldestUnpaidMonth?: string | null;
    creditBalancePaise: number;
    lastPaymentDate: string;
    lastPaymentAmountPaise?: number | null;
    lastPaymentMethod?: string | null;
    nextPaymentDueDate?: string | null;
    dueDate?: string;
    status: string;
  }>>([]);
  const [totalOutstandingPaise, setTotalOutstandingPaise] = useState(0);
  const [serviceBreakdown, setServiceBreakdown] = useState({
    allCount: 0,
    cableCount: 0,
    internetCount: 0,
    cableOutstandingPaise: 0,
    internetOutstandingPaise: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [waCustomer, setWaCustomer] = useState<WhatsAppCustomerContext | null>(null);

  const [payModal, setPayModal] = useState<(typeof records)[0] | null>(null);
  const [payAmount, setPayAmount] = useState(0);
  const [payMethod, setPayMethod] = useState<'CASH' | 'UPI'>('CASH');
  const [upiRef, setUpiRef] = useState('');
  const [payRemarks, setPayRemarks] = useState('');
  const [paying, setPaying] = useState(false);

  useEffect(() => {
    setService(initialService);
  }, [initialService]);

  useEffect(() => {
    apiFetch<{ areas: string[] }>('/api/customers/areas').then((r) => setAreas(r.areas)).catch(() => {});
  }, []);

  const load = () => {
    setLoading(true);
    setError('');
    const q = new URLSearchParams({ month, filter, area, search, sortBy, service });
    apiFetch<{
      records: typeof records;
      totalOutstandingPaise: number;
      serviceBreakdown?: typeof serviceBreakdown;
    }>(`/api/ledger/outstanding?${q.toString()}`)
      .then((res) => {
        setRecords(res.records);
        setTotalOutstandingPaise(res.totalOutstandingPaise);
        if (res.serviceBreakdown) setServiceBreakdown(res.serviceBreakdown);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load outstanding balances');
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [month, filter, area, search, sortBy, service]);

  const handleOwnerPay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payModal) return;
    setPaying(true);
    setError('');
    try {
      const res = await apiFetch<{ payment: { id: number } }>('/api/payments', {
        method: 'POST',
        body: JSON.stringify({
          customerId: payModal.customerId,
          amountRupees: Number(payAmount),
          method: payMethod,
          upiReference: payMethod === 'UPI' ? upiRef : null,
          remarks: payRemarks || 'Owner office payment',
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      setPayModal(null);
      load();
      onPaymentRecorded(res.payment.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record payment');
    } finally {
      setPaying(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Outstanding Payments Management</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Total filtered outstanding: <span className="font-mono font-bold text-red-700">{formatINR(totalOutstandingPaise)}</span>
          </p>
        </div>

        <div className="inline-flex flex-wrap gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg">
          {[
            { id: 'ALL_OUTSTANDING', label: 'All Outstanding' },
            { id: 'PARTIAL', label: 'Partial' },
            { id: 'UNPAID', label: 'Unpaid' },
            { id: 'OVERDUE', label: 'Overdue' },
            { id: 'PAID', label: 'Fully Paid' },
            { id: 'CREDIT', label: 'Credit' },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                filter === f.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-xs text-red-700 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button type="button" onClick={load} className="font-semibold underline cursor-pointer shrink-0">
            Retry
          </button>
        </div>
      )}

      {/* Service Switcher & Separate Cable vs Internet Totals */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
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
                className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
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
        <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
          <span>
            Cable Due: <strong className="text-red-700">{formatINR(serviceBreakdown.cableOutstandingPaise)}</strong>
          </span>
          <span>
            Internet Due: <strong className="text-blue-700">{formatINR(serviceBreakdown.internetOutstandingPaise)}</strong>
          </span>
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('/owner/whatsapp')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-sans text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 cursor-pointer"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              WhatsApp Queue →
            </button>
          )}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search customer..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <select value={area} onChange={(e) => setArea(e.target.value)} className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg">
          <option value="ALL">All Areas</option>
          {areas.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg">
          <option value="highest_due">Sort: Highest Due</option>
          <option value="code">Sort: Customer ID</option>
        </select>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="px-4 py-2.5 font-semibold">Customer</th>
              <th className="px-4 py-2.5 font-semibold text-right">Monthly</th>
              <th className="px-4 py-2.5 font-semibold text-right">Prev Due</th>
              <th className="px-4 py-2.5 font-semibold text-right">Payable</th>
              <th className="px-4 py-2.5 font-semibold text-right">Paid</th>
              <th className="px-4 py-2.5 font-semibold text-right">Remaining</th>
              <th className="px-4 py-2.5 font-semibold">Last Paid</th>
              <th className="px-4 py-2.5 font-semibold">Status</th>
              <th className="px-4 py-2.5 font-semibold text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr><td colSpan={9} className="px-4 py-8 text-center text-slate-500">Loading...</td></tr>
            ) : records.length === 0 ? (
              <tr><td colSpan={9} className="px-4 py-8 text-center text-slate-500">No matching accounts.</td></tr>
            ) : (
              records.map((r) => (
                <tr key={r.customerId} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-slate-900">{r.customerName}</div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {r.customerCode} · {r.mobile}
                      {r.cableEnabled && r.internetEnabled
                        ? ' · Cable + Internet'
                        : r.internetEnabled
                        ? ` · Internet${r.internetPlanName ? ` (${r.internetPlanName})` : ''}`
                        : r.cableEnabled
                        ? ` · Cable TV${r.setTopBoxNo ? ` (Box ${r.setTopBoxNo})` : ''}`
                        : ''}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatINR(r.monthlyAmountPaise)}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatINR(r.previousDuePaise)}</td>
                  <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">{formatINR(r.totalPayablePaise)}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-emerald-700 tabular-nums">{formatINR(r.totalPaidPaise)}</td>
                  <td className="px-4 py-2.5 text-right font-mono font-bold text-red-700 tabular-nums">
                    <div>{formatINR(r.remainingDuePaise)}</div>
                    {(r.pendingMonths ?? 0) > 1 && (
                      <div className="text-[10px] font-normal text-slate-500">
                        {r.pendingMonths} mo · since {r.oldestUnpaidMonth}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-slate-500">{r.lastPaymentDate}</td>
                  <td className="px-4 py-2.5"><StatusText status={r.status} /></td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1.5">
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
                          monthlyBillPaise: r.monthlyAmountPaise,
                          pendingMonthsCount: r.pendingMonths,
                          pendingMonthsLabels: r.pendingMonthsList?.map((pm) => pm.monthLabel) || null,
                          dueDateText: r.nextPaymentDueDate || r.dueDate || null,
                          lastPaymentAmountPaise: r.lastPaymentAmountPaise ?? null,
                          lastPaymentMethod: r.lastPaymentMethod ?? null,
                          lastPaymentDateText: r.lastPaymentDate !== '—' ? r.lastPaymentDate : null,
                          serviceLabel:
                            r.serviceLabel ||
                            (r.cableEnabled && r.internetEnabled
                              ? 'Cable TV & Internet'
                              : r.internetEnabled
                              ? 'Internet Broadband'
                              : 'Cable TV'),
                        })
                      }
                      className="inline-flex items-center gap-1 px-2 py-1 text-emerald-800 bg-emerald-50 border border-emerald-300 rounded hover:bg-emerald-100 cursor-pointer"
                      title="Open WhatsApp Reminder"
                    >
                      <MessageSquare className="w-3 h-3" />
                      WhatsApp
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenStatement(r.customerId, month)}
                      className="px-2 py-1 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                    >
                      Statement
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPayModal(r);
                        setPayAmount(Math.max(100, r.remainingDuePaise / 100));
                        setPayMethod('CASH');
                        setUpiRef('');
                        setPayRemarks('');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-blue-700 text-white font-semibold rounded hover:bg-blue-800 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      Pay
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {payModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleOwnerPay} className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Record Owner Payment</h3>
              <button type="button" onClick={() => setPayModal(null)} className="text-slate-400 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-3 bg-slate-50 rounded-lg text-xs">
              <p className="font-semibold text-slate-900">{payModal.customerName} ({payModal.customerCode})</p>
              <p className="text-slate-600 mt-0.5">Remaining Due: <strong className="font-mono text-red-700">{formatINR(payModal.remainingDuePaise)}</strong></p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Amount (₹)</label>
                <input type="number" required min={1} value={payAmount} onChange={(e) => setPayAmount(Number(e.target.value))} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Method</label>
                <select value={payMethod} onChange={(e) => setPayMethod(e.target.value as 'CASH' | 'UPI')} className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg">
                  <option value="CASH">Cash</option>
                  <option value="UPI">UPI</option>
                </select>
              </div>
            </div>
            {payMethod === 'UPI' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">UPI Reference</label>
                <input type="text" value={upiRef} onChange={(e) => setUpiRef(e.target.value)} placeholder="UTR / Transaction Ref" className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
              <input type="text" value={payRemarks} onChange={(e) => setPayRemarks(e.target.value)} placeholder="Paid at office" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPayModal(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer">Cancel</button>
              <button type="submit" disabled={paying} className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg cursor-pointer">
                <IndianRupee className="w-3.5 h-3.5" />
                {paying ? 'Recording...' : 'Confirm Payment'}
              </button>
            </div>
          </form>
        </div>
      )}

      <WhatsAppComposerModal
        open={Boolean(waCustomer)}
        customer={waCustomer}
        initialTemplate="MONTHLY_REMINDER"
        onClose={() => setWaCustomer(null)}
      />
    </div>
  );
};

interface PrevMonthCard {
  accountingMonth: string;
  monthLabel: string;
  shortLabel: string;
  cableAllowed: boolean;
  cableBilledPaise: number;
  cablePaidPaise: number;
  cableUnpaidPaise: number;
  cablePaidCount: number;
  cableUnpaidCount: number;
  internetBilledPaise: number;
  internetPaidPaise: number;
  internetUnpaidPaise: number;
  internetPaidCount: number;
  internetUnpaidCount: number;
  totalBilledPaise: number;
  totalPaidPaise: number;
  totalUnpaidPaise: number;
  paidCount: number;
  unpaidCount: number;
  partialCount: number;
  deactivatedCount: number;
  billCount: number;
  balajiPaidPaise: number;
  nitheeshPaidPaise: number;
}

interface PreviousMonthLedgerRow {
  invoiceId: number;
  invoiceNumber: string;
  customerId: number;
  customerCode: string;
  customerName: string;
  mobile: string;
  area: string;
  setTopBoxNo: string | null;
  internetPlanName: string | null;
  internetUsername: string | null;
  accountingMonth: string;
  monthLabel: string;
  serviceType: 'CABLE' | 'INTERNET' | 'COMBINED';
  cableChargePaise: number;
  internetChargePaise: number;
  currentBillPaise: number;
  paidAmountPaise: number;
  remainingDuePaise: number;
  status: string;
  isHistorical: boolean;
  isDeactivatedInHistory: boolean;
  collectorTag: string | null;
  collectorName: string | null;
  amountSource: string | null;
  historicalSource: string | null;
  batchCode: string | null;
}

interface PreviousMonthBatch {
  id: number;
  batchCode: string;
  sourceType: string;
  serviceType: string;
  status: string;
  totalCustomerRows: number;
  matchedCustomers: number;
  unmatchedCustomers: number;
  manualReviewCount: number;
  importedCount: number;
  totalImportedPaise: number;
  totalOutstandingPaise: number;
  createdAt: string;
  approvedAt: string | null;
}

export const PreviousMonthlyAccountsPage: React.FC<{
  initialMonth?: string;
  onOpenStatement: (customerId: number, month: string) => void;
  onNavigate: (path: string) => void;
}> = ({ initialMonth = 'ALL', onOpenStatement, onNavigate }) => {
  const [selectedMonth, setSelectedMonth] = useState(initialMonth || 'ALL');
  const [service, setService] = useState<ServiceFilter>('ALL');
  const [collector, setCollector] = useState<'ALL' | 'B' | 'N' | 'UNASSIGNED'>('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState('');

  const [monthsSummary, setMonthsSummary] = useState<PrevMonthCard[]>([]);
  const [rows, setRows] = useState<PreviousMonthLedgerRow[]>([]);
  const [batches, setBatches] = useState<PreviousMonthBatch[]>([]);
  const [totals, setTotals] = useState({
    rowCount: 0,
    billedPaise: 0,
    paidPaise: 0,
    remainingPaise: 0,
    cablePaidPaise: 0,
    cableDuePaise: 0,
    internetPaidPaise: 0,
    internetDuePaise: 0,
    balajiPaidPaise: 0,
    nitheeshPaidPaise: 0,
    paidCount: 0,
    unpaidCount: 0,
    deactivatedCount: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (initialMonth && (initialMonth === 'ALL' || /^\d{4}-\d{2}$/.test(initialMonth))) {
      setSelectedMonth(initialMonth);
    }
  }, [initialMonth]);

  const load = () => {
    setLoading(true);
    setError('');
    const q = new URLSearchParams({
      month: selectedMonth,
      service,
      status: statusFilter,
      collector,
      search,
    });
    apiFetch<{
      monthsSummary: PrevMonthCard[];
      rows: PreviousMonthLedgerRow[];
      totals: typeof totals;
      batches: PreviousMonthBatch[];
    }>(`/api/ledger/previous-months?${q.toString()}`)
      .then((res) => {
        setMonthsSummary(res.monthsSummary);
        setRows(res.rows);
        setTotals(res.totals);
        setBatches(res.batches || []);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load previous monthly accounts');
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [selectedMonth, service, statusFilter, collector, search]);

  const handleExportExcel = async () => {
    setExporting(true);
    setError('');
    try {
      await downloadFile(
        '/api/historical-import/reports/export',
        'CableNet_Previous_Monthly_Accounts_Jun_Nov_2026.xlsx'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Excel export failed');
    } finally {
      setExporting(false);
    }
  };

  const totalImportedAcrossAllMonths = monthsSummary.reduce((s, m) => s + m.billCount, 0);
  const previewBatches = batches.filter((b) => b.status === 'PREVIEWED');

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Previous Monthly Accounts (June–November 2026)</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Cable TV (Aug–Nov 2026) &amp; Internet (Jun–Nov 2026) · Collector attribution: Balaji (B) &amp; Nitheesh (N)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('/owner/historical-import')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Import / Sync Google Sheets
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={exporting}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer disabled:opacity-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
            {exporting ? 'Exporting...' : 'Export Excel (.xlsx)'}
          </button>
          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-xs text-red-700 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button type="button" onClick={load} className="font-semibold underline cursor-pointer shrink-0">
            Retry
          </button>
        </div>
      )}

      {/* Pending Batch Approval Banner or Empty Import Prompt */}
      {previewBatches.length > 0 && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl px-4 py-3 text-xs text-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <p className="font-semibold text-blue-950">
              {previewBatches.length} Historical Import Batch(es) Previewed &amp; Awaiting Owner Approval
            </p>
            <p className="text-[11px] text-slate-600">
              Review matched customers, resolve any review rows, and click Approve &amp; Import Historical Data to post bills into Previous Monthly Accounts.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('/owner/historical-import')}
            className="px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer shrink-0"
          >
            Review &amp; Approve Import →
          </button>
        </div>
      )}

      {!loading && totalImportedAcrossAllMonths === 0 && (
        <div className="bg-amber-50/80 border border-amber-200 rounded-xl px-4 py-4 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-bold text-slate-900">
                No previous month bills (June–November 2026) have been approved into the database yet
              </p>
              <p className="text-slate-700">
                Your Cable TV Google Sheet is ready to fetch read-only in Historical Import. Open Historical Import, click{' '}
                <strong>Refresh &amp; Preview Cable Sheet</strong> (and Internet Sheet or Excel/CSV upload), review the preview rows, and click{' '}
                <strong>Approve &amp; Import Historical Data</strong> so June–November 2026 accounts appear here and on the Dashboard.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('/owner/historical-import')}
            className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer shrink-0"
          >
            Fetch &amp; Preview Google Sheets →
          </button>
        </div>
      )}

      {/* Interactive 6-Month Overview Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3">
        <button
          type="button"
          onClick={() => setSelectedMonth('ALL')}
          className={`text-left rounded-xl border p-3.5 transition-colors cursor-pointer ${
            selectedMonth === 'ALL'
              ? 'bg-slate-900 text-white border-slate-900'
              : 'bg-white border-slate-200 hover:border-slate-300'
          }`}
        >
          <p className={`text-[11px] font-semibold uppercase ${selectedMonth === 'ALL' ? 'text-slate-300' : 'text-slate-500'}`}>
            All 6 Months
          </p>
          <p className="mt-1 text-sm font-bold font-mono tabular-nums">
            {formatINR(monthsSummary.reduce((s, m) => s + m.totalPaidPaise, 0))}
          </p>
          <p className={`mt-1 text-[11px] font-mono ${selectedMonth === 'ALL' ? 'text-red-300' : 'text-red-700'}`}>
            Due {formatINR(monthsSummary.reduce((s, m) => s + m.totalUnpaidPaise, 0))}
          </p>
          <p className={`mt-0.5 text-[10px] ${selectedMonth === 'ALL' ? 'text-slate-400' : 'text-slate-400'}`}>
            {totalImportedAcrossAllMonths} bills
          </p>
        </button>

        {monthsSummary.map((m) => {
          const active = selectedMonth === m.accountingMonth;
          return (
            <button
              key={m.accountingMonth}
              type="button"
              onClick={() => setSelectedMonth(m.accountingMonth)}
              className={`text-left rounded-xl border p-3.5 transition-colors cursor-pointer ${
                active
                  ? 'bg-blue-700 text-white border-blue-700'
                  : 'bg-white border-slate-200 hover:border-blue-300'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <p className={`text-xs font-bold ${active ? 'text-white' : 'text-slate-900'}`}>{m.shortLabel}</p>
                {!m.cableAllowed && (
                  <span className={`text-[10px] font-medium ${active ? 'text-blue-100' : 'text-slate-400'}`}>
                    Net only
                  </span>
                )}
              </div>
              <p className={`mt-1 text-sm font-bold font-mono tabular-nums ${active ? 'text-white' : 'text-emerald-700'}`}>
                {formatINR(m.totalPaidPaise)}
              </p>
              <p className={`mt-0.5 text-[11px] font-mono tabular-nums ${active ? 'text-blue-100' : 'text-red-700'}`}>
                Due {formatINR(m.totalUnpaidPaise)}
              </p>
              <p className={`mt-1 text-[10px] ${active ? 'text-blue-200' : 'text-slate-400'}`}>
                {m.billCount} bills · {m.deactivatedCount} DA
              </p>
            </button>
          );
        })}
      </div>

      {/* Totals Strip for Current Filter */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
        {[
          { label: 'Filtered Bills', val: String(totals.rowCount), raw: true },
          { label: 'Total Billed', val: formatINR(totals.billedPaise), raw: true },
          { label: 'Collected', val: formatINR(totals.paidPaise), cls: 'text-emerald-700', raw: true },
          { label: 'Due Carried Fwd', val: formatINR(totals.remainingPaise), cls: 'text-red-700', raw: true },
          { label: 'Cable Paid / Due', val: `${formatINR(totals.cablePaidPaise)} / ${formatINR(totals.cableDuePaise)}`, raw: true },
          { label: 'Internet Paid / Due', val: `${formatINR(totals.internetPaidPaise)} / ${formatINR(totals.internetDuePaise)}`, cls: 'text-blue-700', raw: true },
          { label: 'Balaji (B) Collected', val: formatINR(totals.balajiPaidPaise), cls: 'text-slate-900', raw: true },
          { label: 'Nitheesh (N) Collected', val: formatINR(totals.nitheeshPaidPaise), cls: 'text-slate-900', raw: true },
        ].map((item) => (
          <div key={item.label} className="bg-white border border-slate-200 rounded-xl p-3">
            <p className="text-[11px] font-medium text-slate-500">{item.label}</p>
            <p className={`mt-1 text-xs sm:text-sm font-bold font-mono tabular-nums ${item.cls || 'text-slate-900'}`}>
              {item.val}
            </p>
          </div>
        ))}
      </div>

      {/* Filters Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
          {[
            { id: 'ALL' as const, label: 'All Services', Icon: Layers },
            { id: 'CABLE' as const, label: 'Cable TV', Icon: Tv },
            { id: 'INTERNET' as const, label: 'Internet', Icon: Wifi },
          ].map((tab) => {
            const Icon = tab.Icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setService(tab.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                  service === tab.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        <select
          value={collector}
          onChange={(e) => setCollector(e.target.value as typeof collector)}
          className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg font-medium"
        >
          <option value="ALL">All Collectors</option>
          <option value="B">Balaji (B)</option>
          <option value="N">Nitheesh (N)</option>
          <option value="UNASSIGNED">Unassigned Collector</option>
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg font-medium"
        >
          <option value="ALL">All Statuses</option>
          <option value="PAID">Paid</option>
          <option value="PARTIAL">Partial</option>
          <option value="UNPAID">Unpaid</option>
          <option value="DEACTIVATED">Deactivated (DA)</option>
        </select>

        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search customer, code, phone, STB box, username..."
            className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg"
          />
        </div>
      </div>

      {/* Customer-Month Historical Accounts Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Month</th>
                <th className="px-3 py-2.5 font-semibold">Customer</th>
                <th className="px-3 py-2.5 font-semibold">Service</th>
                <th className="px-3 py-2.5 font-semibold text-right">Monthly Bill</th>
                <th className="px-3 py-2.5 font-semibold text-right">Paid</th>
                <th className="px-3 py-2.5 font-semibold text-right">Remaining Due</th>
                <th className="px-3 py-2.5 font-semibold">Collector</th>
                <th className="px-3 py-2.5 font-semibold">Status</th>
                <th className="px-3 py-2.5 font-semibold">Source</th>
                <th className="px-3 py-2.5 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-slate-500">
                    Loading previous monthly accounts...
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-slate-500">
                    No previous monthly account entries match your current selection.
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.invoiceId} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="font-semibold text-slate-900">{r.monthLabel}</div>
                      <div className="font-mono text-[10px] text-slate-400">{r.invoiceNumber}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      <button
                        type="button"
                        onClick={() => onNavigate(`/owner/customers/${r.customerId}`)}
                        className="font-medium text-blue-700 hover:underline text-left cursor-pointer"
                      >
                        {r.customerName}
                      </button>
                      <div className="font-mono text-[11px] text-slate-500">
                        {r.customerCode} · {r.mobile} · {r.area}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 font-semibold text-slate-700 whitespace-nowrap">
                      {r.serviceType === 'CABLE'
                        ? `Cable TV${r.setTopBoxNo ? ` (${r.setTopBoxNo})` : ''}`
                        : r.serviceType === 'INTERNET'
                        ? `Internet${r.internetPlanName ? ` (${r.internetPlanName})` : ''}`
                        : 'Combined'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatINR(r.currentBillPaise)}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-emerald-700 tabular-nums">
                      {formatINR(r.paidAmountPaise)}
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right font-mono font-bold tabular-nums ${
                        r.remainingDuePaise > 0 ? 'text-red-700' : 'text-emerald-700'
                      }`}
                    >
                      {formatINR(r.remainingDuePaise)}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                      {r.collectorName
                        ? `${r.collectorName} (${r.collectorTag})`
                        : r.collectorTag || '—'}
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusText status={r.status} />
                    </td>
                    <td className="px-3 py-2.5 text-[11px] text-slate-500">
                      <div>{r.historicalSource || (r.isHistorical ? 'Historical Import' : 'System Ledger')}</div>
                      {r.batchCode && <div className="font-mono text-[10px] text-slate-400">{r.batchCode}</div>}
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onOpenStatement(r.customerId, r.accountingMonth)}
                        className="px-2 py-1 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                        title="View Customer Statement"
                      >
                        <FileText className="w-3.5 h-3.5 inline" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
