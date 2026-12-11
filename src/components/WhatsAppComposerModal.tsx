import React, { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, MessageSquare, RotateCcw, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import {
  WHATSAPP_TEMPLATES,
  buildWhatsAppClickToChatUrl,
  buildWhatsAppTemplateMessage,
  formatIndianWhatsAppNumber,
  type WhatsAppCustomerContext,
  type WhatsAppTemplateId,
} from '../shared/whatsapp.ts';

interface WhatsAppComposerModalProps {
  open: boolean;
  customer: WhatsAppCustomerContext | null;
  initialTemplate?: WhatsAppTemplateId;
  onClose: () => void;
}

export const WhatsAppComposerModal: React.FC<WhatsAppComposerModalProps> = ({
  open,
  customer,
  initialTemplate = 'MONTHLY_REMINDER',
  onClose,
}) => {
  const { business } = useAuth();
  const businessName = business?.businessName || 'CableNet Manager';

  const [templateId, setTemplateId] = useState<WhatsAppTemplateId>(initialTemplate);
  const [phoneInput, setPhoneInput] = useState('');
  const [message, setMessage] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open || !customer) return;
    setTemplateId(initialTemplate);
    setPhoneInput(customer.mobile || '');
    setMessage(buildWhatsAppTemplateMessage(initialTemplate, customer, businessName));
    setCopied(false);
  }, [open, customer, initialTemplate, businessName]);

  if (!open || !customer) return null;

  const formattedPhone = formatIndianWhatsAppNumber(phoneInput);
  const waUrl = buildWhatsAppClickToChatUrl(phoneInput, message);

  const handleSelectTemplate = (nextId: WhatsAppTemplateId) => {
    setTemplateId(nextId);
    setMessage(buildWhatsAppTemplateMessage(nextId, customer, businessName));
  };

  const handleCopyMessage = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-emerald-50/50">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <MessageSquare className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 truncate">
                WhatsApp Click-to-Chat · {customer.name}
              </h3>
              <p className="text-[11px] text-slate-500 font-mono truncate">
                {customer.customerCode || 'Customer'}
                {customer.area ? ` · ${customer.area}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg hover:bg-slate-100 cursor-pointer"
            aria-label="Close WhatsApp composer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
          {(customer.remainingDuePaise ?? 0) > 0 && (
            <div className="rounded-xl border border-red-200 bg-red-50/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="space-y-0.5">
                <span className="font-bold text-red-800">
                  {customer.pendingMonthsCount && customer.pendingMonthsCount > 0
                    ? `${customer.pendingMonthsCount} ${customer.pendingMonthsCount === 1 ? 'Month' : 'Months'} Pending`
                    : 'Pending Payment'}
                </span>
                {customer.pendingMonthsLabels && customer.pendingMonthsLabels.length > 0 && (
                  <p className="text-[11px] font-mono text-red-700">
                    {customer.pendingMonthsLabels.join(' · ')}
                  </p>
                )}
              </div>
              <span className="font-mono font-bold text-red-800 text-sm">
                ₹{Math.round((customer.remainingDuePaise || 0) / 100).toLocaleString('en-IN')} Due
              </span>
            </div>
          )}

          {/* Recipient Mobile Formatting Check */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-700">Customer Mobile Number</label>
              {formattedPhone ? (
                <span className="text-[11px] font-mono font-semibold text-emerald-700">
                  wa.me/{formattedPhone}
                </span>
              ) : (
                <span className="text-[11px] font-semibold text-red-700">
                  Valid 10-digit Indian mobile required
                </span>
              )}
            </div>
            <input
              type="text"
              value={phoneInput}
              onChange={(e) => setPhoneInput(e.target.value)}
              placeholder="e.g. 9876543210 or +91 98765-43210"
              className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
            />
            <p className="text-[11px] text-slate-500">
              Automatically removes spaces, hyphens, and &apos;+&apos;, and formats Indian numbers with country code{' '}
              <code className="font-mono font-semibold">91</code> without duplicating it.
            </p>
          </div>

          {/* Template Picker */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700">Message Template</label>
            <div className="grid grid-cols-2 gap-2">
              {WHATSAPP_TEMPLATES.map((tpl) => {
                const active = templateId === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => handleSelectTemplate(tpl.id)}
                    className={`px-3 py-2 text-left rounded-xl border text-xs transition-colors cursor-pointer ${
                      active
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-950 font-semibold'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div>{tpl.label}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Editable Message */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-700">Message Text (Editable before opening WhatsApp)</label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyMessage}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  {copied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
                <button
                  type="button"
                  onClick={() => setMessage(buildWhatsAppTemplateMessage(templateId, customer, businessName))}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset
                </button>
              </div>
            </div>
            <textarea
              rows={5}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Write or edit your WhatsApp message..."
              className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
            />
            <p className="text-[11px] text-slate-500">
              Clicking &quot;Open WhatsApp&quot; opens WhatsApp / WhatsApp Web with this message pre-filled. Nothing is sent automatically — you review and press <strong>Send</strong> inside WhatsApp.
            </p>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-xl hover:bg-slate-100 cursor-pointer"
          >
            Cancel
          </button>
          {waUrl && message.trim().length > 0 ? (
            <a
              href={waUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setTimeout(onClose, 150)}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 rounded-xl hover:bg-emerald-700"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Open WhatsApp / WhatsApp Web
            </a>
          ) : (
            <span className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-400 bg-slate-200 rounded-xl cursor-not-allowed">
              <ExternalLink className="w-3.5 h-3.5" />
              Open WhatsApp / WhatsApp Web
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
