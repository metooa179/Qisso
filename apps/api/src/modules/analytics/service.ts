import { ANALYTICS_LIMITS, STORY_READABLE_STATUS, type AdminAnalyticsView, type AnalyticsDayPoint, type AnalyticsPopularRow, type AnalyticsRange } from '@qisso/shared';
import { prisma } from '../../lib/db.js';
import { badRequest } from '../../lib/errors.js';

const DAY = 24 * 60 * 60 * 1000;
/** A story counts as finished once the reader is this far into it. */
const COMPLETION_PERCENT = 90;

const dayKey = (date: Date): string => date.toISOString().slice(0, 10);

const startOfUtcDay = (date: Date): Date =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));

const percent = (part: number, whole: number): number =>
  whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0;

const average = (total: number, count: number): number =>
  count > 0 ? Math.round(total / count) : 0;

/**
 * The window the board reports over. An explicit `from`/`to` wins over `days`,
 * and both ends are snapped to UTC midnight so a range never shifts with the
 * caller's timezone — otherwise two admins would see two different "yesterday".
 */
export function resolveAnalyticsRange(query: {
  days?: number;
  from?: string;
  to?: string;
}): AnalyticsRange {
  const today = startOfUtcDay(new Date());
  const preset = !query.from && !query.to;
  const days = query.days ?? ANALYTICS_LIMITS.defaultDays;

  // Both ends are inclusive days, so `to` is pushed to the next midnight: an
  // admin asking for "1 Nov to 7 Nov" expects all seven days, not six.
  const to = query.to ? new Date(startOfUtcDay(new Date(query.to)).getTime() + DAY) : new Date(today.getTime() + DAY);
  const from = query.from
    ? startOfUtcDay(new Date(query.from))
    : new Date(to.getTime() - days * DAY);

  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    throw badRequest('invalid_range', 'from and to must be dates');
  }
  if (from >= to) throw badRequest('invalid_range', 'from must be before to');

  const span = Math.round((to.getTime() - from.getTime()) / DAY);
  if (span > ANALYTICS_LIMITS.maxDays) {
    throw badRequest('range_too_long', `A range may cover at most ${ANALYTICS_LIMITS.maxDays} days`);
  }

  return { from: from.toISOString(), to: to.toISOString(), days: span, preset };
}

interface Window {
  from: Date;
  to: Date;
  /** Every UTC midnight in the window, oldest first — the chart's columns. */
  days: string[];
}

function windowOf(range: AnalyticsRange): Window {
  const from = new Date(range.from);
  const to = new Date(range.to);
  const days: string[] = [];
  for (let cursor = from.getTime(); cursor < to.getTime(); cursor += DAY) {
    days.push(dayKey(new Date(cursor)));
  }
  return { from, to, days };
}

/**
 * "Active" means did something that costs a request: read a chapter, wrote a
 * message, posted, commented, paid or called. Counting logins alone would miss
 * every reader who stays signed in for weeks. §56's admin board reads this
 * same set, so "active" cannot mean two things on two screens.
 */
export async function activeUserIds(from: Date, to: Date): Promise<Set<string>> {
  const where = { gte: from, lt: to };
  const [reads, messages, posts, comments, calls, payments] = await Promise.all([
    prisma.readingHistory.findMany({
      where: { readAt: where },
      select: { userId: true },
      distinct: ['userId'],
    }),
    prisma.chatMessage.findMany({
      where: { createdAt: where, deletedAt: null },
      select: { userId: true },
      distinct: ['userId'],
    }),
    prisma.post.findMany({ where: { createdAt: where }, select: { authorId: true }, distinct: ['authorId'] }),
    prisma.comment.findMany({
      where: { createdAt: where, deletedAt: null },
      select: { userId: true },
      distinct: ['userId'],
    }),
    prisma.callSession.findMany({
      where: { createdAt: where },
      select: { callerId: true },
      distinct: ['callerId'],
    }),
    prisma.coinTransaction.findMany({
      where: { createdAt: where },
      select: { userId: true },
      distinct: ['userId'],
    }),
  ]);

  const ids = new Set<string>();
  for (const row of reads) ids.add(row.userId);
  for (const row of messages) ids.add(row.userId);
  for (const row of posts) ids.add(row.authorId);
  for (const row of comments) ids.add(row.userId);
  for (const row of calls) ids.add(row.callerId);
  for (const row of payments) ids.add(row.userId);
  return ids;
}

