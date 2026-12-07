import React, { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { BrandLogo } from '../../components/BrandLogo.tsx';
import { apiFetch } from '../../lib/api.ts';

export const ForgotPasswordPage: React.FC<{
  onBackLogin: () => void;
  onNavigateReset: () => void;
}> = ({ onBackLogin, onNavigateReset }) => {
  const [identifier, setIdentifier] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    if (!identifier.trim()) {
      setError('Enter your username or email.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ identifier: identifier.trim() }),
      });
      setMessage(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center py-10 px-4">
      <div className="mx-auto w-full max-w-md">
        <div className="flex items-center justify-center gap-3 mb-6">
          <BrandLogo size={36} />
          <span className="text-xl font-bold text-slate-900">CableNet Manager</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-900">Forgot Password</h2>
          <p className="mt-1 text-sm text-slate-500">
            Request a time-limited verification code to reset your account password.
          </p>

          {error && <div className="mt-4 rounded-lg bg-red-50 border border-red-200 p-3 text-sm text-red-700">{error}</div>}
          {message && (
            <div className="mt-4 rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-800">
              {message}
              <button
                type="button"
                onClick={onNavigateReset}
                className="block mt-2 font-semibold text-blue-700 hover:underline cursor-pointer"
              >
                Enter Reset Code →
              </button>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Username or Email</label>
              <input
                type="text"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="owner@cablenet.in"
                className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold rounded-lg cursor-pointer disabled:opacity-60"
            >
              {loading ? 'Generating Code...' : 'Request Reset Code'}
            </button>
          </form>

          <div className="mt-5 flex items-center justify-between text-sm">
            <button type="button" onClick={onBackLogin} className="inline-flex items-center gap-1.5 text-slate-600 hover:text-slate-900 cursor-pointer">
              <ArrowLeft className="w-4 h-4" />
              Back to Login
            </button>
            <button type="button" onClick={onNavigateReset} className="text-blue-700 hover:underline cursor-pointer">
              Already have a code?
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
