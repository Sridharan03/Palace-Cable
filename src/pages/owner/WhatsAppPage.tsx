import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  MessageSquare,
  RefreshCw,
  Send,
  Settings2,
  Ticket,
} from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatDateDDMMYYYY, formatDateTimeIST, formatINR, getISTParts } from '../../shared/date.ts';
import { StatusText } from '../../components/ui/StatusText.tsx';

interface WhatsAppConfigResponse {
  env: {
    hasAccessToken: boolean;
    hasPhoneNumberId: boolean;
    isPhoneNumberIdNumeric?: boolean;
    hasVerifyToken: boolean;
    hasAppSecret: boolean;
    isSendConfigured: boolean;
    isWebhookConfigured: boolean;
    apiVersion: string;
    isApiVersionValid?: boolean;
    schedulerEnabled?: boolean;
    schedulerHourIST?: number;
  };
  scheduler?: {
    envEnabled: boolean;
    hourIST: number;
    isRunningTick: boolean;
    lastRunAt: string | null;
    lastNote: string;
  };
  consentStats?: {
    activeCustomers: number;
    optedInCustomers: number;
  };
  webhookUrl: string;
  settings: {
    whatsappEnabled: boolean;
    whatsappBusinessNumber: string;
    whatsappAutoReceipt: boolean;
    whatsappAutoBillReminder: boolean;
    whatsappAutoWelcome: boolean;
    whatsappAutoComplaintAck: boolean;
    whatsappDefaultLanguage: string;
    whatsappAutoReplyText: string;
  };
}

interface WhatsAppConnectionTestResult {
  ok: boolean;
  checkedAt: string;
  apiVersion: string;
  savedBusinessNumber: string;
  numberMatchesSaved: boolean | null;
  meta?: {
    phoneNumberId: string;
    displayPhoneNumber: string | null;
    verifiedName: string | null;
    qualityRating: string | null;
    codeVerificationStatus: string | null;
    nameStatus: string | null;
  };
  errorCode?: string;
  metaErrorCode?: number | null;
  metaErrorSubcode?: number | null;
  title?: string;
  explanation?: string;
  rawMetaMessage?: string;
}

interface WhatsAppMessageRow {
  id: number;
  direction: string;
  phone: string;
  templateName: string | null;
  messageType: string;
  bodyPreview: string;
  documentFilename?: string | null;
  metaMessageId: string | null;
  status: string;
  errorMessage: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
  readAt: string | null;
  createdAt: string;
  customer: { id: number; customerCode: string; name: string; area: string } | null;
}

interface SimpleCustomerOption {
  id: number;
  customerCode: string;
  name: string;
  mobile: string;
  whatsappConsent: boolean;
}

interface RollingDueCustomerItem {
  id: number;
  customerCode: string;
  name: string;
  mobile: string;
  normalizedPhone: string | null;
  area: string;
  lastPaymentDate: string | null;
  nextPaymentDueDate: string;
  lastPaymentFormatted: string;
  nextPaymentDueFormatted: string;
  monthlyChargePaise: number;
  remainingDuePaise: number;
  messageText: string;
  clickToChatUrl: string | null;
}

interface RollingDueRemindersResponse {
  todayIstDate: string;
  threeDaysIstDate: string;
  dueToday: RollingDueCustomerItem[];
  dueIn3Days: RollingDueCustomerItem[];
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
  const [tab, setTab] = useState<'settings' | 'broadcasts' | 'tickets' | 'logs'>('settings');
  const [config, setConfig] = useState<WhatsAppConfigResponse | null>(null);
  const [areas, setAreas] = useState<string[]>([]);
  const [messages, setMessages] = useState<WhatsAppMessageRow[]>([]);
  const [counts, setCounts] = useState<Array<{ status: string; _count: { id: number } }>>([]);
  const [tickets, setTickets] = useState<SupportTicketRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  // Settings form state
  const [whatsappEnabled, setWhatsappEnabled] = useState(false);
  const [whatsappBusinessNumber, setWhatsappBusinessNumber] = useState('');
  const [whatsappAutoReceipt, setWhatsappAutoReceipt] = useState(true);
  const [whatsappAutoBillReminder, setWhatsappAutoBillReminder] = useState(false);
  const [whatsappAutoWelcome, setWhatsappAutoWelcome] = useState(false);
  const [whatsappAutoComplaintAck, setWhatsappAutoComplaintAck] = useState(true);
  const [whatsappDefaultLanguage, setWhatsappDefaultLanguage] = useState('en');
  const [whatsappAutoReplyText, setWhatsappAutoReplyText] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [testingConnection, setTestingConnection] = useState(false);
  const [connectionTestResult, setConnectionTestResult] = useState<WhatsAppConnectionTestResult | null>(null);

