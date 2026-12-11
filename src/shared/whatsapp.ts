export type WhatsAppTemplateId =
  | 'MONTHLY_REMINDER'
  | 'PAYMENT_CONFIRMATION'
  | 'GENERAL_MESSAGE'
  | 'OUTAGE_MAINTENANCE';

export interface WhatsAppTemplateMeta {
  id: WhatsAppTemplateId;
  label: string;
  shortLabel: string;
  description: string;
}

export const WHATSAPP_TEMPLATES: WhatsAppTemplateMeta[] = [
  {
    id: 'MONTHLY_REMINDER',
    label: 'Monthly Payment Reminder',
    shortLabel: 'Payment Reminder',
    description: 'Remind customer about their monthly bill or pending balance.',
  },
  {
    id: 'PAYMENT_CONFIRMATION',
    label: 'Payment Confirmation',
    shortLabel: 'Payment Confirmation',
    description: 'Confirm a received Cash or UPI payment and receipt details.',
  },
  {
    id: 'GENERAL_MESSAGE',
    label: 'General Customer Message',
    shortLabel: 'General Message',
    description: 'Start a general message prefilled with customer details.',
  },
  {
    id: 'OUTAGE_MAINTENANCE',
    label: 'Service Outage / Maintenance',
    shortLabel: 'Outage / Maintenance',
    description: 'Notify customer about area maintenance or signal restoration.',
  },
];

export interface WhatsAppCustomerContext {
  id?: number;
  customerCode?: string | null;
  name: string;
  mobile?: string | null;
  area?: string | null;
  remainingDuePaise?: number | null;
  monthlyBillPaise?: number | null;
  pendingMonthsCount?: number | null;
  pendingMonthsLabels?: string[] | null;
  dueDateText?: string | null;
  lastPaymentAmountPaise?: number | null;
  lastPaymentMethod?: string | null;
  lastPaymentDateText?: string | null;
  receiptNumber?: string | null;
  serviceLabel?: string | null;
  outageEtaText?: string | null;
}

/**
 * Normalizes Indian mobile numbers to E.164 digits without '+' (e.g. 919876543210)
 * for https://wa.me/<number>. Strips spaces, hyphens, parentheses, '+' signs,
 * and avoids adding '91' twice.
 */
export function formatIndianWhatsAppNumber(rawPhone?: string | null): string | null {
  if (!rawPhone) return null;
  const trimmed = rawPhone.trim();
  if (!trimmed || /^not\s*provided$/i.test(trimmed) || /^n\/a$/i.test(trimmed)) {
    return null;
  }

  let digits = trimmed.replace(/\D/g, '');
  if (!digits) return null;

  // Strip international dialing prefix '00' (e.g., 00919876543210 -> 919876543210)
  if (digits.startsWith('00') && digits.length >= 12) {
    digits = digits.slice(2);
  }

  // Handle +91 0XXXXXXXXXX or 910XXXXXXXXXX (13 digits starting with 910)
  if (digits.length === 13 && digits.startsWith('910')) {
    digits = `91${digits.slice(3)}`;
  }

  // Handle accidental double country code 9191XXXXXXXXXX
  if (digits.length === 14 && digits.startsWith('9191') && /^[6-9]\d{9}$/.test(digits.slice(4))) {
    digits = `91${digits.slice(4)}`;
  }

  // Standard 11-digit Indian number with trunk zero (e.g., 09876543210)
  if (digits.length === 11 && digits.startsWith('0')) {
    return `91${digits.slice(1)}`;
  }

  // Standard 10-digit Indian mobile number -> prefix 91
  if (digits.length === 10) {
    return `91${digits}`;
  }

  // Already has 91 + 10 digits (12 digits total) -> do not prepend 91 again
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits;
  }

  // Any other valid 11-15 digit international number (without leading 0)
  if (digits.length >= 11 && digits.length <= 15 && !digits.startsWith('0')) {
    return digits;
  }

  return null;
}

