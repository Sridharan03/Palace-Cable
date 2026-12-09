import React, { useCallback, useEffect, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Ticket,
} from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatDateDDMMYYYY, formatDateTimeIST, formatINR } from '../../shared/date.ts';
import {
  WHATSAPP_TEMPLATES,
  formatIndianWhatsAppNumber,
  type WhatsAppCustomerContext,
  type WhatsAppTemplateId,
} from '../../shared/whatsapp.ts';
import { WhatsAppComposerModal } from '../../components/WhatsAppComposerModal.tsx';
import { StatusText } from '../../components/ui/StatusText.tsx';

interface ClickToChatCustomerRow {
  id: number;
  customerCode: string;
  name: string;
  mobile: string;
  formattedPhone: string | null;
  area: string;
  cableEnabled: boolean;
  internetEnabled: boolean;
  serviceLabel: string;
  monthlyBillPaise: number;
  remainingDuePaise: number;
  dueDateText: string | null;
  lastPaymentAmountPaise: number | null;
  lastPaymentMethod: string | null;
  lastPaymentDateText: string | null;
  receiptNumber: string | null;
}

interface RollingDueCustomerItem {
  id: number;
  customerCode: string;
  name: string;
  mobile: string;
  normalizedPhone: string | null;
  area: string;
  whatsappConsent: boolean;
  lastPaymentDate: string | null;
  lastPaymentAmountPaise: number | null;
  lastPaymentMethod: string | null;
  nextPaymentDueDate: string;
  lastPaymentFormatted: string;
  nextPaymentDueFormatted: string;
  dueIsoDate: string;
  dueBucket: 'OVERDUE' | 'DUE_TODAY' | 'DUE_SOON' | 'DUE_IN_3_DAYS';
  monthlyChargePaise: number;
  remainingDuePaise: number;
  serviceLabel: string;
  messageText: string;
  clickToChatUrl: string | null;
}

interface RollingDueRemindersResponse {
  businessName: string;
  todayIstDate: string;
  threeDaysIstDate: string;
  dueToday: RollingDueCustomerItem[];
  dueIn3Days: RollingDueCustomerItem[];
  upcomingCollectionDue: RollingDueCustomerItem[];
  activeCustomersWithRollingCycle: number;
  optedInWithRollingCycle: number;
}

interface SupportTicketRow {
  id: number;
  ticketNumber: string;
  phone: string;
  customerName: string;
  subject: string;
  description: string;
  category: string;
  priority: string;
  status: string;
  source: string;
  resolutionNote: string | null;
  createdAt: string;
  updatedAt: string;
  customer: { id: number; customerCode: string; name: string; area: string; mobile: string } | null;
}

