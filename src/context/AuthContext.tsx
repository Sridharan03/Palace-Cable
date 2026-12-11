import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { ApiError, apiFetch, setFallbackSessionToken, subscribeDatabaseStatus } from '../lib/api.ts';

export interface AuthUser {
  id: number;
  username: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: 'OWNER' | 'WORKER';
}

export interface BusinessSummary {
  businessName: string;
  businessAddress?: string;
  contactNumber?: string;
  timezone: string;
  defaultCurrency: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  business: BusinessSummary | null;
  loading: boolean;
  dbError: string | null;
  isMockDb: boolean;
  login: (identifier: string, password: string, rememberMe: boolean) => Promise<AuthUser>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [business, setBusiness] = useState<BusinessSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [dbError, setDbError] = useState<string | null>(null);
  const [isMockDb, setIsMockDb] = useState(false);

  useEffect(() => {
    return subscribeDatabaseStatus((errMsg) => {
      setDbError(errMsg);
    });
  }, []);

  const checkHealthPersistence = useCallback(async () => {
    try {
      const health = await apiFetch<{ mocked?: boolean; persistent?: boolean }>('/api/health');
      setIsMockDb(Boolean(health?.mocked || health?.persistent === false));
      setDbError(null);
    } catch (healthErr) {
      if (healthErr instanceof ApiError && (healthErr.status === 503 || healthErr.code === 'DATABASE_UNAVAILABLE')) {
        setDbError(healthErr.message);
      } else if (healthErr instanceof Error && !navigator.onLine) {
        setDbError(null);
      }
    }
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      const res = await apiFetch<{ user: AuthUser; business: BusinessSummary }>('/api/auth/me');
      if (res?.user?.role) {
        setUser(res.user);
        setBusiness(res.business ?? null);
        setDbError(null);
      } else {
        setUser(null);
      }
      await checkHealthPersistence();
    } catch (err) {
      setUser(null);
      if (err instanceof ApiError && (err.status === 503 || err.code === 'DATABASE_UNAVAILABLE')) {
        setDbError(err.message);
      } else {
        // Verify PostgreSQL connectivity even when unauthenticated
        await checkHealthPersistence();
      }
    } finally {
      setLoading(false);
    }
  }, [checkHealthPersistence]);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  const login = async (identifier: string, password: string, rememberMe: boolean) => {
    setFallbackSessionToken(null);
    const res = await apiFetch<{ user: AuthUser; sessionToken?: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, password, rememberMe }),
    });

    // Verify if HttpOnly cookie persisted (may be blocked by browser inside cross-origin iframe)
    try {
      const me = await apiFetch<{ user: AuthUser; business: BusinessSummary }>('/api/auth/me');
      if (me?.user?.role) {
        setUser(me.user);
        setBusiness(me.business ?? null);
        setDbError(null);
        void checkHealthPersistence();
        return me.user;
      }
    } catch {
      // fall through to bearer token fallback
    }

    if (res?.sessionToken) {
      setFallbackSessionToken(res.sessionToken);
      const me = await apiFetch<{ user: AuthUser; business: BusinessSummary }>('/api/auth/me');
      if (me?.user?.role) {
        setUser(me.user);
        setBusiness(me.business ?? null);
        setDbError(null);
        void checkHealthPersistence();
        return me.user;
      }
    }
    throw new Error('Sign in succeeded but session could not be established. Please check browser cookie settings.');
  };

  const logout = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setFallbackSessionToken(null);
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, business, loading, dbError, isMockDb, login, logout, refreshSession }}>
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
