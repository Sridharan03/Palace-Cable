import React, { useEffect, useState } from 'react';
import { MessageSquare, RefreshCw, Search } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatINR, getISTParts } from '../../shared/date.ts';
import { type WhatsAppCustomerContext } from '../../shared/whatsapp.ts';
import { WhatsAppComposerModal } from '../../components/WhatsAppComposerModal.tsx';

type ServiceFilter = 'ALL' | 'CABLE' | 'INTERNET';
type StatusFilter = 'ALL_OUTSTANDING' | 'UNPAID' | 'PARTIAL' | 'PAID' | 'ALL';

interface PendingRow {
  customerId: number;
  customerCode: string;
  customerName: string;
  mobile: string;
  area: string;
  setTopBoxNo?: string | null;
  serviceType?: string;
  serviceLabel?: string;
  billingPeriod?: string;
  cableEnabled: boolean;
  internetEnabled: boolean;
  monthlyAmountPaise: number;
  previousDuePaise: number;
  totalPayablePaise: number;
  totalPaidPaise: number;
  remainingDuePaise: number;
  pendingMonths: number;
  pendingMonthsList?: Array<{ accountingMonth: string; monthLabel: string; remainingDuePaise: number }>;
  dueDate: string;
  status: string;
}

interface OutstandingResponse {
  accountingMonth: string;
  monthLabel: string;
  records: PendingRow[];
  summaryCounts?: { allCount: number; pendingCount: number; paidCount: number };
  serviceBreakdown?: {
    allCount: number;
    cableCount: number;
    internetCount: number;
    cableOutstandingPaise: number;
    internetOutstandingPaise: number;
  };
  totalOutstandingPaise: number;
}

function getReadableStatus(row: PendingRow): { label: string; className: string } {
  if (row.remainingDuePaise <= 0) {
    return { label: 'Paid', className: 'text-emerald-700 font-semibold' };
  }
  if (row.status === 'PARTIAL' || row.totalPaidPaise > 0) {
    return { label: 'Partially Paid', className: 'text-amber-700 font-semibold' };
  }
  return { label: 'Unpaid', className: 'text-red-700 font-semibold' };
}

