import React, { useEffect, useState } from 'react';
import { Plus, Power } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatINR } from '../../shared/date.ts';
import { StatusText } from '../../components/ui/StatusText.tsx';

interface Plan {
  id: number;
  serviceType: 'CABLE' | 'INTERNET';
  name: string;
  speed: string | null;
  monthlyPricePaise: number;
  description: string | null;
  isActive: boolean;
}

export const ServicePlansPage: React.FC = () => {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Plan | null>(null);

  const [serviceType, setServiceType] = useState<'CABLE' | 'INTERNET'>('CABLE');
  const [name, setName] = useState('');
  const [speed, setSpeed] = useState('');
  const [priceRupees, setPriceRupees] = useState(250);
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const load = () => {
    setLoading(true);
    setError('');
    apiFetch<{ plans: Plan[] }>('/api/plans')
      .then((r) => setPlans(r.plans))
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load service plans');
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const openNew = () => {
    setEditing(null);
    setServiceType('CABLE');
    setName('');
    setSpeed('');
    setPriceRupees(250);
    setDescription('');
    setError('');
    setShowForm(true);
  };

  const openEdit = (p: Plan) => {
    setEditing(p);
    setServiceType(p.serviceType);
    setName(p.name);
    setSpeed(p.speed || '');
    setPriceRupees(p.monthlyPricePaise / 100);
    setDescription(p.description || '');
    setError('');
    setShowForm(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const payload = {
        serviceType,
        name,
        speed: serviceType === 'INTERNET' ? speed : null,
        monthlyPriceRupees: Number(priceRupees),
        description,
        isActive: editing ? editing.isActive : true,
      };
      if (editing) {
        await apiFetch(`/api/plans/${editing.id}`, { method: 'PUT', body: JSON.stringify(payload) });
      } else {
        await apiFetch('/api/plans', { method: 'POST', body: JSON.stringify(payload) });
      }
      setShowForm(false);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save plan');
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (id: number) => {
    setError('');
    try {
      await apiFetch(`/api/plans/${id}/toggle`, { method: 'PATCH' });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update plan status');
    }
  };

  const cablePlans = plans.filter((p) => p.serviceType === 'CABLE');
  const internetPlans = plans.filter((p) => p.serviceType === 'INTERNET');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Services &amp; Subscription Plans</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Manage Cable TV and Internet Broadband packages. Historical invoices preserve original billed amounts.
          </p>
        </div>
        <button
          type="button"
          onClick={openNew}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Add Service Plan
        </button>
      </div>

      {showForm && (
        <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900">{editing ? 'Edit Plan' : 'New Service Plan'}</h2>
          {error && <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-700">{error}</div>}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Service Type</label>
              <select
                value={serviceType}
                onChange={(e) => setServiceType(e.target.value as 'CABLE' | 'INTERNET')}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              >
                <option value="CABLE">Cable TV</option>
                <option value="INTERNET">Internet</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Plan Name *</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            {serviceType === 'INTERNET' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Speed</label>
                <input
                  type="text"
                  value={speed}
                  onChange={(e) => setSpeed(e.target.value)}
                  placeholder="e.g. 100 Mbps"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Monthly Price (₹) *</label>
              <input
                type="number"
                required
                min={0}
                value={priceRupees}
                onChange={(e) => setPriceRupees(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Description</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg cursor-pointer">
              {saving ? 'Saving...' : 'Save Plan'}
            </button>
          </div>
        </form>
      )}

      {error && !showForm && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs text-red-700 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button type="button" onClick={load} className="font-semibold underline cursor-pointer shrink-0">
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500">Loading plans...</div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {[
            { title: 'Cable TV Plans', items: cablePlans },
            { title: 'Internet Broadband Plans', items: internetPlans },
          ].map((group) => (
            <div key={group.title} className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50">
                <h2 className="text-sm font-semibold text-slate-900">{group.title}</h2>
              </div>
              <div className="divide-y divide-slate-100">
                {group.items.map((p) => (
                  <div key={p.id} className="p-4 flex items-center justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-sm text-slate-900">{p.name}</span>
                        {p.speed && <span className="text-xs font-mono text-blue-700">· {p.speed}</span>}
                        <StatusText status={p.isActive ? 'ACTIVE' : 'INACTIVE'} />
                      </div>
                      {p.description && <p className="text-xs text-slate-500 mt-0.5">{p.description}</p>}
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="font-mono font-bold text-slate-900 tabular-nums">{formatINR(p.monthlyPricePaise)}</span>
                      <button
                        type="button"
                        onClick={() => openEdit(p)}
                        className="px-2.5 py-1 text-xs border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggle(p.id)}
                        className="p-1.5 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                        title={p.isActive ? 'Deactivate' : 'Activate'}
                      >
                        <Power className="w-3.5 h-3.5 text-slate-600" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
