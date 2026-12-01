import {
  READER_DASHBOARD_LIMITS,
  STORY_READABLE_STATUS,
  READER_DASHBOARD_SECTIONS,
  type DashboardSection,
  type FavoriteStoryView,
  type FollowingWriterCard,
  type PurchasedChapterView,
  type ReaderDashboard,
  type ReaderDashboardSectionKey,
  type ReadingHistoryEntry,
  type StorySummary,
  type WalletSnapshot,
} from '@qisso/shared';
import { prisma } from '../../lib/db.js';
import { toStorySummary, toTransactionView, toWalletView } from '../../lib/serialize.js';
import { pendingPayoutCoins } from '../coins/service.js';
import { libraryViews } from '../library/service.js';
import { notificationView } from '../notifications/service.js';
import { recommendations } from '../recommendations/service.js';
import { storyInclude } from '../stories/service.js';
import { membershipView } from '../subscriptions/service.js';

/**
 * PRD §55. The reader dashboard is one screen made of eleven sections, and eleven
 * requests to build it is eleven chances to see a half-drawn page. Everything the
 * screen needs is fetched here, in parallel, and each section keeps the shape of
 * the endpoint that owns it so "see all" is a link and not a translation layer.
 */

type Requested = Set<ReaderDashboardSectionKey>;

export function requestedSections(csv: string | undefined): Requested {
  if (!csv) return new Set(READER_DASHBOARD_SECTIONS);
  const asked = csv
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  const valid = (asked.length > 0 ? asked : [...READER_DASHBOARD_SECTIONS]).filter((part) =>
    (READER_DASHBOARD_SECTIONS as readonly string[]).includes(part),
  );
  return new Set(valid as ReaderDashboardSectionKey[]);
}

/** Rows per section: the default first paint, or whatever a bigger screen asked for. */
function limitFor(key: keyof typeof READER_DASHBOARD_LIMITS, override?: number): number {
  const base = READER_DASHBOARD_LIMITS[key];
  return override ? Math.max(1, Math.min(20, override)) : base;
}

async function library(userId: string, take: number): Promise<DashboardSection<StorySummary>> {
  const [count, rows] = await Promise.all([
    prisma.savedStory.count({ where: { userId } }),
    prisma.savedStory.findMany({
      where: { userId },
      include: { story: { include: storyInclude } },
      orderBy: { createdAt: 'desc' },
      take,
    }),
  ]);
  return { count, items: rows.map((row) => toStorySummary(row.story)) };
}

/**
 * Favourites are the stories this reader liked. The like is already the product's
 * "I love this" gesture (PRD §5), so the dashboard reads it rather than inventing
 * a second private flag that would drift out of step with the heart on the story.
 */
async function favorites(
  userId: string,
  take: number,
): Promise<DashboardSection<FavoriteStoryView>> {
  const [count, rows] = await Promise.all([
    prisma.like.count({ where: { userId } }),
    prisma.like.findMany({
      where: { userId },
      include: { story: { include: storyInclude } },
      orderBy: { createdAt: 'desc' },
      take,
    }),
  ]);
  return {
    count,
    items: rows.map((row) => ({
      ...toStorySummary(row.story),
      favoritedAt: row.createdAt.toISOString(),
    })),
  };
}

async function history(
  userId: string,
  take: number,
): Promise<DashboardSection<ReadingHistoryEntry>> {
  const [count, rows] = await Promise.all([
    prisma.readingHistory.count({ where: { userId } }),
    prisma.readingHistory.findMany({
      where: { userId },
      orderBy: { readAt: 'desc' },
      take,
      include: {
        story: { select: { slug: true, title: true } },
        chapter: { select: { index: true, title: true } },
      },
    }),
  ]);
  return {
    count,
    items: rows.map((row) => ({
      chapterId: row.chapterId,
      storyId: row.storyId,
      storySlug: row.story.slug,
      storyTitle: row.story.title,
      chapterIndex: row.chapter.index,
      chapterTitle: row.chapter.title,
      percent: row.percent,
      readAt: row.readAt.toISOString(),
    })),
  };
}