/** Story/category/language attribution for the reads inside the window. */
async function readsByStory(
  from: Date,
  to: Date,
): Promise<Map<string, { category: string; language: string; count: number }>> {
  const rows = await prisma.readingHistory.findMany({
    where: { readAt: { gte: from, lt: to } },
    select: { storyId: true, story: { select: { category: true, language: true } } },
  });
  const byStory = new Map<string, { category: string; language: string; count: number }>();
  for (const row of rows) {
    const existing = byStory.get(row.storyId);
    if (existing) existing.count += 1;
    else
      byStory.set(row.storyId, {
        category: row.story.category,
        language: row.story.language,
        count: 1,
      });
  }
  return byStory;
}

function popular(
  byStory: Map<string, { category: string; language: string; count: number }>,
  field: 'category' | 'language',
  storiesByKey: Map<string, number>,
  limit: number,
): AnalyticsPopularRow[] {
  const totals = new Map<string, number>();
  let all = 0;
  for (const entry of byStory.values()) {
    const key = entry[field];
    totals.set(key, (totals.get(key) ?? 0) + entry.count);
    all += entry.count;
  }
  return [...totals.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([key, reads]) => ({
      key,
      reads,
      stories: storiesByKey.get(key) ?? 0,
      share: percent(reads, all),
    }));
}

/** One bucket per UTC day, so the chart never has a gap. */
function buckets(days: string[]): Map<string, AnalyticsDayPoint> {
  const map = new Map<string, AnalyticsDayPoint>();
  for (const day of days) {
    map.set(day, {
      day,
      newUsers: 0,
      activeUsers: 0,
      reads: 0,
      seconds: 0,
      messages: 0,
      calls: 0,
      coinSalesPaise: 0,
      adsPaise: 0,
    });
  }
  return map;
}

/**
 * The §36 board. Every figure is counted over one window so the cards agree with
 * each other; nothing is sampled and nothing is estimated except reading time,
 * which is summed from the reader's own heartbeats.
 */
