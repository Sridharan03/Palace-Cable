import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  CloudUpload,
  Database,
  Download,
  ExternalLink,
  FileSpreadsheet,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Upload,
  UserPlus,
  Wrench,
  X,
} from 'lucide-react';
import { apiFetch, downloadFile } from '../../lib/api.ts';
import { formatDateTimeIST, formatINR } from '../../shared/date.ts';
import { StatusText } from '../../components/ui/StatusText.tsx';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog.tsx';

export const BusinessSettingsPage: React.FC<{ onUpdated?: () => void }> = ({ onUpdated }) => {
  const [form, setForm] = useState({
    businessName: 'CableNet Manager',
    businessAddress: '',
    contactNumber: '',
    whatsappBusinessNumber: '',
    financialYear: '2026-27',
    monthlyBillingDay: 1,
    paymentDueDay: 10,
    defaultCableChargeRupees: 250,
    defaultInternetChargeRupees: 500,
    receiptPrefix: 'CN-RCP',
    customerIdPrefix: 'CN-',
    autoBackupSchedule: 'DAILY',
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    apiFetch<{ settings: Record<string, unknown> }>('/api/admin/settings')
      .then(({ settings: s }) => {
        if (s) {
          setForm({
            businessName: String(s.businessName || ''),
            businessAddress: String(s.businessAddress || ''),
            contactNumber: String(s.contactNumber || ''),
            whatsappBusinessNumber: String(s.whatsappBusinessNumber || ''),
            financialYear: String(s.financialYear || '2026-27'),
            monthlyBillingDay: Number(s.monthlyBillingDay || 1),
            paymentDueDay: Number(s.paymentDueDay || 10),
            defaultCableChargeRupees: Number(s.defaultCableChargePaise || 0) / 100,
            defaultInternetChargeRupees: Number(s.defaultInternetChargePaise || 0) / 100,
            receiptPrefix: String(s.receiptPrefix || 'CN-RCP'),
            customerIdPrefix: String(s.customerIdPrefix || 'CN-'),
            autoBackupSchedule: String(s.autoBackupSchedule || 'DAILY'),
          });
        }
      })
      .finally(() => setLoading(false));
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMsg('');
    setError('');
    try {
      await apiFetch('/api/admin/settings', {
        method: 'PUT',
        body: JSON.stringify(form),
      });
      setMsg('Business settings saved.');
      onUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500">Loading settings...</div>;

  return (
    <div className="max-w-3xl space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Business Settings</h1>
        <p className="text-xs text-slate-500 mt-0.5">Configure business identity, billing/due dates, receipt prefixes, and backup schedule</p>
      </div>

      {msg && <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800">{msg}</div>}
      {error && <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-700">{error}</div>}

      <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Business Name</label>
            <input type="text" required value={form.businessName} onChange={(e) => setForm({ ...form, businessName: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Contact Number</label>
            <input type="text" required value={form.contactNumber} onChange={(e) => setForm({ ...form, contactNumber: e.target.value })} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Business WhatsApp Number</label>
            <input
              type="text"
              placeholder="e.g. +91 98XXXXXXXX"
              value={form.whatsappBusinessNumber}
              onChange={(e) => setForm({ ...form, whatsappBusinessNumber: e.target.value })}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
            />
          </div>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Business Address</label>
          <input type="text" required value={form.businessAddress} onChange={(e) => setForm({ ...form, businessAddress: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Financial Year</label>
            <input type="text" value={form.financialYear} onChange={(e) => setForm({ ...form, financialYear: e.target.value })} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Billing Day (1-28)</label>
            <input type="number" min={1} max={28} value={form.monthlyBillingDay} onChange={(e) => setForm({ ...form, monthlyBillingDay: Number(e.target.value) })} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Due Day (1-28)</label>
            <input type="number" min={1} max={28} value={form.paymentDueDay} onChange={(e) => setForm({ ...form, paymentDueDay: Number(e.target.value) })} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Auto Backup</label>
            <select value={form.autoBackupSchedule} onChange={(e) => setForm({ ...form, autoBackupSchedule: e.target.value })} className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg">
              <option value="MANUAL">Manual</option>
              <option value="DAILY">Daily</option>
              <option value="WEEKLY">Weekly</option>
            </select>
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Default Cable (₹)</label>
            <input type="number" min={0} value={form.defaultCableChargeRupees} onChange={(e) => setForm({ ...form, defaultCableChargeRupees: Number(e.target.value) })} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Default Internet (₹)</label>
            <input type="number" min={0} value={form.defaultInternetChargeRupees} onChange={(e) => setForm({ ...form, defaultInternetChargeRupees: Number(e.target.value) })} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Receipt Prefix</label>
            <input type="text" value={form.receiptPrefix} onChange={(e) => setForm({ ...form, receiptPrefix: e.target.value })} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Customer ID Prefix</label>
            <input type="text" value={form.customerIdPrefix} onChange={(e) => setForm({ ...form, customerIdPrefix: e.target.value })} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
          </div>
        </div>
        <div className="flex justify-end pt-2">
          <button type="submit" disabled={saving} className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer">
            <Save className="w-4 h-4" />
            {saving ? 'Saving...' : 'Save Business Settings'}
          </button>
        </div>
      </form>
    </div>
  );
};

interface UserRow {
  id: number;
  username: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: 'OWNER' | 'WORKER';
  isActive: boolean;
  failedLoginAttempts?: number;
  lockedUntil?: string | null;
  lastLoginAt: string | null;
}

export const UserManagementPage: React.FC = () => {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [resetTarget, setResetTarget] = useState<UserRow | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [form, setForm] = useState({ username: '', email: '', fullName: '', phone: '', role: 'WORKER' as 'OWNER' | 'WORKER', password: '' });
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const load = () => {
    setLoading(true);
    apiFetch<{ users: UserRow[] }>('/api/admin/users').then((r) => setUsers(r.users)).finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/admin/users', { method: 'POST', body: JSON.stringify(form) });
      setShowCreate(false);
      setForm({ username: '', email: '', fullName: '', phone: '', role: 'WORKER', password: '' });
      setMsg('User account created.');
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create user');
    }
  };

  const toggleActive = async (u: UserRow) => {
    setError('');
    try {
      await apiFetch(`/api/admin/users/${u.id}`, {
        method: 'PUT',
        body: JSON.stringify({ fullName: u.fullName, phone: u.phone, isActive: !u.isActive }),
      });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed');
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setError('');
    try {
      await apiFetch(`/api/admin/users/${resetTarget.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ newPassword }),
      });
      setResetTarget(null);
      setNewPassword('');
      setMsg(`Password reset and active sessions cleared for ${resetTarget.fullName}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed');
    }
  };

  const handleRevokeSessions = async (u: UserRow) => {
    setError('');
    setMsg('');
    try {
      await apiFetch(`/api/admin/users/${u.id}/revoke-sessions`, { method: 'POST', body: JSON.stringify({}) });
      setMsg(`Signed out active devices and cleared any login lock for ${u.fullName}.`);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke sessions');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">User &amp; Worker Management</h1>
          <p className="text-xs text-slate-500 mt-0.5">Add new collection workers or owner administrators and manage credentials</p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate(true)}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
        >
          <UserPlus className="w-4 h-4" />
          Add User / Worker
        </button>
      </div>

      {msg && <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800">{msg}</div>}
      {error && <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-700">{error}</div>}

      {showCreate && (
        <form onSubmit={handleCreate} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900">Create New User</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <input type="text" required placeholder="Full Name *" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            <input type="text" required placeholder="Username *" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
            <input type="email" required placeholder="Email *" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            <input type="text" placeholder="Mobile Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
            <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as 'OWNER' | 'WORKER' })} className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg">
              <option value="WORKER">Field Worker</option>
              <option value="OWNER">Owner / Admin</option>
            </select>
            <input type="password" required minLength={8} placeholder="Initial Password (min 8 chars) *" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer">Cancel</button>
            <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg cursor-pointer">Create User</button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="px-4 py-2.5 font-semibold">User</th>
              <th className="px-4 py-2.5 font-semibold">Username / Email</th>
              <th className="px-4 py-2.5 font-semibold">Role</th>
              <th className="px-4 py-2.5 font-semibold">Last Login</th>
              <th className="px-4 py-2.5 font-semibold">Status</th>
              <th className="px-4 py-2.5 font-semibold text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-500">Loading users...</td></tr>
            ) : (
              users.map((u) => (
                <tr key={u.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5">
                    <div className="font-semibold text-slate-900">{u.fullName}</div>
                    <div className="font-mono text-[11px] text-slate-500">{u.phone || '—'}</div>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-slate-700">
                    <div>@{u.username}</div>
                    <div className="text-[11px] text-slate-500">{u.email}</div>
                  </td>
                  <td className="px-4 py-2.5 font-semibold text-slate-800">{u.role}</td>
                  <td className="px-4 py-2.5 font-mono text-slate-500">{u.lastLoginAt ? formatDateTimeIST(u.lastLoginAt) : 'Never'}</td>
                  <td className="px-4 py-2.5"><StatusText status={u.isActive ? 'ACTIVE' : 'INACTIVE'} /></td>
                  <td className="px-4 py-2.5 text-right space-x-2">
                    <button
                      type="button"
                      onClick={() => { setResetTarget(u); setNewPassword(''); }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                    >
                      <KeyRound className="w-3 h-3" />
                      Reset Password
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRevokeSessions(u)}
                      className="px-2.5 py-1 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                    >
                      Sign Out / Unlock
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleActive(u)}
                      className="px-2.5 py-1 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                    >
                      {u.isActive ? 'Deactivate' : 'Activate'}
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {resetTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleResetPassword} className="w-full max-w-sm bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Reset Password: {resetTarget.fullName}</h3>
              <button type="button" onClick={() => setResetTarget(null)} className="text-slate-400 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <input type="password" required minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="New password (min 8 chars)" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setResetTarget(null)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg cursor-pointer">Update Password</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

interface BackupRow {
  id: number;
  filename: string;
  sizeBytes: number;
  checksum: string;
  status: string;
  notes: string | null;
  createdAt: string;
  createdBy: { fullName: string } | null;
  hasStoredPayload?: boolean;
}

interface GoogleSheetSyncJobRow {
  id: number;
  eventType: string;
  entityType: string;
  entityId: string;
  reason: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  nextRetryAt: string;
  lastError: string | null;
  updatedAt: string;
}

interface GoogleSheetsStatusResponse {
  config: {
    configured: boolean;
    usingEnvCredentials: boolean;
    hasSpreadsheetId: boolean;
    hasServiceAccountEmail: boolean;
    hasPrivateKey: boolean;
    maskedSpreadsheetId: string | null;
    spreadsheetUrl: string | null;
  };
  state: {
    id: number;
    lastSyncStatus: string;
    lastAttemptAt: string | null;
    lastSuccessAt: string | null;
    lastFullSyncAt: string | null;
    lastReconciledAt: string | null;
    lastError: string | null;
  };
  lastSummary: {
    spreadsheetTitle?: string;
    customerRows?: number;
    paymentRows?: number;
    monthlyRows?: number;
    pendingRows?: number;
    reversalRows?: number;
    totalRows?: number;
  } | null;
  queue: {
    pendingCount: number;
    failedCount: number;
    recentJobs: GoogleSheetSyncJobRow[];
  };
  renderWarning: string;
}

interface RecoveryPreviewData {
  checkedAt: string;
  spreadsheetTitle: string;
  customersInSheet: number;
  paymentsInSheet: number;
  missingCustomersCount: number;
  missingPaymentsCount: number;
  skippedExistingCustomersCount: number;
  skippedExistingPaymentsCount: number;
  invalidRowsCount: number;
  warnings: string[];
  sampleMissingCustomers: Array<{
    customerCode: string;
    name: string;
    mobile: string;
    area: string;
    totalMonthlyRupees: number;
  }>;
  sampleMissingPayments: Array<{
    receiptNumber: string;
    customerName: string;
    amountRupees: number;
    method: string;
    accountingMonth: string;
  }>;
}

export const BackupRestorePage: React.FC = () => {
  const [backups, setBackups] = useState<BackupRow[]>([]);
  const [autoBackupSchedule, setAutoBackupSchedule] = useState<string>('DAILY');
  const [storageStatus, setStorageStatus] = useState<{
    postgresSnapshotStore: boolean;
    ephemeralRenderDiskDisabled: boolean;
    googleDrive: { configured: boolean; folderConfigured: boolean };
    s3Compatible: { configured: boolean; bucket: string | null; region: string | null };
  } | null>(null);
  const [integrityReport, setIntegrityReport] = useState<{
    provider: string;
    persistent: boolean;
    counts: {
      customers: number;
      activeCustomers: number;
      cableCustomers: number;
      internetCustomers: number;
      payments: number;
      confirmedPayments: number;
      invoices: number;
      monthlyClosings: number;
    };
    financials: { totalConfirmedCollectedPaise: number; totalOutstandingPaise: number };
    datasetVerification: {
      expectedCableDatasetCount: number;
      missingCableRecordsCount: number;
      expectedInternetDatasetCount: number;
      missingInternetRecordsCount: number;
    };
    integrityChecks: {
      activeCustomersMissingCurrentMonthInvoice: number;
      allChecksPassed: boolean;
    };
  } | null>(null);
  const [migratingMissing, setMigratingMissing] = useState(false);
  const [sheetsStatus, setSheetsStatus] = useState<GoogleSheetsStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [sheetsBusy, setSheetsBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [sheetsMsg, setSheetsMsg] = useState('');
  const [sheetsError, setSheetsError] = useState('');
  const [restoreTarget, setRestoreTarget] = useState<string | null>(null);
  const [recoveryPreview, setRecoveryPreview] = useState<RecoveryPreviewData | null>(null);
  const [confirmPhrase, setConfirmPhrase] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const [backupRes, sheetsRes, integrityRes] = await Promise.all([
        apiFetch<{
          backups: BackupRow[];
          autoBackupSchedule?: string;
          storageStatus?: {
            postgresSnapshotStore: boolean;
            ephemeralRenderDiskDisabled: boolean;
            googleDrive: { configured: boolean; folderConfigured: boolean };
            s3Compatible: { configured: boolean; bucket: string | null; region: string | null };
          };
        }>('/api/admin/backups'),
        apiFetch<GoogleSheetsStatusResponse>('/api/admin/google-sheets/status').catch(() => null),
        apiFetch<{ report: typeof integrityReport }>('/api/admin/data-integrity').catch(() => null),
      ]);
      setBackups(backupRes.backups);
      if (backupRes.autoBackupSchedule) setAutoBackupSchedule(backupRes.autoBackupSchedule);
      if (backupRes.storageStatus) setStorageStatus(backupRes.storageStatus);
      if (sheetsRes) setSheetsStatus(sheetsRes);
      if (integrityRes?.report) setIntegrityReport(integrityRes.report);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const refreshSheetsOnly = async () => {
    try {
      const sheetsRes = await apiFetch<GoogleSheetsStatusResponse>('/api/admin/google-sheets/status');
      setSheetsStatus(sheetsRes);
    } catch {
      // ignore background refresh errors
    }
  };

  const handleSafeMigrateMissing = async () => {
    setMigratingMissing(true);
    setError('');
    setMsg('');
    try {
      const res = await apiFetch<{
        insertedCableCount: number;
        insertedInternetCount: number;
        generatedInvoicesCount: number;
      }>('/api/admin/data-integrity/migrate-missing', { method: 'POST', body: JSON.stringify({}) });
      setMsg(
        `Safe additive migration complete: added ${res.insertedCableCount} Cable customer(s), ${res.insertedInternetCount} Internet customer(s), and ${res.generatedInvoicesCount} missing current-month invoice(s). Zero existing records were modified.`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Migration failed');
    } finally {
      setMigratingMissing(false);
    }
  };

  const handleTestSheetsConnection = async () => {
    setSheetsBusy('test');
    setSheetsMsg('');
    setSheetsError('');
    try {
      const res = await apiFetch<{
        ok: boolean;
        spreadsheetTitle: string;
        createdTabs: string[];
      }>('/api/admin/google-sheets/test-connection', { method: 'POST', body: JSON.stringify({}) });
      const createdMsg =
        res.createdTabs.length > 0
          ? ` Created missing tabs: ${res.createdTabs.join(', ')}.`
          : ' All 13 required business backup tabs already exist.';
      setSheetsMsg(`Connected to "${res.spreadsheetTitle}".${createdMsg}`);
      await refreshSheetsOnly();
    } catch (err) {
      setSheetsError(err instanceof Error ? err.message : 'Google Sheets connection test failed');
      await refreshSheetsOnly();
    } finally {
      setSheetsBusy(null);
    }
  };

  const handleSyncNow = async () => {
    setSheetsBusy('sync');
    setSheetsMsg('');
    setSheetsError('');
    try {
      const res = await apiFetch<{
        ok: boolean;
        summary: {
          customerRows: number;
          paymentRows: number;
          monthlyRows: number;
          pendingRows: number;
          reversalRows: number;
          totalRows: number;
        };
      }>('/api/admin/google-sheets/sync-now', { method: 'POST', body: JSON.stringify({}) });
      setSheetsMsg(
        `Full Google Sheets backup completed (${res.summary.totalRows} total tab rows synced: ${res.summary.customerRows} customers, ${res.summary.paymentRows} payments, ${res.summary.monthlyRows} monthly summaries).`
      );
      await refreshSheetsOnly();
    } catch (err) {
      setSheetsError(err instanceof Error ? err.message : 'Full sync failed');
      await refreshSheetsOnly();
    } finally {
      setSheetsBusy(null);
    }
  };

  const handleRetryQueue = async () => {
    setSheetsBusy('retry');
    setSheetsMsg('');
    setSheetsError('');
    try {
      const res = await apiFetch<{
        ok: boolean;
        result: { processed: number; succeeded: number; failed: number };
      }>('/api/admin/google-sheets/retry-failed', { method: 'POST', body: JSON.stringify({}) });
      setSheetsMsg(
        `Queue retry complete: ${res.result.succeeded} succeeded, ${res.result.failed} failed out of ${res.result.processed} job(s).`
      );
      await refreshSheetsOnly();
    } catch (err) {
      setSheetsError(err instanceof Error ? err.message : 'Retry queue failed');
      await refreshSheetsOnly();
    } finally {
      setSheetsBusy(null);
    }
  };

  const handleInspectRecovery = async () => {
    setSheetsBusy('preview');
    setSheetsMsg('');
    setSheetsError('');
    setConfirmPhrase('');
    try {
      const res = await apiFetch<{ preview: RecoveryPreviewData }>('/api/admin/google-sheets/recovery-preview', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setRecoveryPreview(res.preview);
      setSheetsMsg(
        `Inspection complete: found ${res.preview.missingCustomersCount} missing customer(s) and ${res.preview.missingPaymentsCount} missing payment(s) in "${res.preview.spreadsheetTitle}".`
      );
    } catch (err) {
      setSheetsError(err instanceof Error ? err.message : 'Failed to inspect Google Sheets backup');
    } finally {
      setSheetsBusy(null);
    }
  };

  const handleApplyRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    setSheetsBusy('apply');
    setSheetsMsg('');
    setSheetsError('');
    try {
      const res = await apiFetch<{
        ok: boolean;
        result: {
          restoredCustomers: number;
          restoredPayments: number;
          skippedExistingCustomers: number;
          skippedExistingPayments: number;
        };
      }>('/api/admin/google-sheets/recovery-apply', {
        method: 'POST',
        body: JSON.stringify({ confirmPhrase }),
      });
      setSheetsMsg(
        `Safe recovery applied: restored ${res.result.restoredCustomers} customer(s) and ${res.result.restoredPayments} historical payment(s). Existing records (${res.result.skippedExistingCustomers} customers, ${res.result.skippedExistingPayments} payments) were left untouched.`
      );
      setRecoveryPreview(null);
      setConfirmPhrase('');
      await load();
    } catch (err) {
      setSheetsError(err instanceof Error ? err.message : 'Recovery failed');
    } finally {
      setSheetsBusy(null);
    }
  };

  const createBackup = async () => {
    setBusy(true);
    setError('');
    setMsg('');
    try {
      await apiFetch('/api/admin/backups', { method: 'POST', body: JSON.stringify({}) });
      setMsg('Safe PostgreSQL JSON snapshot backup created.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backup failed');
    } finally {
      setBusy(false);
    }
  };

  const confirmRestore = async () => {
    if (!restoreTarget) return;
    setBusy(true);
    setError('');
    try {
      await apiFetch(`/api/admin/backups/${encodeURIComponent(restoreTarget)}/restore`, { method: 'POST' });
      setMsg(`Database restored safely from ${restoreTarget}.`);
      setRestoreTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Restore failed');
    } finally {
      setBusy(false);
    }
  };

  const handleUploadRestore = async (file: File) => {
    setBusy(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      await apiFetch('/api/admin/backups/upload-restore', { method: 'POST', body: fd });
      setMsg(`Database restored safely from uploaded file ${file.name}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Restore failed');
    } finally {
      setBusy(false);
    }
  };

  const cfg = sheetsStatus?.config;
  const syncState = sheetsStatus?.state;
  const queue = sheetsStatus?.queue;

  return (
    <div className="space-y-8">
      {/* Section 1: Google Sheets Automatic Backup & Recovery */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-emerald-700" />
              <span>Google Sheets Automatic Backup &amp; Sync</span>
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Server-side sync after committed PostgreSQL transactions with persistent retry queue and safe recovery
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {cfg?.spreadsheetUrl && (
              <a
                href={cfg.spreadsheetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open Spreadsheet</span>
              </a>
            )}
            <button
              type="button"
              disabled={!cfg?.configured || Boolean(sheetsBusy)}
              onClick={handleTestSheetsConnection}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer disabled:opacity-50"
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>{sheetsBusy === 'test' ? 'Testing...' : 'Test & Ensure 13 Tabs'}</span>
            </button>
            <button
              type="button"
              disabled={!cfg?.configured || Boolean(sheetsBusy)}
              onClick={handleRetryQueue}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-300 rounded-lg hover:bg-amber-100 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${sheetsBusy === 'retry' ? 'animate-spin' : ''}`} />
              <span>
                {sheetsBusy === 'retry'
                  ? 'Retrying...'
                  : `Retry Queue (${(queue?.pendingCount || 0) + (queue?.failedCount || 0)})`}
              </span>
            </button>
            <button
              type="button"
              disabled={!cfg?.configured || Boolean(sheetsBusy)}
              onClick={handleSyncNow}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer disabled:opacity-50"
            >
              <CloudUpload className="w-4 h-4" />
              <span>{sheetsBusy === 'sync' ? 'Syncing All Tabs...' : 'Sync Now'}</span>
            </button>
          </div>
        </div>

        {/* PostgreSQL Primary + Google Sheets Backup Notice */}
        <div className="rounded-xl bg-blue-50 border border-blue-200 p-4 flex items-start gap-3">
          <Database className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
          <div className="text-xs text-blue-900 space-y-1">
            <p className="font-semibold">Database Architecture (PostgreSQL on Neon + Google Sheets Backup)</p>
            <p className="leading-relaxed">
              {sheetsStatus?.renderWarning ||
                'PostgreSQL (Neon) is the persistent primary database for all transactions, while Google Sheets maintains an automatic secondary ledger backup.'}
            </p>
          </div>
        </div>

        {sheetsMsg && (
          <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{sheetsMsg}</span>
          </div>
        )}
        {sheetsError && (
          <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-700">{sheetsError}</div>
        )}

        {/* Config Readiness & Sync Health Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Server Credential Readiness</h2>
              <span
                className={`text-[11px] font-semibold px-2 py-0.5 rounded ${
                  cfg?.usingEnvCredentials
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {cfg?.usingEnvCredentials ? 'Configured via Env' : 'Env Vars Needed'}
              </span>
            </div>
            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between py-1 border-b border-slate-100">
                <span className="font-mono text-slate-600">GOOGLE_SHEETS_SPREADSHEET_ID</span>
                <span className={cfg?.hasSpreadsheetId ? 'font-mono font-semibold text-emerald-700' : 'text-red-600 font-semibold'}>
                  {cfg?.hasSpreadsheetId ? `Set (${cfg.maskedSpreadsheetId})` : 'Missing'}
                </span>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-slate-100">
                <span className="font-mono text-slate-600">GOOGLE_SERVICE_ACCOUNT_EMAIL</span>
                <span className={cfg?.hasServiceAccountEmail ? 'font-semibold text-emerald-700' : 'text-red-600 font-semibold'}>
                  {cfg?.hasServiceAccountEmail ? 'Configured (Hidden)' : 'Missing'}
                </span>
              </div>
              <div className="flex items-center justify-between py-1">
                <span className="font-mono text-slate-600">GOOGLE_PRIVATE_KEY</span>
                <span className={cfg?.hasPrivateKey ? 'font-semibold text-emerald-700' : 'text-red-600 font-semibold'}>
                  {cfg?.hasPrivateKey ? 'Configured (Server-Only)' : 'Missing'}
                </span>
              </div>
            </div>
            <p className="text-[11px] text-slate-500">
              Secrets are read strictly on the backend from environment variables and never exposed to browsers or logs.
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Synchronization Status</h2>
              <StatusText status={syncState?.lastSyncStatus || 'IDLE'} />
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <p className="text-slate-500">Last Successful Sync</p>
                <p className="font-mono font-medium text-slate-900 mt-0.5">
                  {syncState?.lastSuccessAt ? formatDateTimeIST(syncState.lastSuccessAt) : 'Not synced yet'}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Last Full Sync</p>
                <p className="font-mono font-medium text-slate-900 mt-0.5">
                  {syncState?.lastFullSyncAt ? formatDateTimeIST(syncState.lastFullSyncAt) : '—'}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Last Startup Reconcile</p>
                <p className="font-mono font-medium text-slate-900 mt-0.5">
                  {syncState?.lastReconciledAt ? formatDateTimeIST(syncState.lastReconciledAt) : '—'}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Queue (Pending / Failed)</p>
                <p className="font-mono font-semibold text-slate-900 mt-0.5">
                  {queue?.pendingCount || 0} pending /{' '}
                  <span className={(queue?.failedCount || 0) > 0 ? 'text-red-600' : 'text-slate-700'}>
                    {queue?.failedCount || 0} failed
                  </span>
                </p>
              </div>
            </div>
            {syncState?.lastError && (
              <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-[11px] text-red-700 break-words">
                <span className="font-semibold">Last Error:</span> {syncState.lastError}
              </div>
            )}
          </div>
        </div>

        {/* Owner-Controlled Safe Recovery Panel */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-blue-700" />
                <span>Owner-Controlled Safe Recovery from Google Sheets</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Inspects Google Sheets backup first, creates a pre-restore database snapshot, and restores only missing records without overwriting existing database rows.
              </p>
            </div>
            <button
              type="button"
              disabled={!cfg?.configured || Boolean(sheetsBusy)}
              onClick={handleInspectRecovery}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-300 rounded-lg hover:bg-blue-100 cursor-pointer disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{sheetsBusy === 'preview' ? 'Inspecting Sheet...' : 'Inspect Google Sheets Backup'}</span>
            </button>
          </div>

          {recoveryPreview && (
            <div className="border-t border-slate-200 pt-4 space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="bg-slate-50 rounded-lg p-3 border border-slate-200">
                  <p className="text-slate-500">Customers in Sheet</p>
                  <p className="text-base font-bold font-mono text-slate-900">{recoveryPreview.customersInSheet}</p>
                  <p className="text-[11px] text-emerald-700 font-medium">
                    {recoveryPreview.missingCustomersCount} missing in DB
                  </p>
                </div>
                <div className="bg-slate-50 rounded-lg p-3 border border-slate-200">
                  <p className="text-slate-500">Payments in Sheet</p>
                  <p className="text-base font-bold font-mono text-slate-900">{recoveryPreview.paymentsInSheet}</p>
                  <p className="text-[11px] text-emerald-700 font-medium">
                    {recoveryPreview.missingPaymentsCount} missing in DB
                  </p>
                </div>
                <div className="bg-slate-50 rounded-lg p-3 border border-slate-200">
                  <p className="text-slate-500">Existing Protected</p>
                  <p className="text-base font-bold font-mono text-slate-900">
                    {recoveryPreview.skippedExistingCustomersCount + recoveryPreview.skippedExistingPaymentsCount}
                  </p>
                  <p className="text-[11px] text-slate-500">Will NOT be overwritten</p>
                </div>
                <div className="bg-slate-50 rounded-lg p-3 border border-slate-200">
                  <p className="text-slate-500">Invalid Rows</p>
                  <p className="text-base font-bold font-mono text-slate-900">{recoveryPreview.invalidRowsCount}</p>
                  <p className="text-[11px] text-slate-500">Checked {recoveryPreview.checkedAt}</p>
                </div>
              </div>

              {recoveryPreview.warnings.length > 0 && (
                <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 space-y-1">
                  <p className="font-semibold">Inspection Notes:</p>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {recoveryPreview.warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {recoveryPreview.sampleMissingCustomers.length > 0 && (
                <div className="text-xs">
                  <p className="font-semibold text-slate-800 mb-1">Sample Missing Customers to Restore:</p>
                  <div className="bg-slate-50 border border-slate-200 rounded-lg divide-y divide-slate-200">
                    {recoveryPreview.sampleMissingCustomers.map((c) => (
                      <div key={c.customerCode} className="px-3 py-1.5 flex items-center justify-between">
                        <span>
                          <span className="font-mono font-semibold text-slate-800">{c.customerCode}</span> — {c.name} ({c.area})
                        </span>
                        <span className="font-mono text-slate-700">₹{c.totalMonthlyRupees}/mo</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {recoveryPreview.sampleMissingPayments.length > 0 && (
                <div className="text-xs">
                  <p className="font-semibold text-slate-800 mb-1">Sample Missing Payments to Restore:</p>
                  <div className="bg-slate-50 border border-slate-200 rounded-lg divide-y divide-slate-200">
                    {recoveryPreview.sampleMissingPayments.map((p) => (
                      <div key={p.receiptNumber} className="px-3 py-1.5 flex items-center justify-between">
                        <span>
                          <span className="font-mono font-semibold text-slate-800">{p.receiptNumber}</span> — {p.customerName} ({p.accountingMonth})
                        </span>
                        <span className="font-mono text-slate-700">
                          {formatINR(Math.round(p.amountRupees * 100))} ({p.method})
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {recoveryPreview.missingCustomersCount > 0 || recoveryPreview.missingPaymentsCount > 0 ? (
                <form onSubmit={handleApplyRecovery} className="rounded-lg bg-slate-50 border border-slate-200 p-4 space-y-3">
                  <p className="text-xs text-slate-700">
                    To confirm restoring missing records only, type{' '}
                    <code className="font-mono font-semibold bg-white px-1.5 py-0.5 border border-slate-300 rounded">
                      RESTORE FROM GOOGLE SHEETS
                    </code>{' '}
                    below:
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      required
                      value={confirmPhrase}
                      onChange={(e) => setConfirmPhrase(e.target.value)}
                      placeholder="RESTORE FROM GOOGLE SHEETS"
                      className="flex-1 min-w-[240px] px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                    />
                    <button
                      type="submit"
                      disabled={confirmPhrase !== 'RESTORE FROM GOOGLE SHEETS' || Boolean(sheetsBusy)}
                      className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer disabled:opacity-50"
                    >
                      {sheetsBusy === 'apply' ? 'Restoring...' : 'Confirm Safe Restore'}
                    </button>
                  </div>
                </form>
              ) : (
                <p className="text-xs text-emerald-700 font-medium">
                  Your local database already contains every customer and payment present in the Google Sheet backup.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Recent Sync Queue Table */}
        {(queue?.recentJobs?.length || 0) > 0 && (
          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-600">Recent Google Sheets Sync Queue</h2>
              <span className="text-[11px] text-slate-500">Automatic exponential retry backoff enabled</span>
            </div>
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2 font-semibold">Event</th>
                  <th className="px-4 py-2 font-semibold">Target</th>
                  <th className="px-4 py-2 font-semibold">Status</th>
                  <th className="px-4 py-2 font-semibold">Attempts</th>
                  <th className="px-4 py-2 font-semibold">Next Retry / Updated</th>
                  <th className="px-4 py-2 font-semibold">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {queue?.recentJobs.slice(0, 12).map((job) => (
                  <tr key={job.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2 font-mono text-slate-900">{job.eventType}</td>
                    <td className="px-4 py-2 font-mono text-slate-600">
                      {job.entityType} #{job.entityId}
                    </td>
                    <td className="px-4 py-2">
                      <StatusText status={job.status} />
                    </td>
                    <td className="px-4 py-2 font-mono text-slate-700">
                      {job.attempts}/{job.maxAttempts}
                    </td>
                    <td className="px-4 py-2 font-mono text-slate-500">
                      {formatDateTimeIST(job.status === 'PENDING' ? job.nextRetryAt : job.updatedAt)}
                    </td>
                    <td className="px-4 py-2 text-slate-600 max-w-xs truncate" title={job.lastError || job.reason}>
                      {job.lastError ? <span className="text-red-600">{job.lastError}</span> : job.reason}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Section 2: PostgreSQL JSON Snapshot Backups */}
      <section className="space-y-4 pt-4 border-t border-slate-200">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">PostgreSQL Snapshot Backup &amp; Restore (.json)</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Automatic schedule: <span className="font-semibold text-slate-700">{autoBackupSchedule}</span> (IST) · Snapshots are stored persistently inside PostgreSQL with SHA-256 verification and survive Render restarts
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                downloadFile(
                  '/api/admin/backups/export-live',
                  `cablenet-pg-live-${new Date().toISOString().slice(0, 10)}.json`
                )
              }
              className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Download Live Snapshot</span>
            </button>
            <label className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer">
              <Upload className="w-4 h-4" />
              <span>Upload &amp; Restore .json</span>
              <input
                type="file"
                accept=".json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleUploadRestore(f);
                }}
              />
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={createBackup}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
              {busy ? 'Creating Backup...' : 'Create Backup Now'}
            </button>
          </div>
        </div>

        {msg && <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800">{msg}</div>}
        {error && <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-700">{error}</div>}

        {/* Off-site Storage Readiness & Neon Integrity Audit */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {storageStatus && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-slate-900">Independent Backup Storage Targets</h3>
                <span className="text-[11px] font-medium text-emerald-700">Render temp disk disabled</span>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
                  <p className="text-slate-500">PostgreSQL Snapshots</p>
                  <p className="font-semibold text-emerald-700 mt-0.5">Active (Latest 14)</p>
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
                  <p className="text-slate-500">Google Sheets Ledger</p>
                  <p className={`font-semibold mt-0.5 ${cfg?.configured ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {cfg?.configured ? 'Active (13 Tabs)' : 'Env Vars Needed'}
                  </p>
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
                  <p className="text-slate-500">Google Drive Off-Site</p>
                  <p className={`font-semibold mt-0.5 ${storageStatus.googleDrive.configured ? 'text-emerald-700' : 'text-slate-600'}`}>
                    {storageStatus.googleDrive.configured ? 'Connected' : 'Optional (Set Folder ID)'}
                  </p>
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
                  <p className="text-slate-500">S3 / Cloudflare R2</p>
                  <p className={`font-semibold mt-0.5 ${storageStatus.s3Compatible.configured ? 'text-emerald-700' : 'text-slate-600'}`}>
                    {storageStatus.s3Compatible.configured ? `Bucket: ${storageStatus.s3Compatible.bucket}` : 'Optional (Set S3 Env)'}
                  </p>
                </div>
              </div>
            </div>
          )}

          {integrityReport && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold text-slate-900">PostgreSQL Record Verification ({integrityReport.provider})</h3>
                <span className={`font-semibold ${integrityReport.integrityChecks.allChecksPassed ? 'text-emerald-700' : 'text-amber-700'}`}>
                  {integrityReport.integrityChecks.allChecksPassed ? 'All Verified' : 'Missing Records Found'}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-1 font-mono">
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-2">
                  <p className="font-sans text-[11px] text-slate-500">Customers</p>
                  <p className="font-bold text-slate-900">{integrityReport.counts.customers}</p>
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-2">
                  <p className="font-sans text-[11px] text-slate-500">Payments</p>
                  <p className="font-bold text-slate-900">{integrityReport.counts.confirmedPayments}</p>
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-2">
                  <p className="font-sans text-[11px] text-slate-500">Collected</p>
                  <p className="font-bold text-emerald-700">{formatINR(integrityReport.financials.totalConfirmedCollectedPaise)}</p>
                </div>
              </div>
              {(integrityReport.datasetVerification.missingCableRecordsCount > 0 ||
                integrityReport.datasetVerification.missingInternetRecordsCount > 0 ||
                integrityReport.integrityChecks.activeCustomersMissingCurrentMonthInvoice > 0) && (
                <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-amber-800">
                    Missing: {integrityReport.datasetVerification.missingCableRecordsCount} Cable,{' '}
                    {integrityReport.datasetVerification.missingInternetRecordsCount} Internet,{' '}
                    {integrityReport.integrityChecks.activeCustomersMissingCurrentMonthInvoice} current invoices
                  </span>
                  <button
                    type="button"
                    disabled={migratingMissing}
                    onClick={handleSafeMigrateMissing}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-amber-600 rounded-lg hover:bg-amber-700 cursor-pointer disabled:opacity-50"
                  >
                    {migratingMissing ? 'Migrating...' : 'Safely Add Missing Records'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Backup Filename</th>
                <th className="px-4 py-2.5 font-semibold">Date (IST)</th>
                <th className="px-4 py-2.5 font-semibold text-right">Size</th>
                <th className="px-4 py-2.5 font-semibold">Status</th>
                <th className="px-4 py-2.5 font-semibold">Notes</th>
                <th className="px-4 py-2.5 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-500">Loading backup history...</td></tr>
              ) : backups.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    <Database className="w-7 h-7 text-slate-300 mx-auto mb-2" />
                    No backups created yet. Click "Create Backup Now" to snapshot your PostgreSQL database.
                  </td>
                </tr>
              ) : (
                backups.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono text-slate-900">{b.filename}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-600">{formatDateTimeIST(b.createdAt)}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{(b.sizeBytes / 1024).toFixed(1)} KB</td>
                    <td className="px-4 py-2.5"><StatusText status={b.status} /></td>
                    <td className="px-4 py-2.5 text-slate-600">{b.notes || '—'}</td>
                    <td className="px-4 py-2.5 text-right space-x-2">
                      {b.status === 'COMPLETED' && (
                        <>
                          <button
                            type="button"
                            onClick={() => downloadFile(`/api/admin/backups/${encodeURIComponent(b.filename)}/download`, b.filename)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Download
                          </button>
                          <button
                            type="button"
                            onClick={() => setRestoreTarget(b.filename)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 border border-amber-300 text-amber-800 rounded hover:bg-amber-50 cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Restore
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <ConfirmDialog
        open={Boolean(restoreTarget)}
        title="Restore Database From Backup"
        description={`A pre-restore safety backup will be created automatically before restoring "${restoreTarget}". Proceed?`}
        confirmLabel="Restore Database"
        variant="danger"
        loading={busy}
        onConfirm={confirmRestore}
        onCancel={() => setRestoreTarget(null)}
      />
    </div>
  );
};
