import React, { useEffect, useState } from 'react';
import { AlertTriangle, Eye, EyeOff, Lock, RefreshCw, ShieldCheck, UserCheck } from 'lucide-react';
import { BrandLogo } from '../../components/BrandLogo.tsx';
import { useAuth } from '../../context/AuthContext.tsx';
import { apiFetch, setFallbackSessionToken } from '../../lib/api.ts';

interface LoginPageProps {
  onNavigateForgot: () => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({ onNavigateForgot }) => {
  const { login, dbError, refreshSession } = useAuth();
  const [needsOwnerSetup, setNeedsOwnerSetup] = useState(false);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [retryingDb, setRetryingDb] = useState(false);
  const [error, setError] = useState('');

  // One-time Owner setup state (only active if database has 0 owner users)
  const [setupForm, setSetupForm] = useState({
    fullName: '',
    username: 'owner',
    email: '',
    phone: '',
    password: '',
    confirmPassword: '',
  });

  useEffect(() => {
    apiFetch<{ needsOwnerSetup: boolean }>('/api/auth/setup-status')
      .then((res) => setNeedsOwnerSetup(Boolean(res?.needsOwnerSetup)))
      .catch(() => setNeedsOwnerSetup(false));
  }, []);

  const handleRetryDb = async () => {
    setRetryingDb(true);
    try {
      await refreshSession();
    } finally {
      setRetryingDb(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!identifier.trim() || !password) {
      setError('Please enter both username/email and password.');
      return;
    }
    setSubmitting(true);
    try {
      await login(identifier.trim(), password, rememberMe);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOwnerSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (setupForm.password !== setupForm.confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ sessionToken?: string }>('/api/auth/setup-owner', {
        method: 'POST',
        body: JSON.stringify({
          fullName: setupForm.fullName,
          username: setupForm.username,
          email: setupForm.email,
          phone: setupForm.phone || null,
          password: setupForm.password,
        }),
      });
      if (res?.sessionToken) {
        setFallbackSessionToken(res.sessionToken);
      }
      setNeedsOwnerSetup(false);
      await refreshSession();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete Owner setup');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center py-10 px-4 sm:px-6 lg:px-8">
      <div className="mx-auto w-full max-w-md">
        <div className="flex items-center justify-center gap-3 mb-6">
          <BrandLogo size={40} />
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">CableNet Manager</h1>
            <p className="text-xs text-slate-500">Cable TV &amp; Broadband Business Operations</p>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm">
          {dbError && (
            <div className="mb-5 rounded-xl bg-red-50 border border-red-200 p-4 text-xs text-red-800 space-y-2" role="alert">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-red-900">PostgreSQL Database Unavailable</p>
                  <p className="mt-0.5 leading-relaxed">{dbError}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleRetryDb}
                disabled={retryingDb}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-800 bg-white border border-red-300 rounded-lg hover:bg-red-100 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${retryingDb ? 'animate-spin' : ''}`} />
                {retryingDb ? 'Checking PostgreSQL...' : 'Retry Database Connection'}
              </button>
            </div>
          )}

          {error && (
            <div className="mb-5 rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700" role="alert">
              {error}
            </div>
          )}

          {needsOwnerSetup ? (
            <>
              <div className="mb-5">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-md mb-2">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  One-Time First-Run Setup
                </div>
                <h2 className="text-lg font-semibold text-slate-900">Create Owner Administrator Account</h2>
                <p className="mt-1 text-xs text-slate-500">
                  Set your private Owner credentials to lock this production instance. Use at least 8 characters with uppercase, lowercase, a number, and a symbol.
                </p>
              </div>
              <form onSubmit={handleOwnerSetup} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Owner Full Name</label>
                  <input
                    type="text"
                    required
                    value={setupForm.fullName}
                    onChange={(e) => setSetupForm({ ...setupForm, fullName: e.target.value })}
                    placeholder="e.g. Nitheesh"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Username</label>
                    <input
                      type="text"
                      required
                      value={setupForm.username}
                      onChange={(e) => setSetupForm({ ...setupForm, username: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Mobile Phone</label>
                    <input
                      type="text"
                      value={setupForm.phone}
                      onChange={(e) => setSetupForm({ ...setupForm, phone: e.target.value })}
                      placeholder="+91 ..."
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Owner Email</label>
                  <input
                    type="email"
                    required
                    value={setupForm.email}
                    onChange={(e) => setSetupForm({ ...setupForm, email: e.target.value })}
                    placeholder="owner@yourbusiness.in"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Strong Password</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={setupForm.password}
                    onChange={(e) => setSetupForm({ ...setupForm, password: e.target.value })}
                    placeholder="Uppercase, lowercase, digit & symbol"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Confirm Password</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={setupForm.confirmPassword}
                    onChange={(e) => setSetupForm({ ...setupForm, confirmPassword: e.target.value })}
                    placeholder="Re-enter password"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                  />
                </div>
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full mt-2 py-2.5 px-4 bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {submitting ? 'Creating Owner Account...' : 'Create Owner Account & Sign In'}
                </button>
              </form>
            </>
          ) : (
            <>
              <div className="mb-6">
                <h2 className="text-lg font-semibold text-slate-900">Sign in to your portal</h2>
                <p className="mt-1 text-sm text-slate-500">
                  Your account role routes you automatically to the Owner Admin or Field Collection portal.
                </p>
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label htmlFor="identifier" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Username or Email
                  </label>
                  <div className="relative">
                    <UserCheck className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="identifier"
                      type="text"
                      autoComplete="username"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="e.g. owner@cablenet.in"
                      className="w-full pl-9 pr-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="password" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full pl-9 pr-10 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <label className="inline-flex items-center gap-2 text-sm text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="rounded border-slate-300 text-blue-700 focus:ring-blue-700"
                    />
                    <span>Remember me (30 days)</span>
                  </label>

                  <button
                    type="button"
                    onClick={onNavigateForgot}
                    className="text-sm font-medium text-blue-700 hover:text-blue-800 cursor-pointer"
                  >
                    Forgot password?
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full mt-2 py-2.5 px-4 bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {submitting ? 'Signing in...' : 'Sign In'}
                </button>
              </form>
            </>
          )}
        </div>

        <p className="mt-6 text-center text-xs text-slate-500">
          Secured session authentication · Asia/Kolkata (IST) · INR Ledger
        </p>
      </div>
    </div>
  );
};
