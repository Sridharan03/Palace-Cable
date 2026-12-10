import React, { useEffect, useState } from 'react';
import { FileText, IndianRupee, Layers, Plus, RefreshCw, Search, Tv, Wifi, X } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatINR, getISTParts } from '../../shared/date.ts';
import { StatusText } from '../../components/ui/StatusText.tsx';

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
  onOpenStatement: (customerId: number, month: string) => void;
}> = ({ onOpenStatement }) => {
  const [month, setMonth] = useState(getISTParts().yearMonth);
  const [service, setService] = useState<ServiceFilter>('ALL');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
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
        <div className="flex items-center gap-2">
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
          />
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
  onOpenStatement: (customerId: number, month: string) => void;
  onPaymentRecorded: (paymentId: number) => void;
}> = ({ onOpenStatement, onPaymentRecorded }) => {
  const [month] = useState(getISTParts().yearMonth);
  const [service, setService] = useState<ServiceFilter>('ALL');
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
    monthlyAmountPaise: number;
    previousDuePaise: number;
    totalPayablePaise: number;
    totalPaidPaise: number;
    remainingDuePaise: number;
    pendingMonths?: number;
    oldestUnpaidMonth?: string | null;
    creditBalancePaise: number;
    lastPaymentDate: string;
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

  const [payModal, setPayModal] = useState<(typeof records)[0] | null>(null);
  const [payAmount, setPayAmount] = useState(0);
  const [payMethod, setPayMethod] = useState<'CASH' | 'UPI'>('CASH');
  const [upiRef, setUpiRef] = useState('');
  const [payRemarks, setPayRemarks] = useState('');
  const [paying, setPaying] = useState(false);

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
        <div className="flex flex-wrap items-center gap-4 text-xs font-mono">
          <span>
            Cable Due: <strong className="text-red-700">{formatINR(serviceBreakdown.cableOutstandingPaise)}</strong>
          </span>
          <span>
            Internet Due: <strong className="text-blue-700">{formatINR(serviceBreakdown.internetOutstandingPaise)}</strong>
          </span>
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
    </div>
  );
};