export const PendingPage: React.FC<{
  role: 'OWNER' | 'WORKER';
  onNavigate: (path: string) => void;
}> = ({ role, onNavigate }) => {
  const [month] = useState(() => getISTParts().yearMonth);
  const [service, setService] = useState<ServiceFilter>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL_OUTSTANDING');
  const [search, setSearch] = useState('');
  const [records, setRecords] = useState<PendingRow[]>([]);
  const [monthLabel, setMonthLabel] = useState('');
  const [totalOutstandingPaise, setTotalOutstandingPaise] = useState(0);
  const [counts, setCounts] = useState({ allCount: 0, pendingCount: 0, paidCount: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [waCustomer, setWaCustomer] = useState<WhatsAppCustomerContext | null>(null);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const q = new URLSearchParams({
        month,
        service,
        filter: statusFilter,
        search,
        sortBy: 'highest_due',
      });
      const res = await apiFetch<OutstandingResponse>(`/api/ledger/outstanding?${q.toString()}`);
      setRecords(res.records || []);
      setMonthLabel(res.monthLabel || month);
      setTotalOutstandingPaise(res.totalOutstandingPaise || 0);
      if (res.summaryCounts) setCounts(res.summaryCounts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load pending balances');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [month, service, statusFilter, search]);

  const collectBase = role === 'OWNER' ? '/owner/collect' : '/worker/collect';
  const customerBase = role === 'OWNER' ? '/owner/customers' : '/worker/customers';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Pending Balances</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {monthLabel || month} · Calculated directly from actual billing and payment records
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Total Pending Amount (Shown)</p>
          <p className="mt-1 text-2xl font-bold font-mono text-red-700 tabular-nums">
            {formatINR(totalOutstandingPaise)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Unpaid / Partially Paid Customers</p>
          <p className="mt-1 text-2xl font-bold font-mono text-slate-900 tabular-nums">
            {counts.pendingCount}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Fully Paid Customers</p>
          <p className="mt-1 text-2xl font-bold font-mono text-emerald-700 tabular-nums">
            {counts.paidCount}
          </p>
        </div>
      </div>

      {/* Filters Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Service Filter */}
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {[
              { id: 'ALL' as const, label: 'All Services' },
              { id: 'CABLE' as const, label: 'Cable' },
              { id: 'INTERNET' as const, label: 'Internet' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setService(opt.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                  service === opt.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Payment Status Filter */}
          <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {[
              { id: 'ALL_OUTSTANDING' as const, label: 'All Pending' },
              { id: 'UNPAID' as const, label: 'Unpaid' },
              { id: 'PARTIAL' as const, label: 'Partially Paid' },
              { id: 'PAID' as const, label: 'Paid' },
              { id: 'ALL' as const, label: 'All Customers' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStatusFilter(opt.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                  statusFilter === opt.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by customer name, mobile number, box number, or code..."
            className="w-full min-h-[40px] pl-10 pr-4 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
          />
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-xs text-red-700">
          {error}
        </div>
      )}

      {/* Clean Data Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-semibold">Customer</th>
                <th className="px-4 py-3 font-semibold">Mobile</th>
                <th className="px-4 py-3 font-semibold">Service</th>
                <th className="px-4 py-3 font-semibold text-right">Monthly Charge</th>
                <th className="px-4 py-3 font-semibold text-right">Paid</th>
                <th className="px-4 py-3 font-semibold text-right">Remaining Pending</th>
                <th className="px-4 py-3 font-semibold">Billing Period / Due</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                Array.from({ length: 6 }).map((_, idx) => (
                  <tr key={idx} className="animate-pulse">
                    <td colSpan={9} className="px-4 py-3.5">
                      <div className="h-4 bg-slate-100 rounded w-full" />
                    </td>
                  </tr>
                ))
              ) : records.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                    No customers match the selected filters.
                  </td>
                </tr>
              ) : (
                records.map((r) => {
                  const st = getReadableStatus(r);
                  const svcLabel =
                    r.serviceLabel ||
                    (r.cableEnabled && r.internetEnabled
                      ? 'Cable + Internet'
                      : r.internetEnabled
                      ? 'Internet'
                      : 'Cable');
                  return (
                    <tr key={r.customerId} className="hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => onNavigate(`${customerBase}/${r.customerId}`)}
                          className="text-left group cursor-pointer"
                        >
                          <div className="font-semibold text-slate-900 group-hover:text-blue-700">
                            {r.customerName}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {r.customerCode}
                            {r.setTopBoxNo ? ` · Box ${r.setTopBoxNo}` : ''}
                          </div>
                        </button>
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap">
                        {r.mobile}
                      </td>
                      <td className="px-4 py-3 text-slate-700 whitespace-nowrap">{svcLabel}</td>
                      <td className="px-4 py-3 text-right font-mono text-slate-900 tabular-nums whitespace-nowrap">
                        {formatINR(r.monthlyAmountPaise)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-emerald-700 tabular-nums whitespace-nowrap">
                        {formatINR(r.totalPaidPaise)}
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                          r.remainingDuePaise > 0 ? 'text-red-700' : 'text-emerald-700'
                        }`}
                      >
                        {formatINR(r.remainingDuePaise)}
                      </td>
                      <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                        <div>{r.billingPeriod || monthLabel}</div>
                        <div className="text-[11px] font-mono text-slate-400">
                          {r.remainingDuePaise > 0
                            ? `${Math.max(1, r.pendingMonths)} mo pending · Due ${r.dueDate}`
                            : `Due ${r.dueDate}`}
                        </div>
                      </td>
                      <td className={`px-4 py-3 whitespace-nowrap ${st.className}`}>{st.label}</td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {r.remainingDuePaise > 0 && (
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
                                  dueDateText: r.dueDate,
                                  serviceLabel: svcLabel,
                                })
                              }
                              title="Send WhatsApp Reminder"
                              className="p-1.5 text-emerald-700 border border-slate-200 rounded-lg hover:bg-emerald-50 cursor-pointer"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onNavigate(`${collectBase}/${r.customerId}`)}
                            className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
                          >
                            Collect
                          </button>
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

      <WhatsAppComposerModal
        open={Boolean(waCustomer)}
        customer={waCustomer}
        onClose={() => setWaCustomer(null)}
      />
    </div>
  );
};
