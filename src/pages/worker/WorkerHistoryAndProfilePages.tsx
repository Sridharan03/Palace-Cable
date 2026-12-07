import React, { useEffect, useState } from 'react';
import { CheckCircle2, Flag, KeyRound, LogOut, Printer, Send, X } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatDateTimeIST, formatINR, getISTParts } from '../../shared/date.ts';
import { StatusText } from '../../components/ui/StatusText.tsx';
import { useAuth } from '../../context/AuthContext.tsx';
import { PWAInstallButton } from '../../components/PWAInstallButton.tsx';

interface WorkerPayment {
  id: number;
  receiptNumber: string;
  amountPaise: number;
  method: 'CASH' | 'UPI';
  upiReference: string | null;
  paymentDate: string;
  status: string;
  customer: { customerCode: string; name: string; area: string };
}

export const WorkerCollectionsListPage: React.FC<{
  mode: 'today' | 'history';
  onOpenReceipt: (id: number) => void;
}> = ({ mode, onOpenReceipt }) => {
  const ist = getISTParts();
  const [payments, setPayments] = useState<WorkerPayment[]>([]);
  const [summary, setSummary] = useState({ cashTotalPaise: 0, upiTotalPaise: 0, totalCollectedPaise: 0 });
  const [session, setSession] = useState<{ id: number; status: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [submittedMsg, setSubmittedMsg] = useState('');

  const [corrTarget, setCorrTarget] = useState<WorkerPayment | null>(null);
  const [reqAmount, setReqAmount] = useState(0);
  const [reqMethod, setReqMethod] = useState<'CASH' | 'UPI'>('CASH');
  const [reqReason, setReqReason] = useState('');
  const [corrMsg, setCorrMsg] = useState('');

  const load = () => {
    setLoading(true);
    const params = new URLSearchParams({ pageSize: '50' });
    if (mode === 'today') params.set('date', ist.isoDate);
    Promise.all([
      apiFetch<{ payments: WorkerPayment[]; summary: typeof summary }>(`/api/payments?${params.toString()}`),
      mode === 'today'
        ? apiFetch<{ sessions: Array<{ id: number; status: string }> }>(`/api/payments/sessions/today?date=${ist.isoDate}`)
        : Promise.resolve({ sessions: [] }),
    ])
      .then(([pRes, sRes]) => {
        setPayments(pRes.payments);
        setSummary(pRes.summary);
        setSession(sRes.sessions[0] || null);
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [mode]);

  const submitSession = async () => {
    if (!session) return;
    await apiFetch(`/api/payments/sessions/${session.id}/submit`, { method: 'POST', body: JSON.stringify({}) });
    setSubmittedMsg("Today's collection submitted to Owner for verification.");
    load();
  };

  const handleRequestCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!corrTarget) return;
    await apiFetch(`/api/payments/${corrTarget.id}/correction-request`, {
      method: 'POST',
      body: JSON.stringify({
        requestedAmountRupees: Number(reqAmount),
        requestedMethod: reqMethod,
        reason: reqReason,
      }),
    });
    setCorrTarget(null);
    setCorrMsg('Correction request submitted to Owner for audit review.');
    setTimeout(() => setCorrMsg(''), 4000);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">
            {mode === 'today' ? "Today's Collections" : 'My Payment History'}
          </h1>
          <p className="text-xs text-slate-500">
            Total {formatINR(summary.totalCollectedPaise)} · Cash {formatINR(summary.cashTotalPaise)} · UPI {formatINR(summary.upiTotalPaise)}
          </p>
        </div>

        {mode === 'today' && session && session.status === 'OPEN' && payments.length > 0 && (
          <button
            type="button"
            onClick={submitSession}
            className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 bg-slate-900 text-white text-xs font-semibold rounded-xl cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            Submit Day&apos;s Collection
          </button>
        )}
      </div>

      {submittedMsg && <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800">{submittedMsg}</div>}
      {corrMsg && <div className="rounded-xl bg-blue-50 border border-blue-200 p-3 text-xs text-blue-800">{corrMsg}</div>}

      <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100">
        {loading ? (
          <div className="p-6 text-center text-xs text-slate-500">Loading collections...</div>
        ) : payments.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">No collections recorded for this period.</div>
        ) : (
          payments.map((p) => (
            <div key={p.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-sm text-slate-900">{p.customer.name}</span>
                  <StatusText status={p.status} />
                </div>
                <p className="text-xs text-slate-500 font-mono mt-0.5">
                  {p.receiptNumber} · {p.method} · {formatDateTimeIST(p.paymentDate)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono font-bold text-slate-900 tabular-nums mr-1">{formatINR(p.amountPaise)}</span>
                <button
                  type="button"
                  onClick={() => onOpenReceipt(p.id)}
                  className="min-w-[40px] min-h-[40px] flex items-center justify-center border border-slate-300 rounded-xl hover:bg-slate-50 cursor-pointer"
                  title="Print Receipt"
                >
                  <Printer className="w-4 h-4 text-slate-700" />
                </button>
                {p.status === 'CONFIRMED' && (
                  <button
                    type="button"
                    onClick={() => {
                      setCorrTarget(p);
                      setReqAmount(p.amountPaise / 100);
                      setReqMethod(p.method);
                      setReqReason('');
                    }}
                    className="min-h-[40px] px-2.5 border border-slate-300 rounded-xl text-xs text-slate-700 hover:bg-slate-50 cursor-pointer inline-flex items-center gap-1"
                  >
                    <Flag className="w-3.5 h-3.5 text-amber-700" />
                    Correction
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {corrTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleRequestCorrection} className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Request Payment Correction</h3>
              <button type="button" onClick={() => setCorrTarget(null)} className="text-slate-400 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-slate-600 font-mono">{corrTarget.receiptNumber} · {corrTarget.customer.name}</p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Correct Amount (₹)</label>
                <input type="number" required min={1} value={reqAmount} onChange={(e) => setReqAmount(Number(e.target.value))} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Correct Method</label>
                <select value={reqMethod} onChange={(e) => setReqMethod(e.target.value as 'CASH' | 'UPI')} className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-xl">
                  <option value="CASH">Cash</option>
                  <option value="UPI">UPI</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Reason for Owner Review *</label>
              <textarea required rows={3} value={reqReason} onChange={(e) => setReqReason(e.target.value)} placeholder="Explain what needs correction..." className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setCorrTarget(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-xl cursor-pointer">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-xl cursor-pointer">Submit Request</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export const WorkerProfilePage: React.FC = () => {
  const { user, logout } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('');
    setError('');
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setMsg(res.message);
      setCurrentPassword('');
      setNewPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed');
    }
  };

  return (
    <div className="max-w-lg mx-auto space-y-5">
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
        <h1 className="text-lg font-bold text-slate-900">{user?.fullName}</h1>
        <p className="text-xs font-mono text-slate-500">@{user?.username} · {user?.email}</p>
        <p className="text-xs text-slate-600">Role: Field Collection Worker</p>
        <div className="pt-2 flex flex-wrap gap-3">
          <PWAInstallButton />
          <button
            type="button"
            onClick={logout}
            className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-red-700 border border-red-300 rounded-xl hover:bg-red-50 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </div>

      <form onSubmit={handlePasswordChange} className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-blue-700" />
          <h2 className="text-sm font-semibold text-slate-900">Change Password</h2>
        </div>
        {msg && (
          <div className="flex items-center gap-2 rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{msg}</span>
          </div>
        )}
        {error && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700">{error}</div>}
        <input type="password" required placeholder="Current Password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className="w-full min-h-[44px] px-3 text-sm border border-slate-300 rounded-xl" />
        <input type="password" required minLength={8} placeholder="New Password (min 8 chars)" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="w-full min-h-[44px] px-3 text-sm border border-slate-300 rounded-xl" />
        <button type="submit" className="w-full min-h-[44px] bg-slate-900 text-white text-xs font-semibold rounded-xl cursor-pointer">
          Update Password
        </button>
      </form>
    </div>
  );
};
