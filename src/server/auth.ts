import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import {
  getDatabaseConnectionMessage,
  getDbUnavailableHttpStatus,
  getPrisma,
  isDatabaseConnectionError,
  markDatabaseDisconnected,
} from './db.ts';

export const SESSION_COOKIE_NAME = 'cablenet_session';
export const BCRYPT_ROUNDS = 12;

// Constant-time fallback hash used when an unknown username/email attempts login
export const DUMMY_BCRYPT_HASH =
  '$2a$12$C6UzMDM.H6dfI/f/IKxGhu6S3sW5oW4T2dG5p5T5fX2o1p0e5r8yW';

const DISALLOWED_WEAK_PASSWORDS = new Set([
  'owner@1234',
  'worker@1234',
  'password@123',
  'admin@123',
  'admin@1234',
  'cablenet@123',
  '12345678',
  'qwerty123',
]);

export interface AuthenticatedUser {
  id: number;
  username: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: 'OWNER' | 'WORKER';
  sessionId: string;
}

export interface AuthedRequest extends Request {
  authUser?: AuthenticatedUser;
}

function resolveSessionSecret(): string {
  const envSecret = (process.env.SESSION_SECRET || '').trim();
  if (envSecret.length >= 32) {
    return envSecret;
  }
  if (process.env.NODE_ENV === 'production') {
    console.warn(
      '[CableNet Security] SESSION_SECRET is missing or shorter than 32 characters in production. Using an ephemeral in-memory key — set SESSION_SECRET in environment variables so sessions persist safely across restarts.'
    );
  }
  return crypto.randomBytes(32).toString('hex');
}

const SESSION_SECRET = resolveSessionSecret();

export function hashToken(rawToken: string): string {
  return crypto.createHmac('sha256', SESSION_SECRET).update(rawToken).digest('hex');
}

export function generateRawToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function validatePasswordStrength(password: string): { ok: boolean; error?: string } {
  if (typeof password !== 'string' || password.length < 8) {
    return { ok: false, error: 'Password must be at least 8 characters long.' };
  }
  if (password.length > 128) {
    return { ok: false, error: 'Password must not exceed 128 characters.' };
  }
  if (DISALLOWED_WEAK_PASSWORDS.has(password.toLowerCase())) {
    return {
      ok: false,
      error: 'Please choose a unique strong password instead of a default or common password.',
    };
  }
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasDigit = /\d/.test(password);
  const hasSymbol = /[^A-Za-z0-9]/.test(password);
  if (!hasUpper || !hasLower || !hasDigit || !hasSymbol) {
    return {
      ok: false,
      error:
        'Password must include at least 1 uppercase letter, 1 lowercase letter, 1 number, and 1 special character (e.g. @, #, !, $).',
    };
  }
  return { ok: true };
}

function isHttpsRequest(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  const origin = String(req.headers.origin || '').toLowerCase();
  const referer = String(req.headers.referer || '').toLowerCase();
  return (
    req.secure ||
    proto.includes('https') ||
    origin.startsWith('https://') ||
    referer.startsWith('https://')
  );
}

export function setSessionCookie(res: Response, req: Request, rawToken: string, rememberMe: boolean) {
  const isHttps = isHttpsRequest(req);
  const maxAge = rememberMe ? 30 * 24 * 60 * 60 * 1000 : 12 * 60 * 60 * 1000;

  if (isHttps) {
    res.cookie(SESSION_COOKIE_NAME, rawToken, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      partitioned: true,
      maxAge,
      path: '/',
    });
  } else {
    res.cookie(SESSION_COOKIE_NAME, rawToken, {
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      maxAge,
      path: '/',
    });
  }
}

export function clearSessionCookie(res: Response, req: Request) {
  const isHttps = isHttpsRequest(req);
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    partitioned: isHttps,
    path: '/',
  });
}

// Rate limiter for login and password reset attempts (in-memory sliding window)
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const resetAttempts = new Map<string, { count: number; resetAt: number }>();