  // Broadcast / Send state
  const [billMonth, setBillMonth] = useState(getISTParts().yearMonth);
  const [billTemplate, setBillTemplate] = useState<'monthly_bill' | 'payment_reminder'>('monthly_bill');
  const [testCustomerId, setTestCustomerId] = useState<string>('');
  const [customerOptions, setCustomerOptions] = useState<SimpleCustomerOption[]>([]);
  const [outageService, setOutageService] = useState<'CABLE' | 'INTERNET' | 'BOTH'>('CABLE');
  const [outageArea, setOutageArea] = useState('ALL');
  const [outageUpdate, setOutageUpdate] = useState('Service restoration expected within 2 hours');
  const [renewalDays, setRenewalDays] = useState(7);
  const [manualPhone, setManualPhone] = useState('');
  const [manualTemplate, setManualTemplate] = useState('payment_reminder');
  const [manualParams, setManualParams] = useState('Customer Name,Current Month,300,10/12/2026');
  const [rollingDue, setRollingDue] = useState<RollingDueRemindersResponse | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  // Ticket filters & reply state
  const [ticketFilter, setTicketFilter] = useState('ALL');
  const [replyTarget, setReplyTarget] = useState<SupportTicketRow | null>(null);
  const [replyMessage, setReplyMessage] = useState('');
  const [replyStatus, setReplyStatus] = useState<'IN_PROGRESS' | 'RESOLVED'>('RESOLVED');

  // Delivery Log filters
  const [logStatusFilter, setLogStatusFilter] = useState('ALL');
  const [logDirectionFilter, setLogDirectionFilter] = useState('ALL');
  const [logSearch, setLogSearch] = useState('');

