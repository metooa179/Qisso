import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  changePasswordSchema,
  deactivateAccountSchema,
  deleteAccountSchema,
  emailTokenSchema,
  forgotPasswordOtpSchema,
  forgotPasswordSchema,
  logoutSchema,
  isStaff,
  loginSchema,
  phoneRequestSchema,
  phoneVerifySchema,
  privacySchema,
  refreshSessionSchema,
  registerSchema,
  resetPasswordOtpSchema,
  resetPasswordSchema,
  socialAuthSchema,
  totpDisableSchema,
  totpEnableSchema,
  updateProfileSchema,
} from '@qisso/shared';
import { config } from '../config.js';
import { assertContentLanguage } from '../services/languages.js';
import {
  decrypt,
  encrypt,
  hashPassword,
  randomId,
  safeEqual,
  signToken,
  verifyPassword,
  type EncryptedValue,
} from '../lib/crypto.js';
import { prisma } from '../lib/db.js';
import { AppError, forbidden, conflict, notFound, tooManyRequests, unauthorized } from '../lib/errors.js';
import { parse } from '../lib/http.js';
import { captureError } from '../lib/observability.js';
import { audit } from '../lib/admin.js';
import { isSuspended } from '../lib/auth.js';
import { generateTotpSecret, otpauthUrl, totpMatchedStep, verifyTotp } from '../lib/totp.js';
import { toPublicUser, type UserWithMembership } from '../lib/serialize.js';
import { hashToken, numericCode, opaqueToken } from '../lib/tokens.js';
import {
  sendNewDeviceMail,
  sendPasswordResetMail,
  sendVerificationMail,
} from '../services/mail.js';
import { notify } from '../services/notify.js';
import {
  exchangeAppleCode,
  exchangeFacebookCode,
  exchangeGoogleCode,
  type OAuthProfile,
} from '../services/oauth.js';
import {
  currentSessionId,
  deviceFrom,
  listSessions,
  revokeAllSessions,
  revokeSession,
  revokeSessionByToken,
  rotateSession,
  startSession,
  type DeviceInfo,
} from '../services/sessions.js';
import { sendOtp } from '../services/sms.js';

/** Brute-force guard for the auth endpoints; tests lift it so a suite can register freely. */
const authLimit = (max: number) => ({ max: config.isTest ? 10_000 : max, timeWindow: '1 minute' });

