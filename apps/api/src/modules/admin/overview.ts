import {
  ADMIN_OVERVIEW_DAYS,
  STORY_READABLE_STATUS,
  type AdminOverview,
  type AdminOverviewHealth,
} from '@qisso/shared';
import { prisma } from '../../lib/db.js';
import { config } from '../../config.js';
import { activeUserIds } from '../analytics/service.js';

const DAY = 24 * 60 * 60 * 1000;
/** A queue that has not drained in half an hour is a problem, not a busy minute. */
const STALE_QUEUE_MINUTES = 30;
/** The revenue chart is a fortnight: long enough to see a trend, short enough to read. */
const CHART_DAYS = 14;

const dayKey = (date: Date): string => date.toISOString().slice(0, 10);

/**
 * Which integrations are actually configured. The probe in `app.ts` and this
 * card must agree, or a green board would sit above a failing deploy.
 */
export function integrationStatus(): AdminOverviewHealth['integrations'] {
  return {
    oauth: Boolean(config.oauth.google.clientId || config.oauth.facebook.appId),
    sms: config.sms.provider !== 'none',
    mail: config.mail.provider !== 'log' || config.isProduction,
    payouts: Boolean(config.payouts.razorpayx.keyId && !config.payouts.razorpayx.keyId.endsWith('_dev')),
    translation: config.translate.provider !== 'none',
    observability: Boolean(config.observability.sentryDsn),
  };
}

async function health(): Promise<AdminOverviewHealth> {
  const dayAgo = new Date(Date.now() - DAY);
  let database: AdminOverviewHealth['database'] = 'ok';
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    database = 'down';
  }

  const [pending, failed, oldest, criticalEvents] = await Promise.all([
    prisma.job.count({ where: { status: 'PENDING' } }),
    // Only failures from the last day: a job fixed last week must not keep the
    // board red, and a fresh failure must not be hidden by old successes.
    prisma.job.count({ where: { status: 'FAILED', updatedAt: { gte: dayAgo } } }),
    prisma.job.findFirst({
      where: { status: 'PENDING' },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
    }),
    prisma.securityEvent.count({ where: { severity: 'CRITICAL', createdAt: { gte: dayAgo } } }),
  ]);

  const oldestPendingMinutes = oldest
    ? Math.max(0, Math.round((Date.now() - oldest.createdAt.getTime()) / 60_000))
    : null;
  const stale = oldestPendingMinutes !== null && oldestPendingMinutes > STALE_QUEUE_MINUTES;

  return {
    status: database === 'down' ? 'down' : failed > 0 || stale || criticalEvents > 0 ? 'degraded' : 'ok',
    database,
    queue: { pending, failed, oldestPendingMinutes },
    criticalEvents,
    integrations: integrationStatus(),
    checkedAt: new Date().toISOString(),
  };
}

/**
 * §56: the board an admin opens first. One response, so every card is read at
 * the same instant; the totals are lifetime and the windowed numbers say so.
 */
