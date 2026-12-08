import React, { useEffect, useState } from 'react';
import { Database, Download, KeyRound, Plus, RotateCcw, Save, Upload, UserPlus, X } from 'lucide-react';
import { apiFetch, downloadFile } from '../../lib/api.ts';
import { formatDateTimeIST } from '../../shared/date.ts';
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
            <label className="block text-xs font-medium text-slate-700 mb-1">Business WhatsApp Sender (FROM)</label>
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
      setMsg(`Password reset for ${resetTarget.fullName}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed');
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
}

export const BackupRestorePage: React.FC = () => {
  const [backups, setBackups] = useState<BackupRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [restoreTarget, setRestoreTarget] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    apiFetch<{ backups: BackupRow[] }>('/api/admin/backups')
      .then((r) => setBackups(r.backups))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const createBackup = async () => {
    setBusy(true);
    setError('');
    setMsg('');
    try {
      await apiFetch('/api/admin/backups', { method: 'POST', body: JSON.stringify({}) });
      setMsg('Safe SQLite online backup created.');
      load();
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
      load();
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
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Restore failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">SQLite Backup &amp; Restore</h1>
          <p className="text-xs text-slate-500 mt-0.5">Uses SQLite online backup API with SHA-256 verification and pre-restore safety snapshots</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer">
            <Upload className="w-4 h-4" />
            <span>Upload &amp; Restore .db</span>
            <input
              type="file"
              accept=".db,.sqlite"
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
                  No backups created yet. Click "Create Backup Now" to snapshot your SQLite database.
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