const DEMO_OTP = '123456';
const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
const RESET_TTL_MS = 30 * 60 * 1000;

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    '/auth/register',
    { config: { rateLimit: authLimit(20) } },
    async (req, reply) => {
      const input = parse(registerSchema, req.body);
      const email = input.email.toLowerCase();

      const existing = await prisma.user.findUnique({ where: { email } });
      if (existing) throw conflict('email_taken', 'This email is already registered');

      await assertContentLanguage(input.contentLocale);

      const role = config.superAdminEmails.includes(email)
        ? 'SUPER_ADMIN'
        : config.adminEmails.includes(email)
          ? 'ADMIN'
          : input.role;
      const user = await prisma.user.create({
        data: {
          email,
          passwordHash: hashPassword(input.password),
          displayName: input.displayName,
          role,
          locale: input.locale,
          contentLocale: input.contentLocale,
          wallet: { create: {} },
        },
        include: { membership: true },
      });

      await issueEmailToken(user.id, email, 'VERIFY_EMAIL');

      reply.code(201);
      return issueSession(req, user);
    },
  );

  app.post('/auth/login', { config: { rateLimit: authLimit(10) } }, async (req) => {
    const input = parse(loginSchema, req.body);
    const user = await prisma.user.findUnique({
      where: { email: input.email.toLowerCase() },
      include: { membership: true },
    });
    if (!user || !verifyPassword(input.password, user.passwordHash)) {
      throw new AppError(401, 'bad_credentials', 'Email or password is incorrect');
    }
    if (isSuspended(user)) {
      const until = user.bannedUntil ? ` until ${user.bannedUntil.toISOString().slice(0, 10)}` : '';
      throw forbidden(`This account has been suspended${until}${user.banReason ? `: ${user.banReason}` : ''}`);
    }
    if (user.deletedAt) throw new AppError(403, 'account_deleted', 'This account was deleted');

    // Two-factor is checked only after the password, so a wrong password never
    // reveals that an account has 2FA on.
    let twoFactorStep: number | null = null;
    if (user.totpEnabledAt && user.totpSecret) {
      if (!input.code) {
        throw new AppError(401, 'totp_required', 'Enter the 6-digit code from your authenticator app');
      }
      const secret = decrypt(JSON.parse(user.totpSecret) as EncryptedValue);
      twoFactorStep = totpMatchedStep(secret, input.code);
      if (twoFactorStep === null) {
        throw new AppError(401, 'totp_invalid', 'That code is not valid right now');
      }
    }

    if (twoFactorStep !== null) {
      // Burning the step is what stops a replay: the guard has to be the update
      // itself, because two logins racing would both pass a read-then-write check.
      const burnt = await prisma.user.updateMany({
        where: {
          id: user.id,
          OR: [{ totpLastStep: null }, { totpLastStep: { lt: twoFactorStep } }],
        },
        data: { totpLastStep: twoFactorStep, lastLoginAt: new Date() },
      });
      if (burnt.count === 0) {
        throw new AppError(401, 'totp_replayed', 'That code was already used. Wait for the next one.');
      }
    } else {
      await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    }
    if (isStaff(user.role)) {
      await audit(user.id, 'ADMIN_LOGIN', 'USER', user.id, { role: user.role });
    }

    // Deactivation is a pause, not a lock: the owner signing in again is exactly
    // the proof that brings the account back.
    if (user.deactivatedAt) {
      await prisma.user.update({ where: { id: user.id }, data: { deactivatedAt: null } });
    }

    return issueSession(req, user);
  });

  /**
   * Two-factor for the people who can see PANs, bank accounts and payouts.
   * Setup returns the secret once; nothing is enabled until a code proves the
   * authenticator app actually has it.
   */
  app.post('/auth/2fa/setup', { config: { rateLimit: authLimit(10) } }, async (req) => {
    const auth = await app.authenticate(req);
    const existing = await prisma.user.findUnique({ where: { id: auth.id } });
    if (!existing) throw notFound('Account not found');
    if (existing.totpEnabledAt) {
      throw conflict('totp_enabled', 'Two-factor is already on. Disable it first to re-enrol.');
    }

    const secret = generateTotpSecret();
    await prisma.user.update({
      where: { id: auth.id },
      data: { totpSecret: JSON.stringify(encrypt(secret)), totpLastStep: null },
    });
    return { secret, otpauthUrl: otpauthUrl(secret, existing.email) };
  });

  app.post('/auth/2fa/enable', async (req) => {
    const auth = await app.authenticate(req);
    const input = parse(totpEnableSchema, req.body);
    const user = await prisma.user.findUnique({ where: { id: auth.id } });
    if (!user?.totpSecret) throw conflict('totp_not_setup', 'Start the setup before enabling');
    if (user.totpEnabledAt) throw conflict('totp_enabled', 'Two-factor is already on');

    const secret = decrypt(JSON.parse(user.totpSecret) as EncryptedValue);
    if (!verifyTotp(secret, input.code)) throw unauthorized('That code is not valid right now');

    await prisma.user.update({ where: { id: user.id }, data: { totpEnabledAt: new Date() } });
    await audit(user.id, 'TOTP_ENABLED', 'USER', user.id, {});
    return { twoFactorEnabled: true };
  });

  app.post('/auth/2fa/disable', async (req) => {
    const auth = await app.authenticate(req);
    const input = parse(totpDisableSchema, req.body);
    const user = await prisma.user.findUnique({ where: { id: auth.id } });
    if (!user) throw notFound('Account not found');
    if (!user.totpEnabledAt || !user.totpSecret) {
      throw conflict('totp_not_enabled', 'Two-factor is not on for this account');
    }
    if (!verifyPassword(input.password, user.passwordHash)) {
      throw unauthorized('Password is incorrect');
    }
    const secret = decrypt(JSON.parse(user.totpSecret) as EncryptedValue);
    if (!verifyTotp(secret, input.code)) throw unauthorized('That code is not valid right now');

    await prisma.user.update({
      where: { id: user.id },
      data: {
        totpSecret: null,
        totpEnabledAt: null,
        totpLastStep: null,
        sessionVersion: { increment: 1 },
      },
    });
    await audit(user.id, 'TOTP_DISABLED', 'USER', user.id, {});
    return { twoFactorEnabled: false };
  });

  /**
   * Sends a login code through MSG91 or Twilio. In development the code comes
   * back in the response so the flow works without a gateway; production refuses
   * to pretend a text went out.
   */
  app.post('/auth/phone/request', { config: { rateLimit: authLimit(10) } }, async (req) => {
    const input = parse(phoneRequestSchema, req.body);
    const code = numericCode();

    await prisma.otpCode.deleteMany({
      where: { phone: input.phone, purpose: 'LOGIN', consumedAt: null },
    });
    await prisma.otpCode.create({
      data: {
        phone: input.phone,
        purpose: 'LOGIN',
        codeHash: hashToken(code),
        expiresAt: new Date(Date.now() + OTP_TTL_MS),
      },
    });

    const delivery = await sendOtp(input.phone, code);
    return {
      phone: input.phone,
      sent: delivery.sent,
      provider: delivery.provider,
      devCode: delivery.sent ? null : code,
      expiresInSeconds: OTP_TTL_MS / 1000,
    };
  });

  app.post('/auth/phone/verify', { config: { rateLimit: authLimit(20) } }, async (req) => {
    const input = parse(phoneVerifySchema, req.body);
    const record = await prisma.otpCode.findFirst({
      where: { phone: input.phone, purpose: 'LOGIN', consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!record) throw unauthorized('Request a fresh code');
    if (record.expiresAt.getTime() <= Date.now()) {
      throw unauthorized('That code has expired. Request a new one.');
    }
    if (record.attempts >= OTP_MAX_ATTEMPTS) {
      throw tooManyRequests('Too many wrong codes. Request a new one in a few minutes.');
    }

    // The fixed demo code only works where no SMS gateway is configured.
    const matches = config.allowDemoAuth
      ? input.code === DEMO_OTP || safeEqual(hashToken(input.code), record.codeHash)
      : safeEqual(hashToken(input.code), record.codeHash);
    if (!matches) {
      await prisma.otpCode.update({
        where: { id: record.id },
        data: { attempts: { increment: 1 } },
      });
      throw unauthorized('That code does not match');
    }

    await prisma.otpCode.update({ where: { id: record.id }, data: { consumedAt: new Date() } });

    const email = `${input.phone}@phone.qisso.app`;
    let user = await prisma.user.findUnique({ where: { email }, include: { membership: true } });
    if (!user) {
      user = await prisma.user.create({
        data: {
          email,
          passwordHash: hashPassword(randomId(24)),
          displayName: input.displayName ?? `पाठक ${input.phone.slice(-4)}`,
          phone: input.phone,
          // A verified phone proves reachability, so the account is usable at once.
          emailVerifiedAt: new Date(),
          wallet: { create: {} },
        },
        include: { membership: true },
      });
    }
    if (isSuspended(user)) throw forbidden('This account has been suspended');
    if (user.deletedAt) throw new AppError(403, 'account_deleted', 'This account was deleted');
    if (user.deactivatedAt) {
      await prisma.user.update({ where: { id: user.id }, data: { deactivatedAt: null } });
    }
    return issueSession(req, user);
  });

  /**
   * Google / Facebook sign-in. The client sends the authorization code; the
   * server exchanges it and trusts only the provider's answer. A demo shortcut
   * exists for local work but never in production.
   */
  app.post('/auth/social', { config: { rateLimit: authLimit(20) } }, async (req) => {
    const input = parse(socialAuthSchema, req.body);

    let profile: OAuthProfile | null = null;
    if (input.code) {
      profile =
        input.provider === 'google'
          ? await exchangeGoogleCode(input.code, input.redirectUri)
          : input.provider === 'apple'
            ? await exchangeAppleCode(input.code, {
                redirectUri: input.redirectUri,
                displayName: input.displayName,
              })
            : await exchangeFacebookCode(input.code, input.redirectUri);
    } else if (config.allowDemoAuth && input.email) {
      profile = {
        provider: input.provider,
        providerId: `demo-${input.provider}-${input.email}`,
        email: input.email.toLowerCase(),
        displayName:
          input.displayName ??
          (input.provider === 'google'
            ? 'Google पाठक'
            : input.provider === 'apple'
              ? 'Apple पाठक'
              : 'Facebook पाठक'),
        emailVerified: true,
      };
    } else {
      throw forbidden(
        `${input.provider} sign-in needs an authorization code; this server has no demo shortcut`,
      );
    }

    const user = await upsertSocialUser(profile);
    return issueSession(req, user);
  });

  app.post(
    '/auth/email/verify/request',
    { config: { rateLimit: authLimit(5) } },
    async (req) => {
      const auth = await app.authenticate(req);
      const user = await prisma.user.findUnique({ where: { id: auth.id } });
      if (!user) throw notFound('User not found');
      if (user.emailVerifiedAt) return { sent: true, alreadyVerified: true };
      const delivery = await issueEmailToken(user.id, user.email, 'VERIFY_EMAIL');
      return {
        sent: delivery.sent,
        // Handy locally, never in production where the mail actually arrives.
        devLink: delivery.sent ? null : delivery.link,
      };
    },
  );

  app.post(
    '/auth/email/verify/confirm',
    { config: { rateLimit: authLimit(10) } },
    async (req) => {
      const input = parse(emailTokenSchema, req.body);
      const row = await prisma.emailToken.findUnique({
        where: { tokenHash: hashToken(input.token) },
      });
      if (!row || row.kind !== 'VERIFY_EMAIL' || row.usedAt || row.expiresAt < new Date()) {
        throw unauthorized('This confirmation link is invalid or has expired');
      }
      const now = new Date();
      await prisma.$transaction([
        prisma.emailToken.update({ where: { id: row.id }, data: { usedAt: now } }),
        prisma.user.update({ where: { id: row.userId }, data: { emailVerifiedAt: now } }),
      ]);
      return { verified: true };
    },
  );

  /**
   * Always answers the same way so nobody can use this endpoint to learn which
   * addresses have accounts.
   */
  app.post('/auth/password/forgot', { config: { rateLimit: authLimit(5) } }, async (req) => {
    const input = parse(forgotPasswordSchema, req.body);
    const user = await prisma.user.findUnique({ where: { email: input.email.toLowerCase() } });
    let devLink: string | null = null;
    if (user && !user.deletedAt) {
      const delivery = await issueEmailToken(user.id, user.email, 'RESET_PASSWORD');
      devLink = delivery.sent ? null : (delivery.link ?? null);
    }
    return { sent: true, devLink };
  });

  app.post('/auth/password/reset', { config: { rateLimit: authLimit(10) } }, async (req) => {
    const input = parse(resetPasswordSchema, req.body);
    const row = await prisma.emailToken.findUnique({
      where: { tokenHash: hashToken(input.token) },
    });
    if (!row || row.kind !== 'RESET_PASSWORD' || row.usedAt || row.expiresAt < new Date()) {
      throw unauthorized('This reset link is invalid or has expired');
    }
    await prisma.$transaction([
      prisma.emailToken.update({ where: { id: row.id }, data: { usedAt: new Date() } }),
      prisma.user.update({
        where: { id: row.userId },
        data: {
          passwordHash: hashPassword(input.password),
          // Every device signed in with the old password is logged out.
          sessionVersion: { increment: 1 },
          // Proving control of the mailbox also confirms it.
          emailVerifiedAt: new Date(),
        },
      }),
    ]);
    return { updated: true };
  });

  /**
   * Rotates a refresh token. The presented token dies here, so a client that
   * loses the reply has to sign in again rather than reuse a burned token.
   */
  app.post('/auth/refresh', { config: { rateLimit: authLimit(60) } }, async (req) => {
    const input = parse(refreshSessionSchema, req.body);
    const rotated = await rotateSession(input.refreshToken);
    const user = await prisma.user.findUnique({
      where: { id: rotated.userId },
      include: { membership: true },
    });
    if (!user || user.deletedAt) throw unauthorized('This session has ended. Sign in again.');
    if (isSuspended(user)) throw forbidden('This account has been suspended');
    return {
      token: signToken(
        user.id,
        user.role,
        user.sessionVersion,
        undefined,
        undefined,
        rotated.session.id,
      ),
      refreshToken: rotated.refreshToken,
      sessionId: rotated.session.id,
      user: toPublicUser(user, user.membership),
    };
  });

  /** Ends this device only. Other phones keep reading. */
  /**
   * Recovery when the mailbox is gone but the phone is still in hand. The answer
   * never says whether the number is on an account.
   */
  app.post(
    '/auth/password/forgot/otp',
    { config: { rateLimit: authLimit(5) } },
    async (req) => {
      const input = parse(forgotPasswordOtpSchema, req.body);
      const user = await prisma.user.findFirst({
        where: { phone: input.phone, deletedAt: null },
        orderBy: { createdAt: 'asc' },
      });

      const code = numericCode();
      await prisma.otpCode.deleteMany({
        where: { phone: input.phone, purpose: 'RESET', consumedAt: null },
      });
      let delivery: { sent: boolean } = { sent: false };
      if (user) {
        await prisma.otpCode.create({
          data: {
            phone: input.phone,
            purpose: 'RESET',
            codeHash: hashToken(code),
            expiresAt: new Date(Date.now() + OTP_TTL_MS),
          },
        });
        delivery = await sendOtp(input.phone, code);
      }
      return {
        sent: true,
        // Same rule as /auth/phone/request: no gateway means the code comes back
        // so the flow can be finished locally, never in production.
        devCode: user && !delivery.sent ? code : null,
        expiresInSeconds: OTP_TTL_MS / 1000,
      };
    },
  );

  app.post(
    '/auth/password/reset/otp',
    { config: { rateLimit: authLimit(10) } },
    async (req) => {
      const input = parse(resetPasswordOtpSchema, req.body);
      const record = await prisma.otpCode.findFirst({
        where: { phone: input.phone, purpose: 'RESET', consumedAt: null },
        orderBy: { createdAt: 'desc' },
      });
      if (!record) throw unauthorized('Request a fresh code');
      if (record.expiresAt.getTime() <= Date.now()) {
        throw unauthorized('That code has expired. Request a new one.');
      }
      if (record.attempts >= OTP_MAX_ATTEMPTS) {
        throw tooManyRequests('Too many wrong codes. Request a new one in a few minutes.');
      }
      const matches = config.allowDemoAuth
        ? input.code === DEMO_OTP || safeEqual(hashToken(input.code), record.codeHash)
        : safeEqual(hashToken(input.code), record.codeHash);
      if (!matches) {
        await prisma.otpCode.update({
          where: { id: record.id },
          data: { attempts: { increment: 1 } },
        });
        throw unauthorized('That code does not match');
      }

      const user = await prisma.user.findFirst({
        where: { phone: input.phone, deletedAt: null },
        orderBy: { createdAt: 'asc' },
      });
      if (!user) throw unauthorized('That code does not match');

      await prisma.$transaction([
        prisma.otpCode.update({ where: { id: record.id }, data: { consumedAt: new Date() } }),
        prisma.user.update({
          where: { id: user.id },
          data: {
            passwordHash: hashPassword(input.password),
            // Whoever knew the old password is now signed out everywhere.
            sessionVersion: { increment: 1 },
            emailVerifiedAt: user.emailVerifiedAt ?? new Date(),
          },
        }),
      ]);
      await revokeAllSessions(user.id, 'PASSWORD_CHANGE');
      return { updated: true };
    },
  );

  app.post('/auth/logout', async (req) => {
    const input = parse(logoutSchema, req.body ?? {});
    const auth = await app.authenticate(req);
    if (input.refreshToken) {
      await revokeSessionByToken(input.refreshToken, 'LOGOUT');
    } else {
      const id = await currentSessionId(auth.id, deviceFrom(req));
      if (id) await revokeSession(id, 'LOGOUT');
    }
    return { loggedOut: true };
  });

  app.post('/auth/logout-all', async (req) => {
    const auth = await app.authenticate(req);
    await prisma.user.update({
      where: { id: auth.id },
      data: { sessionVersion: { increment: 1 } },
    });
    await revokeAllSessions(auth.id, 'LOGOUT');
    return { loggedOut: true };
  });

  /** The device list: what is signed in, from where, and when it was last used. */
  app.get('/me/sessions', async (req) => {
    const auth = await app.authenticate(req);
    const current = await currentSessionId(auth.id, deviceFrom(req));
    return { sessions: await listSessions(auth.id, current) };
  });

  app.delete('/me/sessions/:id', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const owned = await prisma.authSession.findFirst({
      where: { id, userId: auth.id },
      select: { id: true },
    });
    if (!owned) throw notFound('Session not found');
    await revokeSession(id, 'LOGOUT');
    return { revoked: true };
  });

  app.patch('/me/privacy', async (req) => {
    const auth = await app.authenticate(req);
    const input = parse(privacySchema, req.body);
    const user = await prisma.user.update({
      where: { id: auth.id },
      data: { messagePrivacy: input.messagePrivacy },
      include: { membership: true },
    });
    return toPublicUser(user, user.membership);
  });

  app.get('/me', async (req) => {
    const auth = await app.authenticate(req);
    const user = await prisma.user.findUnique({
      where: { id: auth.id },
      include: { membership: true },
    });
    if (!user) throw notFound('User not found');
    return toPublicUser(user, user.membership);
  });

  app.post('/me/password', async (req) => {
    const auth = await app.authenticate(req);
    const input = parse(changePasswordSchema, req.body);
    const user = await prisma.user.findUnique({ where: { id: auth.id } });
    if (!user) throw notFound('User not found');
    if (!verifyPassword(input.currentPassword, user.passwordHash)) {
      throw unauthorized('Current password is incorrect');
    }
    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: hashPassword(input.newPassword), sessionVersion: { increment: 1 } },
      include: { membership: true },
    });
    // Other devices are logged out; this one keeps reading with a fresh pair.
    await revokeAllSessions(updated.id, 'PASSWORD_CHANGE');
    return { updated: true, ...(await issueSession(req, updated)) };
  });

  app.patch('/me', async (req) => {
    const auth = await app.authenticate(req);
    const input = parse(updateProfileSchema, req.body);
    if (input.contentLocale) await assertContentLanguage(input.contentLocale);
    if (input.username) {
      // A handle is public and permanent enough to be worth a clear error.
      const taken = await prisma.user.findFirst({
        where: { username: input.username, id: { not: auth.id } },
        select: { id: true },
      });
      if (taken) throw conflict('username_taken', 'That username is already taken');
    }
    const user = await prisma.user.update({
      where: { id: auth.id },
      data: {
        ...(input.displayName ? { displayName: input.displayName } : {}),
        ...(input.username !== undefined ? { username: input.username } : {}),
        ...(input.bio !== undefined ? { bio: input.bio } : {}),
        ...(input.country !== undefined ? { country: input.country } : {}),
        ...(input.profileVisibility ? { profileVisibility: input.profileVisibility } : {}),
        ...(input.locale ? { locale: input.locale } : {}),
        ...(input.contentLocale ? { contentLocale: input.contentLocale } : {}),
        ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
        ...(input.coverUrl !== undefined ? { coverUrl: input.coverUrl } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.birthDate !== undefined ? { birthDate: input.birthDate } : {}),
        ...(input.gender !== undefined ? { gender: input.gender } : {}),
      },
      include: { membership: true },
    });
    return toPublicUser(user, user.membership);
  });

  /** Everything Qisso holds about the caller, in one JSON file (DPDP portability). */
  app.get('/me/export', async (req) => {
    const auth = await app.authenticate(req);
    const [user, stories, comments, unlocks, earnings, payouts, posts, progress, notices] =
      await Promise.all([
        prisma.user.findUniqueOrThrow({
          where: { id: auth.id },
          include: { wallet: true, kyc: true, payoutAccount: true, membership: true },
        }),
        prisma.story.findMany({ where: { authorId: auth.id }, include: { chapters: true } }),
        prisma.comment.findMany({ where: { userId: auth.id } }),
        prisma.unlock.findMany({ where: { userId: auth.id } }),
        prisma.authorEarning.findMany({ where: { authorId: auth.id } }),
        prisma.payoutRequest.findMany({ where: { authorId: auth.id } }),
        prisma.post.findMany({ where: { authorId: auth.id } }),
        prisma.readProgress.findMany({ where: { userId: auth.id } }),
        prisma.notification.findMany({ where: { userId: auth.id }, take: 500 }),
      ]);

    return {
      exportedAt: new Date().toISOString(),
      account: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        role: user.role,
        locale: user.locale,
        contentLocale: user.contentLocale,
        phone: user.phone,
        birthDate: user.birthDate,
        gender: user.gender,
        createdAt: user.createdAt,
        emailVerifiedAt: user.emailVerifiedAt,
        wallet: user.wallet,
        membership: user.membership,
        // PAN stays encrypted at rest; the export carries only the masked tail.
        kyc: user.kyc ? { status: user.kyc.status, panLast4: user.kyc.panLast4 } : null,
        payoutAccount: user.payoutAccount
          ? {
              bankAccountMasked: user.payoutAccount.bankAccountMasked,
              ifsc: user.payoutAccount.ifsc,
              accountHolderName: user.payoutAccount.accountHolderName,
            }
          : null,
      },
      stories,
      comments,
      unlocks,
      earnings,
      payouts,
      posts,
      progress,
      notifications: notices,
    };
  });

  /**
   * Deactivation: the profile and the sessions go, the account does not. Signing
   * in again is the undo, so nothing has to be restored by hand.
   */
  app.post('/me/deactivate', async (req) => {
    const auth = await app.authenticate(req);
    const input = parse(deactivateAccountSchema, req.body);
    const user = await prisma.user.findUnique({ where: { id: auth.id } });
    if (!user) throw notFound('User not found');
    if (!verifyPassword(input.password, user.passwordHash)) {
      throw unauthorized('Password is incorrect');
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        deactivatedAt: new Date(),
        // Every token dies now; the next sign-in mints a fresh generation.
        sessionVersion: { increment: 1 },
      },
    });
    await revokeAllSessions(user.id, 'DEACTIVATE');
    await audit(user.id, 'ACCOUNT_DEACTIVATED', 'USER', user.id, {});
    return { deactivated: true };
  });

  /**
   * Soft delete: PII is scrubbed immediately and the sign-in is dead, while the
   * money ledger keeps its rows because payouts and TDS filings must reconcile.
   */
  app.post('/me/delete', async (req) => {
    const auth = await app.authenticate(req);
    const input = parse(deleteAccountSchema, req.body);
    const user = await prisma.user.findUnique({ where: { id: auth.id } });
    if (!user) throw notFound('User not found');
    if (!verifyPassword(input.password, user.passwordHash)) {
      throw unauthorized('Password is incorrect');
    }

    const stamp = new Date();
    await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: {
          email: `deleted-${user.id}@deleted.qisso.app`,
          passwordHash: hashPassword(randomId(24)),
          displayName: 'Deleted account',
          avatarUrl: null,
          phone: null,
          birthDate: null,
          gender: null,
          banned: true,
          deletedAt: stamp,
          deletionRequestedAt: stamp,
          sessionVersion: { increment: 1 },
        },
      }),
      prisma.kyc.deleteMany({ where: { userId: user.id } }),
      prisma.payoutAccount.deleteMany({ where: { authorId: user.id } }),
      prisma.pushToken.deleteMany({ where: { userId: user.id } }),
      prisma.emailToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: stamp },
      }),
      prisma.authSession.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: stamp, revokedReason: 'DELETE' },
      }),
    ]);

    return { deleted: true };
  });
}