function checkBucketLimit(
  bucket: Map<string, { count: number; resetAt: number }>,
  key: string,
  maxAttempts: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const entry = bucket.get(key);
  if (!entry || entry.resetAt <= now) {
    if (entry && entry.resetAt <= now) bucket.delete(key);
    return { allowed: true, retryAfterSec: 0 };
  }
  if (entry.count >= maxAttempts) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

function recordBucketFailure(
  bucket: Map<string, { count: number; resetAt: number }>,
  key: string,
  windowMs: number
) {
  const now = Date.now();
  const entry = bucket.get(key);
  if (!entry || entry.resetAt <= now) {
    bucket.set(key, { count: 1, resetAt: now + windowMs });
  } else {
    entry.count += 1;
  }
}

export function checkLoginRateLimit(key: string): { allowed: boolean; retryAfterSec: number } {
  return checkBucketLimit(loginAttempts, key, 6);
}

export function recordLoginFailure(key: string) {
  recordBucketFailure(loginAttempts, key, 15 * 60 * 1000);
}

export function resetLoginRateLimit(key: string) {
  loginAttempts.delete(key);
}

export function checkResetRateLimit(key: string): { allowed: boolean; retryAfterSec: number } {
  return checkBucketLimit(resetAttempts, key, 5);
}

export function recordResetFailure(key: string) {
  recordBucketFailure(resetAttempts, key, 15 * 60 * 1000);
}

export function resetResetRateLimit(key: string) {
  resetAttempts.delete(key);
}

// Verify Origin / X-Requested-With on state-changing routes when cookie auth is used
export function verifyMutationSecurity(req: Request, res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return next();
  }
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    return next();
  }
  const xRequested = req.headers['x-requested-with'];
  if (xRequested === 'CableNet-Client') {
    return next();
  }
  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) {
        return next();
      }
    } catch {
      // invalid origin URL
    }
  }
  // Allow public auth endpoints when invoked from browser
  if (
    req.path === '/auth/login' ||
    req.path === '/auth/setup-owner' ||
    req.path === '/auth/forgot-password' ||
    req.path === '/auth/reset-password'
  ) {
    return next();
  }
  return res.status(403).json({ error: 'Invalid request origin or missing security header' });
}

export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    let rawToken: string | undefined;
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      rawToken = authHeader.slice(7).trim();
    } else if (req.cookies?.[SESSION_COOKIE_NAME]) {
      rawToken = req.cookies[SESSION_COOKIE_NAME];
    }

    if (!rawToken) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const tokenHash = hashToken(rawToken);
    const prisma = getPrisma();
    const session = await prisma.session.findUnique({
      where: { tokenHash },
      include: { user: { include: { role: true } } },
    });

    if (!session || session.expiresAt <= new Date() || !session.user.isActive) {
      if (session) {
        await prisma.session.delete({ where: { id: session.id } }).catch(() => {});
      }
      return res.status(401).json({ error: 'Session expired or invalid. Please log in again.' });
    }

    const roleName = session.user.role.name === 'OWNER' ? 'OWNER' : 'WORKER';
    req.authUser = {
      id: session.user.id,
      username: session.user.username,
      email: session.user.email,
      fullName: session.user.fullName,
      phone: session.user.phone,
      role: roleName,
      sessionId: session.id,
    };

    return next();
  } catch (err) {
    if (isDatabaseConnectionError(err)) {
      markDatabaseDisconnected(err);
      return res.status(getDbUnavailableHttpStatus()).json({
        error: getDatabaseConnectionMessage(err),
        code: 'DATABASE_UNAVAILABLE',
        database: 'postgresql',
      });
    }
    console.error('Auth error:', err);
    return res.status(500).json({ error: 'Authentication verification failed' });
  }
}

export function requireRole(role: 'OWNER' | 'WORKER') {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.authUser) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (req.authUser.role !== role) {
      return res.status(403).json({ error: `Access denied. ${role} privileges required.` });
    }
    return next();
  };
}
