import React, { useEffect, useState } from 'react';
import { ArrowLeft, Printer } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { formatDateDDMMYYYY, formatDateTimeIST, formatINR, getISTParts } from '../shared/date.ts';
import { StatusText } from './ui/StatusText.tsx';

interface StatementData {
  business: { businessName: string; businessAddress: string; contactNumber: string } | null;
  customer: {
    id: number;
    customerCode: string;
    name: string;
    mobile: string;
    address: string;
    area: string;
    cableEnabled: boolean;
    internetEnabled: boolean;
    internetPlanName: string | null;
  };
  accountingMonth: string;
  monthLabel: string;
  invoice: {
    invoiceNumber: string;
    billingDate: string;
    dueDate: string;
    openingBalancePaise: number;
    cableChargePaise: number;
    internetChargePaise: number;
    adjustmentPaise: number;
    currentBillPaise: number;
    totalPayablePaise: number;
    paidAmountPaise: number;
    creditAppliedPaise: number;
    remainingDuePaise: number;
    status: string;
    lines: Array<{ id: number; serviceType: string; description: string; amountPaise: number }>;
  } | null;
  payments: Array<{
    id: number;
    receiptNumber: string;
    amountPaise: number;
    method: string;
    upiReference: string | null;
    paymentDate: string;
    status: string;
    collectedBy: { fullName: string };
  }>;
  adjustments: Array<{
    id: number;
    adjustmentType: string;
    amountPaise: number;
    reason: string;
    createdAt: string;
    createdBy: { fullName: string };
  }>;
  priorUnpaidPaise?: number;
  cumulativeOutstandingPaise?: number;
  pendingMonthsCount?: number;
  oldestUnpaidMonth?: string | null;
  creditBalancePaise: number;
}

