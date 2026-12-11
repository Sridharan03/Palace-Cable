import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import {
  getDatabaseConnectionMessage,
  getDbUnavailableHttpStatus,
  getPrisma,
  isDatabaseConnectionError,
  markDatabaseDisconnected,
} from '../db.ts';
import {
  BCRYPT_ROUNDS,
  DUMMY_BCRYPT_HASH,
  checkLoginRateLimit,
  checkResetRateLimit,
  clearSessionCookie,
  generateRawToken,
  hashToken,
  recordLoginFailure,
  recordResetFailure,
  requireAuth,
  resetLoginRateLimit,
  resetResetRateLimit,
  setSessionCookie,
  validatePasswordStrength,
  type AuthedRequest,
} from '../auth.ts';
import { createNotification, writeAuditLog } from '../audit.ts';

const router = Router();

const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'Username or email is required'),
  password: z.string().min(1, 'Password is required'),
  rememberMe: z.boolean().optional().default(false),
});

router.get('/setup-status', async (_req, res, next) => {
  try {
    const prisma = getPrisma();
    const ownerCount = await prisma.user.count({
      where: { role: { name: 'OWNER' }, isActive: true },
    });
    return res.json({ needsOwnerSetup: ownerCount === 0 });
  } catch (err) {
    return next(err);
  }
});

router.post('/setup-owner', async (req, res, next) => {
  const schema = z.object({
    fullName: z.string().trim().min(2, 'Full name is required'),
    username: z
      .string()
      .trim()
      .min(3, 'Username must be at least 3 characters')
      .max(40)
      .regex(/^[a-zA-Z0-9._-]+$/, 'Username may only contain letters, numbers, dots, underscores, and hyphens'),
    email: z.string().trim().email('Valid email address is required'),
    phone: z.string().trim().optional().nullable(),
    password: z.string().min(8),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid setup input' });
  }

  const strength = validatePasswordStrength(parsed.data.password);
  if (!strength.ok) {
    return res.status(400).json({ error: strength.error });
  }

  try {
    const prisma = getPrisma();
    const existingOwnerCount = await prisma.user.count({
      where: { role: { name: 'OWNER' } },
    });
    if (existingOwnerCount > 0) {
      return res.status(403).json({ error: 'Initial Owner account has already been configured.' });
    }

    const ownerRole = await prisma.role.upsert({
      where: { name: 'OWNER' },
      update: {},
      create: {
        name: 'OWNER',
        description: 'Business Owner with full administrative and financial approval access',
      },
    });
    await prisma.role.upsert({
      where: { name: 'WORKER' },
      update: {},
      create: {
        name: 'WORKER',
        description: 'Field Collection Worker for daily cash and UPI collections',
      },
    });

    const passwordHash = await bcrypt.hash(parsed.data.password, BCRYPT_ROUNDS);
    const created = await prisma.user.create({
      data: {
        username: parsed.data.username.toLowerCase(),
        email: parsed.data.email.toLowerCase(),
        fullName: parsed.data.fullName,
        phone: parsed.data.phone || null,
        passwordHash,
        roleId: ownerRole.id,
        isActive: true,
      },
    });

    await writeAuditLog({
      userId: created.id,
      userRole: 'OWNER',
      actionType: 'OWNER_INITIAL_SETUP',
      entityType: 'User',
      entityId: created.id,
      newData: { username: created.username, email: created.email },
      ipAddress: req.ip,
    });

    const rawToken = generateRawToken();
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000);
    await prisma.session.create({
      data: {
        tokenHash,
        userId: created.id,
        rememberMe: false,
        expiresAt,
        ipAddress: req.ip || null,
        userAgent: req.headers['user-agent'] || null,
      },
    });
    setSessionCookie(res, req, rawToken, false);

    return res.status(201).json({
      sessionToken: rawToken,
      user: {
        id: created.id,
        username: created.username,
        email: created.email,
        fullName: created.fullName,
        phone: created.phone,
        role: 'OWNER',
      },
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid credentials' });
  }

  const { identifier, password, rememberMe } = parsed.data;
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const rateKey = `${ip}:${identifier.toLowerCase()}`;

  const rate = checkLoginRateLimit(rateKey);
  if (!rate.allowed) {
    return res.status(429).json({
      error: `Too many login attempts. Please try again in ${Math.ceil(rate.retryAfterSec / 60)} minute(s).`,
    });
  }

  try {
    const prisma = getPrisma();
    const user = await prisma.user.findFirst({
      where: {
        OR: [
          { email: identifier.toLowerCase() },
          { username: identifier.toLowerCase() },
        ],
      },
      include: { role: true },
    });

    if (!user || !user.isActive) {
      // Constant-time password compare to prevent timing-based user enumeration
      await bcrypt.compare(password, DUMMY_BCRYPT_HASH);
      recordLoginFailure(rateKey);
      return res.status(401).json({ error: 'Invalid username/email or password.' });
    }

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      const mins = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000);
      return res.status(423).json({ error: `Account temporarily locked. Try again in ${mins} minute(s).` });
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      recordLoginFailure(rateKey);
      const nextAttempts = user.failedLoginAttempts + 1;
      await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: nextAttempts,
          lockedUntil: nextAttempts >= 6 ? new Date(Date.now() + 15 * 60 * 1000) : null,
        },
      });
      await writeAuditLog({
        userId: user.id,
        userRole: user.role.name,
        actionType: 'LOGIN_FAILED',
        entityType: 'User',
        entityId: user.id,
        reason: 'Incorrect password',
        ipAddress: ip,
      });
      return res.status(401).json({ error: 'Invalid username/email or password.' });
    }

    resetLoginRateLimit(rateKey);
    const rawToken = generateRawToken();
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + (rememberMe ? 30 * 24 : 12) * 60 * 60 * 1000);

    await prisma.session.create({
      data: {
        tokenHash,
        userId: user.id,
        rememberMe,
        expiresAt,
        ipAddress: ip,
        userAgent: req.headers['user-agent'] || null,
      },
    });

    await prisma.user.update({
      where: { id: user.id },
      data: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() },
    });

    await writeAuditLog({
      userId: user.id,
      userRole: user.role.name,
      actionType: 'LOGIN_SUCCESS',
      entityType: 'User',
      entityId: user.id,
      ipAddress: ip,
    });

    setSessionCookie(res, req, rawToken, rememberMe);

    const passwordWeakWarning = !validatePasswordStrength(password).ok;

    return res.json({
      sessionToken: rawToken,
      passwordWeakWarning,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        fullName: user.fullName,
        phone: user.phone,
        role: user.role.name,
      },
    });
  } catch (err) {
    if (isDatabaseConnectionError(err)) {
      markDatabaseDisconnected(err);
      return res.status(getDbUnavailableHttpStatus()).json({
        error: getDatabaseConnectionMessage(err),
        code: 'DATABASE_UNAVAILABLE',
        database: 'postgresql',
      });
    }
    console.error('Login error:', err);
    return res.status(500).json({ error: 'Unable to sign in right now. Please try again.' });
  }
});

