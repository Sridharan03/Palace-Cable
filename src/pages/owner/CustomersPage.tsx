import React, { useEffect, useMemo, useState } from 'react';
import { type LegacyColumnDef } from '@tanstack/react-table/legacy';
import { Download, FileSpreadsheet, Layers, MessageSquare, Plus, RefreshCw, Search, Tv, Wifi } from 'lucide-react';
import { apiFetch, downloadFile } from '../../lib/api.ts';
import { formatDateDDMMYYYY, formatINR } from '../../shared/date.ts';
import { formatIndianWhatsAppNumber, type WhatsAppCustomerContext } from '../../shared/whatsapp.ts';
import { DataTable } from '../../components/ui/DataTable.tsx';
import { StatusText } from '../../components/ui/StatusText.tsx';
import { WhatsAppComposerModal } from '../../components/WhatsAppComposerModal.tsx';

export interface CustomerListRow {
  id: number;
  customerCode: string;
  name: string;
  mobile: string;
  area: string;
  status: string;
  cableEnabled: boolean;
  cableChargePaise: number;
  setTopBoxNo: string | null;
  internetEnabled: boolean;
  internetChargePaise: number;
  internetPlanName: string | null;
  internetUsername?: string | null;
  internetSpeed?: string | null;
  monthlyBillPaise: number;
  currentMonthDuePaise?: number;
  remainingDuePaise: number;
  pendingMonthsCount?: number;
  oldestUnpaidMonth?: string | null;
  invoiceStatus: string;
  nextPaymentDueDate?: string | null;
  previousPayment?: {
    paymentDate: string;
    amountPaise: number;
    method: string;
    receiptNumber: string;
  } | null;
}

