import React, { useEffect, useMemo, useState } from 'react';
import { type LegacyColumnDef } from '@tanstack/react-table/legacy';
import { Download, FileSpreadsheet, MessageSquare, Plus, Search } from 'lucide-react';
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
  monthlyBillPaise: number;
  remainingDuePaise: number;
  invoiceStatus: string;
  nextPaymentDueDate?: string | null;
  previousPayment?: {
    paymentDate: string;
    amountPaise: number;
    method: string;
    receiptNumber: string;
  } | null;
}

export const CustomersPage: React.FC<{ onNavigate: (route: string) => void }> = ({ onNavigate }) => {
  const [customers, setCustomers] = useState<CustomerListRow[]>([]);
  const [areas, setAreas] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [service, setService] = useState('ALL');
  const [area, setArea] = useState('ALL');
  const [status, setStatus] = useState('ALL');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [waCustomer, setWaCustomer] = useState<WhatsAppCustomerContext | null>(null);

  useEffect(() => {
    apiFetch<{ areas: string[] }>('/api/customers/areas').then((r) => setAreas(r.areas)).catch(() => {});
  }, []);

  useEffect(() => {
    setLoading(true);
    const q = new URLSearchParams({
      search,
      service,
      area,
      status,
      page: String(page),
      pageSize: '25',
    });
    apiFetch<{ customers: CustomerListRow[]; total: number; totalPages: number }>(`/api/customers?${q.toString()}`)
      .then((res) => {
        setCustomers(res.customers);
        setTotal(res.total);
        setTotalPages(Math.max(1, res.totalPages));
      })
      .finally(() => setLoading(false));
  }, [search, service, area, status, page]);

  const handleExportMaster = async () => {
    setExporting(true);
    try {
      await downloadFile('/api/customers/export', 'CableNet_Customer_Master.xlsx');
    } finally {
      setExporting(false);
    }
  };

  const columns = useMemo<LegacyColumnDef<CustomerListRow, unknown>[]>(
    () => [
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
        cell: ({ row }) => (
          <div>
            <div className="font-medium text-slate-900">{row.original.name}</div>
            <div className="text-xs text-slate-500 font-mono">
              {row.original.mobile}
              {row.original.setTopBoxNo ? ` · Box: ${row.original.setTopBoxNo}` : ''}
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'area',
        header: 'Area',
        cell: ({ row }) => <span className="text-xs text-slate-700">{row.original.area}</span>,
      },
      {
        id: 'services',
        header: 'Services',
        cell: ({ row }) => {
          const c = row.original;
          const parts: string[] = [];
          if (c.cableEnabled) parts.push(`Cable ${formatINR(c.cableChargePaise)}`);
          if (c.internetEnabled) parts.push(`Net ${formatINR(c.internetChargePaise)}`);
          return <span className="text-xs text-slate-700 font-mono">{parts.join(' · ') || 'None'}</span>;
        },
      },
      {
        accessorKey: 'monthlyBillPaise',
        header: 'Monthly Bill',
        cell: ({ row }) => (
          <span className="font-mono font-semibold text-slate-900 tabular-nums">
            {formatINR(row.original.monthlyBillPaise)}
          </span>
        ),
      },
      {
        accessorKey: 'remainingDuePaise',
        header: 'Current Due',
        cell: ({ row }) => (
          <span className={`font-mono font-semibold tabular-nums ${row.original.remainingDuePaise > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
            {formatINR(row.original.remainingDuePaise)}
          </span>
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
    ],
    [onNavigate]
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Customer Master ({total})</h1>
          <p className="text-xs text-slate-500 mt-0.5">Manage Cable TV &amp; Internet subscribers, pricing, and statuses</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('/owner/customers/import')}
            className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
            Import Excel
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
            onClick={() => onNavigate('/owner/customers/new')}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Add Customer
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder="Search by ID, name, Box No, mobile, area..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20"
          />
        </div>

        <select
          value={service}
          onChange={(e) => { setService(e.target.value); setPage(1); }}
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

      <DataTable
        data={customers}
        columns={columns}
        loading={loading}
        emptyTitle="No customers match your filter"
        emptyDescription="Try clearing search filters or import customers from your Excel spreadsheet."
        emptyAction={
          <button
            type="button"
            onClick={() => onNavigate('/owner/customers/new')}
            className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
          >
            Add First Customer
          </button>
        }
        onRowClick={(c) => onNavigate(`/owner/customers/${c.id}`)}
      />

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
