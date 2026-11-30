import type { FastifyInstance } from 'fastify';

import type { FastifyRequest } from 'fastify';
import { changePasswordSchema, deactivateAccountSchema, deleteAccountSchema, privacySchema, updateProfileSchema } from '@qisso/shared';
import { assertContentLanguage } from '../settings/languages.js';
import { hashPassword, randomId, signToken, verifyPassword } from '../../lib/crypto.js';
import { prisma } from '../../lib/db.js';
import { conflict, notFound, unauthorized } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';
import { captureError } from '../../lib/observability.js';
import { audit } from '../../lib/admin.js';
import { toPublicUser, type UserWithMembership } from '../../lib/serialize.js';

import { sendNewDeviceMail } from '../notifications/mail.js';
import { notify } from '../notifications/service.js';

import { deviceFrom, revokeAllSessions, startSession, type DeviceInfo } from '../auth/sessions.js';

export async function userAccountRoutes(app: FastifyInstance): Promise<void> {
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

