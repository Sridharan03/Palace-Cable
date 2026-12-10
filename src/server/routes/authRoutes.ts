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
  checkLoginRateLimit,
  clearSessionCookie,
  generateRawToken,
  hashToken,
  recordLoginFailure,
  requireAuth,
  resetLoginRateLimit,
  setSessionCookie,
  type AuthedRequest,
} from '../auth.ts';
import { createNotification, writeAuditLog } from '../audit.ts';

const router = Router();

const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'Username or email is required'),
  password: z.string().min(1, 'Password is required'),
  rememberMe: z.boolean().optional().default(false),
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
          lockedUntil: nextAttempts >= 8 ? new Date(Date.now() + 15 * 60 * 1000) : null,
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

    return res.json({
      sessionToken: rawToken,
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
      const rawCode = generateRawToken().slice(0, 12).toUpperCase();
      const tokenHash = hashToken(rawCode);
      await prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash,
          expiresAt: new Date(Date.now() + 20 * 60 * 1000),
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
      await createNotification({
        targetRole: 'OWNER',
        title: `Password Reset Requested (${user.fullName})`,
        message: `Reset verification code for ${user.username}: ${rawCode} (valid 20 minutes).`,
        category: 'SYSTEM',
        linkPath: '/owner/users',
      });
      console.info(`[CableNet Password Reset] User ${user.email} reset code: ${rawCode}`);
    }

    return res.json({
      message:
        'If an active account matches that username or email, a password reset code has been generated and sent to the Owner Notification Center & server console.',
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/reset-password', async (req, res, next) => {
  const schema = z.object({
    code: z.string().trim().min(4),
    newPassword: z.string().min(8, 'Password must be at least 8 characters'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reset request' });
  }

  try {
    const prisma = getPrisma();
    const tokenHash = hashToken(parsed.data.code.toUpperCase());
    const record = await prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      include: { user: { include: { role: true } } },
    });

    if (!record || record.usedAt || record.expiresAt <= new Date()) {
      return res.status(400).json({ error: 'Reset code is invalid or expired.' });
    }

    const newHash = await bcrypt.hash(parsed.data.newPassword, 10);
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

    return res.json({ message: 'Password updated successfully. You may now log in.' });
  } catch (err) {
    return next(err);
  }
});

router.post('/change-password', requireAuth, async (req: AuthedRequest, res, next) => {
  const schema = z.object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(8, 'New password must be at least 8 characters'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid input' });
  }

  try {
    const prisma = getPrisma();
    const user = await prisma.user.findUnique({ where: { id: req.authUser!.id } });
    if (!user) return res.status(404).json({ error: 'User not found' });

    const ok = await bcrypt.compare(parsed.data.currentPassword, user.passwordHash);
    if (!ok) {
      return res.status(400).json({ error: 'Current password is incorrect.' });
    }

    const newHash = await bcrypt.hash(parsed.data.newPassword, 10);
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash: newHash } });

    await writeAuditLog({
      userId: user.id,
      userRole: req.authUser!.role,
      actionType: 'PASSWORD_CHANGED',
      entityType: 'User',
      entityId: user.id,
      ipAddress: req.ip,
    });

    return res.json({ message: 'Password updated successfully.' });
  } catch (err) {
    return next(err);
  }
});

export default router;