export async function adminOverview(query: { days?: number } = {}): Promise<AdminOverview> {
  const days = query.days ?? ADMIN_OVERVIEW_DAYS.default;
  const to = new Date();
  const from = new Date(to.getTime() - days * DAY);
  const weekAgo = new Date(to.getTime() - 7 * DAY);
  const chartFrom = new Date(to.getTime() - CHART_DAYS * DAY);
  const dayAgo = new Date(to.getTime() - DAY);

  const [
    totalUsers,
    readers,
    writers,
    newThisWeek,
    newWriters,
    activeDay,
    activeMonth,
    stories,
    publishedStories,
    chapters,
    publishedChapters,
    reads,
    paidOrders,
    unlocks,
    memberships,
    adRevenue,
    earnings,
    pendingPayouts,
    openReports,
    storyTranslations,
    chapterTranslations,
    platform,
    recentOrders,
    recentSignups,
    topStories,
  ] = await Promise.all([
    prisma.user.count({ where: { deletedAt: null } }),
    prisma.user.count({ where: { role: 'READER', deletedAt: null } }),
    prisma.user.count({ where: { role: 'WRITER', deletedAt: null } }),
    prisma.user.count({ where: { createdAt: { gte: weekAgo }, deletedAt: null } }),
    prisma.user.count({ where: { role: 'WRITER', createdAt: { gte: from }, deletedAt: null } }),
    activeUserIds(dayAgo, to),
    activeUserIds(new Date(to.getTime() - 30 * DAY), to),
    prisma.story.count(),
    prisma.story.count({ where: { status: { in: [...STORY_READABLE_STATUS] } } }),
    prisma.chapter.count(),
    prisma.chapter.count({ where: { status: 'PUBLISHED' } }),
    prisma.story.aggregate({ _sum: { readCount: true } }),
    prisma.paymentOrder.aggregate({
      where: { status: 'PAID' },
      _sum: { amountInPaise: true, coins: true },
      _count: true,
    }),
    prisma.unlock.aggregate({ _sum: { coinsSpent: true }, _count: true }),
    prisma.membership.aggregate({ _sum: { priceInPaise: true }, _count: true }),
    prisma.adRevenueDay.aggregate({
      _sum: { revenuePaise: true, impressions: true },
    }),
    prisma.authorEarning.aggregate({ _sum: { authorCoins: true, platformCoins: true } }),
    prisma.payoutRequest.aggregate({
      where: { status: { in: ['REQUESTED', 'PROCESSING'] } },
      _sum: { coins: true, netCoins: true },
      _count: true,
    }),
    prisma.report.count({ where: { status: 'OPEN' } }),
    prisma.storyTranslation.groupBy({ by: ['status'], _count: true }),
    prisma.chapterTranslation.groupBy({ by: ['status'], _count: true }),
    health(),
    prisma.paymentOrder.findMany({
      where: { status: 'PAID', paidAt: { gte: chartFrom } },
      select: { amountInPaise: true, paidAt: true },
    }),
    prisma.user.findMany({
      where: { createdAt: { gte: chartFrom }, deletedAt: null },
      select: { createdAt: true },
    }),
    prisma.story.findMany({
      where: { status: { in: [...STORY_READABLE_STATUS] } },
      orderBy: { readCount: 'desc' },
      take: 5,
      select: { id: true, title: true, readCount: true, likeCount: true, chapterCount: true },
    }),
  ]);

  const grossPaise = paidOrders._sum.amountInPaise ?? 0;
  const coinsSold = paidOrders._sum.coins ?? 0;
  const subscriptionPaise = memberships._sum.priceInPaise ?? 0;
  const adPaise = adRevenue._sum.revenuePaise ?? 0;

  const translationRows = [...storyTranslations, ...chapterTranslations];
  const translations = translationRows.reduce((sum, row) => sum + row._count, 0);
  const failedTranslations = translationRows
    .filter((row) => row.status === 'FAILED')
    .reduce((sum, row) => sum + row._count, 0);
  const readyTranslations = translationRows
    .filter((row) => row.status === 'READY')
    .reduce((sum, row) => sum + row._count, 0);

  const series: AdminOverview['series'] = [];
  for (let offset = CHART_DAYS - 1; offset >= 0; offset -= 1) {
    const key = dayKey(new Date(to.getTime() - offset * DAY));
    series.push({
      date: key,
      paise: recentOrders
        .filter((order) => order.paidAt && dayKey(order.paidAt) === key)
        .reduce((sum, order) => sum + order.amountInPaise, 0),
      signups: recentSignups.filter((user) => dayKey(user.createdAt) === key).length,
    });
  }

  return {
    range: { days, from: from.toISOString(), to: to.toISOString() },
    users: {
      total: totalUsers,
      readers,
      writers,
      newThisWeek,
      activeDay: activeDay.size,
      activeMonth: activeMonth.size,
      newWriters,
    },
    content: {
      stories,
      publishedStories,
      chapters,
      publishedChapters,
      totalReads: reads._sum.readCount ?? 0,
    },
    revenue: {
      grossPaise,
      coinsSold,
      ordersPaid: paidOrders._count,
      premiumCoins: unlocks._sum.coinsSpent ?? 0,
      premiumUnlocks: unlocks._count,
      subscriptionPaise,
      subscriptions: memberships._count,
      adPaise,
      adImpressions: adRevenue._sum.impressions ?? 0,
      authorCoins: earnings._sum.authorCoins ?? 0,
      platformCoins: earnings._sum.platformCoins ?? 0,
      totalPaise: grossPaise + subscriptionPaise + adPaise,
    },
    payouts: {
      pendingCount: pendingPayouts._count,
      pendingCoins: pendingPayouts._sum.coins ?? 0,
      pendingNetCoins: pendingPayouts._sum.netCoins ?? 0,
    },
    moderation: { openReports },
    ai: {
      translations,
      failed: failedTranslations,
      successRate:
        translations > 0 ? Math.round((readyTranslations / translations) * 1000) / 10 : 0,
    },
    health: platform,
    series,
    topStories,
  };
}