export async function platformAnalytics(query: {
  days?: number;
  from?: string;
  to?: string;
}): Promise<AdminAnalyticsView> {
  const range = resolveAnalyticsRange(query);
  const { from, to, days } = windowOf(range);
  const where = { gte: from, lt: to };

  const series = buckets(days);

  const [
    totalUsers,
    readers,
    writers,
    banned,
    verified,
    newUsers,
    stories,
    publishedStories,
    newStories,
    chapters,
    publishedChapters,
    newChapters,
    lifetimeReads,
    readRows,
    activeNow,
    monthlyActive,
    comments,
    likes,
    shares,
    saves,
    bookmarks,
    feedback,
    gifts,
    unlocks,
    paidOrders,
    subscriptions,
    adDays,
    adImpressions,
    payoutRows,
    pendingPayouts,
    earnings,
    refunded,
    storyTranslations,
    chapterTranslations,
    callRows,
    messageRows,
    roomKinds,
    newWriterRows,
    debutRows,
    activeWriterRows,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { role: 'READER' } }),
    prisma.user.count({ where: { role: 'WRITER' } }),
    prisma.user.count({ where: { banned: true } }),
    prisma.user.count({ where: { verified: true } }),
    prisma.user.findMany({ where: { createdAt: where }, select: { createdAt: true } }),
    prisma.story.count(),
    prisma.story.count({ where: { status: { in: [...STORY_READABLE_STATUS] } } }),
    prisma.story.findMany({ where: { createdAt: where }, select: { createdAt: true } }),
    prisma.chapter.count(),
    prisma.chapter.count({ where: { status: 'PUBLISHED' } }),
    prisma.chapter.findMany({ where: { createdAt: where }, select: { createdAt: true, wordCount: true } }),
    prisma.story.aggregate({ _sum: { readCount: true } }),
    prisma.readingHistory.findMany({
      where: { readAt: where },
      select: { userId: true, percent: true, seconds: true, readAt: true },
    }),
    activeUserIds(startOfUtcDay(new Date(to.getTime() - DAY)), to),
    activeUserIds(new Date(to.getTime() - 30 * DAY), to),
    prisma.comment.count({ where: { createdAt: where, deletedAt: null } }),
    prisma.like.count({ where: { createdAt: where } }),
    prisma.auditLog.count({ where: { action: 'STORY_SHARED', createdAt: where } }),
    prisma.savedStory.count({ where: { createdAt: where } }),
    prisma.chapterBookmark.count({ where: { createdAt: where } }),
    prisma.chapterFeedback.count({ where: { createdAt: where } }),
    prisma.gift.count({ where: { createdAt: where } }),
    prisma.unlock.findMany({ where: { createdAt: where }, select: { coinsSpent: true } }),
    prisma.paymentOrder.findMany({
      where: { status: 'PAID', paidAt: where },
      select: { amountInPaise: true, coins: true, paidAt: true },
    }),
    prisma.membership.findMany({
      where: { startedAt: where },
      select: { tier: true, priceInPaise: true },
    }),
    prisma.adRevenueDay.findMany({
      where: { day: where },
      select: { revenuePaise: true, impressions: true, clicks: true, fillRateBp: true },
    }),
    prisma.adImpression.findMany({
      where: { createdAt: where },
      select: { kind: true, revenuePaise: true, createdAt: true },
    }),
    prisma.payoutRequest.findMany({
      where: { createdAt: where },
      select: { status: true, grossCoins: true, coins: true, tdsCoins: true, netCoins: true },
    }),
    prisma.payoutRequest.aggregate({
      where: { status: { in: ['REQUESTED', 'PROCESSING'] } },
      _sum: { netCoins: true, coins: true },
    }),
    prisma.authorEarning.aggregate({
      where: { createdAt: where },
      _sum: { authorCoins: true, platformCoins: true, netCoins: true },
    }),
    prisma.paymentOrder.aggregate({
      where: { refundedAt: where },
      _sum: { amountInPaise: true },
    }),
    prisma.storyTranslation.findMany({
      where: { createdAt: where },
      select: { provider: true, status: true, locale: true, storyId: true, createdAt: true },
    }),
    prisma.chapterTranslation.findMany({
      where: { createdAt: where },
      select: { provider: true, status: true, locale: true, createdAt: true },
    }),
    prisma.callSession.findMany({
      where: { createdAt: where },
      select: {
        kind: true,
        status: true,
        durationSec: true,
        callerId: true,
        createdAt: true,
      },
    }),
    prisma.chatMessage.findMany({
      where: { createdAt: where },
      select: { userId: true, roomId: true, createdAt: true, deletedAt: true },
    }),
    prisma.chatRoom.findMany({ select: { id: true, kind: true } }),
    prisma.user.findMany({
      where: { role: 'WRITER', createdAt: where },
      select: { createdAt: true },
    }),
    prisma.story.findMany({
      where: { publishedAt: where },
      select: { authorId: true, publishedAt: true },
    }),
    prisma.chapter.findMany({
      where: { status: 'PUBLISHED', publishedAt: where },
      select: { story: { select: { authorId: true } } },
    }),
  ]);

  /* ------------------------------------------------------------------ users */

  for (const user of newUsers) {
    const point = series.get(dayKey(user.createdAt));
    if (point) point.newUsers += 1;
  }

  /* --------------------------------------------------------------- reading */

  let readSeconds = 0;
  let readPercentTotal = 0;
  const startedStories = new Set<string>();
  for (const row of readRows) {
    readSeconds += row.seconds;
    readPercentTotal += row.percent;
    startedStories.add(row.userId);
    const point = series.get(dayKey(row.readAt));
    if (point) {
      point.reads += 1;
      point.seconds += row.seconds;
    }
  }

  // Completion is a per-reader story position, not a per-chapter one: a reader
  // who reads chapter 12 to the end and then stops has not finished chapter 1.
  const progressRows = await prisma.readProgress.findMany({
    where: { updatedAt: where },
    select: { userId: true, storyId: true, percent: true },
  });
  const completed = progressRows.filter((row) => row.percent >= COMPLETION_PERCENT).length;

  const byStory = await readsByStory(from, to);
  const storiesByCategory = new Map<string, number>();
  const storiesByLanguage = new Map<string, number>();
  for (const story of await prisma.story.findMany({ select: { category: true, language: true } })) {
    storiesByCategory.set(story.category, (storiesByCategory.get(story.category) ?? 0) + 1);
    storiesByLanguage.set(story.language, (storiesByLanguage.get(story.language) ?? 0) + 1);
  }

  /* ---------------------------------------------------------------- writers */

  const activeWriters = new Set<string>();
  for (const row of activeWriterRows) activeWriters.add(row.story.authorId);
  const debutAuthors = new Set(debutRows.map((row) => row.authorId));
  const firstPublished = new Map<string, Date>();
  for (const row of debutRows) {
    if (!row.publishedAt) continue;
    const seen = firstPublished.get(row.authorId);
    if (!seen || row.publishedAt < seen) firstPublished.set(row.authorId, row.publishedAt);
  }
  const daysToSecond: number[] = [];
  for (const row of debutRows) {
    const first = firstPublished.get(row.authorId);
    if (!row.publishedAt || !first || row.publishedAt === first) continue;
    daysToSecond.push(Math.round((row.publishedAt.getTime() - first.getTime()) / DAY));
  }

  /* ------------------------------------------------------------- engagement */

  const giftCoins = await prisma.gift.aggregate({ where: { createdAt: where }, _sum: { coins: true } });
  const unlockCoins = unlocks.reduce((sum, row) => sum + row.coinsSpent, 0);
  const engagementEvents =
    comments + likes + shares + saves + bookmarks + feedback + gifts + unlocks.length;

  /* ---------------------------------------------------------------- revenue */

  let coinSalesPaise = 0;
  let coinsSold = 0;
  for (const order of paidOrders) {
    coinSalesPaise += order.amountInPaise;
    coinsSold += order.coins;
    if (order.paidAt) {
      const point = series.get(dayKey(order.paidAt));
      if (point) point.coinSalesPaise += order.amountInPaise;
    }
  }

  const subscriptionPaise = subscriptions.reduce((sum, row) => sum + row.priceInPaise, 0);
  const byTier = new Map<string, { count: number; paise: number }>();
  for (const row of subscriptions) {
    const tier = byTier.get(row.tier) ?? { count: 0, paise: 0 };
    tier.count += 1;
    tier.paise += row.priceInPaise;
    byTier.set(row.tier, tier);
  }

  // Provider-reported day totals are the source of truth; per-impression rows are
  // the fallback for a network that has not imported its statement yet.
  let adPaise = adDays.reduce((sum, row) => sum + row.revenuePaise, 0);
  const adClicks = adDays.reduce((sum, row) => sum + row.clicks, 0);
  let adImpressionsCount = adDays.reduce((sum, row) => sum + row.impressions, 0);
  const fillRateBp = adDays.length
    ? Math.round(adDays.reduce((sum, row) => sum + row.fillRateBp, 0) / adDays.length)
    : 0;
  if (!adDays.length) {
    for (const row of adImpressions) {
      adPaise += row.revenuePaise;
      if (row.kind === 'IMPRESSION') adImpressionsCount += 1;
    }
  }
  for (const row of adImpressions) {
    const point = series.get(dayKey(row.createdAt));
    if (point) point.adsPaise += row.revenuePaise;
  }

  /* ---------------------------------------------------------------- payouts */

  const payoutByStatus = { requested: 0, processing: 0, paid: 0, rejected: 0 };
  let payoutGross = 0;
  let payoutTds = 0;
  let payoutNet = 0;
  for (const row of payoutRows) {
    payoutGross += row.grossCoins || row.coins;
    payoutTds += row.tdsCoins;
    payoutNet += row.netCoins || row.grossCoins || row.coins;
    if (row.status === 'REQUESTED') payoutByStatus.requested += 1;
    else if (row.status === 'PROCESSING') payoutByStatus.processing += 1;
    else if (row.status === 'PAID') payoutByStatus.paid += 1;
    else if (row.status === 'REJECTED') payoutByStatus.rejected += 1;
  }

  /* --------------------------------------------------------------------- AI */

  const translationRows = [
    ...storyTranslations.map((row) => ({ ...row, surface: 'story' as const })),
    ...chapterTranslations.map((row) => ({ ...row, surface: 'chapter' as const })),
  ];
  const failedTranslations = translationRows.filter((row) => row.status !== 'READY').length;
  const providerCounts = new Map<string, number>();
  const localeCounts = new Map<string, number>();
  for (const row of translationRows) {
    providerCounts.set(row.provider, (providerCounts.get(row.provider) ?? 0) + 1);
    localeCounts.set(row.locale, (localeCounts.get(row.locale) ?? 0) + 1);
  }

  /* ------------------------------------------------------------------ calls */

  let callSeconds = 0;
  let answered = 0;
  let audio = 0;
  let video = 0;
  let missed = 0;
  let declined = 0;
  const callers = new Set<string>();
  for (const row of callRows) {
    if (row.kind === 'VIDEO') video += 1;
    else audio += 1;
    if (row.status === 'ENDED' || row.status === 'ACTIVE') {
      answered += 1;
      callSeconds += row.durationSec;
    }
    if (row.status === 'MISSED') missed += 1;
    if (row.status === 'DECLINED') declined += 1;
    callers.add(row.callerId);
    const point = series.get(dayKey(row.createdAt));
    if (point) point.calls += 1;
  }

  /* --------------------------------------------------------------- messages */

  const roomKindById = new Map(roomKinds.map((room) => [room.id, room.kind]));
  const messageRooms = new Set<string>();
  const senders = new Set<string>();
  let directMessages = 0;
  let groupMessages = 0;
  let removedMessages = 0;
  for (const row of messageRows) {
    if (row.deletedAt) {
      removedMessages += 1;
      continue;
    }
    messageRooms.add(row.roomId);
    senders.add(row.userId);
    if (roomKindById.get(row.roomId) === 'DIRECT') directMessages += 1;
    else groupMessages += 1;
    const point = series.get(dayKey(row.createdAt));
    if (point) point.messages += 1;
  }

  /* --------------------------------------------------------------- activity */

  // Daily actives come from the same definition as DAU, counted per day.
  const readsByUserDay = new Map<string, Set<string>>();
  for (const row of readRows) {
    const key = dayKey(row.readAt);
    const set = readsByUserDay.get(key) ?? new Set<string>();
    set.add(row.userId);
    readsByUserDay.set(key, set);
  }
  for (const row of messageRows) {
    const key = dayKey(row.createdAt);
    const set = readsByUserDay.get(key) ?? new Set<string>();
    set.add(row.userId);
    readsByUserDay.set(key, set);
  }
  for (const row of callRows) {
    const key = dayKey(row.createdAt);
    const set = readsByUserDay.get(key) ?? new Set<string>();
    set.add(row.callerId);
    readsByUserDay.set(key, set);
  }
  for (const [day, users] of readsByUserDay) {
    const point = series.get(day);
    if (point) point.activeUsers = users.size;
  }

  const totalReadsInRange = readRows.length;
  const uniqueReaders = startedStories.size;

  return {
    range,
    users: {
      total: totalUsers,
      readers,
      writers,
      banned,
      newInRange: newUsers.length,
      dau: activeNow.size,
      mau: monthlyActive.size,
      verified,
      stickiness: percent(monthlyActive.size, totalUsers),
    },
    content: {
      stories,
      publishedStories,
      newStories: newStories.length,
      chapters,
      publishedChapters,
      newChapters: newChapters.length,
      words: newChapters.reduce((sum, row) => sum + row.wordCount, 0),
      translations: translationRows.length,
    },
    reading: {
      reads: totalReadsInRange,
      lifetimeReads: lifetimeReads._sum.readCount ?? 0,
      uniqueReaders,
      seconds: readSeconds,
      averageSeconds: average(readSeconds, totalReadsInRange),
      completionRate: percent(completed, progressRows.length),
      completedStories: completed,
      startedStories: progressRows.length,
      averagePercent: average(readPercentTotal, totalReadsInRange),
    },
    categories: popular(byStory, 'category', storiesByCategory, ANALYTICS_LIMITS.topCategories),
    languages: popular(byStory, 'language', storiesByLanguage, ANALYTICS_LIMITS.topLanguages),
    writers: {
      total: writers,
      newInRange: newWriterRows.length,
      active: activeWriters.size,
      debuts: debutAuthors.size,
      averageDaysToSecond: average(daysToSecond.reduce((sum, days) => sum + days, 0), daysToSecond.length),
    },
    engagement: {
      comments,
      likes,
      shares,
      saves,
      bookmarks,
      feedback,
      gifts,
      giftCoins: giftCoins._sum.coins ?? 0,
      unlocks: unlocks.length,
      unlockCoins,
      perReader: uniqueReaders > 0 ? Math.round((engagementEvents / uniqueReaders) * 10) / 10 : 0,
    },
    revenue: {
      coinSales: { paise: coinSalesPaise, coins: coinsSold, orders: paidOrders.length },
      premium: { coins: unlockCoins, unlocks: unlocks.length },
      subscription: {
        paise: subscriptionPaise,
        count: subscriptions.length,
        byTier: [...byTier.entries()]
          .map(([tier, value]) => ({ tier, count: value.count, paise: value.paise }))
          .sort((a, b) => b.paise - a.paise),
      },
      advertising: { paise: adPaise, impressions: adImpressionsCount, clicks: adClicks, fillRateBp },
      totalPaise: coinSalesPaise + subscriptionPaise + adPaise,
      authorCoins: earnings._sum.authorCoins ?? 0,
      platformCoins: earnings._sum.platformCoins ?? 0,
      refundedPaise: refunded._sum.amountInPaise ?? 0,
    },
    payouts: {
      ...payoutByStatus,
      grossCoins: payoutGross,
      tdsCoins: payoutTds,
      netCoins: payoutNet,
      // `||`, not `??`: an older request can carry netCoins 0 and still owe its coins.
      pendingCoins: pendingPayouts._sum.netCoins || pendingPayouts._sum.coins || 0,
      paidInRangeCoins: payoutRows
        .filter((row) => row.status === 'PAID')
        .reduce((sum, row) => sum + (row.netCoins || row.grossCoins || row.coins), 0),
    },
    ai: {
      translations: translationRows.length,
      stories: storyTranslations.length,
      chapters: chapterTranslations.length,
      failed: failedTranslations,
      successRate: percent(translationRows.length - failedTranslations, translationRows.length),
      byProvider: [...providerCounts.entries()]
        .map(([provider, count]) => ({ provider, count }))
        .sort((a, b) => b.count - a.count),
      byLocale: [...localeCounts.entries()]
        .map(([locale, count]) => ({ locale, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, ANALYTICS_LIMITS.topLocales),
    },
    calls: {
      total: callRows.length,
      audio,
      video,
      answered,
      missed,
      declined,
      answerRate: percent(answered, callRows.length),
      minutes: Math.round(callSeconds / 60),
      averageSeconds: average(callSeconds, answered),
      uniqueCallers: callers.size,
    },
    messages: {
      total: directMessages + groupMessages,
      activeRooms: messageRooms.size,
      direct: directMessages,
      group: groupMessages,
      senders: senders.size,
      perRoom: messageRooms.size > 0 ? Math.round(((directMessages + groupMessages) / messageRooms.size) * 10) / 10 : 0,
      removed: removedMessages,
    },
    series: [...series.values()],
    generatedAt: new Date().toISOString(),
  };
}
