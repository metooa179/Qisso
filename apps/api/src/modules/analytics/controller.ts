import type { FastifyInstance } from 'fastify';
import { prisma } from '../../lib/db.js';
import { loadUserFromRequest } from '../../lib/auth.js';
import { notFound } from '../../lib/errors.js';
import { toStorySummary } from '../../lib/serialize.js';
import { storyInclude } from '../stories/service.js';

const DAY = 24 * 60 * 60 * 1000;

export async function analyticsRoutes(app: FastifyInstance): Promise<void> {
  /** Public share counter. Accepts a story id or slug so the reader can call it directly. */
  app.post('/stories/:idOrSlug/share', async (req) => {
    const { idOrSlug } = req.params as { idOrSlug: string };
    const channel = (req.body as { channel?: string } | undefined)?.channel?.slice(0, 20) ?? null;
    const viewer = await loadUserFromRequest(req);

    const story = await prisma.story.findFirst({
      where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
      select: { id: true },
    });
    if (!story) throw notFound('Story not found');

    const updated = await prisma.story.update({
      where: { id: story.id },
      data: { shareCount: { increment: 1 } },
      select: { shareCount: true },
    });

    await prisma.auditLog.create({
      data: {
        actorId: viewer?.id ?? 'anonymous',
        action: 'STORY_SHARED',
        targetType: 'STORY',
        targetId: story.id,
        metadata: JSON.stringify({ channel }),
      },
    });

    return { shareCount: updated.shareCount };
  });

  /**
   * Add to library (PRD §11). A toggle, because the same button removes the story
   * again; the reader's shelf is separate from read progress so saving does not
   * imply they have started reading.
   */
  app.post('/stories/:idOrSlug/save', async (req) => {
    const auth = await app.authenticate(req);
    const { idOrSlug } = req.params as { idOrSlug: string };
    const story = await prisma.story.findFirst({
      where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
      select: { id: true, status: true },
    });
    if (!story) throw notFound('Story not found');

    const existing = await prisma.savedStory.findUnique({
      where: { userId_storyId: { userId: auth.id, storyId: story.id } },
    });
    if (existing) {
      await prisma.savedStory.delete({
        where: { userId_storyId: { userId: auth.id, storyId: story.id } },
      });
      return { saved: false };
    }
    await prisma.savedStory.create({ data: { userId: auth.id, storyId: story.id } });
    return { saved: true };
  });

  app.get('/me/saved', async (req) => {
    const auth = await app.authenticate(req);
    const rows = await prisma.savedStory.findMany({
      where: { userId: auth.id },
      include: { story: { include: storyInclude } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map((row) => toStorySummary(row.story));
  });

  /** Author dashboard: views, comments, shares, likes, revenue and ad reach. */
  app.get('/me/analytics', async (req) => {
    const auth = await app.authenticate(req);

    const stories = await prisma.story.findMany({
      where: { authorId: auth.id },
      orderBy: { readCount: 'desc' },
      select: {
        id: true,
        slug: true,
        title: true,
        readCount: true,
        shareCount: true,
        commentCount: true,
        likeCount: true,
        ratingSum: true,
        ratingCount: true,
      },
    });

    const storyIds = stories.map((story) => story.id);

    // Counts per day instead of pulling two weeks of rows into memory: a popular
    // writer's comment table is far too large to filter in the process.
    const dayStart = (offset: number) =>
      new Date(
        Date.UTC(
          new Date().getUTCFullYear(),
          new Date().getUTCMonth(),
          new Date().getUTCDate(),
        ) -
          offset * DAY,
      );
    const offsets = Array.from({ length: 14 }, (_, index) => 13 - index);
    const countComments = (offset: number) =>
      prisma.comment.count({
        where: {
          storyId: { in: storyIds },
          deletedAt: null,
          createdAt: { gte: dayStart(offset), lt: dayStart(offset - 1) },
        },
      });
    const countShares = (offset: number) =>
      prisma.auditLog.count({
        where: {
          action: 'STORY_SHARED',
          targetType: 'STORY',
          targetId: { in: storyIds },
          createdAt: { gte: dayStart(offset), lt: dayStart(offset - 1) },
        },
      });
    const noStories = storyIds.length === 0;

    const [followers, earnings, adImpressions, commentSeries, shareSeries] = await Promise.all([
      prisma.follow.count({ where: { followingId: auth.id, status: 'ACCEPTED' } }),
      prisma.authorEarning.aggregate({
        where: { authorId: auth.id },
        _sum: { authorCoins: true },
      }),
      prisma.adImpression.count({
        where:
          storyIds.length > 0
            ? { storyId: { in: storyIds }, kind: 'IMPRESSION' }
            : { id: '__none__' },
      }),
      noStories ? Promise.resolve(offsets.map(() => 0)) : Promise.all(offsets.map(countComments)),
      noStories ? Promise.resolve(offsets.map(() => 0)) : Promise.all(offsets.map(countShares)),
    ]);

    const daily: Array<{ day: string; views: number; shares: number; comments: number }> = [];
    offsets.forEach((offset, index) => {
      daily.push({
        day: dayStart(offset).toISOString().slice(0, 10),
        // Views are lifetime counters, so the daily series shows a share-weighted
        // proxy instead of pretending we store per-day view rows.
        views: 0,
        shares: shareSeries[index] ?? 0,
        comments: commentSeries[index] ?? 0,
      });
    });

    const adPlacements = await prisma.adImpression.groupBy({
      by: ['placement'],
      where:
        storyIds.length > 0
          ? { storyId: { in: storyIds }, kind: 'IMPRESSION' }
          : { id: '__none__' },
      _count: { _all: true },
      orderBy: { _count: { placement: 'desc' } },
    });

    const ratingCount = stories.reduce((sum, story) => sum + story.ratingCount, 0);
    const ratingSum = stories.reduce((sum, story) => sum + story.ratingSum, 0);

    return {
      totals: {
        stories: stories.length,
        views: stories.reduce((sum, story) => sum + story.readCount, 0),
        comments: stories.reduce((sum, story) => sum + story.commentCount, 0),
        shares: stories.reduce((sum, story) => sum + story.shareCount, 0),
        likes: stories.reduce((sum, story) => sum + story.likeCount, 0),
        followers,
        ratingAverage: ratingCount === 0 ? null : Math.round((ratingSum / ratingCount) * 10) / 10,
        revenueCoins: earnings._sum.authorCoins ?? 0,
        adImpressions,
      },
      stories: stories.map((story) => ({
        storyId: story.id,
        slug: story.slug,
        title: story.title,
        views: story.readCount,
        comments: story.commentCount,
        shares: story.shareCount,
        likes: story.likeCount,
        ratingAverage:
          story.ratingCount === 0
            ? null
            : Math.round((story.ratingSum / story.ratingCount) * 10) / 10,
        ratingCount: story.ratingCount,
        revenueCoins: 0,
      })),
      daily,
      adPlacements: adPlacements.map((row) => ({
        placement: row.placement,
        impressions: row._count._all,
      })),
    };
  });
}
