import type { FastifyInstance } from 'fastify';
import { ADMIN_CAPABILITIES, STORY_READABLE_STATUS, ROLES, adminPaymentQuerySchema, adminPayoutPatchSchema, adminStoryPatchSchema, adminUserPatchSchema, adminUserQuerySchema, kycReviewSchema, payoutPaySchema, storyReviewSchema } from '@qisso/shared';
import { prisma } from '../../lib/db.js';
import { audit, requireCapability } from '../../lib/admin.js';
import { adminUserRow } from '../users/adminUserRow.js';
import { runScheduledPayouts, executePayout, markPayoutPaid } from '../payouts/service.js';
import { releasePayoutEarnings, settlePayoutEarnings } from '../earnings/service.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { parse } from '../../lib/http.js';

const DAY = 24 * 60 * 60 * 1000;

/**
 * A silver tick is identity work any moderator can do. Gold and diamond carry
 * perks (reach, ad-free chapters), so handing one out is a system decision.
 */
const PREMIUM_TIERS = new Set(['GOLD', 'DIAMOND']);

function badgeCapability(tier: string | null | undefined): 'MODERATION' | 'SYSTEM' {
  return tier && PREMIUM_TIERS.has(tier) ? 'SYSTEM' : 'MODERATION';
}

export async function adminRoutes(app: FastifyInstance): Promise<void> {
  app.get('/admin/overview', async (req) => {
    await requireCapability(app, req, 'SUPPORT');

    const since = new Date(Date.now() - 14 * DAY);
    const [
      users,
      readers,
      writers,
      newUsers,
      stories,
      publishedStories,
      chapters,
      paidOrders,
      coinsSpent,
      earnings,
      pendingPayouts,
      openReports,
      recentOrders,
      recentSignups,
      topStories,
    ] = await Promise.all([
      prisma.user.count(),
      prisma.user.count({ where: { role: 'READER' } }),
      prisma.user.count({ where: { role: 'WRITER' } }),
      prisma.user.count({ where: { createdAt: { gte: new Date(Date.now() - 7 * DAY) } } }),
      prisma.story.count(),
      prisma.story.count({ where: { status: { in: [...STORY_READABLE_STATUS] } } }),
      prisma.chapter.count({ where: { status: 'PUBLISHED' } }),
      prisma.paymentOrder.findMany({
        where: { status: 'PAID' },
        select: { amountInPaise: true, coins: true, paidAt: true },
      }),
      prisma.authorEarning.aggregate({ _sum: { grossCoins: true } }),
      prisma.authorEarning.aggregate({ _sum: { authorCoins: true, platformCoins: true } }),
      prisma.payoutRequest.aggregate({
        where: { status: { in: ['REQUESTED', 'PROCESSING'] } },
        _sum: { coins: true },
        _count: true,
      }),
      prisma.report.count({ where: { status: 'OPEN' } }),
      prisma.paymentOrder.findMany({
        where: { status: 'PAID', paidAt: { gte: since } },
        select: { amountInPaise: true, paidAt: true },
      }),
      prisma.user.findMany({
        where: { createdAt: { gte: since } },
        select: { createdAt: true },
      }),
      prisma.story.findMany({
        where: { status: { in: [...STORY_READABLE_STATUS] } },
        orderBy: { readCount: 'desc' },
        take: 5,
        select: { id: true, title: true, readCount: true, likeCount: true, chapterCount: true },
      }),
    ]);

    const grossPaise = paidOrders.reduce((sum, order) => sum + order.amountInPaise, 0);
    const coinsSold = paidOrders.reduce((sum, order) => sum + order.coins, 0);

    const series: Array<{ date: string; paise: number; signups: number }> = [];
    for (let offset = 13; offset >= 0; offset -= 1) {
      const day = new Date(Date.now() - offset * DAY);
      const key = day.toISOString().slice(0, 10);
      series.push({
        date: key,
        paise: recentOrders
          .filter((order) => order.paidAt?.toISOString().slice(0, 10) === key)
          .reduce((sum, order) => sum + order.amountInPaise, 0),
        signups: recentSignups.filter((user) => user.createdAt.toISOString().slice(0, 10) === key)
          .length,
      });
    }

    return {
      users: { total: users, readers, writers, newThisWeek: newUsers },
      content: { stories, publishedStories, chapters },
      revenue: {
        grossPaise,
        coinsSold,
        ordersPaid: paidOrders.length,
        coinsSpent: coinsSpent._sum.grossCoins ?? 0,
        authorCoins: earnings._sum.authorCoins ?? 0,
        platformCoins: earnings._sum.platformCoins ?? 0,
      },
      payouts: {
        pendingCount: pendingPayouts._count,
        pendingCoins: pendingPayouts._sum.coins ?? 0,
      },
      moderation: { openReports },
      series,
      topStories,
    };
  });

  app.get('/admin/users', async (req) => {
    const auth = await requireCapability(app, req, 'USERS');
    const query = parse(adminUserQuerySchema, req.query ?? {});
    const now = new Date();
    // Status is derived from two columns, so the filter is written as the same
    // predicate `userStatus()` applies rather than a stored enum that could drift.
    const statusWhere =
      query.status === 'DELETED'
        ? { deletedAt: { not: null } }
        : query.status === 'BANNED'
          ? { deletedAt: null, banned: true, bannedUntil: null }
          : query.status === 'SUSPENDED'
            ? { deletedAt: null, banned: true, bannedUntil: { gt: now } }
            : query.status === 'ACTIVE'
              ? {
                  deletedAt: null,
                  OR: [{ banned: false }, { bannedUntil: { lte: now } }],
                }
              : {};

    const rows = await prisma.user.findMany({
      where: {
        ...statusWhere,
        ...(query.role ? { role: query.role } : {}),
        ...(query.q
          ? {
              OR: [
                { email: { contains: query.q } },
                { displayName: { contains: query.q } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: query.limit,
      include: { wallet: true },
    });

    return rows.map((user) =>
      adminUserRow(user, { coins: user.wallet?.coinBalance ?? 0, viewerRole: auth.role }),
    );
  });

  app.patch('/admin/users/:id', async (req) => {
    await app.authenticate(req);
    const { id } = req.params as { id: string };
    const input = parse(adminUserPatchSchema, req.body);
    // A suspension is moderation work, a premium badge is a system decision, and
    // handing out roles belongs to the Super Admin alone.
    const capability = input.role
      ? 'ROLES'
      : input.verifiedTier === undefined
        ? 'MODERATION'
        : badgeCapability(input.verifiedTier);
    const auth = await requireCapability(app, req, capability);
    const existing = await prisma.user.findUnique({ where: { id } });
    if (!existing) throw notFound('User not found');
    if (existing.id === auth.id && input.role && input.role !== existing.role) {
      throw conflict('self_role_change', 'Ask another admin to change your own role');
    }
    if (input.role && input.role !== existing.role && existing.role === 'SUPER_ADMIN') {
      // Demoting the last Super Admin would leave the platform with nobody who can
      // hand out roles, and no way back in through the UI.
      const supers = await prisma.user.count({ where: { role: 'SUPER_ADMIN', deletedAt: null } });
      if (supers <= 1) {
        throw badRequest('last_super_admin', 'Promote another Super Admin before demoting this one');
      }
    }

    const updated = await prisma.user.update({
      where: { id },
      data: {
        ...(input.banned === undefined
          ? {}
          : {
              banned: input.banned,
              banReason: input.banned ? (input.banReason ?? null) : null,
              bannedUntil: input.banned ? (input.bannedUntil ? new Date(input.bannedUntil) : null) : null,
              bannedBy: input.banned ? auth.id : null,
            }),
        ...(input.role ? { role: input.role } : {}),
        ...(input.verified === undefined
          ? {}
          : { verified: input.verified, verifiedAt: input.verified ? new Date() : null }),
        ...(input.verifiedTier === undefined
          ? {}
          : {
              verifiedTier: input.verifiedTier,
              verified: input.verifiedTier !== null,
              verifiedAt: input.verifiedTier ? new Date() : null,
            }),
      },
    });
    if (input.banned !== undefined || input.role) {
      await audit(auth.id, input.banned ? 'USER_SUSPENDED' : input.role ? 'USER_ROLE_CHANGED' : 'USER_RESTORED', 'USER', id, {
        reason: input.banReason ?? null,
        until: input.bannedUntil ?? null,
        role: input.role ?? null,
        previousRole: existing.role,
      });
    }
    return {
      id: updated.id,
      banned: updated.banned,
      banReason: updated.banReason ?? null,
      bannedUntil: updated.bannedUntil?.toISOString() ?? null,
      role: updated.role,
      verified: updated.verified,
      verifiedTier: updated.verifiedTier ?? null,
    };
  });

  /** Blue tick queue: authors whose identity is checked get a verified badge. */
  app.post('/admin/users/:id/verify', async (req) => {
    await app.authenticate(req);
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { verified?: boolean; tier?: 'SILVER' | 'GOLD' | 'DIAMOND' };
    const verified = body.verified ?? true;
    const auth = await requireCapability(app, req, badgeCapability(verified ? (body.tier ?? 'SILVER') : null));
    const target = await prisma.user.findUnique({ where: { id } });
    if (!target) throw notFound('User not found');

    const updated = await prisma.user.update({
      where: { id },
      data: {
        verified,
        verifiedAt: verified ? new Date() : null,
        verifiedTier: verified ? (body.tier ?? 'SILVER') : null,
      },
    });
    await prisma.auditLog.create({
      data: {
        actorId: auth.id,
        action: verified ? 'USER_VERIFIED' : 'USER_UNVERIFIED',
        targetType: 'USER',
        targetId: id,
        metadata: JSON.stringify({ displayName: updated.displayName }),
      },
    });
    return { id: updated.id, verified: updated.verified, verifiedTier: updated.verifiedTier };
  });

  app.get('/admin/stories', async (req) => {
    await requireCapability(app, req, 'CONTENT');
    const query = req.query as { status?: string; q?: string };
    const rows = await prisma.story.findMany({
      where: {
        ...(query.status ? { status: query.status } : {}),
        ...(query.q ? { title: { contains: query.q } } : {}),
      },
      orderBy: { updatedAt: 'desc' },
      take: 50,
      include: { author: { select: { id: true, displayName: true } } },
    });

    return rows.map((story) => ({
      id: story.id,
      slug: story.slug,
      title: story.title,
      status: story.status,
      language: story.language,
      category: story.category,
      chapterCount: story.chapterCount,
      readCount: story.readCount,
      author: story.author,
      updatedAt: story.updatedAt.toISOString(),
    }));
  });

  app.patch('/admin/stories/:id', async (req) => {
    const auth = await requireCapability(app, req, 'CONTENT');
    const { id } = req.params as { id: string };
    const input = parse(adminStoryPatchSchema, req.body);
    const story = await prisma.story.findUnique({ where: { id } });
    if (!story) throw notFound('Story not found');
    const updated = await prisma.story.update({ where: { id }, data: { status: input.status } });
    await audit(auth.id, 'STORY_STATUS_CHANGED', 'STORY', id, {
      from: story.status,
      to: updated.status,
    });
    return { id: updated.id, status: updated.status };
  });

  /**
   * The payment list finance works from: filter by status, rail, refund request
   * or a buyer (email, name, order id), and see the failure or the refund
   * request on the row itself (PRD §16).
   */
  app.get('/admin/payments', async (req) => {
    await requireCapability(app, req, 'FINANCE');
    const query = parse(adminPaymentQuerySchema, req.query);
    const search = query.q?.trim();
    const orders = await prisma.paymentOrder.findMany({
      where: {
        ...(query.status ? { status: query.status } : {}),
        ...(query.provider ? { provider: query.provider } : {}),
        ...(query.refund ? { refundRequestStatus: query.refund } : {}),
        ...(query.from || query.to
          ? {
              createdAt: {
                ...(query.from ? { gte: new Date(query.from) } : {}),
                ...(query.to ? { lte: new Date(query.to) } : {}),
              },
            }
          : {}),
        ...(search
          ? {
              OR: [
                { id: search },
                { providerOrderId: search },
                { user: { email: { contains: search } } },
                { user: { displayName: { contains: search } } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: query.limit,
      include: { user: { select: { id: true, displayName: true, email: true } } },
    });

    return orders.map((order) => ({
      id: order.id,
      coins: order.coins,
      amountInPaise: order.amountInPaise,
      status: order.status,
      provider: order.provider,
      method: order.method,
      country: order.country,
      currency: order.currency,
      providerOrderId: order.providerOrderId,
      createdAt: order.createdAt.toISOString(),
      paidAt: order.paidAt?.toISOString() ?? null,
      failedAt: order.failedAt?.toISOString() ?? null,
      failureReason: order.failureReason,
      refundRequestStatus: order.refundRequestStatus,
      refundRequestReason: order.refundRequestReason,
      user: order.user,
    }));
  });

  app.get('/admin/payouts', async (req) => {
    await requireCapability(app, req, 'FINANCE');
    const query = req.query as { status?: string };
    const rows = await prisma.payoutRequest.findMany({
      where: query.status ? { status: query.status } : {},
      orderBy: { createdAt: 'asc' },
      take: 50,
      include: { author: { select: { id: true, displayName: true, email: true } } },
    });

    return rows.map((payout) => ({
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
      author: payout.author,
    }));
  });

  /** Runs the monthly settlement now, for ops to replay a missed 30th. */
  app.post('/admin/payouts/run', async (req) => {
    const auth = await requireCapability(app, req, 'FINANCE');
    const result = await runScheduledPayouts({ force: true, actorId: auth.id });
    await audit(auth.id, 'SETTLEMENT_RUN', 'SETTLEMENT', result.period, {
      paid: result.paid.length,
      skipped: result.skipped.length,
    });
    return result;
  });

  app.patch('/admin/payouts/:id', async (req) => {
    const auth = await requireCapability(app, req, 'FINANCE');
    const { id } = req.params as { id: string };
    const input = parse(adminPayoutPatchSchema, req.body);
    const payout = await prisma.payoutRequest.findUnique({ where: { id } });
    if (!payout) throw notFound('Payout not found');

    if (input.status === 'PAID' && !payout.utr) {
      throw conflict('utr_required', 'Record the bank reference before marking a payout paid');
    }
    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.payoutRequest.update({
        where: { id },
        data: {
          status: input.status,
          reviewNote: input.note ?? payout.reviewNote,
          reviewedBy: auth.id,
          reviewedAt: new Date(),
          ...(input.status === 'REJECTED' ? { failureReason: input.note ?? null } : {}),
          processedAt: input.status === 'PROCESSING' ? null : new Date(),
        },
      });
      // Rejected money goes back to the writer's withdrawable balance; paid money
      // closes the earnings it covered so it can never be withdrawn twice.
      if (input.status === 'REJECTED') await releasePayoutEarnings(tx, id);
      if (input.status === 'PAID') await settlePayoutEarnings(tx, id);
      return row;
    });
    await audit(auth.id, `PAYOUT_${input.status}`, 'PAYOUT', id, {
      coins: payout.coins,
      authorId: payout.authorId,
      note: input.note ?? null,
    });
    return { id: updated.id, status: updated.status };
  });

  /**
   * Releases the money. With RazorpayX configured this moves it; otherwise the
   * row waits for a manual UTR so nothing silently looks paid.
   */
  app.post('/admin/payouts/:id/pay', async (req) => {
    await requireCapability(app, req, 'FINANCE');
    const { id } = req.params as { id: string };
    const input = parse(payoutPaySchema, req.body);
    const payout = await prisma.payoutRequest.findUnique({ where: { id } });
    if (!payout) throw notFound('Payout not found');
    if (payout.status === 'PAID') throw conflict('already_paid', 'This payout is already settled');

    if (input.utr) {
      const updated = await markPayoutPaid(id, input.utr);
      return { id: updated.id, status: updated.status, utr: updated.utr, provider: 'manual' };
    }
    return executePayout(id);
  });

  /** KYC queue: the manual check that replaced the simulated verifier. */
  app.get('/admin/kyc', async (req) => {
    await requireCapability(app, req, 'FINANCE');
    const query = req.query as { status?: string };
    const rows = await prisma.kyc.findMany({
      where: { status: query.status ?? 'PENDING' },
      orderBy: { createdAt: 'asc' },
      take: 50,
      include: {
        user: { select: { id: true, displayName: true, email: true, createdAt: true } },
      },
    });
    return rows.map((row) => ({
      id: row.id,
      userId: row.userId,
      panLast4: row.panLast4,
      status: row.status,
      attempts: row.attempts,
      digilockerVerified: row.digilockerVerified,
      reviewNote: row.reviewNote,
      createdAt: row.createdAt.toISOString(),
      user: row.user,
    }));
  });

  app.patch('/admin/kyc/:id', async (req) => {
    const auth = await requireCapability(app, req, 'FINANCE');
    const { id } = req.params as { id: string };
    const input = parse(kycReviewSchema, req.body);
    const kyc = await prisma.kyc.findUnique({ where: { id } });
    if (!kyc) throw notFound('KYC not found');

    const updated = await prisma.kyc.update({
      where: { id },
      data: {
        status: input.status,
        reviewNote: input.note ?? null,
        reviewedBy: auth.id,
        reviewedAt: new Date(),
        verifiedAt: input.status === 'VERIFIED' ? new Date() : null,
      },
    });
    await prisma.auditLog.create({
      data: {
        actorId: auth.id,
        action: input.status === 'VERIFIED' ? 'KYC_APPROVED' : 'KYC_REJECTED',
        targetType: 'USER',
        targetId: kyc.userId,
        metadata: JSON.stringify({ note: input.note ?? null }),
      },
    });
    return { id: updated.id, status: updated.status };
  });

  /** Moderation queue: submissions waiting for a human before they go live. */
  app.get('/admin/moderation/queue', async (req) => {
    await requireCapability(app, req, 'CONTENT');
    const rows = await prisma.story.findMany({
      where: { reviewStatus: 'PENDING' },
      orderBy: { updatedAt: 'asc' },
      take: 50,
      include: {
        author: { select: { id: true, displayName: true, email: true } },
        chapters: { select: { id: true, index: true, title: true }, orderBy: { index: 'asc' } },
      },
    });
    return rows.map((story) => ({
      id: story.id,
      slug: story.slug,
      title: story.title,
      language: story.language,
      category: story.category,
      chapterCount: story.chapterCount,
      author: story.author,
      chapters: story.chapters,
      updatedAt: story.updatedAt.toISOString(),
    }));
  });

  app.patch('/admin/stories/:id/review', async (req) => {
    const auth = await requireCapability(app, req, 'CONTENT');
    const { id } = req.params as { id: string };
    const input = parse(storyReviewSchema, req.body);
    const story = await prisma.story.findUnique({ where: { id } });
    if (!story) throw notFound('Story not found');

    const approved = input.status === 'APPROVED';
    const updated = await prisma.story.update({
      where: { id },
      data: {
        reviewStatus: input.status,
        reviewNote: input.note ?? null,
        reviewedAt: new Date(),
        // Approval is what publishes a queued story; rejection keeps it a draft.
        status: approved ? 'ONGOING' : 'DRAFT',
        ...(approved && !story.publishedAt ? { publishedAt: new Date() } : {}),
      },
    });
    await prisma.auditLog.create({
      data: {
        actorId: auth.id,
        action: approved ? 'STORY_APPROVED' : 'STORY_REJECTED',
        targetType: 'STORY',
        targetId: id,
        metadata: JSON.stringify({ note: input.note ?? null }),
      },
    });
    return { id: updated.id, status: updated.status, reviewStatus: updated.reviewStatus };
  });

  /**
   * The role matrix: which roles exist, how many accounts hold each, and which
   * capability every role may use. Super Admin only — it is the screen that decides
   * who gets power, so it is also the one screen that must not be readable by staff.
   */
  app.get('/admin/roles', async (req) => {
    await requireCapability(app, req, 'ROLES');
    const counts = await prisma.user.groupBy({
      by: ['role'],
      _count: { _all: true },
      where: { deletedAt: null },
    });
    const byRole = new Map(counts.map((row) => [row.role, row._count._all]));
    return {
      roles: ROLES.map((role) => ({ role, count: byRole.get(role) ?? 0 })),
      capabilities: Object.entries(ADMIN_CAPABILITIES).map(([capability, roles]) => ({
        capability,
        roles: [...roles],
      })),
    };
  });
}