router.post('/logout', requireAuth, async (req: AuthedRequest, res) => {
  const prisma = getPrisma();
  if (req.authUser?.sessionId) {
    await prisma.session.delete({ where: { id: req.authUser.sessionId } }).catch(() => {});
  }
  clearSessionCookie(res, req);
  return res.json({ ok: true });
});

router.post('/logout-all', requireAuth, async (req: AuthedRequest, res) => {
  const prisma = getPrisma();
  await prisma.session.deleteMany({ where: { userId: req.authUser!.id } });
  await writeAuditLog({
    userId: req.authUser!.id,
    userRole: req.authUser!.role,
    actionType: 'LOGOUT_ALL_SESSIONS',
    entityType: 'User',
    entityId: req.authUser!.id,
    ipAddress: req.ip,
  });
  clearSessionCookie(res, req);
  return res.json({ ok: true, message: 'Signed out from all devices.' });
});

router.get('/me', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const prisma = getPrisma();
    const settings = await prisma.businessSettings.findUnique({ where: { id: 1 } });
    return res.json({
      user: req.authUser,
      business: settings
        ? {
            businessName: settings.businessName,
            businessAddress: settings.businessAddress,
            contactNumber: settings.contactNumber,
            whatsappBusinessNumber: settings.whatsappBusinessNumber,
            timezone: settings.timezone,
            defaultCurrency: settings.defaultCurrency,
          }
        : { businessName: 'CableNet Manager', timezone: 'Asia/Kolkata', defaultCurrency: 'INR' },
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/forgot-password', async (req, res, next) => {
  const schema = z.object({ identifier: z.string().trim().min(1) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Please enter your username or email.' });
  }

  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const rateKey = `forgot:${ip}`;
  const rate = checkResetRateLimit(rateKey);
  if (!rate.allowed) {
    return res.status(429).json({
      error: `Too many password reset requests. Please try again in ${Math.ceil(rate.retryAfterSec / 60)} minute(s).`,
    });
  }
  recordResetFailure(rateKey);

  try {
    const prisma = getPrisma();
    const user = await prisma.user.findFirst({
      where: {
        OR: [
          { email: parsed.data.identifier.toLowerCase() },
          { username: parsed.data.identifier.toLowerCase() },
        ],
      },
      include: { role: true },
    });

    if (user && user.isActive) {
      const rawCode = generateRawToken().slice(0, 16).toUpperCase();
      const tokenHash = hashToken(rawCode);
      // Invalidate any previous unused reset tokens for this user
      await prisma.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      await prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash,
          expiresAt: new Date(Date.now() + 15 * 60 * 1000),
        },
      });
      await writeAuditLog({
        userId: user.id,
        userRole: user.role.name,
        actionType: 'PASSWORD_RESET_REQUESTED',
        entityType: 'User',
        entityId: user.id,
        ipAddress: req.ip,
      });

      if (user.role.name === 'WORKER') {
        await createNotification({
          targetRole: 'OWNER',
          title: `Worker Password Reset Requested (${user.fullName})`,
          message: `Verification code for worker ${user.username}: ${rawCode} (valid 15 minutes). Share privately with the worker or reset directly in User Management.`,
          category: 'SYSTEM',
          linkPath: '/owner/users',
        });
      } else {
        await createNotification({
          userId: user.id,
          targetRole: 'OWNER',
          title: 'Owner Password Reset Requested',
          message: `A password reset was requested for Owner account ${user.username}. If this was not you, review Audit Logs and sign out all devices.`,
          category: 'SYSTEM',
          linkPath: '/owner/users',
        });
        if (process.env.NODE_ENV !== 'production') {
          console.info(`[CableNet Dev Password Reset] Owner ${user.username} code: ${rawCode}`);
        }
      }
    }

    return res.json({
      message:
        'If an active account matches that username or email, a password reset request has been logged. For worker accounts, the Owner receives the one-time code in the Owner Portal.',
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/reset-password', async (req, res, next) => {
  const schema = z.object({
    code: z.string().trim().min(8),
    newPassword: z.string().min(8),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reset request' });
  }

  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const rateKey = `reset:${ip}`;
  const rate = checkResetRateLimit(rateKey);
  if (!rate.allowed) {
    return res.status(429).json({
      error: `Too many reset attempts. Please try again in ${Math.ceil(rate.retryAfterSec / 60)} minute(s).`,
    });
  }

  const strength = validatePasswordStrength(parsed.data.newPassword);
  if (!strength.ok) {
    return res.status(400).json({ error: strength.error });
  }

  try {
    const prisma = getPrisma();
    const tokenHash = hashToken(parsed.data.code.toUpperCase());
    const record = await prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      include: { user: { include: { role: true } } },
    });

    if (!record || record.usedAt || record.expiresAt <= new Date() || !record.user.isActive) {
      recordResetFailure(rateKey);
      return res.status(400).json({ error: 'Reset code is invalid or expired.' });
    }

    resetResetRateLimit(rateKey);
    const newHash = await bcrypt.hash(parsed.data.newPassword, BCRYPT_ROUNDS);
    await prisma.$transaction([
      prisma.user.update({
        where: { id: record.userId },
        data: { passwordHash: newHash, failedLoginAttempts: 0, lockedUntil: null },
      }),
      prisma.passwordResetToken.update({
        where: { id: record.id },
        data: { usedAt: new Date() },
      }),
      prisma.session.deleteMany({ where: { userId: record.userId } }),
    ]);

    await writeAuditLog({
      userId: record.userId,
      userRole: record.user.role.name,
      actionType: 'PASSWORD_RESET_COMPLETED',
      entityType: 'User',
      entityId: record.userId,
      ipAddress: req.ip,
    });

    return res.json({ message: 'Password updated successfully. All old sessions were signed out; you may now log in.' });
  } catch (err) {
    return next(err);
  }
});

router.post('/change-password', requireAuth, async (req: AuthedRequest, res, next) => {
  const schema = z.object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(8),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid input' });
  }

  const strength = validatePasswordStrength(parsed.data.newPassword);
  if (!strength.ok) {
    return res.status(400).json({ error: strength.error });
  }

  try {
    const prisma = getPrisma();
    const user = await prisma.user.findUnique({ where: { id: req.authUser!.id } });
    if (!user) return res.status(404).json({ error: 'User not found' });

    const ok = await bcrypt.compare(parsed.data.currentPassword, user.passwordHash);
    if (!ok) {
      return res.status(400).json({ error: 'Current password is incorrect.' });
    }

    const sameAsCurrent = await bcrypt.compare(parsed.data.newPassword, user.passwordHash);
    if (sameAsCurrent) {
      return res.status(400).json({ error: 'New password must be different from your current password.' });
    }

    const newHash = await bcrypt.hash(parsed.data.newPassword, BCRYPT_ROUNDS);
    await prisma.$transaction([
      prisma.user.update({ where: { id: user.id }, data: { passwordHash: newHash } }),
      // Revoke all other active sessions on password change
      prisma.session.deleteMany({
        where: {
          userId: user.id,
          id: { not: req.authUser!.sessionId },
        },
      }),
    ]);

    await writeAuditLog({
      userId: user.id,
      userRole: req.authUser!.role,
      actionType: 'PASSWORD_CHANGED',
      entityType: 'User',
      entityId: user.id,
      ipAddress: req.ip,
    });

    return res.json({ message: 'Password updated successfully. Other active sessions were signed out.' });
  } catch (err) {
    return next(err);
  }
});

export default router;