/** Purchased chapters: what the reader spent coins on, newest first. */
async function purchasedChapters(
  userId: string,
  take: number,
): Promise<DashboardSection<PurchasedChapterView> & { coinsSpent: number }> {
  const [count, spent, rows] = await Promise.all([
    prisma.unlock.count({ where: { userId } }),
    prisma.unlock.aggregate({ where: { userId }, _sum: { coinsSpent: true } }),
    prisma.unlock.findMany({
      where: { userId },
      include: {
        chapter: {
          select: {
            id: true,
            index: true,
            title: true,
            story: { select: { id: true, slug: true, title: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take,
    }),
  ]);
  return {
    count,
    coinsSpent: spent._sum.coinsSpent ?? 0,
    items: rows.map((row) => ({
      chapterId: row.chapterId,
      storyId: row.chapter.story.id,
      storySlug: row.chapter.story.slug,
      storyTitle: row.chapter.story.title,
      chapterIndex: row.chapter.index,
      chapterTitle: row.chapter.title,
      coinsSpent: row.coinsSpent,
      unlockedAt: row.createdAt.toISOString(),
    })),
  };
}

async function wallet(userId: string): Promise<WalletSnapshot> {
  const [row, pending] = await Promise.all([
    prisma.wallet.findUniqueOrThrow({ where: { userId } }),
    pendingPayoutCoins(userId),
  ]);
  return toWalletView(row, pending);
}

async function coins(userId: string, take: number) {
  const [count, rows] = await Promise.all([
    prisma.coinTransaction.count({ where: { userId } }),
    prisma.coinTransaction.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
    }),
  ]);
  return { count, items: rows.map(toTransactionView) };
}

async function notifications(userId: string, take: number) {
  const [total, unread, rows] = await Promise.all([
    prisma.notification.count({ where: { userId } }),
    prisma.notification.count({ where: { userId, readAt: null } }),
    prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take }),
  ]);
  return { count: total, unread, items: rows.map(notificationView) };
}

/**
 * Writers this reader follows, each with the newest chapter they published. One
 * query over the followed authors' chapters instead of one per writer, so the
 * section costs the same whether the reader follows three writers or thirty.
 */
async function followingWriters(
  userId: string,
  take: number,
): Promise<DashboardSection<FollowingWriterCard>> {
  const [count, follows] = await Promise.all([
    prisma.follow.count({ where: { followerId: userId, status: 'ACCEPTED' } }),
    prisma.follow.findMany({
      where: { followerId: userId, status: 'ACCEPTED' },
      include: {
        following: {
          select: { id: true, displayName: true, username: true, avatarUrl: true, verified: true },
        },
      },
      orderBy: { createdAt: 'desc' },
      take,
    }),
  ]);
  if (follows.length === 0) return { count, items: [] };

  const ids = follows.map((row) => row.followingId);
  const [latest, storyCounts] = await Promise.all([
    prisma.chapter.findMany({
      where: {
        status: 'PUBLISHED',
        story: { authorId: { in: ids }, status: { in: [...STORY_READABLE_STATUS] } },
      },
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: 400,
      select: {
        index: true,
        title: true,
        publishedAt: true,
        story: { select: { id: true, slug: true, title: true, authorId: true } },
      },
    }),
    prisma.story.groupBy({
      by: ['authorId'],
      where: { authorId: { in: ids }, status: { in: [...STORY_READABLE_STATUS] } },
      _count: { _all: true },
    }),
  ]);

  const newest = new Map<string, (typeof latest)[number]>();
  for (const chapter of latest) {
    if (!newest.has(chapter.story.authorId)) newest.set(chapter.story.authorId, chapter);
  }
  const stories = new Map(storyCounts.map((row) => [row.authorId, row._count._all]));

  return {
    count,
    items: follows.map((row) => {
      const chapter = newest.get(row.followingId);
      return {
        id: row.following.id,
        displayName: row.following.displayName,
        username: row.following.username,
        avatarUrl: row.following.avatarUrl,
        verified: row.following.verified,
        stories: stories.get(row.followingId) ?? 0,
        latestChapter: chapter
          ? {
              storyId: chapter.story.id,
              storySlug: chapter.story.slug,
              storyTitle: chapter.story.title,
              index: chapter.index,
              title: chapter.title,
              publishedAt: chapter.publishedAt?.toISOString() ?? null,
            }
          : null,
      };
    }),
  };
}

/**
 * What to read next, flattened out of the ranked rails. The rails already drop
 * anything the reader has started, so this section never repeats continue-reading.
 */
async function recommendedStories(userId: string, take: number) {
  const feed = await recommendations({ userId, limit: take });
  const seen = new Set<string>();
  const items: (typeof feed.rails)[number]['items'] = [];
  for (const rail of feed.rails) {
    for (const item of rail.items) {
      if (seen.has(item.story.id)) continue;
      seen.add(item.story.id);
      items.push(item);
      if (items.length === take) return items;
    }
  }
  return items;
}

export async function buildReaderDashboard(params: {
  userId: string;
  sections: Requested;
  limit?: number;
}): Promise<ReaderDashboard> {
  const { userId, sections } = params;
  const wants = (key: ReaderDashboardSectionKey) => sections.has(key);
  const take = (key: keyof typeof READER_DASHBOARD_LIMITS) => limitFor(key, params.limit);

  const [
    continueRows,
    libraryRows,
    favoriteRows,
    historyRows,
    purchasedRows,
    walletRow,
    coinRows,
    subscriptionRow,
    notificationRows,
    writerRows,
    recommended,
  ] = await Promise.all([
    wants('continueReading') ? libraryViews(userId, take('continueReading')) : undefined,
    wants('library') ? library(userId, take('library')) : undefined,
    wants('favorites') ? favorites(userId, take('favorites')) : undefined,
    wants('history') ? history(userId, take('history')) : undefined,
    wants('purchasedChapters') ? purchasedChapters(userId, take('purchasedChapters')) : undefined,
    wants('wallet') ? wallet(userId) : undefined,
    wants('coins') ? coins(userId, take('coins')) : undefined,
    wants('subscription') ? membershipView(userId) : undefined,
    wants('notifications') ? notifications(userId, take('notifications')) : undefined,
    wants('followingWriters') ? followingWriters(userId, take('followingWriters')) : undefined,
    wants('recommendedStories')
      ? recommendedStories(userId, take('recommendedStories'))
      : undefined,
  ]);

  return {
    continueReading: continueRows ?? [],
    library: libraryRows ?? { count: 0, items: [] },
    favorites: favoriteRows ?? { count: 0, items: [] },
    history: historyRows ?? { count: 0, items: [] },
    purchasedChapters: purchasedRows ?? { count: 0, coinsSpent: 0, items: [] },
    wallet:
      walletRow ??
      toWalletView({ coinBalance: 0, lifetimePurchased: 0, lifetimeSpent: 0, lifetimeEarned: 0 }, 0),
    coins: coinRows ?? { count: 0, items: [] },
    subscription: subscriptionRow ?? {
      tier: null,
      status: null,
      startedAt: null,
      expiresAt: null,
      priceInPaise: null,
      daysRemaining: null,
    },
    notifications: notificationRows ?? { count: 0, unread: 0, items: [] },
    followingWriters: writerRows ?? { count: 0, items: [] },
    recommendedStories: recommended ?? [],
    omitted: READER_DASHBOARD_SECTIONS.filter((key) => !sections.has(key)),
    generatedAt: new Date().toISOString(),
  };
}
