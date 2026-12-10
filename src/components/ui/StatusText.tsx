import React from 'react';
import { AlertCircle, CheckCircle2, Clock, Flag, MinusCircle, RotateCcw, ShieldCheck, XCircle } from 'lucide-react';

const STATUS_MAP: Record<string, { label: string; colorClass: string; Icon: React.ComponentType<{ className?: string }> }> = {
  ACTIVE: { label: 'Active', colorClass: 'text-emerald-700', Icon: CheckCircle2 },
  PAID: { label: 'Paid', colorClass: 'text-emerald-700', Icon: CheckCircle2 },
  CONFIRMED: { label: 'Confirmed', colorClass: 'text-emerald-700', Icon: CheckCircle2 },
  VERIFIED: { label: 'Verified', colorClass: 'text-emerald-700', Icon: ShieldCheck },
  FINALIZED: { label: 'Finalized', colorClass: 'text-emerald-700', Icon: ShieldCheck },
  COMPLETED: { label: 'Completed', colorClass: 'text-emerald-700', Icon: CheckCircle2 },
  APPROVED: { label: 'Approved', colorClass: 'text-blue-700', Icon: CheckCircle2 },
  CREDIT: { label: 'Credit', colorClass: 'text-blue-700', Icon: CheckCircle2 },
  PARTIAL: { label: 'Partial', colorClass: 'text-amber-700', Icon: Clock },
  PENDING: { label: 'Pending', colorClass: 'text-amber-700', Icon: Clock },
  PENDING_APPROVAL: { label: 'Pending Approval', colorClass: 'text-amber-700', Icon: Clock },
  CANCELLATION_REQUESTED: { label: 'Cancellation Requested', colorClass: 'text-amber-700', Icon: Clock },
  REVERSAL_REQUESTED: { label: 'Reversal Requested', colorClass: 'text-amber-700', Icon: AlertCircle },
  READY_FOR_APPROVAL: { label: 'Ready for Approval', colorClass: 'text-amber-700', Icon: Clock },
  SUBMITTED: { label: 'Submitted', colorClass: 'text-blue-700', Icon: Clock },
  OPEN: { label: 'Open', colorClass: 'text-slate-600', Icon: Clock },
  DRAFT: { label: 'Draft', colorClass: 'text-slate-600', Icon: Clock },
  REOPENED: { label: 'Reopened', colorClass: 'text-amber-700', Icon: AlertCircle },
  UNPAID: { label: 'Unpaid', colorClass: 'text-slate-700', Icon: MinusCircle },
  INACTIVE: { label: 'Inactive', colorClass: 'text-slate-500', Icon: MinusCircle },
  CANCELLED: { label: 'Cancelled', colorClass: 'text-slate-600', Icon: MinusCircle },
  SUSPENDED: { label: 'Suspended', colorClass: 'text-amber-700', Icon: AlertCircle },
  OVERDUE: { label: 'Overdue', colorClass: 'text-red-700', Icon: AlertCircle },
  DISCONNECTED: { label: 'Disconnected', colorClass: 'text-red-700', Icon: MinusCircle },
  DEACTIVATED: { label: 'Deactivated (DA)', colorClass: 'text-slate-600', Icon: MinusCircle },
  NEEDS_REVIEW: { label: 'Needs Review', colorClass: 'text-amber-700', Icon: AlertCircle },
  PREVIEWED: { label: 'Previewed', colorClass: 'text-blue-700', Icon: Clock },
  FLAGGED: { label: 'Flagged', colorClass: 'text-red-700', Icon: Flag },
  VOIDED: { label: 'Voided', colorClass: 'text-red-700', Icon: MinusCircle },
  REVERSED: { label: 'Reversed', colorClass: 'text-red-700', Icon: RotateCcw },
  REVERSAL_REJECTED: { label: 'Reversal Rejected', colorClass: 'text-red-700', Icon: XCircle },
  CORRECTED: { label: 'Corrected', colorClass: 'text-slate-500', Icon: CheckCircle2 },
  REJECTED: { label: 'Rejected', colorClass: 'text-red-700', Icon: XCircle },
  FAILED: { label: 'Failed', colorClass: 'text-red-700', Icon: AlertCircle },
  RESTORED: { label: 'Restored', colorClass: 'text-blue-700', Icon: CheckCircle2 },
};

export const StatusText: React.FC<{ status: string; showIcon?: boolean }> = ({ status, showIcon = true }) => {
  const cfg = STATUS_MAP[status] || { label: status, colorClass: 'text-slate-700', Icon: MinusCircle };
  const Icon = cfg.Icon;
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${cfg.colorClass}`}>
      {showIcon && <Icon className="w-3.5 h-3.5 shrink-0" />}
      <span>{cfg.label}</span>
    </span>
  );
};
