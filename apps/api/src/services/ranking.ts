import { rankForYou, type RankCandidate, type RankViewer } from '@qisso/shared';
import { prisma } from '../lib/db.js';
import { toStorySummary } from '../lib/serialize.js';
import { writerBadgesFor } from './writerBadge.js';
import { storyInclude } from './stories.js';

/** Candidate pool sizes; the light ranker trims this to LIGHT_RANK_KEEP. */
const IN_NETWORK_POOL = 60;
const OUT_OF_NETWORK_POOL = 150;
const HISTORY_WINDOW = 50;

/**
 * Builds the viewer signal bundle the ranker needs: language, follows, reading
 * history and the affinity shares that X would otherwise get from embeddings.
 */
async function loadViewer(userId: string | null): Promise<RankViewer | null> {
  if (!userId) return null;

  const [user, follows, progress] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { contentLocale: true } }),
    prisma.follow.findMany({ where: { followerId: userId }, select: { followingId: true } }),
    prisma.readProgress.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
      take: HISTORY_WINDOW,
      select: {
        storyId: true,
        story: { select: { category: true, authorId: true } },
      },
    }),
  ]);

  const categoryCounts = new Map<string, number>();
  const authorCounts = new Map<string, number>();
  for (const row of progress) {
    categoryCounts.set(row.story.category, (categoryCounts.get(row.story.category) ?? 0) + 1);
    authorCounts.set(row.story.authorId, (authorCounts.get(row.story.authorId) ?? 0) + 1);
  }

  const share = (counts: Map<string, number>) => {
    const total = [...counts.values()].reduce((sum, value) => sum + value, 0);
    const out: Record<string, number> = {};
    for (const [key, value] of counts) out[key] = total > 0 ? value / total : 0;
    return out;
  };

  return {
    language: user?.contentLocale ?? 'en',
    followedAuthorIds: follows.map((row) => row.followingId),
    readStoryIds: progress.map((row) => row.storyId),
    categoryAffinity: share(categoryCounts),
    authorAffinity: share(authorCounts),
  };
}

function toCandidate(story: {
  id: string;
  authorId: string;
  language: string;
  category: string;
  readCount: number;
  likeCount: number;
  commentCount: number;
  shareCount: number;
  ratingSum: number;
  ratingCount: number;
  chapterCount: number;
  publishedAt: Date | null;
  createdAt: Date;
}): RankCandidate {
  return {
    id: story.id,
    authorId: story.authorId,
    language: story.language,
    category: story.category,
    readCount: story.readCount,
    likeCount: story.likeCount,
    commentCount: story.commentCount,
    shareCount: story.shareCount,
    ratingSum: story.ratingSum,
    ratingCount: story.ratingCount,
    chapterCount: story.chapterCount,
    publishedAtMs: (story.publishedAt ?? story.createdAt).getTime(),
  };
}

export interface ForYouResult {
  items: Array<ReturnType<typeof toStorySummary>>;
  /** PERSONALISED when a viewer was ranked, POPULAR for the anonymous fallback. */
  mode: 'PERSONALISED' | 'POPULAR';
}

/**
 * X's two candidate sources: everything the people you follow published, plus a
 * popularity pool that supplies out-of-network stories.
 */
async function loadCandidates(viewer: RankViewer | null, ownAuthorId?: string) {
  const followed = (viewer?.followedAuthorIds ?? []).filter((id) => id !== ownAuthorId);
  const notOwn = ownAuthorId ? { authorId: { not: ownAuthorId } } : {};

  const [inNetwork, outOfNetwork] = await Promise.all([
    followed.length > 0
      ? prisma.story.findMany({
          where: { status: 'PUBLISHED', authorId: { in: followed } },
          include: storyInclude,
          orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
          take: IN_NETWORK_POOL,
        })
      : Promise.resolve([]),
    prisma.story.findMany({
      where: { status: 'PUBLISHED', ...notOwn },
      include: storyInclude,
      orderBy: [{ readCount: 'desc' }, { likeCount: 'desc' }, { id: 'desc' }],
      take: OUT_OF_NETWORK_POOL,
    }),
  ]);

  const byId = new Map(inNetwork.map((story) => [story.id, story]));
  for (const story of outOfNetwork) if (!byId.has(story.id)) byId.set(story.id, story);
  return [...byId.values()];
}

/**
 * Ranked "For you" page. Signed-out readers get the popularity pool in the same
 * order the discover feed uses, so the tab never looks empty.
 */
export async function forYouFeed(params: {
  viewerId: string | null;
  limit: number;
}): Promise<ForYouResult> {
  const viewer = await loadViewer(params.viewerId);
  const stories = await loadCandidates(viewer, params.viewerId ?? undefined);
  const badges = await writerBadgesFor(stories.map((story) => story.authorId));
  const summarise = (story: (typeof stories)[number]) =>
    toStorySummary({ ...story, authorWriterBadge: badges.get(story.authorId) ?? false });

  if (!viewer) {
    return {
      mode: 'POPULAR',
      items: stories.slice(0, params.limit).map(summarise),
    };
  }

  const ranked = rankForYou(stories.map(toCandidate), viewer, { limit: params.limit });
  const byId = new Map(stories.map((story) => [story.id, story]));

  return {
    mode: 'PERSONALISED',
    items: ranked.flatMap((row) => {
      const story = byId.get(row.candidate.id);
      return story ? [summarise(story)] : [];
    }),
  };
}