export const WhatsAppPage: React.FC = () => {
  const [tab, setTab] = useState<'composer' | 'due' | 'tickets'>('composer');
  const [areas, setAreas] = useState<string[]>([]);
  const [customers, setCustomers] = useState<ClickToChatCustomerRow[]>([]);
  const [rollingDue, setRollingDue] = useState<RollingDueRemindersResponse | null>(null);
  const [tickets, setTickets] = useState<SupportTicketRow[]>([]);
  const [businessName, setBusinessName] = useState('CableNet Manager');

  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Composer directory filters & template preset
  const [selectedTemplate, setSelectedTemplate] = useState<WhatsAppTemplateId>('MONTHLY_REMINDER');
  const [outageEtaText, setOutageEtaText] = useState(
    'Our technical team is working to restore services within 2 hours.'
  );
  const [search, setSearch] = useState('');
  const [areaFilter, setAreaFilter] = useState('ALL');
  const [serviceFilter, setServiceFilter] = useState('ALL');
  const [dueOnly, setDueOnly] = useState(false);

  // Composer modal state
  const [composerCustomer, setComposerCustomer] = useState<WhatsAppCustomerContext | null>(null);
  const [composerTemplate, setComposerTemplate] = useState<WhatsAppTemplateId>('MONTHLY_REMINDER');

  // Support tickets state
  const [ticketFilter, setTicketFilter] = useState('ALL');
  const [showNewTicket, setShowNewTicket] = useState(false);
  const [newTicketForm, setNewTicketForm] = useState({
    customerName: '',
    phone: '',
    subject: '',
    description: '',
    category: 'NO_SIGNAL' as 'NO_SIGNAL' | 'BILLING' | 'SLOW_INTERNET' | 'BOX_ISSUE' | 'GENERAL',
    priority: 'NORMAL' as 'NORMAL' | 'HIGH',
  });
  const [creatingTicket, setCreatingTicket] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        area: areaFilter,
        service: serviceFilter,
        search: search.trim(),
        dueOnly: String(dueOnly),
      });

      const [areasRes, directoryRes, rollingRes, ticketsRes] = await Promise.all([
        apiFetch<{ areas: string[] }>('/api/customers/areas'),
        apiFetch<{ businessName: string; customers: ClickToChatCustomerRow[] }>(
          `/api/whatsapp/click-to-chat-customers?${qs.toString()}`
        ),
        apiFetch<RollingDueRemindersResponse>(`/api/whatsapp/rolling-due-reminders?service=${encodeURIComponent(serviceFilter)}`),
        apiFetch<{ tickets: SupportTicketRow[] }>(`/api/whatsapp/tickets?status=${ticketFilter}`),
      ]);

      setAreas(areasRes.areas || []);
      setBusinessName(directoryRes.businessName || rollingRes.businessName || 'CableNet Manager');
      setCustomers(directoryRes.customers || []);
      setRollingDue(rollingRes);
      setTickets(ticketsRes.tickets || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load WhatsApp Click-to-Chat data');
    } finally {
      setLoading(false);
    }
  }, [areaFilter, serviceFilter, search, dueOnly, ticketFilter]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const openComposerForDirectoryCustomer = (c: ClickToChatCustomerRow, tpl?: WhatsAppTemplateId) => {
    setComposerTemplate(tpl || selectedTemplate);
    setComposerCustomer({
      id: c.id,
      customerCode: c.customerCode,
      name: c.name,
      mobile: c.mobile,
      area: c.area,
      remainingDuePaise: c.remainingDuePaise,
      monthlyBillPaise: c.monthlyBillPaise,
      dueDateText: c.dueDateText,
      lastPaymentAmountPaise: c.lastPaymentAmountPaise,
      lastPaymentMethod: c.lastPaymentMethod,
      lastPaymentDateText: c.lastPaymentDateText,
      receiptNumber: c.receiptNumber,
      serviceLabel: c.serviceLabel,
      outageEtaText,
    });
  };

  const openComposerForRollingItem = (item: RollingDueCustomerItem) => {
    setComposerTemplate('MONTHLY_REMINDER');
    setComposerCustomer({
      id: item.id,
      customerCode: item.customerCode,
      name: item.name,
      mobile: item.mobile,
      area: item.area,
      remainingDuePaise: item.remainingDuePaise,
      monthlyBillPaise: item.monthlyChargePaise,
      dueDateText: item.nextPaymentDueFormatted,
      lastPaymentAmountPaise: item.lastPaymentAmountPaise,
      lastPaymentMethod: item.lastPaymentMethod,
      lastPaymentDateText: item.lastPaymentFormatted,
      serviceLabel: item.serviceLabel,
    });
  };

  const openComposerForTicket = (t: SupportTicketRow) => {
    setComposerTemplate('GENERAL_MESSAGE');
    setComposerCustomer({
      id: t.customer?.id,
      customerCode: t.customer?.customerCode || t.ticketNumber,
      name: t.customer?.name || t.customerName,
      mobile: t.customer?.mobile || t.phone,
      area: t.customer?.area || undefined,
      outageEtaText: `Regarding ticket ${t.ticketNumber} (${t.subject}): `,
    });
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingTicket(true);
    setError('');
    setNotice('');
    try {
      await apiFetch('/api/whatsapp/tickets', {
        method: 'POST',
        body: JSON.stringify(newTicketForm),
      });
      setNotice('Support ticket logged.');
      setShowNewTicket(false);
      setNewTicketForm({
        customerName: '',
        phone: '',
        subject: '',
        description: '',
        category: 'NO_SIGNAL',
        priority: 'NORMAL',
      });
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create support ticket');
    } finally {
      setCreatingTicket(false);
    }
  };

  const handleTicketStatus = async (
    ticketId: number,
    status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED'
  ) => {
    setError('');
    try {
      await apiFetch(`/api/whatsapp/tickets/${ticketId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setNotice(`Ticket status updated to ${status}.`);
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update ticket status');
    }
  };

  const openTicketCount = tickets.filter((t) => t.status === 'OPEN' || t.status === 'IN_PROGRESS').length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">WhatsApp Click-to-Chat &amp; Customer Support</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {businessName} · Prepare editable WhatsApp messages using customer numbers (auto-formatted with country code{' '}
            <code className="font-mono font-semibold">91</code>) and open WhatsApp / WhatsApp Web manually. No messages
            are ever sent automatically.
          </p>
        </div>

        <button
          type="button"
          onClick={loadAll}
          className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {notice && (
        <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">{error}</div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          { id: 'composer' as const, label: `Click-to-Chat Directory (${customers.length})`, Icon: MessageSquare },
          {
            id: 'due' as const,
            label: `30-Day Due Reminders (${rollingDue?.upcomingCollectionDue?.length ?? 0})`,
            Icon: CalendarClock,
          },
          { id: 'tickets' as const, label: `Customer Complaints (${openTicketCount})`, Icon: Ticket },
        ].map((item) => {
          const Icon = item.Icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                active ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {tab === 'composer' && (
        <div className="space-y-5">
          {/* Template Preset & Filters */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">1. Choose Default Message Template</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Select a template to prefill when clicking WhatsApp on any customer below. You can still switch
                  templates and edit every word before opening WhatsApp.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {WHATSAPP_TEMPLATES.map((tpl) => {
                const active = selectedTemplate === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => setSelectedTemplate(tpl.id)}
                    className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-950'
                        : 'bg-slate-50/70 border-slate-200 text-slate-800 hover:bg-slate-100'
                    }`}
                  >
                    <div className="text-xs font-bold">{tpl.label}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{tpl.description}</div>
                  </button>
                );
              })}
            </div>

            {selectedTemplate === 'OUTAGE_MAINTENANCE' && (
              <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 space-y-1.5">
                <label className="block text-xs font-semibold text-amber-950">
                  Outage / Maintenance Update Note (Prefilled in Outage Template)
                </label>
                <input
                  type="text"
                  value={outageEtaText}
                  onChange={(e) => setOutageEtaText(e.target.value)}
                  placeholder="e.g. Service restoration expected within 2 hours."
                  className="w-full px-3 py-2 text-xs bg-white border border-amber-300 rounded-lg"
                />
              </div>
            )}

            <div className="pt-2 border-t border-slate-100 grid grid-cols-1 md:grid-cols-4 gap-3 items-center">
              <div className="relative md:col-span-2">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search customer name, code, mobile or area..."
                  className="w-full pl-8 pr-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <select
                value={areaFilter}
                onChange={(e) => setAreaFilter(e.target.value)}
                className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="ALL">All Areas</option>
                {areas.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-3">
                <select
                  value={serviceFilter}
                  onChange={(e) => setServiceFilter(e.target.value)}
                  className="flex-1 px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="ALL">All Services</option>
                  <option value="CABLE">Cable TV</option>
                  <option value="INTERNET">Internet</option>
                  <option value="BOTH">Cable + Internet</option>
                </select>
                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 whitespace-nowrap cursor-pointer">
                  <input
                    type="checkbox"
                    checked={dueOnly}
                    onChange={(e) => setDueOnly(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600"
                  />
                  Due &gt; ₹0
                </label>
              </div>
            </div>
          </div>

          {/* Customer Directory Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">
                2. Active Customers ({customers.length})
              </h2>
              <span className="text-[11px] text-slate-500">
                Indian numbers auto-formatted as <code className="font-mono">91XXXXXXXXXX</code>
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider">
                  <tr>
                    <th className="px-4 py-3 text-left">Customer</th>
                    <th className="px-4 py-3 text-left">Saved Mobile &amp; wa.me</th>
                    <th className="px-4 py-3 text-left">Area &amp; Service</th>
                    <th className="px-4 py-3 text-right">Monthly / Due</th>
                    <th className="px-4 py-3 text-left">Last Payment</th>
                    <th className="px-4 py-3 text-right">WhatsApp Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {customers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                        {loading ? 'Loading customers...' : 'No active customers match the current filter.'}
                      </td>
                    </tr>
                  ) : (
                    customers.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900">{c.name}</div>
                          <div className="font-mono text-[11px] text-slate-500">{c.customerCode}</div>
                        </td>
                        <td className="px-4 py-3 font-mono">
                          <div className="text-slate-900">{c.mobile || '—'}</div>
                          {c.formattedPhone ? (
                            <div className="text-[11px] text-emerald-700">wa.me/{c.formattedPhone}</div>
                          ) : (
                            <div className="text-[11px] text-amber-700">Enter mobile in composer</div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="text-slate-800">{c.area}</div>
                          <div className="text-[11px] text-slate-500">{c.serviceLabel}</div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono">
                          <div className="text-slate-600">{formatINR(c.monthlyBillPaise)}/mo</div>
                          <div
                            className={`font-semibold ${
                              c.remainingDuePaise > 0 ? 'text-red-700' : 'text-emerald-700'
                            }`}
                          >
                            Due: {formatINR(c.remainingDuePaise)}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-[11px] text-slate-600">
                          {c.lastPaymentAmountPaise != null ? (
                            <>
                              <div className="font-mono font-semibold text-slate-800">
                                {formatINR(c.lastPaymentAmountPaise)} ({c.lastPaymentMethod || 'PAID'})
                              </div>
                              <div className="text-slate-500">{c.lastPaymentDateText || '—'}</div>
                            </>
                          ) : (
                            <span className="text-slate-400">No recent payment</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => openComposerForDirectoryCustomer(c)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 cursor-pointer"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            Compose WhatsApp
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'due' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Rolling 30-Day Cycle Reminders (Click-to-Chat)
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Shows active customers whose 30-day rolling payment due date is overdue, <strong>today</strong>, or
                  within the <strong>next 3 days</strong>. Review or edit the message and press <strong>Send</strong>{' '}
                  manually inside WhatsApp.
                </p>
              </div>
              <div className="text-right text-[11px] text-slate-500 space-y-1.5">
                <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200">
                  {[
                    { id: 'ALL', label: 'All' },
                    { id: 'CABLE', label: 'Cable TV' },
                    { id: 'INTERNET', label: 'Internet' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setServiceFilter(opt.id)}
                      className={`px-2 py-1 text-[11px] font-semibold rounded cursor-pointer ${
                        serviceFilter === opt.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <div>
                  Rolling cycle customers:{' '}
                  <span className="font-mono font-semibold text-slate-800">
                    {rollingDue?.activeCustomersWithRollingCycle ?? 0}
                  </span>
                </div>
                {rollingDue && (
                  <div className="font-mono">
                    Today (IST): {formatDateDDMMYYYY(`${rollingDue.todayIstDate}T12:00:00+05:30`)} · +3 Days:{' '}
                    {formatDateDDMMYYYY(`${rollingDue.threeDaysIstDate}T12:00:00+05:30`)}
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {[
                {
                  key: 'due-today',
                  title: 'Due today',
                  emptyText: 'No active customers have a rolling 30-day due date today.',
                  rows: rollingDue?.dueToday ?? [],
                  accentClass: 'border-red-200 bg-red-50/40',
                  countClass: 'text-red-700',
                },
                {
                  key: 'due-3-days',
                  title: 'Due in 3 days',
                  emptyText: 'No active customers have a rolling 30-day due date in 3 days.',
                  rows: rollingDue?.dueIn3Days ?? [],
                  accentClass: 'border-amber-200 bg-amber-50/40',
                  countClass: 'text-amber-800',
                },
              ].map((section) => (
                <div key={section.key} className={`rounded-xl border ${section.accentClass} p-4 space-y-3`}>
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-800">{section.title}</h3>
                    <span className={`font-mono text-xs font-bold ${section.countClass}`}>
                      {section.rows.length} customer{section.rows.length === 1 ? '' : 's'}
                    </span>
                  </div>

                  {section.rows.length === 0 ? (
                    <p className="text-xs text-slate-500 py-3">{section.emptyText}</p>
                  ) : (
                    <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                      {section.rows.map((item) => (
                        <div
                          key={item.id}
                          className="bg-white border border-slate-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-2"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-semibold text-slate-900 truncate">{item.name}</span>
                              <span className="font-mono text-[11px] text-slate-500">{item.customerCode}</span>
                            </div>
                            <p className="text-[11px] text-slate-500 font-mono">
                              {item.mobile} · {item.area} · {item.serviceLabel}
                            </p>
                            <p className="text-[11px] text-slate-600">
                              Due: <span className="font-mono font-semibold">{item.nextPaymentDueFormatted}</span>
                              {item.remainingDuePaise > 0 && (
                                <>
                                  {' '}
                                  · Balance:{' '}
                                  <span className="font-mono font-semibold text-red-700">
                                    {formatINR(item.remainingDuePaise)}
                                  </span>
                                </>
                              )}
                            </p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => openComposerForRollingItem(item)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                              Edit
                            </button>
                            {item.clickToChatUrl ? (
                              <a
                                href={item.clickToChatUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                WhatsApp
                              </a>
                            ) : (
                              <span className="text-[11px] text-amber-700">Invalid phone</span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* All Overdue + Upcoming 3 Days */}
            {(rollingDue?.upcomingCollectionDue?.length ?? 0) > 0 && (
              <div className="pt-3 border-t border-slate-100 space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                  All Overdue &amp; Upcoming 3-Day Rolling Dues ({rollingDue?.upcomingCollectionDue.length})
                </h3>
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px]">
                      <tr>
                        <th className="px-3.5 py-2.5 text-left">Customer</th>
                        <th className="px-3.5 py-2.5 text-left">Mobile</th>
                        <th className="px-3.5 py-2.5 text-left">Due Date</th>
                        <th className="px-3.5 py-2.5 text-right">Due Balance</th>
                        <th className="px-3.5 py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {rollingDue!.upcomingCollectionDue.map((item) => (
                        <tr key={item.id} className="hover:bg-slate-50">
                          <td className="px-3.5 py-2.5">
                            <span className="font-semibold text-slate-900">{item.name}</span>{' '}
                            <span className="font-mono text-[11px] text-slate-500">({item.customerCode})</span>
                            <div className="text-[11px] text-slate-500">{item.area}</div>
                          </td>
                          <td className="px-3.5 py-2.5 font-mono text-slate-700">{item.mobile}</td>
                          <td className="px-3.5 py-2.5 font-mono">
                            <span
                              className={
                                item.dueBucket === 'OVERDUE' || item.dueBucket === 'DUE_TODAY'
                                  ? 'font-semibold text-red-700'
                                  : 'text-amber-800'
                              }
                            >
                              {item.nextPaymentDueFormatted} ({item.dueBucket.replace(/_/g, ' ')})
                            </span>
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-mono font-semibold text-slate-900">
                            {formatINR(item.remainingDuePaise)}
                          </td>
                          <td className="px-3.5 py-2.5 text-right">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => openComposerForRollingItem(item)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 cursor-pointer"
                              >
                                <MessageSquare className="w-3.5 h-3.5" />
                                Compose
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'tickets' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {['ALL', 'OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'].map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setTicketFilter(st)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
                    ticketFilter === st
                      ? 'bg-slate-900 text-white'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setShowNewTicket((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Log Complaint Ticket
            </button>
          </div>

          {showNewTicket && (
            <form
              onSubmit={handleCreateTicket}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
            >
              <h3 className="text-sm font-semibold text-slate-900">New Customer Support Ticket</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Customer Name"
                  value={newTicketForm.customerName}
                  onChange={(e) => setNewTicketForm({ ...newTicketForm, customerName: e.target.value })}
                  className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
                <input
                  type="text"
                  required
                  placeholder="Mobile (e.g. 9876543210)"
                  value={newTicketForm.phone}
                  onChange={(e) => setNewTicketForm({ ...newTicketForm, phone: e.target.value })}
                  className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
                <select
                  value={newTicketForm.category}
                  onChange={(e) =>
                    setNewTicketForm({
                      ...newTicketForm,
                      category: e.target.value as typeof newTicketForm.category,
                    })
                  }
                  className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="NO_SIGNAL">No Signal</option>
                  <option value="SLOW_INTERNET">Slow Internet</option>
                  <option value="BOX_ISSUE">Set-Top Box Issue</option>
                  <option value="BILLING">Billing Query</option>
                  <option value="GENERAL">General</option>
                </select>
                <select
                  value={newTicketForm.priority}
                  onChange={(e) =>
                    setNewTicketForm({
                      ...newTicketForm,
                      priority: e.target.value as typeof newTicketForm.priority,
                    })
                  }
                  className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="NORMAL">Normal Priority</option>
                  <option value="HIGH">High Priority</option>
                </select>
              </div>
              <input
                type="text"
                required
                placeholder="Subject (e.g. No cable signal in Ward 4)"
                value={newTicketForm.subject}
                onChange={(e) => setNewTicketForm({ ...newTicketForm, subject: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
              <textarea
                rows={2}
                required
                placeholder="Complaint details..."
                value={newTicketForm.description}
                onChange={(e) => setNewTicketForm({ ...newTicketForm, description: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewTicket(false)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingTicket}
                  className="px-4 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60 cursor-pointer"
                >
                  {creatingTicket ? 'Saving...' : 'Save Ticket'}
                </button>
              </div>
            </form>
          )}

          {tickets.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
              No support tickets found for the selected filter.
            </div>
          ) : (
            <div className="space-y-3">
              {tickets.map((t) => {
                const formatted = formatIndianWhatsAppNumber(t.customer?.mobile || t.phone);
                return (
                  <div
                    key={t.id}
                    className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-start justify-between gap-4"
                  >
                    <div className="space-y-1 max-w-2xl">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-slate-900">{t.ticketNumber}</span>
                        <StatusText status={t.status} />
                        <span className="text-[11px] font-semibold text-slate-500 uppercase">
                          {t.category} · {t.priority}
                        </span>
                        <span className="text-[11px] text-slate-400 font-mono">
                          {formatDateTimeIST(t.createdAt)}
                        </span>
                      </div>
                      <h3 className="text-sm font-semibold text-slate-900">{t.subject}</h3>
                      <p className="text-xs text-slate-600">{t.description}</p>
                      <p className="text-[11px] text-slate-500">
                        Customer: <span className="font-medium text-slate-800">{t.customerName}</span> ·{' '}
                        <span className="font-mono">{t.phone}</span>
                        {formatted && (
                          <span className="text-emerald-700 font-mono ml-2">wa.me/{formatted}</span>
                        )}
                      </p>
                      {t.resolutionNote && (
                        <p className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-2.5 py-1 mt-1">
                          Resolution note: {t.resolutionNote}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openComposerForTicket(t)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 cursor-pointer"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        Reply via WhatsApp
                      </button>
                      {t.status !== 'IN_PROGRESS' && t.status !== 'RESOLVED' && (
                        <button
                          type="button"
                          onClick={() => handleTicketStatus(t.id, 'IN_PROGRESS')}
                          className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                        >
                          In Progress
                        </button>
                      )}
                      {t.status !== 'RESOLVED' && (
                        <button
                          type="button"
                          onClick={() => handleTicketStatus(t.id, 'RESOLVED')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                          Resolve
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <WhatsAppComposerModal
        open={Boolean(composerCustomer)}
        customer={composerCustomer}
        initialTemplate={composerTemplate}
        onClose={() => setComposerCustomer(null)}
      />
    </div>
  );
};
