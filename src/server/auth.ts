import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';
import {
  getDatabaseConnectionMessage,
  getDbUnavailableHttpStatus,
  getPrisma,
  isDatabaseConnectionError,
  markDatabaseDisconnected,
} from './db.ts';

export const SESSION_COOKIE_NAME = 'cablenet_session';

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
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const secretFile = path.resolve(process.cwd(), 'prisma', '.session_secret');
  try {
    if (fs.existsSync(secretFile)) {
      const existing = fs.readFileSync(secretFile, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(path.dirname(secretFile), { recursive: true });
    fs.writeFileSync(secretFile, generated, { mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const SESSION_SECRET = resolveSessionSecret();

export function hashToken(rawToken: string): string {
  return crypto.createHmac('sha256', SESSION_SECRET).update(rawToken).digest('hex');
}

export function generateRawToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

function isHttpsRequest(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  const origin = String(req.headers.origin || '').toLowerCase();
  const referer = String(req.headers.referer || '').toLowerCase();
  return req.secure || proto.includes('https') || origin.startsWith('https://') || referer.startsWith('https://');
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

// Rate limiter for login attempts (in-memory sliding window)
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

export function checkLoginRateLimit(key: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    return { allowed: true, retryAfterSec: 0 };
  }
  if (entry.count >= 10) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function recordLoginFailure(key: string) {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    loginAttempts.set(key, { count: 1, resetAt: now + 15 * 60 * 1000 });
  } else {
    entry.count += 1;
  }
}

export function resetLoginRateLimit(key: string) {
  loginAttempts.delete(key);
}

// Verify Origin / X-Requested-With on state-changing routes when cookie auth is used
export function verifyMutationSecurity(req: Request, res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return next();
  }
  // Allow Bearer-only requests or verified X-Requested-With / matching Origin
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
  // Allow auth endpoints when invoked from browser
  if (req.path === '/auth/login' || req.path === '/auth/forgot-password' || req.path === '/auth/reset-password') {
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
