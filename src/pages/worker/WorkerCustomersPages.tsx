import React, { useEffect, useState } from 'react';
import { ArrowLeft, IndianRupee, MapPin, Phone, Search } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatDateTimeIST, formatINR, getISTParts } from '../../shared/date.ts';
import { StatusText } from '../../components/ui/StatusText.tsx';

interface WorkerCustomer {
  id: number;
  customerCode: string;
  name: string;
  mobile: string;
  setTopBoxNo?: string | null;
  area: string;
  address: string;
  status: string;
  monthlyBillPaise: number;
  remainingDuePaise: number;
  invoiceStatus: string;
}

export const WorkerCustomerSearch: React.FC<{ onNavigate: (path: string) => void }> = ({ onNavigate }) => {
  const [search, setSearch] = useState('');
  const [area, setArea] = useState('ALL');
  const [areas, setAreas] = useState<string[]>([]);
  const [customers, setCustomers] = useState<WorkerCustomer[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<{ areas: string[] }>('/api/customers/areas').then((r) => setAreas(r.areas)).catch(() => {});
  }, []);

  useEffect(() => {
    setLoading(true);
    const q = new URLSearchParams({ search, area, pageSize: '50' });
    apiFetch<{ customers: WorkerCustomer[] }>(`/api/customers?${q.toString()}`)
      .then((r) => setCustomers(r.customers))
      .finally(() => setLoading(false));
  }, [search, area]);

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
        <div className="relative">
          <Search className="w-5 h-5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search customer name, Box No, ID, or mobile..."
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
        ) : customers.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">No customers match your search.</div>
        ) : (
          customers.map((c) => (
            <div key={c.id} className="p-4 flex items-center justify-between gap-3 hover:bg-slate-50">
              <div
                onClick={() => onNavigate(`/worker/customers/${c.id}`)}
                className="min-w-0 flex-1 cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-sm text-slate-900 truncate">{c.name}</span>
                  <span className="font-mono text-xs text-slate-500">{c.customerCode}</span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5 font-mono">
                  {c.mobile} · {c.area}
                  {c.setTopBoxNo ? ` · Box ${c.setTopBoxNo}` : ''}
                </p>
                <p className="text-xs mt-1">
                  Bill: <span className="font-mono font-semibold">{formatINR(c.monthlyBillPaise)}</span> · Due:{' '}
                  <span className={`font-mono font-bold ${c.remainingDuePaise > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                    {formatINR(c.remainingDuePaise)}
                  </span>
                </p>
              </div>

              <button
                type="button"
                onClick={() => onNavigate(`/worker/collect/${c.id}`)}
                className="min-h-[44px] px-3.5 py-2 bg-blue-700 text-white text-xs font-semibold rounded-xl hover:bg-blue-800 shrink-0 cursor-pointer"
              >
                Collect
              </button>
            </div>
          ))
        )}
      </div>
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
      internetEnabled: boolean;
      internetChargePaise: number;
      internetPlanName: string | null;
      payments: Array<{ id: number; receiptNumber: string; amountPaise: number; method: string; paymentDate: string }>;
    };
    currentLedger: {
      openingBalancePaise: number;
      currentBillPaise: number;
      totalPayablePaise: number;
      paidAmountPaise: number;
      remainingDuePaise: number;
      status: string;
    };
  } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    apiFetch<typeof data>(`/api/customers/${customerId}`)
      .then(setData)
      .finally(() => setLoading(false));
  }, [customerId]);

  if (loading || !data) {
    return <div className="bg-white border border-slate-200 rounded-2xl p-6 text-sm text-slate-500">Loading customer...</div>;
  }

  const { customer: c, currentLedger: l } = data;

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

        <div className="border-t border-slate-100 pt-3 space-y-1.5">
          <div className="flex justify-between">
            <span className="text-slate-500">Current Monthly Bill</span>
            <span className="font-mono font-semibold">{formatINR(l.currentBillPaise)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Previous Outstanding</span>
            <span className="font-mono">{formatINR(l.openingBalancePaise)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Paid This Month</span>
            <span className="font-mono text-emerald-700">{formatINR(l.paidAmountPaise)}</span>
          </div>
          <div className="flex justify-between pt-2 border-t border-slate-100 text-base font-bold">
            <span>Remaining Balance</span>
            <span className={`font-mono ${l.remainingDuePaise > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
              {formatINR(l.remainingDuePaise)}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onNavigate(`/worker/collect/${c.id}`)}
          className="w-full min-h-[48px] mt-2 flex items-center justify-center gap-2 bg-blue-700 text-white font-semibold rounded-xl hover:bg-blue-800 cursor-pointer"
        >
          <IndianRupee className="w-4 h-4" />
          Record Payment
        </button>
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
    </div>
  );
};

export const WorkerPendingCollections: React.FC<{ onNavigate: (path: string) => void }> = ({ onNavigate }) => {
  const [records, setRecords] = useState<Array<{
    customerId: number;
    customerCode: string;
    customerName: string;
    mobile: string;
    area: string;
    remainingDuePaise: number;
    status: string;
  }>>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const m = getISTParts().yearMonth;
    apiFetch<{ records: typeof records }>(`/api/ledger/outstanding?month=${m}&filter=ALL_OUTSTANDING&sortBy=highest_due`)
      .then((r) => setRecords(r.records))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-bold text-slate-900">Pending Collections ({records.length})</h1>
        <p className="text-xs text-slate-500">Customers with unpaid or partial balances this month</p>
      </div>
      <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100">
        {loading ? (
          <div className="p-6 text-center text-xs text-slate-500">Loading pending list...</div>
        ) : records.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">All customers have cleared their balances!</div>
        ) : (
          records.map((r) => (
            <div key={r.customerId} className="p-4 flex items-center justify-between gap-3">
              <div onClick={() => onNavigate(`/worker/customers/${r.customerId}`)} className="min-w-0 flex-1 cursor-pointer">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-sm text-slate-900 truncate">{r.customerName}</span>
                  <StatusText status={r.status} />
                </div>
                <p className="text-xs text-slate-500 font-mono">{r.customerCode} · {r.area} · {r.mobile}</p>
              </div>
              <div className="text-right shrink-0 flex items-center gap-3">
                <span className="font-mono font-bold text-red-700 tabular-nums">{formatINR(r.remainingDuePaise)}</span>
                <button
                  type="button"
                  onClick={() => onNavigate(`/worker/collect/${r.customerId}`)}
                  className="min-h-[44px] px-3.5 py-2 bg-blue-700 text-white text-xs font-semibold rounded-xl hover:bg-blue-800 cursor-pointer"
                >
                  Collect
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