export const CustomersPage: React.FC<{
  onNavigate: (route: string) => void;
  initialService?: 'ALL' | 'CABLE' | 'INTERNET';
}> = ({ onNavigate, initialService = 'ALL' }) => {
  const [customers, setCustomers] = useState<CustomerListRow[]>([]);
  const [areas, setAreas] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [service, setService] = useState<string>(initialService);
  const [area, setArea] = useState('ALL');
  const [status, setStatus] = useState('ALL');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState({ all: 0, cable: 0, internet: 0 });
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [waCustomer, setWaCustomer] = useState<WhatsAppCustomerContext | null>(null);
  const [serviceStats, setServiceStats] = useState<{
    cable?: { activeCustomers: number; totalCustomers: number; billedPaise: number; outstandingPaise: number; pendingCustomersCount: number };
    internet?: { activeCustomers: number; totalCustomers: number; billedPaise: number; outstandingPaise: number; pendingCustomersCount: number };
  } | null>(null);

  useEffect(() => {
    setService(initialService);
    setPage(1);
  }, [initialService]);

  useEffect(() => {
    apiFetch<{ serviceBreakdown?: typeof serviceStats }>('/api/dashboard/owner?range=month&service=ALL')
      .then((res) => {
        if (res.serviceBreakdown) setServiceStats(res.serviceBreakdown);
      })
      .catch(() => {});
  }, [reloadTick]);

  useEffect(() => {
    apiFetch<{ areas: string[] }>('/api/customers/areas').then((r) => setAreas(r.areas)).catch(() => {});
  }, []);

  useEffect(() => {
    setLoading(true);
    setError('');
    const q = new URLSearchParams({
      search,
      service,
      area,
      status,
      page: String(page),
      pageSize: '25',
    });
    apiFetch<{
      customers: CustomerListRow[];
      total: number;
      totalPages: number;
      counts?: { all: number; cable: number; internet: number };
    }>(`/api/customers?${q.toString()}`)
      .then((res) => {
        setCustomers(res.customers);
        setTotal(res.total);
        if (res.counts) setCounts(res.counts);
        setTotalPages(Math.max(1, res.totalPages));
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load customers from PostgreSQL');
      })
      .finally(() => setLoading(false));
  }, [search, service, area, status, page, reloadTick]);

  const serviceQuerySuffix = service === 'CABLE' || service === 'INTERNET' ? `?service=${service}` : '';

  const handleExportMaster = async () => {
    setExporting(true);
    try {
      const fileName =
        service === 'INTERNET'
          ? 'CableNet_Internet_Customers.xlsx'
          : service === 'CABLE'
          ? 'CableNet_Cable_Customers.xlsx'
          : 'CableNet_Customer_Master.xlsx';
      await downloadFile(`/api/customers/export${serviceQuerySuffix}`, fileName);
    } finally {
      setExporting(false);
    }
  };

  const columns = useMemo<LegacyColumnDef<CustomerListRow, unknown>[]>(() => {
    const isCableOnly = service === 'CABLE';
    const isInternetOnly = service === 'INTERNET';

    return [
      {
        accessorKey: 'customerCode',
        header: 'ID',
        cell: ({ row }) => (
          <span className="font-mono text-xs font-semibold text-blue-700">{row.original.customerCode}</span>
        ),
      },
      {
        accessorKey: 'name',
        header: 'Customer',
        cell: ({ row }) => {
          const c = row.original;
          const extra = isInternetOnly
            ? c.internetUsername || c.internetPlanName || ''
            : isCableOnly
            ? c.setTopBoxNo
              ? `Box: ${c.setTopBoxNo}`
              : ''
            : c.setTopBoxNo
            ? `Box: ${c.setTopBoxNo}`
            : c.internetUsername || '';
          return (
            <div>
              <div className="font-medium text-slate-900">{c.name}</div>
              <div className="text-xs text-slate-500 font-mono">
                {c.mobile}
                {extra ? ` · ${extra}` : ''}
              </div>
            </div>
          );
        },
      },
      {
        accessorKey: 'area',
        header: 'Area',
        cell: ({ row }) => <span className="text-xs text-slate-700">{row.original.area}</span>,
      },
      {
        id: 'services',
        header: isCableOnly ? 'Box No & Cable' : isInternetOnly ? 'Plan & Internet' : 'Services',
        cell: ({ row }) => {
          const c = row.original;
          if (isCableOnly) {
            return (
              <div className="text-xs font-mono text-slate-700">
                <div>{c.setTopBoxNo || '—'}</div>
                <div className="text-slate-500">Cable {formatINR(c.cableChargePaise)}</div>
              </div>
            );
          }
          if (isInternetOnly) {
            return (
              <div className="text-xs text-slate-700">
                <div className="font-medium">
                  {c.internetPlanName || 'Broadband'}
                  {c.internetSpeed ? ` (${c.internetSpeed})` : ''}
                </div>
                <div className="font-mono text-slate-500">
                  {c.internetUsername ? `${c.internetUsername} · ` : ''}
                  {formatINR(c.internetChargePaise)}
                </div>
              </div>
            );
          }
          const parts: string[] = [];
          if (c.cableEnabled) parts.push(`Cable ${formatINR(c.cableChargePaise)}`);
          if (c.internetEnabled) parts.push(`Net ${formatINR(c.internetChargePaise)}`);
          return <span className="text-xs text-slate-700 font-mono">{parts.join(' · ') || 'None'}</span>;
        },
      },
      {
        accessorKey: 'monthlyBillPaise',
        header: isCableOnly ? 'Cable Charge' : isInternetOnly ? 'Internet Charge' : 'Monthly Bill',
        cell: ({ row }) => {
          const c = row.original;
          const isActive = c.status === 'ACTIVE';
          const displayAmount = isCableOnly
            ? c.cableChargePaise
            : isInternetOnly
            ? c.internetChargePaise
            : isActive
            ? c.monthlyBillPaise
            : (c.cableEnabled ? c.cableChargePaise : 0) + (c.internetEnabled ? c.internetChargePaise : 0);
          return (
            <div>
              <span
                className={`font-mono font-semibold tabular-nums ${
                  isActive ? 'text-slate-900' : 'text-slate-400 line-through'
                }`}
              >
                {formatINR(displayAmount)}
              </span>
              {!isActive && (
                <div className="text-[10px] font-medium text-slate-500">Not billed ({c.status.toLowerCase()})</div>
              )}
            </div>
          );
        },
      },
      {
        accessorKey: 'remainingDuePaise',
        header: 'Total Due',
        cell: ({ row }) => (
          <div>
            <span className={`font-mono font-semibold tabular-nums ${row.original.remainingDuePaise > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
              {formatINR(row.original.remainingDuePaise)}
            </span>
            {(row.original.pendingMonthsCount ?? 0) > 1 && (
              <div className="text-[10px] font-mono text-slate-500">
                {row.original.pendingMonthsCount} mo pending
              </div>
            )}
          </div>
        ),
      },
      {
        accessorKey: 'status',
        header: 'Account',
        cell: ({ row }) => <StatusText status={row.original.status} />,
      },
      {
        id: 'actions',
        header: '',
        cell: ({ row }) => {
          const c = row.original;
          const hasValidPhone = Boolean(formatIndianWhatsAppNumber(c.mobile));
          const serviceLabel =
            c.cableEnabled && c.internetEnabled
              ? 'Cable TV & Internet'
              : c.internetEnabled
              ? 'Internet Broadband'
              : 'Cable TV';
          return (
            <div className="flex items-center justify-end gap-2" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                title={hasValidPhone ? 'Open WhatsApp Click-to-Chat' : 'Customer has no valid 10-digit mobile'}
                onClick={() =>
                  setWaCustomer({
                    id: c.id,
                    customerCode: c.customerCode,
                    name: c.name,
                    mobile: c.mobile,
                    area: c.area,
                    remainingDuePaise: c.remainingDuePaise,
                    monthlyBillPaise: c.monthlyBillPaise,
                    dueDateText: c.nextPaymentDueDate ? formatDateDDMMYYYY(c.nextPaymentDueDate) : null,
                    lastPaymentAmountPaise: c.previousPayment?.amountPaise ?? null,
                    lastPaymentMethod: c.previousPayment?.method ?? null,
                    lastPaymentDateText: c.previousPayment ? formatDateDDMMYYYY(c.previousPayment.paymentDate) : null,
                    receiptNumber: c.previousPayment?.receiptNumber ?? null,
                    serviceLabel,
                  })
                }
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border cursor-pointer ${
                  hasValidPhone
                    ? 'text-emerald-800 bg-emerald-50 border-emerald-300 hover:bg-emerald-100'
                    : 'text-slate-500 bg-slate-50 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                WhatsApp
              </button>
              <button
                type="button"
                onClick={() => onNavigate(`/owner/customers/${c.id}/edit`)}
                className="px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
              >
                Edit
              </button>
            </div>
          );
        },
      },
    ];
  }, [onNavigate, service]);

  const pageTitle =
    service === 'CABLE'
      ? `Cable TV Customers (${total})`
      : service === 'INTERNET'
      ? `Internet Broadband Customers (${total})`
      : `All Customers (${total})`;

  const pageDesc =
    service === 'CABLE'
      ? 'Dedicated Cable TV subscriber list, Set-Top Box numbers, and Cable billing'
      : service === 'INTERNET'
      ? 'Dedicated Internet Broadband subscriber list, PPPoE usernames, speeds, and plans'
      : 'Combined Cable TV & Internet subscribers, pricing, and statuses';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{pageTitle}</h1>
          <p className="text-xs text-slate-500 mt-0.5">{pageDesc}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate(`/owner/customers/import${serviceQuerySuffix}`)}
            className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
            {service === 'INTERNET' ? 'Import Internet Excel/CSV' : service === 'CABLE' ? 'Import Cable Excel/CSV' : 'Import Excel'}
          </button>
          <button
            type="button"
            onClick={handleExportMaster}
            disabled={exporting}
            className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            {exporting ? 'Exporting...' : 'Export XLSX'}
          </button>
          <button
            type="button"
            onClick={() => onNavigate(`/owner/customers/new${serviceQuerySuffix}`)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            {service === 'INTERNET' ? 'Add Internet Customer' : service === 'CABLE' ? 'Add Cable Customer' : 'Add Customer'}
          </button>
        </div>
      </div>

      {/* Dedicated Service Section Tabs */}
      <div className="bg-white border border-slate-200 rounded-xl p-2 flex flex-wrap items-center gap-1.5">
        {[
          { id: 'CABLE', path: '/owner/cable-customers', label: `Cable TV (${counts.cable})`, Icon: Tv },
          { id: 'INTERNET', path: '/owner/internet-customers', label: `Internet Broadband (${counts.internet})`, Icon: Wifi },
          { id: 'ALL', path: '/owner/customers', label: `All Services (${counts.all})`, Icon: Layers },
        ].map((tab) => {
          const Icon = tab.Icon;
          const active = service === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setService(tab.id);
                setPage(1);
                onNavigate(tab.path);
              }}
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

      {/* Dedicated Cable TV / Internet Section Summary Strip */}
      {(service === 'CABLE' || service === 'INTERNET') && serviceStats && (() => {
        const stats = service === 'CABLE' ? serviceStats.cable : serviceStats.internet;
        if (!stats) return null;
        const svcLabel = service === 'CABLE' ? 'Cable TV' : 'Internet';
        return (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">{svcLabel} Connections</p>
              <p className="mt-1 text-xl font-bold font-mono text-slate-900 tabular-nums">
                {stats.activeCustomers} <span className="text-xs font-normal text-slate-500">/ {stats.totalCustomers} total</span>
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">{svcLabel} Monthly Billing</p>
              <p className="mt-1 text-xl font-bold font-mono text-slate-900 tabular-nums">
                {formatINR(stats.billedPaise)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">{svcLabel} Pending Due</p>
              <p className="mt-1 text-xl font-bold font-mono text-red-700 tabular-nums">
                {formatINR(stats.outstandingPaise)}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">{stats.pendingCustomersCount} accounts due</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-center gap-2">
              <button
                type="button"
                onClick={() => onNavigate(`/owner/outstanding?service=${service}`)}
                className="w-full px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 cursor-pointer"
              >
                {svcLabel} Pending List →
              </button>
              <button
                type="button"
                onClick={() => onNavigate(`/owner/collect?service=${service}`)}
                className="w-full px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
              >
                Collect {svcLabel} Payment
              </button>
            </div>
          </div>
        );
      })()}

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder={
              service === 'INTERNET'
                ? 'Search by ID, name, username, plan, mobile, area...'
                : 'Search by ID, name, Box No, mobile, area...'
            }
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20"
          />
        </div>

        <select
          value={service}
          onChange={(e) => {
            const next = e.target.value;
            setService(next);
            setPage(1);
            if (next === 'CABLE') onNavigate('/owner/cable-customers');
            else if (next === 'INTERNET') onNavigate('/owner/internet-customers');
            else if (next === 'ALL') onNavigate('/owner/customers');
          }}
          className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
        >
          <option value="ALL">All Services</option>
          <option value="CABLE">Cable TV</option>
          <option value="INTERNET">Internet</option>
          <option value="BOTH">Both Services</option>
        </select>

        <select
          value={area}
          onChange={(e) => { setArea(e.target.value); setPage(1); }}
          className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
        >
          <option value="ALL">All Areas</option>
          {areas.map((a) => (
            <option key={a} value={a}>{a}</option>
          ))}
        </select>

        <select
          value={status}
          onChange={(e) => { setStatus(e.target.value); setPage(1); }}
          className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
        >
          <option value="ALL">All Statuses</option>
          <option value="ACTIVE">Active</option>
          <option value="INACTIVE">Inactive</option>
          <option value="SUSPENDED">Suspended</option>
          <option value="DISCONNECTED">Disconnected</option>
        </select>
      </div>

      {error ? (
        <div className="bg-white border border-red-200 rounded-xl p-6 text-sm text-red-700 flex items-center justify-between gap-4">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setReloadTick((t) => t + 1)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry
          </button>
        </div>
      ) : (
        <DataTable
          data={customers}
          columns={columns}
          loading={loading}
          emptyTitle={service === 'INTERNET' ? 'No Internet Broadband customers yet' : 'No customers match your filter'}
          emptyDescription={
            service === 'INTERNET'
              ? 'Import your separate Internet customer CSV/Excel file or add an Internet subscriber directly.'
              : 'Try clearing search filters or import customers from your Excel spreadsheet.'
          }
          emptyAction={
            <div className="flex flex-wrap items-center justify-center gap-2">
              {service === 'INTERNET' && (
                <button
                  type="button"
                  onClick={() => onNavigate('/owner/customers/import?service=INTERNET')}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer"
                >
                  Import Internet CSV / Excel
                </button>
              )}
              <button
                type="button"
                onClick={() => onNavigate(`/owner/customers/new${serviceQuerySuffix}`)}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
              >
                {service === 'INTERNET' ? 'Add Internet Customer' : 'Add First Customer'}
              </button>
            </div>
          }
          onRowClick={(c) => onNavigate(`/owner/customers/${c.id}`)}
        />
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-slate-600">
          <span>Page {page} of {totalPages} · {total} customers</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg disabled:opacity-40 cursor-pointer"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      )}

      <WhatsAppComposerModal
        open={Boolean(waCustomer)}
        customer={waCustomer}
        onClose={() => setWaCustomer(null)}
      />
    </div>
  );
};
