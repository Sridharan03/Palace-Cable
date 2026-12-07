import React, { useEffect, useState } from 'react';
import { ArrowLeft, MessageSquare, Printer } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { formatDateDDMMYYYY, formatDateTimeIST, formatINR } from '../shared/date.ts';
import { StatusText } from './ui/StatusText.tsx';

interface ReceiptResponse {
  payment: {
    id: number;
    transactionId: string;
    receiptNumber: string;
    amountPaise: number;
    method: string;
    upiReference: string | null;
    paymentDate: string;
    remarks: string | null;
    status: string;
    customer: {
      id: number;
      customerCode: string;
      name: string;
      mobile: string;
      address: string;
      area: string;
    };
    collectedBy: {
      fullName: string;
    };
  };
  business: {
    businessName: string;
    businessAddress: string;
    contactNumber: string;
    whatsappBusinessNumber?: string;
  } | null;
  remainingBalancePaise: number;
  creditBalancePaise: number;
  qrDataUrl: string;
}

export const ReceiptView: React.FC<{ paymentId: number; onBack?: () => void }> = ({ paymentId, onBack }) => {
  const [data, setData] = useState<ReceiptResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [waStatus, setWaStatus] = useState('');
  const [sendingWa, setSendingWa] = useState(false);

  useEffect(() => {
    setLoading(true);
    setError('');
    apiFetch<ReceiptResponse>(`/api/payments/${paymentId}`)
      .then(setData)
      .catch((err) => setError(err.message || 'Failed to load receipt'))
      .finally(() => setLoading(false));
  }, [paymentId]);

  if (loading) {
    return <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">Loading receipt...</div>;
  }
  if (error || !data) {
    return (
      <div className="bg-white border border-red-200 rounded-xl p-6 text-sm text-red-700">
        {error || 'Receipt not found.'}
      </div>
    );
  }

  const { payment, business, remainingBalancePaise, creditBalancePaise, qrDataUrl } = data;

  return (
    <div className="space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 px-3 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Back
          </button>
        ) : <span />}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={sendingWa}
            onClick={async () => {
              setSendingWa(true);
              setWaStatus('');
              try {
                const res = await apiFetch<{ skipped?: boolean; reason?: string; messageId?: string }>('/api/whatsapp/send', {
                  method: 'POST',
                  body: JSON.stringify({
                    phone: payment.customer.mobile,
                    templateName: 'payment_receipt',
                    customerId: payment.customer.id,
                    dedupeKey: `receipt-${payment.id}`,
                    parameters: [
                      payment.customer.name,
                      (payment.amountPaise / 100).toFixed(0),
                      payment.method,
                      payment.receiptNumber,
                      formatDateDDMMYYYY(payment.paymentDate),
                    ],
                  }),
                });
                setWaStatus(
                  res.skipped
                    ? `WhatsApp skipped: ${res.reason}`
                    : `Receipt sent on WhatsApp (ID: ${res.messageId || 'logged'})`
                );
              } catch (err) {
                setWaStatus(err instanceof Error ? err.message : 'Unable to send WhatsApp receipt');
              } finally {
                setSendingWa(false);
              }
            }}
            className="inline-flex items-center gap-2 px-3 py-2 text-sm font-medium text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 disabled:opacity-60 cursor-pointer"
          >
            <MessageSquare className="w-4 h-4" />
            {sendingWa ? 'Sending...' : 'Send via WhatsApp'}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            Print / Save PDF
          </button>
        </div>
      </div>

      {waStatus && (
        <div className="no-print mx-auto max-w-lg rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-700">
          {waStatus}
        </div>
      )}

      <div className="mx-auto max-w-lg bg-white border border-slate-200 rounded-xl p-6 sm:p-8 print:border-0 print:shadow-none">
        <div className="text-center border-b border-slate-200 pb-5">
          <h2 className="text-xl font-bold text-slate-900">{business?.businessName || 'CableNet Manager'}</h2>
          <p className="mt-1 text-xs text-slate-600">{business?.businessAddress || 'Cable TV & Broadband Services'}</p>
          <p className="text-xs text-slate-600 font-mono tabular-nums">
            {business?.contactNumber || ''}
            {business?.whatsappBusinessNumber ? ` · WhatsApp: ${business.whatsappBusinessNumber}` : ''}
          </p>
          <p className="mt-3 text-sm font-semibold tracking-wide text-slate-900">PAYMENT RECEIPT</p>
        </div>

        <div className="mt-5 space-y-3 text-sm">
          <div className="flex items-center justify-between">
            <span className="text-slate-500">Receipt Number</span>
            <span className="font-mono font-semibold text-slate-900 tabular-nums">{payment.receiptNumber}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-500">Transaction ID</span>
            <span className="font-mono text-xs text-slate-700 tabular-nums">{payment.transactionId}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-500">Date &amp; Time (IST)</span>
            <span className="font-mono text-slate-800 tabular-nums">{formatDateTimeIST(payment.paymentDate)}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-500">Status</span>
            <StatusText status={payment.status} />
          </div>

          <div className="border-t border-slate-200 pt-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Customer Name</span>
              <span className="font-semibold text-slate-900">{payment.customer.name}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Customer ID</span>
              <span className="font-mono text-slate-800 tabular-nums">{payment.customer.customerCode}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Mobile</span>
              <span className="font-mono text-slate-700 tabular-nums">{payment.customer.mobile}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Area</span>
              <span className="text-slate-700">{payment.customer.area}</span>
            </div>
          </div>

          <div className="border-t border-slate-200 pt-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-slate-600 font-medium">Amount Paid</span>
              <span className="text-lg font-bold font-mono text-emerald-700 tabular-nums">
                {formatINR(payment.amountPaise, true)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Payment Method</span>
              <span className="font-semibold text-slate-900">{payment.method}</span>
            </div>
            {payment.upiReference && (
              <div className="flex items-center justify-between">
                <span className="text-slate-500">UPI Reference</span>
                <span className="font-mono text-slate-800">{payment.upiReference}</span>
              </div>
            )}
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Collected By</span>
              <span className="text-slate-800">{payment.collectedBy.fullName}</span>
            </div>
            <div className="flex items-center justify-between pt-2 border-t border-slate-100">
              <span className="text-slate-600 font-medium">Remaining Balance</span>
              <span className={`font-mono font-semibold tabular-nums ${remainingBalancePaise > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                {formatINR(remainingBalancePaise, true)}
              </span>
            </div>
            {creditBalancePaise > 0 && (
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Advance Credit Balance</span>
                <span className="font-mono font-semibold text-blue-700 tabular-nums">
                  {formatINR(creditBalancePaise, true)}
                </span>
              </div>
            )}
            {payment.remarks && (
              <div className="pt-2 text-xs text-slate-600">
                <span className="font-medium text-slate-700">Remarks: </span>
                {payment.remarks}
              </div>
            )}
          </div>
        </div>

        <div className="mt-6 pt-5 border-t border-slate-200 flex items-center justify-between gap-4">
          <div className="text-xs text-slate-500 space-y-1">
            <p className="font-medium text-slate-700">Thank you for your payment.</p>
            <p>Computer-generated receipt · No signature required.</p>
          </div>
          {qrDataUrl && (
            <img
              src={qrDataUrl}
              alt={`Receipt QR for ${payment.receiptNumber}`}
              className="w-20 h-20 border border-slate-200 rounded p-0.5 shrink-0"
            />
          )}
        </div>
      </div>
    </div>
  );
};