/**
 * The one place a sign-in turns into a token pair. Every route that proves an
 * identity goes through here, so the device list, the rotation and the new-device
 * alert cannot drift between password, OTP and social sign-in.
 */
async function issueSession(req: FastifyRequest, user: UserWithMembership) {
  const device = deviceFrom(req);
  const started = await startSession(user.id, device);
  if (started.newDevice) void alertNewDevice(user.id, user.email, device);
  return {
    token: signToken(user.id, user.role, user.sessionVersion, undefined, undefined, started.session.id),
    refreshToken: started.refreshToken,
    sessionId: started.session.id,
    user: toPublicUser(user, user.membership),
  };
}

/**
 * Suspicious sign-in: a device this account has never used. The owner is told in
 * the inbox and by mail, so a stolen password is visible without them asking.
 */
async function alertNewDevice(userId: string, email: string, device: DeviceInfo): Promise<void> {
  const label = device.deviceName ?? device.userAgent ?? 'Unknown device';
  await notify({
    userId,
    type: 'SYSTEM',
    titleKey: 'notifNewDeviceLogin',
    params: { device: label },
    href: '/settings',
  });
  try {
    await sendNewDeviceMail(email, { device: label, ip: device.ip });
  } catch (error) {
    await captureError(error, { scope: 'mail', kind: 'new_device', userId });
  }
}