  const loadAll = async () => {
    setLoading(true);
    setError('');
    try {
      const [cfgRes, areasRes, msgsRes, tktRes, custRes, rollingRes] = await Promise.all([
        apiFetch<WhatsAppConfigResponse>('/api/whatsapp/config'),
        apiFetch<{ areas: string[] }>('/api/customers/areas'),
        apiFetch<{ messages: WhatsAppMessageRow[]; counts: Array<{ status: string; _count: { id: number } }> }>(
          `/api/whatsapp/messages?status=${logStatusFilter}&direction=${logDirectionFilter}&search=${encodeURIComponent(logSearch)}`
        ),
        apiFetch<{ tickets: SupportTicketRow[] }>(`/api/whatsapp/tickets?status=${ticketFilter}`),
        apiFetch<{ customers: SimpleCustomerOption[] }>('/api/customers?status=ACTIVE&pageSize=250'),
        apiFetch<RollingDueRemindersResponse>('/api/whatsapp/rolling-due-reminders'),
      ]);
      setConfig(cfgRes);
      setWhatsappEnabled(cfgRes.settings.whatsappEnabled);
      setWhatsappBusinessNumber(cfgRes.settings.whatsappBusinessNumber || '');
      setWhatsappAutoReceipt(cfgRes.settings.whatsappAutoReceipt);
      setWhatsappAutoBillReminder(cfgRes.settings.whatsappAutoBillReminder);
      setWhatsappAutoWelcome(cfgRes.settings.whatsappAutoWelcome);
      setWhatsappAutoComplaintAck(cfgRes.settings.whatsappAutoComplaintAck);
      setWhatsappDefaultLanguage(cfgRes.settings.whatsappDefaultLanguage);
      setWhatsappAutoReplyText(cfgRes.settings.whatsappAutoReplyText);
      setAreas(areasRes.areas);
      setMessages(msgsRes.messages);
      setCounts(msgsRes.counts);
      setTickets(tktRes.tickets);
      setCustomerOptions(custRes.customers || []);
      setRollingDue(rollingRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load WhatsApp integration data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [logStatusFilter, logDirectionFilter, ticketFilter]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setNotice('');
    setError('');
    try {
      await apiFetch('/api/whatsapp/config', {
        method: 'PUT',
        body: JSON.stringify({
          whatsappEnabled,
          whatsappBusinessNumber,
          whatsappAutoReceipt,
          whatsappAutoBillReminder,
          whatsappAutoWelcome,
          whatsappAutoComplaintAck,
          whatsappDefaultLanguage,
          whatsappAutoReplyText,
        }),
      });
      setNotice('WhatsApp automation settings saved.');
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleTestConnection = async () => {
    setTestingConnection(true);
    setError('');
    try {
      const res = await apiFetch<WhatsAppConnectionTestResult>('/api/whatsapp/test-connection', {
        method: 'POST',
      });
      setConnectionTestResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to test WhatsApp connection');
    } finally {
      setTestingConnection(false);
    }
  };

  const handleCopyWebhook = async () => {
    if (!config?.webhookUrl) return;
    await navigator.clipboard.writeText(config.webhookUrl).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleSendBills = async (singleCustomerOnly = false) => {
    setBusyAction(true);
    setNotice('');
    setError('');
    try {
      const chosenId = singleCustomerOnly && testCustomerId ? Number(testCustomerId) : undefined;
      if (singleCustomerOnly && !chosenId) {
        setError('Please select a customer first to run a single-customer test send.');
        setBusyAction(false);
        return;
      }
      const res = await apiFetch<{ totalTargeted: number; sent: number; skipped: number; failed: number }>(
        '/api/whatsapp/bill-reminders',
        {
          method: 'POST',
          body: JSON.stringify({
            accountingMonth: billMonth,
            templateName: billTemplate,
            ...(chosenId ? { customerId: chosenId } : {}),
          }),
        }
      );
      setNotice(
        `${chosenId ? 'Single-customer test' : 'Bill reminder run'} complete (${billTemplate}): ${res.sent} sent, ${res.skipped} skipped (consent/phone/duplicate), ${res.failed} failed out of ${res.totalTargeted} targeted.`
      );
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send bill reminders');
    } finally {
      setBusyAction(false);
    }
  };

  const handleRunSchedulerNow = async () => {
    setBusyAction(true);
    setNotice('');
    setError('');
    try {
      const res = await apiFetch<{ result: { skipped?: boolean; reason?: string; executed?: string; sent?: number } }>(
        '/api/whatsapp/scheduler/run',
        { method: 'POST' }
      );
      setNotice(
        res.result.skipped
          ? `Scheduler check: ${res.result.reason}`
          : `Scheduler executed (${res.result.executed}): ${res.result.sent ?? 0} sent.`
      );
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to run scheduler check');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSendRenewals = async () => {
    setBusyAction(true);
    setNotice('');
    setError('');
    try {
      const res = await apiFetch<{ totalTargeted: number; sent: number; skipped: number; failed: number }>(
        '/api/whatsapp/renewal-reminders',
        { method: 'POST', body: JSON.stringify({ daysAhead: renewalDays }) }
      );
      setNotice(`Renewal reminders: ${res.sent} sent, ${res.skipped} skipped, ${res.failed} failed out of ${res.totalTargeted} targeted.`);
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send renewal reminders');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSendOutage = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction(true);
    setNotice('');
    setError('');
    try {
      const res = await apiFetch<{ totalTargeted: number; sent: number; skipped: number; failed: number }>(
        '/api/whatsapp/outage-alert',
        {
          method: 'POST',
          body: JSON.stringify({ service: outageService, area: outageArea, expectedUpdate: outageUpdate }),
        }
      );
      setNotice(`Outage alert (${outageService} · ${outageArea}): ${res.sent} sent, ${res.skipped} skipped, ${res.failed} failed.`);
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to broadcast outage alert');
    } finally {
      setBusyAction(false);
    }
  };

  const handleManualTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction(true);
    setNotice('');
    setError('');
    try {
      const params = manualParams.split(',').map((s) => s.trim()).filter(Boolean);
      const res = await apiFetch<{ success?: boolean; skipped?: boolean; reason?: string; messageId?: string }>(
        '/api/whatsapp/send',
        {
          method: 'POST',
          body: JSON.stringify({
            phone: manualPhone,
            templateName: manualTemplate,
            language: whatsappDefaultLanguage || 'en',
            parameters: params,
          }),
        }
      );
      setNotice(
        res.skipped
          ? `Message skipped: ${res.reason}`
          : `Template accepted by Meta (ID: ${res.messageId || 'logged'})`
      );
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send WhatsApp template');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyTarget) return;
    setBusyAction(true);
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/whatsapp/tickets/${replyTarget.id}/reply`, {
        method: 'POST',
        body: JSON.stringify({ message: replyMessage, markStatus: replyStatus }),
      });
      setNotice(`Reply sent via WhatsApp for ticket ${replyTarget.ticketNumber}.`);
      setReplyTarget(null);
      setReplyMessage('');
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send WhatsApp reply');
    } finally {
      setBusyAction(false);
    }
  };

  const handleTicketStatus = async (ticketId: number, status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED') => {
    await apiFetch(`/api/whatsapp/tickets/${ticketId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    loadAll();
  };

  const countFor = (st: string) => counts.find((c) => c.status === st)?._count.id || 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">WhatsApp Cloud &amp; Customer Support</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Business Sender Number (FROM):{' '}
            <span className="font-mono font-semibold text-slate-800">
              {whatsappBusinessNumber || 'Not configured'}
            </span>{' '}
            · Meta WhatsApp Business connection, receipts, reminders, outage alerts &amp; complaints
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
        <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800">{notice}</div>
      )}
      {error && (
        <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">{error}</div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          { id: 'settings' as const, label: 'Connection & Settings', Icon: Settings2 },
          { id: 'broadcasts' as const, label: 'Reminders & Outages', Icon: BellRing },
          { id: 'tickets' as const, label: `Customer Complaints (${tickets.filter((t) => t.status === 'OPEN').length})`, Icon: Ticket },
          { id: 'logs' as const, label: 'Message Delivery Log', Icon: MessageSquare },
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

      {tab === 'settings' && config && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Server Environment Readiness */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Meta Cloud API Server Configuration</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Credentials stay strictly on the server via environment variables (Secrets / <code>.env</code>).
              </p>
            </div>

            <div className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] font-medium text-slate-500">Business WhatsApp Sender Number (Sent FROM)</p>
                  <p className="text-sm font-mono font-bold text-slate-900">
                    {config.settings.whatsappBusinessNumber || 'Not configured'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleTestConnection}
                  disabled={testingConnection}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-60 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${testingConnection ? 'animate-spin' : ''}`} />
                  {testingConnection ? 'Checking Meta...' : 'Test WhatsApp Number Connection'}
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                Runs a read-only Meta Graph API check of <code>WHATSAPP_ACCESS_TOKEN</code> and{' '}
                <code>WHATSAPP_PHONE_NUMBER_ID</code>. It never registers or migrates your phone number.
              </p>
            </div>

            {connectionTestResult && (
              <div
                className={`rounded-lg border p-3.5 space-y-2 text-xs ${
                  connectionTestResult.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                    : 'bg-red-50 border-red-200 text-red-950'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold">
                    {connectionTestResult.ok ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" />
                    )}
                    <span>
                      {connectionTestResult.ok
                        ? 'Meta WhatsApp Connection Verified'
                        : connectionTestResult.title || 'WhatsApp Connection Check Failed'}
                    </span>
                  </div>
                  <span className="text-[10px] font-mono opacity-75">
                    API {connectionTestResult.apiVersion}
                  </span>
                </div>

                {connectionTestResult.ok && connectionTestResult.meta ? (
                  <div className="space-y-1.5 text-[11px]">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 bg-white/70 border border-emerald-200 rounded-md p-2.5">
                      <div>
                        <span className="text-slate-500">Meta Display Number: </span>
                        <span className="font-mono font-bold text-slate-900">
                          {connectionTestResult.meta.displayPhoneNumber || '—'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500">Verified Name: </span>
                        <span className="font-semibold text-slate-900">
                          {connectionTestResult.meta.verifiedName || '—'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500">Phone Number ID: </span>
                        <span className="font-mono text-slate-800">{connectionTestResult.meta.phoneNumberId}</span>
                      </div>
                      <div>
                        <span className="text-slate-500">Quality / Verification: </span>
                        <span className="font-mono text-slate-800">
                          {connectionTestResult.meta.qualityRating || '—'} ·{' '}
                          {connectionTestResult.meta.codeVerificationStatus || '—'}
                        </span>
                      </div>
                    </div>
                    {!connectionTestResult.savedBusinessNumber && connectionTestResult.meta.displayPhoneNumber && (
                      <p className="text-amber-900 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                        Enter <code className="font-mono">{connectionTestResult.meta.displayPhoneNumber}</code> in{' '}
                        <strong>Business WhatsApp Sender Number (FROM)</strong> on the right and click{' '}
                        <strong>Save WhatsApp Settings</strong>.
                      </p>
                    )}
                    {connectionTestResult.numberMatchesSaved === false && (
                      <p className="text-amber-900 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                        Note: Meta returned{' '}
                        <code className="font-mono">{connectionTestResult.meta.displayPhoneNumber}</code>, which differs
                        from your saved sender number (
                        <code className="font-mono">{connectionTestResult.savedBusinessNumber}</code>). Verify both refer
                        to the same business sender line.
                      </p>
                    )}
                    {connectionTestResult.numberMatchesSaved === true && (
                      <p className="text-emerald-800 font-medium">
                        Verified number matches your saved Business WhatsApp Sender Number.
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="space-y-1.5 text-[11px]">
                    <p>{connectionTestResult.explanation}</p>
                    {(connectionTestResult.metaErrorCode || connectionTestResult.rawMetaMessage) && (
                      <p className="font-mono bg-white/70 border border-red-200 rounded px-2 py-1 text-red-900 break-words">
                        {connectionTestResult.metaErrorCode ? `Meta Code ${connectionTestResult.metaErrorCode}` : ''}
                        {connectionTestResult.metaErrorSubcode ? ` (Subcode ${connectionTestResult.metaErrorSubcode})` : ''}
                        {connectionTestResult.metaErrorCode && connectionTestResult.rawMetaMessage ? ': ' : ''}
                        {connectionTestResult.rawMetaMessage}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between py-2 border-b border-slate-100">
                <span className="font-mono text-slate-800">WHATSAPP_ACCESS_TOKEN</span>
                <span className={`font-semibold ${config.env.hasAccessToken ? 'text-emerald-700' : 'text-amber-700'}`}>
                  {config.env.hasAccessToken ? 'Configured' : 'Missing in Server Env'}
                </span>
              </div>
              <div className="flex items-center justify-between py-2 border-b border-slate-100">
                <span className="font-mono text-slate-800">WHATSAPP_PHONE_NUMBER_ID</span>
                <span
                  className={`font-semibold ${
                    !config.env.hasPhoneNumberId
                      ? 'text-amber-700'
                      : config.env.isPhoneNumberIdNumeric === false
                      ? 'text-red-700'
                      : 'text-emerald-700'
                  }`}
                >
                  {!config.env.hasPhoneNumberId
                    ? 'Missing in Server Env'
                    : config.env.isPhoneNumberIdNumeric === false
                    ? 'Invalid (Must be numeric Meta ID)'
                    : 'Configured'}
                </span>
              </div>
              {[
                { label: 'WHATSAPP_VERIFY_TOKEN', ok: config.env.hasVerifyToken },
                { label: 'WHATSAPP_APP_SECRET', ok: config.env.hasAppSecret },
              ].map((item) => (
                <div key={item.label} className="flex items-center justify-between py-2 border-b border-slate-100">
                  <span className="font-mono text-slate-800">{item.label}</span>
                  <span className={`font-semibold ${item.ok ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {item.ok ? 'Configured' : 'Missing in Server Env'}
                  </span>
                </div>
              ))}
              <div className="flex items-center justify-between py-2 border-b border-slate-100">
                <span className="font-mono text-slate-800">WHATSAPP_API_VERSION</span>
                <span className="font-mono font-semibold text-slate-900">{config.env.apiVersion}</span>
              </div>
              <div className="flex items-center justify-between py-2 border-b border-slate-100">
                <span className="font-mono text-slate-800">WHATSAPP_SCHEDULER (IST)</span>
                <span className="font-mono font-semibold text-slate-900">
                  {config.scheduler?.envEnabled ? `Enabled (>= ${String(config.scheduler.hourIST).padStart(2, '0')}:00 IST)` : 'Disabled in Env'}
                </span>
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-slate-700 font-medium">Customer Opt-In Consent</span>
                <span className="font-mono font-semibold text-slate-900">
                  {config.consentStats ? `${config.consentStats.optedInCustomers} / ${config.consentStats.activeCustomers} active opted in` : '—'}
                </span>
              </div>
            </div>

            {config.scheduler && (
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] text-slate-600">
                  <span className="font-semibold text-slate-800">Scheduler Status: </span>
                  {config.scheduler.lastNote}
                </div>
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={handleRunSchedulerNow}
                  className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer"
                >
                  Check Schedule Now
                </button>
              </div>
            )}

            <div className="rounded-lg bg-amber-50 border border-amber-200 p-3.5 space-y-1.5 text-[11px] text-amber-950">
              <p className="font-semibold">Three Distinct Numbers — Sender vs Meta ID vs Recipient:</p>
              <p>
                <strong>1. Meta Phone Number ID</strong> (<code>WHATSAPP_PHONE_NUMBER_ID</code> in <code>.env</code>): Meta&apos;s numeric API ID from WhatsApp → API Setup (never enter a mobile phone number here).
              </p>
              <p>
                <strong>2. Business Sender Number (FROM)</strong> (setting on the right): Your real business mobile number that sends messages. Leave blank until ready; no demo number is prefilled.
              </p>
              <p>
                <strong>3. Customer / Test Recipient (TO)</strong> (customer profile or manual Send Template form): The customer mobile number receiving messages.
              </p>
              <p>
                <strong>Coexistence note:</strong> If keeping your existing number in the WhatsApp Business mobile app, verify Meta&apos;s Coexistence eligibility first — never deregister or migrate a live number experimentally.
              </p>
            </div>

            <div className="rounded-lg bg-blue-50 border border-blue-200 p-3.5 space-y-1.5 text-[11px] text-blue-950">
              <p className="font-semibold">Meta Template, Consent &amp; PDF Invoice Setup:</p>
              <p>
                1. Approve <code>monthly_bill</code> in WhatsApp Manager with a <strong>DOCUMENT header</strong> and 4 body parameters in exact order:{' '}
                <code>[Customer Name, Billing Month, Balance Due (INR), Due Date]</code>.
              </p>
              <p>
                2. Save your real sender number, click <strong>Test WhatsApp Number Connection</strong>, then test with a single internal opted-in recipient before enabling bulk schedules.
              </p>
              <p>
                3. Day 1 of each month generates missing bills &amp; sends PDF invoices; the last 5 calendar days send daily <code>payment_reminder</code> alerts; consent defaults to <strong>OFF</strong>.
              </p>
            </div>

            <div className="pt-2 space-y-2">
              <label className="block text-xs font-medium text-slate-700">Meta Webhook Callback URL</label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={config.webhookUrl}
                  className="flex-1 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg text-slate-700"
                />
                <button
                  type="button"
                  onClick={handleCopyWebhook}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                In Meta for Developers → WhatsApp → Configuration, set this callback URL, enter your{' '}
                <code>WHATSAPP_VERIFY_TOKEN</code>, and subscribe to the <strong>messages</strong> webhook field.
              </p>
            </div>
          </div>

          {/* Automation Toggles */}
          <form onSubmit={handleSaveSettings} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900">Automation &amp; Template Preferences</h2>

            <div className="space-y-3 text-sm">
              {[
                {
                  checked: whatsappEnabled,
                  onChange: setWhatsappEnabled,
                  label: 'Enable WhatsApp Business Messaging',
                  hint: 'Master switch for automatic WhatsApp notifications',
                },
                {
                  checked: whatsappAutoReceipt,
                  onChange: setWhatsappAutoReceipt,
                  label: 'Auto-send payment receipts (payment_receipt)',
                  hint: 'Triggered automatically after Cash/UPI collection is saved',
                },
                {
                  checked: whatsappAutoBillReminder,
                  onChange: setWhatsappAutoBillReminder,
                  label: 'Enable scheduled monthly PDF bills & reminders (monthly_bill / payment_reminder)',
                  hint: 'Sends PDF monthly_bill on day 1 and daily payment_reminder on the last 5 days of the month to opted-in customers',
                },
                {
                  checked: whatsappAutoWelcome,
                  onChange: setWhatsappAutoWelcome,
                  label: 'Auto-send new connection welcome (new_connection)',
                  hint: 'Sent when a new active subscriber is added',
                },
                {
                  checked: whatsappAutoComplaintAck,
                  onChange: setWhatsappAutoComplaintAck,
                  label: 'Auto-acknowledge incoming WhatsApp complaints',
                  hint: 'Sends instant ticket reference reply inside 24h service window',
                },
              ].map((t) => (
                <label key={t.label} className="flex items-start gap-3 p-2.5 rounded-lg border border-slate-100 hover:bg-slate-50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={t.checked}
                    onChange={(e) => t.onChange(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-blue-700"
                  />
                  <div>
                    <p className="text-xs font-semibold text-slate-900">{t.label}</p>
                    <p className="text-[11px] text-slate-500">{t.hint}</p>
                  </div>
                </label>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Business WhatsApp Sender Number (FROM)
                </label>
                <input
                  type="text"
                  placeholder="e.g. +91 98XXXXXXXX"
                  value={whatsappBusinessNumber}
                  onChange={(e) => setWhatsappBusinessNumber(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
                <p className="text-[10px] text-slate-500 mt-1">
                  Number messages send FROM (separate from Meta&apos;s numeric ID).
                </p>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Template Language</label>
                <select
                  value={whatsappDefaultLanguage}
                  onChange={(e) => setWhatsappDefaultLanguage(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="en">English (en)</option>
                  <option value="en_US">English US (en_US)</option>
                  <option value="ta">Tamil (ta)</option>
                  <option value="hi">Hindi (hi)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Complaint Auto-Ack Text</label>
                <input
                  type="text"
                  value={whatsappAutoReplyText}
                  onChange={(e) => setWhatsappAutoReplyText(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={savingSettings}
              className="w-full py-2.5 px-4 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg disabled:opacity-60 cursor-pointer"
            >
              {savingSettings ? 'Saving...' : 'Save WhatsApp Settings'}
            </button>
          </form>
        </div>
      )}

      {tab === 'broadcasts' && (
        <div className="space-y-6">
          {/* Rolling 30-Day Cycle Click-to-Chat Lists */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <CalendarClock className="w-4 h-4 text-blue-700" />
                  <h2 className="text-sm font-semibold text-slate-900">
                    Rolling 30-Day Cycle Reminders (WhatsApp Click-to-Chat)
                  </h2>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Shows active customers with explicit WhatsApp opt-in whose 30-day due date falls{' '}
                  <strong>today</strong> or <strong>in 3 days</strong>. Clicking a customer&apos;s link opens WhatsApp
                  with a pre-filled reminder for you to review and press <strong>Send</strong> manually — no background
                  messages are sent.
                </p>
              </div>
              <div className="text-right text-[11px] text-slate-500">
                <div>
                  Customers on rolling cycle: <span className="font-mono font-semibold text-slate-800">{rollingDue?.activeCustomersWithRollingCycle ?? 0}</span> active ({rollingDue?.optedInWithRollingCycle ?? 0} opted in)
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
                  emptyText: 'No opted-in active customers have a rolling 30-day due date today.',
                  rows: rollingDue?.dueToday ?? [],
                  accentClass: 'border-red-200 bg-red-50/40',
                  countClass: 'text-red-700',
                },
                {
                  key: 'due-3-days',
                  title: 'Due in 3 days',
                  emptyText: 'No opted-in active customers have a rolling 30-day due date in 3 days.',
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
                          className="bg-white border border-slate-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-semibold text-slate-900 truncate">{item.name}</span>
                              <span className="font-mono text-[11px] text-slate-500">{item.customerCode}</span>
                            </div>
                            <p className="text-[11px] text-slate-500 font-mono">
                              {item.mobile} · {item.area}
                            </p>
                            <p className="text-[11px] text-slate-600">
                              Last paid: <span className="font-mono">{item.lastPaymentFormatted}</span> · Due:{' '}
                              <span className="font-mono font-semibold text-slate-900">{item.nextPaymentDueFormatted}</span>
                              {item.remainingDuePaise > 0 && (
                                <>
                                  {' '}· Balance:{' '}
                                  <span className="font-mono font-semibold text-red-700">
                                    {formatINR(item.remainingDuePaise)}
                                  </span>
                                </>
                              )}
                            </p>
                          </div>

                          {item.clickToChatUrl ? (
                            <a
                              href={item.clickToChatUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={item.messageText}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 shrink-0"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              WhatsApp Click-to-Chat
                            </a>
                          ) : (
                            <span className="text-[11px] font-medium text-amber-700">Invalid mobile number</span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Bill & Renewal Reminders */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Bill &amp; Renewal Reminders</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Automatically checks customer WhatsApp consent, skips invalid/missing phones, and prevents duplicates.
              </p>
            </div>

            <div className="space-y-3 border-b border-slate-100 pb-5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Accounting Month</label>
                  <input
                    type="month"
                    value={billMonth}
                    onChange={(e) => setBillMonth(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Approved Template</label>
                  <select
                    value={billTemplate}
                    onChange={(e) => setBillTemplate(e.target.value as 'monthly_bill' | 'payment_reminder')}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="monthly_bill">monthly_bill (PDF Invoice + Document Header)</option>
                    <option value="payment_reminder">payment_reminder (Pending Balance Reminder)</option>
                  </select>
                </div>
              </div>

              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 space-y-2">
                <label className="block text-[11px] font-semibold text-slate-700">
                  Recommended: Test with one opted-in customer first
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={testCustomerId}
                    onChange={(e) => setTestCustomerId(e.target.value)}
                    className="flex-1 min-w-[180px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="">— Select customer for single-bill test —</option>
                    {customerOptions.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.customerCode} · {c.name} ({c.mobile}) {c.whatsappConsent ? '✓ Opted In' : '· No Consent'}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busyAction || !testCustomerId}
                    onClick={() => handleSendBills(true)}
                    className="px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 disabled:opacity-50 cursor-pointer"
                  >
                    Test Single Customer
                  </button>
                  {testCustomerId && (
                    <a
                      href={`/api/ledger/invoice-pdf/${testCustomerId}?month=${encodeURIComponent(billMonth)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
                    >
                      Preview PDF
                    </a>
                  )}
                </div>
              </div>

              <button
                type="button"
                disabled={busyAction}
                onClick={() => handleSendBills(false)}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                {billTemplate === 'monthly_bill'
                  ? 'Send Monthly PDF Bills to Opted-In Customers'
                  : 'Send Payment Reminders to Due Opted-In Customers'}
              </button>
            </div>

            <div className="space-y-3">
              <div className="flex items-end gap-3">
                <div className="flex-1">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Expiring Internet Plans Within (Days)</label>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={renewalDays}
                    onChange={(e) => setRenewalDays(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={handleSendRenewals}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-800 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 disabled:opacity-60 cursor-pointer"
                >
                  Send Renewal Reminders
                </button>
              </div>
            </div>
          </div>

          {/* Outage Alert Broadcast + Direct Template Send */}
          <div className="space-y-6">
            <form onSubmit={handleSendOutage} className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-700" />
                <h2 className="text-sm font-semibold text-slate-900">Service Outage Notification (service_alert)</h2>
              </div>
              <p className="text-xs text-slate-500">
                Sent strictly to active consented customers matching both the selected service and zone.
              </p>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Affected Service</label>
                  <select
                    value={outageService}
                    onChange={(e) => setOutageService(e.target.value as 'CABLE' | 'INTERNET' | 'BOTH')}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="CABLE">Cable TV</option>
                    <option value="INTERNET">Internet Broadband</option>
                    <option value="BOTH">Both Services</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Affected Zone / Area</label>
                  <select
                    value={outageArea}
                    onChange={(e) => setOutageArea(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="ALL">All Areas</option>
                    {areas.map((a) => (
                      <option key={a} value={a}>{a}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Expected Restoration / Update</label>
                <input
                  type="text"
                  required
                  value={outageUpdate}
                  onChange={(e) => setOutageUpdate(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>

              <button
                type="submit"
                disabled={busyAction}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-amber-700 rounded-lg hover:bg-amber-800 disabled:opacity-60 cursor-pointer"
              >
                Broadcast Service Alert
              </button>
            </form>

            <form onSubmit={handleManualTemplate} className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Test / Send Single Approved Template</h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Enter the <strong>recipient</strong> customer or test phone number (sent TO), not your Business Sender Number.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Recipient mobile (e.g. 98XXXXXXXX)"
                  value={manualPhone}
                  onChange={(e) => setManualPhone(e.target.value)}
                  className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
                <select
                  value={manualTemplate}
                  onChange={(e) => setManualTemplate(e.target.value)}
                  className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="monthly_bill">monthly_bill</option>
                  <option value="payment_receipt">payment_receipt</option>
                  <option value="payment_reminder">payment_reminder</option>
                  <option value="new_connection">new_connection</option>
                  <option value="renewal_reminder">renewal_reminder</option>
                  <option value="service_alert">service_alert</option>
                </select>
              </div>
              <input
                type="text"
                value={manualParams}
                onChange={(e) => setManualParams(e.target.value)}
                placeholder="Comma-separated template parameters"
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
              <button
                type="submit"
                disabled={busyAction}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
              >
                Send Approved Template
              </button>
            </form>
          </div>
          </div>
        </div>
      )}

      {tab === 'tickets' && (
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <select
              value={ticketFilter}
              onChange={(e) => setTicketFilter(e.target.value)}
              className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
            >
              <option value="ALL">All Complaint Tickets</option>
              <option value="OPEN">Open</option>
              <option value="IN_PROGRESS">In Progress</option>
              <option value="RESOLVED">Resolved</option>
              <option value="CLOSED">Closed</option>
            </select>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
            {tickets.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No WhatsApp or manual complaint tickets found. Incoming customer WhatsApp messages create tickets automatically.
              </div>
            ) : (
              tickets.map((t) => (
                <div key={t.id} className="p-4 flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1 max-w-2xl">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-blue-700">{t.ticketNumber}</span>
                      <span className="text-sm font-semibold text-slate-900">{t.customerName}</span>
                      <span className="font-mono text-xs text-slate-500">{t.phone}</span>
                      <StatusText status={t.status} />
                      <span className="text-[11px] font-medium text-slate-500 uppercase">{t.category.replace('_', ' ')}</span>
                    </div>
                    <p className="text-xs text-slate-700 whitespace-pre-line">{t.description}</p>
                    {t.resolutionNote && (
                      <p className="text-xs text-emerald-700">Resolution: {t.resolutionNote}</p>
                    )}
                    <p className="text-[11px] text-slate-400">Created {formatDateTimeIST(t.createdAt)}</p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {t.status !== 'RESOLVED' && t.status !== 'CLOSED' && (
                      <>
                        <button
                          type="button"
                          onClick={() => { setReplyTarget(t); setReplyMessage(''); }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
                        >
                          <Send className="w-3 h-3" />
                          Reply on WhatsApp
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTicketStatus(t.id, 'RESOLVED')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-700 border border-emerald-300 rounded-lg hover:bg-emerald-50 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Mark Resolved
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          {replyTarget && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
              <form onSubmit={handleSendReply} className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-xl">
                <h3 className="text-sm font-semibold text-slate-900">
                  Reply to {replyTarget.customerName} ({replyTarget.ticketNumber})
                </h3>
                <p className="text-xs text-slate-500">
                  Sends a free-form WhatsApp reply inside the 24-hour customer-service window to{' '}
                  <span className="font-mono">{replyTarget.phone}</span>.
                </p>
                <textarea
                  rows={3}
                  required
                  value={replyMessage}
                  onChange={(e) => setReplyMessage(e.target.value)}
                  placeholder="Technician assigned and will check your set-top box signal today..."
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
                <div className="flex items-center justify-between gap-3">
                  <select
                    value={replyStatus}
                    onChange={(e) => setReplyStatus(e.target.value as 'IN_PROGRESS' | 'RESOLVED')}
                    className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="IN_PROGRESS">Mark In Progress</option>
                    <option value="RESOLVED">Mark Resolved</option>
                  </select>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setReplyTarget(null)}
                      className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={busyAction}
                      className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
                    >
                      Send Reply
                    </button>
                  </div>
                </div>
              </form>
            </div>
          )}
        </div>
      )}

      {tab === 'logs' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
            {[
              { label: 'Accepted', val: countFor('ACCEPTED') },
              { label: 'Sent', val: countFor('SENT') },
              { label: 'Delivered', val: countFor('DELIVERED') },
              { label: 'Read', val: countFor('READ') },
              { label: 'Skipped', val: countFor('SKIPPED') },
              { label: 'Failed', val: countFor('FAILED') },
            ].map((stat) => (
              <div key={stat.label} className="bg-white border border-slate-200 rounded-xl p-3">
                <p className="text-[11px] font-medium text-slate-500">{stat.label}</p>
                <p className="text-lg font-bold font-mono text-slate-900 tabular-nums">{stat.val}</p>
              </div>
            ))}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-3">
            <input
              type="text"
              value={logSearch}
              onChange={(e) => setLogSearch(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && loadAll()}
              placeholder="Search phone, template, or message..."
              className="flex-1 min-w-[200px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
            <select
              value={logDirectionFilter}
              onChange={(e) => setLogDirectionFilter(e.target.value)}
              className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
            >
              <option value="ALL">All Directions</option>
              <option value="OUTBOUND">Outbound</option>
              <option value="INBOUND">Inbound</option>
            </select>
            <select
              value={logStatusFilter}
              onChange={(e) => setLogStatusFilter(e.target.value)}
              className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
            >
              <option value="ALL">All Statuses</option>
              <option value="ACCEPTED">Accepted</option>
              <option value="SENT">Sent</option>
              <option value="DELIVERED">Delivered</option>
              <option value="READ">Read</option>
              <option value="RECEIVED">Received</option>
              <option value="SKIPPED">Skipped</option>
              <option value="FAILED">Failed</option>
            </select>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="py-2.5 px-3 font-semibold">Time (IST)</th>
                  <th className="py-2.5 px-3 font-semibold">Direction</th>
                  <th className="py-2.5 px-3 font-semibold">Customer / Phone</th>
                  <th className="py-2.5 px-3 font-semibold">Template / Message</th>
                  <th className="py-2.5 px-3 font-semibold">Delivery Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {messages.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500">
                      No WhatsApp messages recorded yet.
                    </td>
                  </tr>
                ) : (
                  messages.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                        {formatDateTimeIST(m.createdAt)}
                      </td>
                      <td className="py-2.5 px-3 font-medium text-slate-800">{m.direction}</td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-900">
                          {m.customer ? `${m.customer.name} (${m.customer.customerCode})` : 'Unmatched Number'}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">{m.phone}</div>
                      </td>
                      <td className="py-2.5 px-3 max-w-md">
                        {m.templateName && (
                          <span className="font-mono font-semibold text-blue-700 mr-1.5">[{m.templateName}]</span>
                        )}
                        <span className="text-slate-700">{m.bodyPreview}</span>
                        {m.errorMessage && <div className="text-red-700 text-[11px] mt-0.5">{m.errorMessage}</div>}
                      </td>
                      <td className="py-2.5 px-3">
                        <StatusText status={m.status} />
                        {m.readAt && (
                          <div className="text-[10px] text-slate-400">Read {formatDateTimeIST(m.readAt)}</div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