export const CustomerStatementView: React.FC<{
  customerId: number;
  initialMonth?: string;
  onBack?: () => void;
}> = ({ customerId, initialMonth, onBack }) => {
  const [month, setMonth] = useState(initialMonth || getISTParts().yearMonth);
  const [data, setData] = useState<StatementData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    apiFetch<StatementData>(`/api/ledger/statement/${customerId}?month=${month}`)
      .then(setData)
      .finally(() => setLoading(false));
  }, [customerId, month]);

  return (
    <div className="space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-2 px-3 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              Back
            </button>
          )}
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
          />
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
        >
          <Printer className="w-4 h-4" />
          Print Statement
        </button>
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
          Loading monthly statement...
        </div>
      ) : data ? (
        <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 print:border-0">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-6">
            <div>
              <h2 className="text-xl font-bold text-slate-900">{data.business?.businessName || 'CableNet Manager'}</h2>
              <p className="text-xs text-slate-600 mt-1">{data.business?.businessAddress}</p>
              <p className="text-xs text-slate-600 font-mono">{data.business?.contactNumber}</p>
            </div>
            <div className="text-right">
              <p className="text-sm font-bold text-slate-900">MONTHLY ACCOUNT STATEMENT</p>
              <p className="text-sm font-medium text-blue-700 mt-0.5">{data.monthLabel}</p>
              {data.invoice && (
                <p className="text-xs text-slate-500 font-mono mt-1">Invoice: {data.invoice.invoiceNumber}</p>
              )}
            </div>
          </div>

          <div className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-4 text-sm pb-5 border-b border-slate-200">
            <div className="space-y-1">
              <p className="text-xs font-semibold text-slate-500">Customer Details</p>
              <p className="font-semibold text-slate-900">
                {data.customer.name} · <span className="font-mono">{data.customer.customerCode}</span>
              </p>
              <p className="text-slate-600 font-mono text-xs">{data.customer.mobile}</p>
              <p className="text-slate-600 text-xs">{data.customer.address} ({data.customer.area})</p>
            </div>
            <div className="space-y-1 md:text-right">
              <p className="text-xs font-semibold text-slate-500">Billing Summary</p>
              {data.invoice ? (
                <>
                  <p className="text-xs text-slate-600">
                    Billing Date: <span className="font-mono">{formatDateDDMMYYYY(data.invoice.billingDate)}</span> · Due Date:{' '}
                    <span className="font-mono">{formatDateDDMMYYYY(data.invoice.dueDate)}</span>
                  </p>
                  <div className="pt-1">
                    <StatusText status={data.invoice.status} />
                  </div>
                </>
              ) : (
                <p className="text-xs text-slate-500">No invoice generated for this period.</p>
              )}
            </div>
          </div>

          {data.invoice && (
            <div className="mt-6">
              <h3 className="text-sm font-semibold text-slate-900 mb-3">Charges &amp; Ledger Calculation</h3>
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2 text-left text-xs font-semibold text-slate-600">Description</th>
                      <th className="px-4 py-2 text-right text-xs font-semibold text-slate-600">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    <tr>
                      <td className="px-4 py-2 text-slate-700">Previous / Opening Outstanding</td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums">{formatINR(data.invoice.openingBalancePaise, true)}</td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2 text-slate-700">Monthly Cable TV Charge</td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums">{formatINR(data.invoice.cableChargePaise, true)}</td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2 text-slate-700">Monthly Internet Charge</td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums">{formatINR(data.invoice.internetChargePaise, true)}</td>
                    </tr>
                    {data.invoice.adjustmentPaise !== 0 && (
                      <tr>
                        <td className="px-4 py-2 text-slate-700">Account Adjustments</td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums">{formatINR(data.invoice.adjustmentPaise, true)}</td>
                      </tr>
                    )}
                    <tr className="bg-slate-50 font-semibold">
                      <td className="px-4 py-2 text-slate-900">Total Payable</td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums">{formatINR(data.invoice.totalPayablePaise, true)}</td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2 text-emerald-700">Total Paid &amp; Credits Applied</td>
                      <td className="px-4 py-2 text-right font-mono text-emerald-700 tabular-nums">
                        − {formatINR(data.invoice.paidAmountPaise + data.invoice.creditAppliedPaise, true)}
                      </td>
                    </tr>
                    <tr className="bg-slate-50 font-bold">
                      <td className="px-4 py-2.5 text-slate-900">This Month Balance Due</td>
                      <td className={`px-4 py-2.5 text-right font-mono tabular-nums ${data.invoice.remainingDuePaise > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                        {formatINR(data.invoice.remainingDuePaise, true)}
                      </td>
                    </tr>
                    {(data.priorUnpaidPaise ?? 0) > 0 && (
                      <>
                        <tr>
                          <td className="px-4 py-2 text-slate-700">
                            Prior Unpaid Months Balance ({Math.max(1, (data.pendingMonthsCount ?? 1) - (data.invoice.remainingDuePaise > 0 ? 1 : 0))} prior mo)
                          </td>
                          <td className="px-4 py-2 text-right font-mono font-medium text-red-700 tabular-nums">
                            {formatINR(data.priorUnpaidPaise ?? 0, true)}
                          </td>
                        </tr>
                        <tr className="bg-red-50/60 font-bold">
                          <td className="px-4 py-2.5 text-slate-900">Total Cumulative Outstanding Due</td>
                          <td className="px-4 py-2.5 text-right font-mono text-red-700 tabular-nums">
                            {formatINR(data.cumulativeOutstandingPaise ?? data.invoice.remainingDuePaise, true)}
                          </td>
                        </tr>
                      </>
                    )}
                    {data.creditBalancePaise > 0 && (
                      <tr>
                        <td className="px-4 py-2 text-blue-700 font-medium">Available Customer Credit</td>
                        <td className="px-4 py-2 text-right font-mono font-semibold text-blue-700 tabular-nums">
                          {formatINR(data.creditBalancePaise, true)}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="mt-6">
            <h3 className="text-sm font-semibold text-slate-900 mb-3">Payments Recorded in {data.monthLabel}</h3>
            {data.payments.length === 0 ? (
              <p className="text-xs text-slate-500">No payments recorded during this period.</p>
            ) : (
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2 text-left text-xs font-semibold text-slate-600">Date</th>
                      <th className="px-4 py-2 text-left text-xs font-semibold text-slate-600">Receipt No</th>
                      <th className="px-4 py-2 text-left text-xs font-semibold text-slate-600">Method</th>
                      <th className="px-4 py-2 text-left text-xs font-semibold text-slate-600">Collected By</th>
                      <th className="px-4 py-2 text-right text-xs font-semibold text-slate-600">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.payments.map((p) => (
                      <tr key={p.id}>
                        <td className="px-4 py-2 font-mono text-xs text-slate-700 tabular-nums">{formatDateTimeIST(p.paymentDate)}</td>
                        <td className="px-4 py-2 font-mono text-xs text-slate-900">{p.receiptNumber}</td>
                        <td className="px-4 py-2 text-xs text-slate-700">
                          {p.method}
                          {p.upiReference ? ` · ${p.upiReference}` : ''}
                        </td>
                        <td className="px-4 py-2 text-xs text-slate-700">{p.collectedBy.fullName}</td>
                        <td className="px-4 py-2 text-right font-mono font-semibold text-slate-900 tabular-nums">
                          {formatINR(p.amountPaise, true)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
};