/** Creates a single-use mail token and sends the matching link. */
async function issueEmailToken(
  userId: string,
  email: string,
  kind: 'VERIFY_EMAIL' | 'RESET_PASSWORD',
) {
  const token = opaqueToken();
  await prisma.emailToken.create({
    data: {
      userId,
      kind,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + (kind === 'VERIFY_EMAIL' ? VERIFY_TTL_MS : RESET_TTL_MS)),
    },
  });
  try {
    return kind === 'VERIFY_EMAIL'
      ? await sendVerificationMail(email, token)
      : await sendPasswordResetMail(email, token);
  } catch (error) {
    // A mail outage must not swallow the signup; the link can be re-requested.
    await captureError(error, { scope: 'mail', kind, userId });
    return { sent: false, provider: 'log' as const, link: undefined };
  }
}

async function upsertSocialUser(profile: OAuthProfile) {
  const existing = await prisma.user.findUnique({
    where: { email: profile.email },
    include: { membership: true },
  });
  if (existing) {
    if (existing.banned) throw forbidden('This account has been suspended');
    return prisma.user.update({
      where: { id: existing.id },
      data: {
        ...(existing.avatarUrl || !profile.avatarUrl ? {} : { avatarUrl: profile.avatarUrl }),
        ...(profile.emailVerified && !existing.emailVerifiedAt
          ? { emailVerifiedAt: new Date() }
          : {}),
      },
      include: { membership: true },
    });
  }

  return prisma.user.create({
    data: {
      email: profile.email,
      // A provider-issued password nobody knows: the account signs in through OAuth.
      passwordHash: hashPassword(randomId(24)),
      displayName: profile.displayName,
      avatarUrl: profile.avatarUrl,
      emailVerifiedAt: profile.emailVerified ? new Date() : null,
      wallet: { create: {} },
    },
    include: { membership: true },
  });
}
