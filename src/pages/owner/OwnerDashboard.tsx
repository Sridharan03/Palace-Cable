import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Calendar, IndianRupee, RefreshCw } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatDateTimeIST, formatINR } from '../../shared/date.ts';
import { StatusText } from '../../components/ui/StatusText.tsx';

interface OwnerDashboardData {
  accountingMonth: string;
  accountingMonthLabel: string;
  todayFormatted: string;
  kpis: {
    totalCustomers: number;
    activeCustomers: number;
    inactiveCustomers: number;
    totalCableConnections: number;
    totalInternetConnections: number;
    monthlyBillingValuePaise: number;
    todaysCollectionsPaise: number;
    thisMonthCollectionsPaise: number;
    totalOutstandingPaise: number;
    cashCollectedPaise: number;
    upiCollectedPaise: number;
    pendingApprovalsCount: number;
  };
  charts: {
    dailyCollections: Array<{ date: string; label: string; cash: number; upi: number; total: number }>;
    monthlyTrend: Array<{ month: string; billed: number; collected: number; outstanding: number }>;
    cashVsUpi: Array<{ name: string; value: number }>;
    cableVsInternet: Array<{ name: string; value: number }>;
    paymentStatusChart: Array<{ status: string; count: number }>;
  };
  recentTransactions: Array<{
    id: number;
    receiptNumber: string;
    amountPaise: number;
    method: string;
    paymentDate: string;
    status: string;
    customer: { id: number; customerCode: string; name: string };
    collectedBy: { fullName: string };
  }>;
  workerActivity: Array<{
    id: number;
    fullName: string;
    todayCount: number;
    todayTotalPaise: number;
    todayCashPaise: number;
    todayUpiPaise: number;
    monthTotalPaise: number;
  }>;
  pendingCustomers: Array<{
    customerId: number;
    customerCode: string;
    name: string;
    mobile: string;
    area: string;
    totalPayablePaise: number;
    paidAmountPaise: number;
    remainingDuePaise: number;
    status: string;
  }>;
  recentRegistrations: Array<{
    id: number;
    customerCode: string;
    name: string;
    area: string;
    registrationDate: string;
    monthlyTotalPaise: number;
  }>;
  upcomingRenewals: Array<{
    id: number;
    customerCode: string;
    name: string;
    planName: string;
    renewalDate: string;
    monthlyTotalPaise: number;
  }>;
}

const CHART_COLORS = ['#1D4ED8', '#059669', '#D97706', '#DC2626', '#475569'];