export function buildWhatsAppClickToChatUrl(
  rawPhone: string | null | undefined,
  message: string
): string | null {
  const formatted = formatIndianWhatsAppNumber(rawPhone);
  if (!formatted) return null;
  const text = message.trim();
  if (!text) return `https://wa.me/${formatted}`;
  return `https://wa.me/${formatted}?text=${encodeURIComponent(text)}`;
}

function formatRupees(paise?: number | null): string | null {
  if (paise == null || !Number.isFinite(paise) || paise <= 0) return null;
  return `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;
}

export function buildWhatsAppTemplateMessage(
  templateId: WhatsAppTemplateId,
  customer: WhatsAppCustomerContext,
  businessName = 'CableNet Manager'
): string {
  const biz = businessName.trim() || 'CableNet Manager';
  const name = customer.name.trim() || 'Customer';
  const codePart = customer.customerCode ? ` (${customer.customerCode})` : '';
  const serviceLabel = customer.serviceLabel?.trim() || 'Cable TV / Internet';
  const areaLabel = customer.area?.trim() || 'your area';

  switch (templateId) {
    case 'MONTHLY_REMINDER': {
      const dueStr = formatRupees(customer.remainingDuePaise);
      const billStr = formatRupees(customer.monthlyBillPaise);
      const pendingCount =
        customer.pendingMonthsCount && customer.pendingMonthsCount > 0
          ? customer.pendingMonthsCount
          : null;
      const monthLabels =
        customer.pendingMonthsLabels && customer.pendingMonthsLabels.length > 0
          ? customer.pendingMonthsLabels.join(', ')
          : null;
      const pendingDurationText = pendingCount
        ? ` Pending duration: ${pendingCount} ${pendingCount === 1 ? 'month' : 'months'}${
            monthLabels ? ` (${monthLabels})` : ''
          }.`
        : '';
      const amountText = dueStr
        ? ` Total payable amount: ${dueStr}.`
        : billStr
        ? ` Monthly bill amount: ${billStr}.`
        : '';
      const dueDateText = customer.dueDateText ? ` Due date: ${customer.dueDateText}.` : '';
      return `Hello ${name}${codePart}, this is a payment reminder from ${biz} for your ${serviceLabel} connection.${pendingDurationText}${amountText}${dueDateText} Kindly pay via Cash or UPI at your convenience. Please ignore if already paid. Thank you!`;
    }

    case 'PAYMENT_CONFIRMATION': {
      const paidStr = formatRupees(customer.lastPaymentAmountPaise);
      const amountPart = paidStr ? ` of ${paidStr}` : '';
      const methodPart = customer.lastPaymentMethod ? ` via ${customer.lastPaymentMethod}` : '';
      const servicePart = customer.serviceLabel?.trim()
        ? ` for your ${customer.serviceLabel.trim()} connection`
        : '';
      const receiptPart = customer.receiptNumber ? ` (Receipt: ${customer.receiptNumber})` : '';
      const datePart = customer.lastPaymentDateText ? ` on ${customer.lastPaymentDateText}` : '';
      const remainingStr = formatRupees(customer.remainingDuePaise);
      const remainingPart = remainingStr
        ? ` Remaining balance: ${remainingStr}.`
        : customer.remainingDuePaise === 0
        ? ' Your current balance is ₹0 (Paid).'
        : '';
      return `Hello ${name}${codePart}, thank you for your payment${amountPart}${methodPart}${servicePart}${receiptPart}${datePart} to ${biz}.${remainingPart} Thank you for choosing us!`;
    }

    case 'OUTAGE_MAINTENANCE': {
      const eta =
        customer.outageEtaText?.trim() ||
        'Our technical team is working to restore services as soon as possible.';
      return `Hello ${name}${codePart}, service update from ${biz}: ${serviceLabel} service in ${areaLabel} is currently experiencing temporary maintenance / outage. ${eta} We regret the inconvenience and appreciate your patience.`;
    }

    case 'GENERAL_MESSAGE':
    default: {
      return `Hello ${name}${codePart}, greetings from ${biz}. `;
    }
  }
}
