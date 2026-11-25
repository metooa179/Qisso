import type { FastifyInstance } from 'fastify';
import { adminPayoutPatchSchema, adminStoryPatchSchema, adminUserPatchSchema } from '@qisso/shared';
import { prisma } from '../lib/db.js';
import { notFound } from '../lib/errors.js';
import { parse } from '../lib/http.js';

const DAY = 24 * 60 * 60 * 1000;

export async function adminRoutes(app: FastifyInstance): Promise<void> {
  app.get('/admin/overview', async (req) => {
    await app.requireRole(req, ['ADMIN']);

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
      prisma.story.count({ where: { status: 'PUBLISHED' } }),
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
        where: { status: 'PUBLISHED' },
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
    await app.requireRole(req, ['ADMIN']);
    const query = req.query as { q?: string; role?: string; limit?: string };
    const take = Math.min(Number(query.limit) || 50, 100);
    const rows = await prisma.user.findMany({
      where: {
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
      take,
      include: { wallet: true },
    });

    return rows.map((user) => ({
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      role: user.role,
      locale: user.locale,
      banned: user.banned,
      verified: user.verified,
      verifiedTier: user.verifiedTier ?? null,
      coins: user.wallet?.coinBalance ?? 0,
      createdAt: user.createdAt.toISOString(),
    }));
  });

  app.patch('/admin/users/:id', async (req) => {
    await app.requireRole(req, ['ADMIN']);
    const { id } = req.params as { id: string };
    const input = parse(adminUserPatchSchema, req.body);
    const existing = await prisma.user.findUnique({ where: { id } });
    if (!existing) throw notFound('User not found');

    const updated = await prisma.user.update({
      where: { id },
      data: {
        ...(input.banned === undefined ? {} : { banned: input.banned }),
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
    return {
      id: updated.id,
      banned: updated.banned,
      role: updated.role,
      verified: updated.verified,
      verifiedTier: updated.verifiedTier ?? null,
    };
  });

  /** Blue tick queue: authors whose identity is checked get a verified badge. */
  app.post('/admin/users/:id/verify', async (req) => {
    const auth = await app.requireRole(req, ['ADMIN']);
    const { id } = req.params as { id: string };
    const body = req.body as { verified?: boolean; tier?: 'SILVER' | 'GOLD' | 'DIAMOND' };
    const verified = body.verified ?? true;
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

  app.get('/admin/ads', async (req) => {
    await app.requireRole(req, ['ADMIN']);
    const since = new Date(Date.now() - 14 * DAY);
    const [total, grouped, recent] = await Promise.all([
      prisma.adImpression.count(),
      prisma.adImpression.groupBy({
        by: ['placement'],
        _count: { _all: true },
        orderBy: { _count: { placement: 'desc' } },
      }),
      prisma.adImpression.findMany({
        where: { createdAt: { gte: since } },
        select: { createdAt: true, placement: true },
      }),
    ]);

    const daily: Array<{ day: string; impressions: number }> = [];
    for (let offset = 13; offset >= 0; offset -= 1) {
      const key = new Date(Date.now() - offset * DAY).toISOString().slice(0, 10);
      daily.push({
        day: key,
        impressions: recent.filter((row) => row.createdAt.toISOString().slice(0, 10) === key)
          .length,
      });
    }

    return {
      total,
      byPlacement: grouped.map((row) => ({
        placement: row.placement,
        impressions: row._count._all,
      })),
      daily,
    };
  });

  app.get('/admin/stories', async (req) => {
    await app.requireRole(req, ['ADMIN']);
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
    await app.requireRole(req, ['ADMIN']);
    const { id } = req.params as { id: string };
    const input = parse(adminStoryPatchSchema, req.body);
    const story = await prisma.story.findUnique({ where: { id } });
    if (!story) throw notFound('Story not found');
    const updated = await prisma.story.update({ where: { id }, data: { status: input.status } });
    return { id: updated.id, status: updated.status };
  });

  app.get('/admin/payments', async (req) => {
    await app.requireRole(req, ['ADMIN']);
    const query = req.query as { status?: string };
    const orders = await prisma.paymentOrder.findMany({
      where: query.status ? { status: query.status } : {},
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: { user: { select: { id: true, displayName: true, email: true } } },
    });

    return orders.map((order) => ({
      id: order.id,
      coins: order.coins,
      amountInPaise: order.amountInPaise,
      status: order.status,
      providerOrderId: order.providerOrderId,
      createdAt: order.createdAt.toISOString(),
      paidAt: order.paidAt?.toISOString() ?? null,
      user: order.user,
    }));
  });

  app.get('/admin/payouts', async (req) => {
    await app.requireRole(req, ['ADMIN']);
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
      status: payout.status,
      bankAccountMasked: payout.bankAccountMasked,
      ifsc: payout.ifsc,
      accountHolderName: payout.accountHolderName,
      createdAt: payout.createdAt.toISOString(),
      processedAt: payout.processedAt?.toISOString() ?? null,
      author: payout.author,
    }));
  });

  app.patch('/admin/payouts/:id', async (req) => {
    await app.requireRole(req, ['ADMIN']);
    const { id } = req.params as { id: string };
    const input = parse(adminPayoutPatchSchema, req.body);
    const payout = await prisma.payoutRequest.findUnique({ where: { id } });
    if (!payout) throw notFound('Payout not found');

    const updated = await prisma.payoutRequest.update({
      where: { id },
      data: {
        status: input.status,
        processedAt: input.status === 'PROCESSING' ? null : new Date(),
      },
    });
    return { id: updated.id, status: updated.status };
  });
}