export const OwnerDashboard: React.FC<{
  onNavigate: (route: string) => void;
}> = ({ onNavigate }) => {
  const [range, setRange] = useState('month');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [data, setData] = useState<OwnerDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadData = async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ range });
      if (range === 'custom' && customFrom && customTo) {
        params.set('from', customFrom);
        params.set('to', customTo);
      }
      const res = await apiFetch<OwnerDashboardData>(`/api/dashboard/owner?${params.toString()}`);
      if (!res || typeof res !== 'object' || !res.kpis || !res.charts) {
        throw new Error('Dashboard data format was invalid. Please try again.');
      }
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (range !== 'custom' || (customFrom && customTo)) {
      loadData();
    }
  }, [range, customFrom, customTo]);

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          {[...Array(12)].map((_, i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl p-4 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (!data || !data.kpis || !data.charts) {
    return (
      <div className="bg-white border border-red-200 rounded-xl p-6 text-sm text-red-700 flex items-center justify-between gap-4">
        <span>{error || 'Unable to load owner dashboard data.'}</span>
        <button
          type="button"
          onClick={loadData}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Retry
        </button>
      </div>
    );
  }

  const { kpis, charts } = data;
  const dailyCollections = charts.dailyCollections ?? [];
  const monthlyTrend = charts.monthlyTrend ?? [];
  const cashVsUpi = charts.cashVsUpi ?? [];
  const cableVsInternet = charts.cableVsInternet ?? [];
  const paymentStatusChart = charts.paymentStatusChart ?? [];
  const recentTransactions = data.recentTransactions ?? [];
  const workerActivity = data.workerActivity ?? [];
  const pendingCustomers = data.pendingCustomers ?? [];
  const upcomingRenewals = data.upcomingRenewals ?? [];
  const recentRegistrations = data.recentRegistrations ?? [];

  const kpiCards = [
    { label: 'Total Customers', value: String(kpis.totalCustomers ?? 0), sub: 'Master database' },
    { label: 'Active Customers', value: String(kpis.activeCustomers ?? 0), sub: 'Billed monthly', tone: 'text-emerald-700' },
    { label: 'Inactive / Suspended', value: String(kpis.inactiveCustomers ?? 0), sub: 'Non-active accounts' },
    { label: 'Cable Connections', value: String(kpis.totalCableConnections ?? 0), sub: 'Active Cable TV' },
    { label: 'Internet Connections', value: String(kpis.totalInternetConnections ?? 0), sub: 'Active Broadband' },
    { label: 'Monthly Billing Value', value: formatINR(kpis.monthlyBillingValuePaise ?? 0), sub: data.accountingMonthLabel },
    { label: "Today's Collections", value: formatINR(kpis.todaysCollectionsPaise ?? 0), sub: data.todayFormatted, tone: 'text-blue-700' },
    { label: "This Month's Collections", value: formatINR(kpis.thisMonthCollectionsPaise ?? 0), sub: data.accountingMonthLabel, tone: 'text-emerald-700' },
    { label: 'Total Outstanding', value: formatINR(kpis.totalOutstandingPaise ?? 0), sub: 'Pending recovery', tone: 'text-red-700' },
    { label: 'Cash Collected', value: formatINR(kpis.cashCollectedPaise ?? 0), sub: 'Selected period' },
    { label: 'UPI Collected', value: formatINR(kpis.upiCollectedPaise ?? 0), sub: 'Selected period' },
    { label: 'Pending Month Approvals', value: String(kpis.pendingApprovalsCount ?? 0), sub: 'Awaiting sign-off', tone: (kpis.pendingApprovalsCount ?? 0) > 0 ? 'text-amber-700' : 'text-slate-900' },
  ];

  const collectionRate =
    (kpis.monthlyBillingValuePaise ?? 0) > 0
      ? Math.min(100, Math.round(((kpis.thisMonthCollectionsPaise ?? 0) / ((kpis.monthlyBillingValuePaise ?? 0) + (kpis.totalOutstandingPaise ?? 0))) * 100))
      : 0;

  return (
    <div className="space-y-6">
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-xs text-red-700 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={loadData}
            className="font-semibold underline cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}
      {/* Header & Date Range Filter */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Financial Overview</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {data.accountingMonthLabel} · Today {data.todayFormatted} (IST) · Collection Efficiency {collectionRate}%
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
            {[
              { id: 'today', label: 'Today' },
              { id: 'yesterday', label: 'Yesterday' },
              { id: 'week', label: 'This Week' },
              { id: 'month', label: 'This Month' },
              { id: 'prev_month', label: 'Prev Month' },
              { id: 'custom', label: 'Custom' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRange(opt.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  range === opt.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {range === 'custom' && (
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              />
              <span className="text-xs text-slate-400">to</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              />
            </div>
          )}

          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* 12 Financial Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
        {kpiCards.map((c) => (
          <div key={c.label} className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs font-medium text-slate-500">{c.label}</p>
            <p className={`mt-1.5 text-xl font-bold font-mono tabular-nums ${c.tone || 'text-slate-900'}`}>
              {c.value}
            </p>
            <p className="mt-1 text-xs text-slate-400">{c.sub}</p>
          </div>
        ))}
      </div>

      {/* Primary Charts Row: Daily Collection + Monthly Collection */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Daily Collections (14 Days)</h3>
              <p className="text-xs text-slate-500">Cash vs UPI collected in ₹</p>
            </div>
            <Calendar className="w-4 h-4 text-slate-400" />
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dailyCollections}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748B' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                <Tooltip formatter={(val: unknown) => `₹${Number(val).toLocaleString('en-IN')}`} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="cash" name="Cash" stackId="a" fill="#059669" radius={[0, 0, 0, 0]} />
                <Bar dataKey="upi" name="UPI" stackId="a" fill="#1D4ED8" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Monthly Billing, Collections &amp; Outstanding</h3>
              <p className="text-xs text-slate-500">Month-over-month financial trajectory (₹)</p>
            </div>
            <IndianRupee className="w-4 h-4 text-slate-400" />
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={monthlyTrend}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748B' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                <Tooltip formatter={(val: unknown) => `₹${Number(val).toLocaleString('en-IN')}`} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line type="monotone" dataKey="billed" name="Billed" stroke="#1D4ED8" strokeWidth={2} dot={{ r: 4 }} />
                <Line type="monotone" dataKey="collected" name="Collected" stroke="#059669" strokeWidth={2} dot={{ r: 4 }} />
                <Line type="monotone" dataKey="outstanding" name="Outstanding" stroke="#DC2626" strokeWidth={2} dot={{ r: 4 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Secondary Breakdown Charts Row (Cash vs UPI, Cable vs Internet, Payment Status) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h3 className="text-sm font-semibold text-slate-900">Cash vs UPI Share</h3>
          <p className="text-xs text-slate-500 mb-3">Selected period split (₹)</p>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={cashVsUpi} dataKey="value" nameKey="name" innerRadius={46} outerRadius={72} paddingAngle={3}>
                  {cashVsUpi.map((_, i) => (
                    <Cell key={i} fill={i === 0 ? '#059669' : '#1D4ED8'} />
                  ))}
                </Pie>
                <Tooltip formatter={(val: unknown) => `₹${Number(val).toLocaleString('en-IN')}`} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h3 className="text-sm font-semibold text-slate-900">Cable vs Internet Revenue</h3>
          <p className="text-xs text-slate-500 mb-3">{data.accountingMonthLabel} billed mix (₹)</p>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={cableVsInternet} dataKey="value" nameKey="name" innerRadius={46} outerRadius={72} paddingAngle={3}>
                  {cableVsInternet.map((_, i) => (
                    <Cell key={i} fill={i === 0 ? '#0F172A' : '#3B82F6'} />
                  ))}
                </Pie>
                <Tooltip formatter={(val: unknown) => `₹${Number(val).toLocaleString('en-IN')}`} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h3 className="text-sm font-semibold text-slate-900">Customer Payment Status</h3>
          <p className="text-xs text-slate-500 mb-3">Invoice status counts</p>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={paymentStatusChart} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis type="number" tick={{ fontSize: 11, fill: '#64748B' }} />
                <YAxis dataKey="status" type="category" width={72} tick={{ fontSize: 11, fill: '#475569' }} />
                <Tooltip />
                <Bar dataKey="count" name="Customers" radius={[0, 4, 4, 0]}>
                  {paymentStatusChart.map((_, i) => (
                    <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Operational Sections: Recent Transactions + Worker Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Recent Collections</h3>
            <button
              type="button"
              onClick={() => onNavigate('/owner/payments')}
              className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
            >
              View Payment Register →
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Receipt</th>
                  <th className="px-4 py-2.5 font-semibold">Customer</th>
                  <th className="px-4 py-2.5 font-semibold">Method</th>
                  <th className="px-4 py-2.5 font-semibold">Worker</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recentTransactions.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-xs text-slate-500">
                      No transactions in selected date range.
                    </td>
                  </tr>
                ) : (
                  recentTransactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5">
                        <button
                          type="button"
                          onClick={() => onNavigate(`/owner/receipt/${tx.id}`)}
                          className="font-mono text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                        >
                          {tx.receiptNumber}
                        </button>
                        <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                          {formatDateTimeIST(tx.paymentDate)}
                        </div>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-slate-900">{tx.customer.name}</div>
                        <div className="text-xs text-slate-500 font-mono">{tx.customer.customerCode}</div>
                      </td>
                      <td className="px-4 py-2.5 text-xs font-medium text-slate-700">{tx.method}</td>
                      <td className="px-4 py-2.5 text-xs text-slate-600">{tx.collectedBy.fullName}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                        {formatINR(tx.amountPaise)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Worker Activity</h3>
            <button
              type="button"
              onClick={() => onNavigate('/owner/workers')}
              className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
            >
              Monitor →
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {workerActivity.map((w) => (
              <div key={w.id} className="py-3 first:pt-0 last:pb-0">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-900">{w.fullName}</span>
                  <span className="font-mono text-sm font-bold text-emerald-700 tabular-nums">
                    {formatINR(w.todayTotalPaise)}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
                  <span>Today: {w.todayCount} txns · Cash {formatINR(w.todayCashPaise)} · UPI {formatINR(w.todayUpiPaise)}</span>
                </div>
                <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                  Month total: {formatINR(w.monthTotalPaise)}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom Row: Top Pending Customers + Recent Registrations + Upcoming Renewals */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Top Pending Payments</h3>
            <button
              type="button"
              onClick={() => onNavigate('/owner/outstanding')}
              className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
            >
              View All Outstanding →
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Customer</th>
                  <th className="px-4 py-2.5 font-semibold">Area</th>
                  <th className="px-4 py-2.5 font-semibold">Status</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Due Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pendingCustomers.map((pc) => (
                  <tr
                    key={pc.customerId}
                    onClick={() => onNavigate(`/owner/customers/${pc.customerId}`)}
                    className="hover:bg-slate-50 cursor-pointer"
                  >
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-900">{pc.name}</div>
                      <div className="text-xs text-slate-500 font-mono">{pc.customerCode} · {pc.mobile}</div>
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-600">{pc.area}</td>
                    <td className="px-4 py-2.5"><StatusText status={pc.status} /></td>
                    <td className="px-4 py-2.5 text-right font-mono font-bold text-red-700 tabular-nums">
                      {formatINR(pc.remainingDuePaise)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 mb-2">Upcoming Renewals</h3>
            <div className="divide-y divide-slate-100 text-xs">
              {upcomingRenewals.length === 0 ? (
                <p className="text-slate-500 py-2">No internet renewals due in the next 15 days.</p>
              ) : (
                upcomingRenewals.map((r) => (
                  <div key={r.id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-medium text-slate-900">{r.name}</p>
                      <p className="text-slate-500">{r.planName} · {r.renewalDate}</p>
                    </div>
                    <span className="font-mono font-semibold text-slate-800 tabular-nums">
                      {formatINR(r.monthlyTotalPaise)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900 mb-2">Recent Registrations</h3>
            <div className="divide-y divide-slate-100 text-xs">
              {recentRegistrations.slice(0, 4).map((reg) => (
                <div key={reg.id} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-medium text-slate-900">{reg.name}</p>
                    <p className="text-slate-500 font-mono">{reg.customerCode} · {reg.area}</p>
                  </div>
                  <span className="text-slate-500 font-mono">{reg.registrationDate}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
