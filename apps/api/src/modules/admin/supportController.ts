import type { FastifyInstance } from 'fastify';
import { adminCoinAdjustSchema, adminCoinBonusSchema, adminCommentPatchSchema, userStatus } from '@qisso/shared';
import { audit, requireCapability } from '../../lib/admin.js';
import { prisma } from '../../lib/db.js';
import { notFound } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';
import { canSeePii, maskEmail, maskPhone } from '../../lib/pii.js';
import { adjustCoins, grantPromoBonus } from '../coins/service.js';
import { writerBadgesFor } from '../writer-studio/writerBadge.js';

const DEFAULT_LIMIT = 50;

function limit(value: string | undefined): number {

  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_LIMIT;
  return Math.min(200, Math.trunc(parsed));
}

/** The support half of the panel: one account, wallet fixes, writers, comment and chat queues. */
export async function adminSupportRoutes(app: FastifyInstance): Promise<void> {
  app.get('/admin/users/:id', async (req) => {
    const auth = await requireCapability(app, req, 'USERS');
    const { id } = req.params as { id: string };
    const user = await prisma.user.findUnique({
      where: { id },
      include: { wallet: true, kyc: true, membership: true, pushTokens: true },
    });
    if (!user) throw notFound('User not found');

    const [
      stories,
      chapters,
      comments,
      unlocks,
      earnings,
      payouts,
      reportsAgainst,
      reportsFiled,
      ledger,
      auditRows,
    ] = await Promise.all([
      prisma.story.count({ where: { authorId: id } }),
      prisma.chapter.count({ where: { story: { authorId: id } } }),
      prisma.comment.count({ where: { userId: id } }),
      prisma.unlock.count({ where: { userId: id } }),
      prisma.authorEarning.aggregate({ where: { authorId: id }, _sum: { authorCoins: true } }),
      prisma.payoutRequest.findMany({
        where: { authorId: id },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      prisma.report.count({ where: { targetType: 'USER', targetId: id } }),
      prisma.report.count({ where: { reporterId: id } }),
      prisma.coinTransaction.findMany({
        where: { userId: id },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      prisma.auditLog.findMany({ where: { targetType: 'USER', targetId: id }, orderBy: { createdAt: 'desc' }, take: 10 }),
    ]);

    const auditActorIds = [...new Set(auditRows.map((row) => row.actorId))];
    const auditActors = await prisma.user.findMany({
      where: { id: { in: auditActorIds } },
      select: { id: true, displayName: true, role: true },
    });
    const actorById = new Map(auditActors.map((actor) => [actor.id, actor]));

    const piiVisible = canSeePii(auth.role);
    if (piiVisible) {
      // Opening an account is a real access to a real person's data: one audit row
      // per actor and account per ten minutes, so a refresh loop cannot bury it.
      const recent = await prisma.auditLog.findFirst({
        where: {
          actorId: auth.id,
          action: 'USER_PII_VIEWED',
          targetType: 'USER',
          targetId: id,
          createdAt: { gt: new Date(Date.now() - 10 * 60 * 1000) },
        },
        select: { id: true },
      });
      if (!recent) await audit(auth.id, 'USER_PII_VIEWED', 'USER', id, { route: 'admin.users.detail' });
    }

    return {
      user: {
        id: user.id,
        email: piiVisible ? user.email : maskEmail(user.email),
        displayName: user.displayName,
        role: user.role,
        locale: user.locale,
        contentLocale: user.contentLocale,
        phone: piiVisible ? user.phone : maskPhone(user.phone),
        banned: user.banned,
        banReason: user.banReason ?? null,
        bannedUntil: user.bannedUntil?.toISOString() ?? null,
        bannedBy: user.bannedBy ?? null,
        verified: user.verified,
        verifiedTier: user.verifiedTier ?? null,
        emailVerified: Boolean(user.emailVerifiedAt),
        emailVerifiedAt: user.emailVerifiedAt?.toISOString() ?? null,
        twoFactorEnabled: Boolean(user.totpEnabledAt),
        messagePrivacy: user.messagePrivacy,
        lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
        createdAt: user.createdAt.toISOString(),
        coins: user.wallet?.coinBalance ?? 0,
        status: userStatus(user),
        piiVisible,
        membership: user.membership
          ? {
              tier: user.membership.tier,
              status: user.membership.status,
              expiresAt: user.membership.expiresAt.toISOString(),
            }
          : null,
      },
      wallet: {
        coinBalance: user.wallet?.coinBalance ?? 0,
        lifetimePurchased: user.wallet?.lifetimePurchased ?? 0,
        lifetimeSpent: user.wallet?.lifetimeSpent ?? 0,
        lifetimeEarned: user.wallet?.lifetimeEarned ?? 0,
      },
      counts: {
        stories,
        chapters,
        comments,
        unlocks,
        earnings: earnings._sum.authorCoins ?? 0,
        payouts: payouts.length,
        reportsAgainst,
        reportsFiled,
      },
      kyc: user.kyc
        ? {
            panLast4: piiVisible ? user.kyc.panLast4 : '',
            status: user.kyc.status,
            attempts: user.kyc.attempts,
          }
        : null,
      // A device fingerprint is personal data too, so it travels with the PII gate.
      devices: piiVisible
        ? user.pushTokens.map((token) => ({
            platform: token.platform,
            lastSeenAt: token.lastSeenAt.toISOString(),
          }))
        : [],
      ledger: ledger.map((row) => ({
        id: row.id,
        delta: row.delta,
        type: row.type,
        balanceAfter: row.balanceAfter,
        reference: row.reference,
        createdAt: row.createdAt.toISOString(),
      })),
      payouts: payouts.map((payout) => ({
        id: payout.id,
        coins: payout.coins,
        grossCoins: payout.grossCoins || payout.coins,
        tdsCoins: payout.tdsCoins,
        netCoins: payout.netCoins || payout.grossCoins || payout.coins,
        status: payout.status,
        mode: payout.mode,
        bankAccountMasked: payout.bankAccountMasked,
        ifsc: payout.ifsc,
        accountHolderName: payout.accountHolderName,
        utr: payout.utr,
        failureReason: payout.failureReason,
        createdAt: payout.createdAt.toISOString(),
        processedAt: payout.processedAt?.toISOString() ?? null,
        author: { id: user.id, displayName: user.displayName, email: user.email },
      })),
      audit: auditRows.map((row) => ({
        id: row.id,
        action: row.action,
        targetType: row.targetType,
        targetId: row.targetId,
        metadata: row.metadata,
        createdAt: row.createdAt.toISOString(),
        actor: actorById.get(row.actorId) ?? null,
      })),
    };
  });

  /**
   * Wallet correction for a ticket. The movement and its audit row land in one
   * transaction, and the caller's idempotency key makes a double submit move
   * coins once (PRD §15).
   */
  app.post('/admin/users/:id/coins', async (req) => {
    const auth = await requireCapability(app, req, 'FINANCE');
    const { id } = req.params as { id: string };
    const input = parse(adminCoinAdjustSchema, req.body);
    const user = await prisma.user.findUnique({ where: { id }, include: { wallet: true } });
    if (!user || !user.wallet) throw notFound('User or wallet not found');

    const result = await prisma.$transaction((tx) =>
      adjustCoins(tx, {
        userId: id,
        delta: input.delta,
        reason: input.reason,
        actorId: auth.id,
        idempotencyKey: input.idempotencyKey ?? `admin-adjust-${auth.id}-${id}-${Date.now()}`,
      }),
    );
    return {
      id,
      coinBalance: result.coinBalance,
      delta: input.delta,
      transactionId: result.transactionId,
    };
  });

  /** Promotional coins: credited as PROMO_BONUS with the campaign on the row. */
  app.post('/admin/users/:id/coins/bonus', async (req) => {
    const auth = await requireCapability(app, req, 'FINANCE');
    const { id } = req.params as { id: string };
    const input = parse(adminCoinBonusSchema, req.body);
    const user = await prisma.user.findUnique({ where: { id }, include: { wallet: true } });
    if (!user || !user.wallet) throw notFound('User or wallet not found');

    const result = await prisma.$transaction((tx) =>
      grantPromoBonus(tx, {
        userId: id,
        coins: input.coins,
        reason: input.reason,
        actorId: auth.id,
        idempotencyKey: input.idempotencyKey ?? `admin-bonus-${auth.id}-${id}-${Date.now()}`,
      }),
    );
    return {
      id,
      coinBalance: result.coinBalance,
      coins: input.coins,
      transactionId: result.transactionId,
    };
  });

  /** Writers worth promoting: the same counters the लेखक badge is built from. */
  app.get('/admin/writers', async (req) => {
    await requireCapability(app, req, 'FINANCE');
    const query = req.query as { limit?: string };
    const grouped = await prisma.story.groupBy({
      by: ['authorId'],
      _sum: { readCount: true },
      _count: { _all: true },
      orderBy: { _sum: { readCount: 'desc' } },
      take: limit(query.limit),
    });
    const authorIds = grouped.map((row) => row.authorId);
    const [authors, followers, earnings, badges] = await Promise.all([
      prisma.user.findMany({
        where: { id: { in: authorIds } },
        select: { id: true, displayName: true, email: true },
      }),
      prisma.follow.groupBy({
        by: ['followingId'],
        where: { followingId: { in: authorIds }, status: 'ACCEPTED' },
        _count: { _all: true },
      }),
      prisma.authorEarning.groupBy({
        by: ['authorId'],
        where: { authorId: { in: authorIds } },
        _sum: { authorCoins: true },
      }),
      writerBadgesFor(authorIds),
    ]);
    const authorById = new Map(authors.map((author) => [author.id, author]));
    const followerById = new Map(followers.map((row) => [row.followingId, row._count._all]));
    const earnedById = new Map(earnings.map((row) => [row.authorId, row._sum.authorCoins ?? 0]));

    return grouped
      .map((row) => {
        const author = authorById.get(row.authorId);
        if (!author) return null;
        return {
          id: author.id,
          displayName: author.displayName,
          email: author.email,
          followers: followerById.get(row.authorId) ?? 0,
          reads: row._sum.readCount ?? 0,
          stories: row._count._all,
          earnedCoins: earnedById.get(row.authorId) ?? 0,
          badge: badges.get(row.authorId) ? 'LEKHAK' : null,
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);
  });

  /** Comment queue. `q` matches the body, `hidden` filters by visibility. */
  app.get('/admin/comments', async (req) => {
    await requireCapability(app, req, 'MODERATION');
    const query = req.query as { q?: string; hidden?: string; limit?: string };
    const rows = await prisma.comment.findMany({
      where: {
        ...(query.q ? { body: { contains: query.q } } : {}),
        ...(query.hidden === 'true' ? { deletedAt: { not: null } } : {}),
        ...(query.hidden === 'false' ? { deletedAt: null } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: limit(query.limit),
      include: {
        user: { select: { id: true, displayName: true, email: true } },
        story: { select: { id: true, slug: true, title: true } },
      },
    });

    const commentIds = rows.map((row) => row.id);
    const reports = await prisma.report.groupBy({
      by: ['targetId'],
      where: { targetType: 'COMMENT', targetId: { in: commentIds } },
      _count: { _all: true },
    });
    const reportCount = new Map(reports.map((row) => [row.targetId, row._count._all]));

    return rows.map((row) => ({
      id: row.id,
      body: row.body,
      hidden: Boolean(row.deletedAt),
      createdAt: row.createdAt.toISOString(),
      reports: reportCount.get(row.id) ?? 0,
      user: row.user,
      story: row.story,
    }));
  });

  app.patch('/admin/comments/:id', async (req) => {
    const auth = await requireCapability(app, req, 'MODERATION');
    const { id } = req.params as { id: string };
    const input = parse(adminCommentPatchSchema, req.body);
    const comment = await prisma.comment.findUnique({ where: { id } });
    if (!comment) throw notFound('Comment not found');

    const updated = await prisma.comment.update({
      where: { id },
      data: { deletedAt: input.hidden ? new Date() : null },
    });
    await audit(auth.id, input.hidden ? 'COMMENT_HIDDEN' : 'COMMENT_RESTORED', 'COMMENT', id, {
      storyId: comment.storyId,
      userId: comment.userId,
    });
    return { id: updated.id, hidden: Boolean(updated.deletedAt) };
  });

  /** Read-only chat inspection: reports on a DM need the surrounding thread. */
  app.get('/admin/chat/messages', async (req) => {
    await requireCapability(app, req, 'MODERATION');
    const query = req.query as { q?: string; roomId?: string; limit?: string };
    const rows = await prisma.chatMessage.findMany({
      where: {
        ...(query.q ? { body: { contains: query.q } } : {}),
        ...(query.roomId ? { roomId: query.roomId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: limit(query.limit),
      include: {
        user: { select: { id: true, displayName: true } },
        room: { select: { id: true, kind: true, name: true } },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      body: row.body,
      createdAt: row.createdAt.toISOString(),
      room: { id: row.room.id, kind: row.room.kind, title: row.room.name },
      user: row.user,
    }));
  });
}
