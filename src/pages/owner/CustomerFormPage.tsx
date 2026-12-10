import React, { useEffect, useState } from 'react';
import { ArrowLeft, Save, Trash2 } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatINR } from '../../shared/date.ts';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog.tsx';

interface ServicePlan {
  id: number;
  serviceType: 'CABLE' | 'INTERNET';
  name: string;
  speed: string | null;
  monthlyPricePaise: number;
  isActive: boolean;
}

interface StaffUser {
  id: number;
  username: string;
  fullName: string;
  role: string;
  isActive: boolean;
}

function toInputDate(iso: unknown): string {
  if (!iso) return '';
  const d = new Date(String(iso));
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

export const CustomerFormPage: React.FC<{
  customerId?: number;
  initialService?: 'ALL' | 'CABLE' | 'INTERNET';
  onSaved: (id: number) => void;
  onCancel: () => void;
}> = ({ customerId, initialService = 'ALL', onSaved, onCancel }) => {
  const isEdit = Boolean(customerId);
  const [plans, setPlans] = useState<ServicePlan[]>([]);
  const [areas, setAreas] = useState<string[]>([]);
  const [staffUsers, setStaffUsers] = useState<StaffUser[]>([]);
  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [error, setError] = useState('');

  const [customerCode, setCustomerCode] = useState('');
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [alternateMobile, setAlternateMobile] = useState('');
  const [address, setAddress] = useState('');
  const [area, setArea] = useState(initialService === 'INTERNET' ? 'Internet' : 'SPN');
  const [status, setStatus] = useState<'ACTIVE' | 'INACTIVE' | 'SUSPENDED' | 'DISCONNECTED'>('ACTIVE');
  const [remarks, setRemarks] = useState('');
  const [assignedWorkerId, setAssignedWorkerId] = useState<string>('');
  const [installationDate, setInstallationDate] = useState('');
  const [renewalDate, setRenewalDate] = useState('');

  const [cableEnabled, setCableEnabled] = useState(initialService !== 'INTERNET');
  const [cableChargeRupees, setCableChargeRupees] = useState(300);
  const [cableConnectionNo, setCableConnectionNo] = useState('');
  const [setTopBoxNo, setSetTopBoxNo] = useState('');

  const [internetEnabled, setInternetEnabled] = useState(initialService === 'INTERNET');
  const [internetChargeRupees, setInternetChargeRupees] = useState(500);
  const [internetUsername, setInternetUsername] = useState('');
  const [internetPlanName, setInternetPlanName] = useState('');
  const [internetSpeed, setInternetSpeed] = useState('');
  const [openingBalanceRupees, setOpeningBalanceRupees] = useState(0);
  const [whatsappConsent, setWhatsappConsent] = useState(false);
  const [consentMeta, setConsentMeta] = useState<{
    at: string | null;
    source: string | null;
    revokedAt: string | null;
  }>({ at: null, source: null, revokedAt: null });

  useEffect(() => {
    apiFetch<{ plans: ServicePlan[] }>('/api/plans').then((r) => setPlans(r.plans)).catch(() => {});
    apiFetch<{ areas: string[] }>('/api/customers/areas').then((r) => setAreas(r.areas || [])).catch(() => {});
    apiFetch<{ users: StaffUser[] }>('/api/admin/users')
      .then((r) => setStaffUsers((r.users || []).filter((u) => u.isActive)))
      .catch(() => {});

    if (customerId) {
      apiFetch<{ customer: Record<string, unknown> }>(`/api/customers/${customerId}`)
        .then(({ customer: c }) => {
          setCustomerCode(String(c.customerCode || ''));
          setName(String(c.name || ''));
          setMobile(String(c.mobile || 'Not Provided'));
          setAlternateMobile(String(c.alternateMobile || ''));
          setAddress(String(c.address || ''));
          setArea(String(c.area || ''));
          setStatus((c.status as typeof status) || 'ACTIVE');
          setRemarks(String(c.remarks || ''));
          setAssignedWorkerId(c.assignedWorkerId ? String(c.assignedWorkerId) : '');
          setInstallationDate(toInputDate(c.installationDate));
          setRenewalDate(toInputDate(c.renewalDate));
          setCableEnabled(Boolean(c.cableEnabled));
          setCableChargeRupees(Number(c.cableChargePaise || 0) / 100);
          setCableConnectionNo(String(c.cableConnectionNo || ''));
          setSetTopBoxNo(String(c.setTopBoxNo || ''));
          setInternetEnabled(Boolean(c.internetEnabled));
          setInternetChargeRupees(Number(c.internetChargePaise || 0) / 100);
          setInternetUsername(String(c.internetUsername || ''));
          setInternetPlanName(String(c.internetPlanName || ''));
          setInternetSpeed(String(c.internetSpeed || ''));
          setOpeningBalanceRupees(Number(c.openingBalancePaise || 0) / 100);
          setWhatsappConsent(Boolean(c.whatsappConsent));
          setConsentMeta({
            at: c.whatsappConsentAt ? String(c.whatsappConsentAt) : null,
            source: c.whatsappConsentSource ? String(c.whatsappConsentSource) : null,
            revokedAt: c.whatsappConsentRevokedAt ? String(c.whatsappConsentRevokedAt) : null,
          });
        })
        .catch((err) => setError(err.message))
        .finally(() => setLoading(false));
    }
  }, [customerId]);

  const cablePlans = plans.filter((p) => p.serviceType === 'CABLE' && p.isActive);
  const internetPlans = plans.filter((p) => p.serviceType === 'INTERNET' && p.isActive);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!name.trim() || !area.trim()) {
      setError('Customer name and area/zone are required.');
      return;
    }

    const cleanAddress = address.trim() || `${area.trim()} Zone`;
    const cleanMobile = mobile.trim() || 'Not Provided';

    setSaving(true);
    try {
      const payload = {
        customerCode: customerCode.trim() || undefined,
        name: name.trim(),
        mobile: cleanMobile,
        alternateMobile: alternateMobile.trim() || null,
        address: cleanAddress,
        area: area.trim(),
        status,
        remarks: remarks.trim() || null,
        assignedWorkerId: assignedWorkerId ? Number(assignedWorkerId) : null,
        installationDate: installationDate || null,
        renewalDate: renewalDate || null,
        cableEnabled,
        cableChargeRupees: cableEnabled ? Number(cableChargeRupees) || 0 : 0,
        cableConnectionNo: cableConnectionNo.trim() || null,
        setTopBoxNo: setTopBoxNo.trim() || null,
        internetEnabled,
        internetChargeRupees: internetEnabled ? Number(internetChargeRupees) || 0 : 0,
        internetUsername: internetUsername.trim() || null,
        internetPlanName: internetPlanName.trim() || null,
        internetSpeed: internetSpeed.trim() || null,
        openingBalanceRupees: Number(openingBalanceRupees) || 0,
        whatsappConsent,
      };

      const res = isEdit
        ? await apiFetch<{ customer: { id: number } }>(`/api/customers/${customerId}`, {
            method: 'PUT',
            body: JSON.stringify(payload),
          })
        : await apiFetch<{ customer: { id: number } }>('/api/customers', {
            method: 'POST',
            body: JSON.stringify(payload),
          });

      onSaved(res.customer.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save customer');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCustomer = async () => {
    if (!customerId) return;
    setDeleting(true);
    setError('');
    try {
      await apiFetch(`/api/customers/${customerId}`, { method: 'DELETE' });
      setDeleteDialogOpen(false);
      onCancel();
    } catch (err) {
      setDeleteDialogOpen(false);
      setError(err instanceof Error ? err.message : 'Unable to archive customer');
    } finally {
      setDeleting(false);
    }
  };

  if (loading) {
    return <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500">Loading customer details...</div>;
  }

  const monthlyTotalPaise =
    (status === 'ACTIVE' ? (cableEnabled ? cableChargeRupees * 100 : 0) + (internetEnabled ? internetChargeRupees * 100 : 0) : 0);

  return (
    <div className="max-w-4xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="p-2 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 text-slate-700" />
          </button>
          <div>
            <h1 className="text-xl font-bold text-slate-900">{isEdit ? `Edit Customer ${customerCode}` : 'Add New Customer'}</h1>
            <p className="text-xs text-slate-500">
              Edit subscriber info, Cable TV &amp; Internet pricing — updates Neon PostgreSQL &amp; active month bill immediately
            </p>
          </div>
        </div>
        <div className="text-right">
          <p className="text-xs text-slate-500">Active Monthly Bill</p>
          <p className="text-lg font-bold font-mono text-blue-700 tabular-nums">{formatINR(monthlyTotalPaise)}</p>
        </div>
      </div>

      {error && <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">{error}</div>}

      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-2">Basic Information</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Customer ID {isEdit ? '' : '(optional auto)'}</label>
              <input
                type="text"
                value={customerCode}
                onChange={(e) => setCustomerCode(e.target.value)}
                placeholder="Auto-generated e.g. CN-0201"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Customer Name *</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Mobile Number</label>
              <input
                type="tel"
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
                placeholder="10-digit mobile or Not Provided"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Alternate Mobile</label>
              <input
                type="tel"
                value={alternateMobile}
                onChange={(e) => setAlternateMobile(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Area / Zone *</label>
              <input
                type="text"
                required
                list="cablenet-area-suggestions"
                value={area}
                onChange={(e) => setArea(e.target.value)}
                placeholder="SPN, AKS, NN..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <datalist id="cablenet-area-suggestions">
                {Array.from(new Set(['SPN', 'AKS', 'NN', ...areas])).map((a) => (
                  <option key={a} value={a} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as typeof status)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              >
                <option value="ACTIVE">Active</option>
                <option value="INACTIVE">Inactive</option>
                <option value="SUSPENDED">Suspended</option>
                <option value="DISCONNECTED">Disconnected (DA)</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Full Address</label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder={`${area || 'SPN'} Zone`}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Opening Balance (₹)</label>
              <input
                type="number"
                min={0}
                step="1"
                value={openingBalanceRupees}
                onChange={(e) => setOpeningBalanceRupees(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Assigned Collector</label>
              <select
                value={assignedWorkerId}
                onChange={(e) => setAssignedWorkerId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              >
                <option value="">-- Unassigned --</option>
                {staffUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.fullName} ({u.role})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Installation Date</label>
              <input
                type="date"
                value={installationDate}
                onChange={(e) => setInstallationDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Renewal Date</label>
              <input
                type="date"
                value={renewalDate}
                onChange={(e) => setRenewalDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
            <input
              type="text"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Collection timing preference, Balaji GPay, landmark..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1.5">
            <label className="inline-flex items-start gap-2.5 text-xs font-medium text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={whatsappConsent}
                onChange={(e) => setWhatsappConsent(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-blue-700"
              />
              <span>
                Customer explicitly opted in to receive WhatsApp monthly bills, payment confirmations &amp; service alerts
                <span className="block text-[11px] font-normal text-slate-500 mt-0.5">
                  Unchecked by default. Enable after the customer agrees to WhatsApp reminders/receipts. Unchecking records a revocation timestamp.
                </span>
              </span>
            </label>
            {(consentMeta.at || consentMeta.revokedAt) && (
              <p className="text-[11px] text-slate-500 pl-6">
                {consentMeta.at && `Opted in: ${new Date(consentMeta.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} (${consentMeta.source || 'OWNER_FORM'})`}
                {consentMeta.revokedAt && ` · Revoked: ${new Date(consentMeta.revokedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`}
              </p>
            )}
          </div>
        </div>

        {/* Cable TV & Internet Services */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h2 className="text-sm font-semibold text-slate-900">Cable TV Service</h2>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input type="checkbox" checked={cableEnabled} onChange={(e) => setCableEnabled(e.target.checked)} />
                <span>Enabled</span>
              </label>
            </div>

            {cableEnabled && (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Quick Select Plan</label>
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      const p = cablePlans.find((pl) => pl.id === Number(e.target.value));
                      if (p) setCableChargeRupees(p.monthlyPricePaise / 100);
                    }}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="">-- Custom / Select Cable Plan --</option>
                    {cablePlans.map((p) => (
                      <option key={p.id} value={p.id}>{p.name} ({formatINR(p.monthlyPricePaise)})</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Monthly Cable Charge (₹)</label>
                  <input
                    type="number"
                    min={0}
                    value={cableChargeRupees}
                    onChange={(e) => setCableChargeRupees(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Connection No</label>
                  <input
                    type="text"
                    value={cableConnectionNo}
                    onChange={(e) => setCableConnectionNo(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Set-Top Box No</label>
                  <input
                    type="text"
                    value={setTopBoxNo}
                    onChange={(e) => setSetTopBoxNo(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h2 className="text-sm font-semibold text-slate-900">Internet Broadband Service</h2>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input type="checkbox" checked={internetEnabled} onChange={(e) => setInternetEnabled(e.target.checked)} />
                <span>Enabled</span>
              </label>
            </div>

            {internetEnabled && (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Quick Select Plan</label>
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      const p = internetPlans.find((pl) => pl.id === Number(e.target.value));
                      if (p) {
                        setInternetPlanName(p.name);
                        setInternetSpeed(p.speed || '');
                        setInternetChargeRupees(p.monthlyPricePaise / 100);
                      }
                    }}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="">-- Custom / Select Internet Plan --</option>
                    {internetPlans.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} {p.speed ? `(${p.speed})` : ''} — {formatINR(p.monthlyPricePaise)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Monthly Internet Charge (₹)</label>
                  <input
                    type="number"
                    min={0}
                    value={internetChargeRupees}
                    onChange={(e) => setInternetChargeRupees(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Plan Name</label>
                    <input
                      type="text"
                      value={internetPlanName}
                      onChange={(e) => setInternetPlanName(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Speed</label>
                    <input
                      type="text"
                      value={internetSpeed}
                      onChange={(e) => setInternetSpeed(e.target.value)}
                      placeholder="e.g. 75 Mbps"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">PPPoE / Internet Username</label>
                  <input
                    type="text"
                    value={internetUsername}
                    onChange={(e) => setInternetUsername(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          {isEdit ? (
            <button
              type="button"
              onClick={() => setDeleteDialogOpen(true)}
              disabled={deleting}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Archive Customer
            </button>
          ) : (
            <div />
          )}

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onCancel}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer disabled:opacity-60"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Saving...' : isEdit ? 'Save Changes' : 'Create Customer'}
            </button>
          </div>
        </div>
      </form>

      <ConfirmDialog
        open={deleteDialogOpen}
        title="Archive Customer Record"
        description={`Remove ${name} (${customerCode}) from active customer lists? Customers with confirmed payment history cannot be archived (set them to Disconnected instead).`}
        confirmLabel={deleting ? 'Archiving...' : 'Archive Customer'}
        onConfirm={handleDeleteCustomer}
        onCancel={() => setDeleteDialogOpen(false)}
      />
    </div>
  );
};
