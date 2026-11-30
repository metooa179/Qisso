import { STORY_READABLE_STATUS, rankForYou, type RankCandidate, type RankViewer } from '@qisso/shared';
import { prisma } from '../../lib/db.js';
import { toStorySummary } from '../../lib/serialize.js';
import { writerBadgesFor } from '../writer-studio/writerBadge.js';
import { storyInclude } from '../stories/service.js';

/** Candidate pool sizes; the light ranker trims this to LIGHT_RANK_KEEP. */
const IN_NETWORK_POOL = 60;
const OUT_OF_NETWORK_POOL = 150;
const HISTORY_WINDOW = 50;

/**
 * Builds the viewer signal bundle the ranker needs: language, follows, reading
 * history and the affinity shares that X would otherwise get from embeddings.
 */
async function loadViewer(
  userId: string | null,
  extraCategories: string[] = [],
): Promise<RankViewer | null> {
  if (!userId) return null;

  const [user, follows, categoryFollows, progress] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { contentLocale: true } }),
    prisma.follow.findMany({
      where: { followerId: userId, status: 'ACCEPTED' },
      select: { followingId: true },
    }),
    prisma.categoryFollow.findMany({ where: { userId }, select: { slug: true } }),
    prisma.readProgress.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
      take: HISTORY_WINDOW,
      select: {
        storyId: true,
        story: {
          select: {
            category: true,
            authorId: true,
            categories: { select: { slug: true } },
          },
        },
      },
    }),
  ]);

  const categoryCounts = new Map<string, number>();
  const authorCounts = new Map<string, number>();
  for (const row of progress) {
    // Reading a story counts towards every shelf it sits on, not just the primary.
    const shelves = row.story.categories.map((link) => link.slug);
    for (const slug of shelves.length > 0 ? shelves : [row.story.category]) {
      categoryCounts.set(slug, (categoryCounts.get(slug) ?? 0) + 1);
    }
    authorCounts.set(row.story.authorId, (authorCounts.get(row.story.authorId) ?? 0) + 1);
  }

  const share = (counts: Map<string, number>) => {
    const total = [...counts.values()].reduce((sum, value) => sum + value, 0);
    const out: Record<string, number> = {};
    for (const [key, value] of counts) out[key] = total > 0 ? value / total : 0;
    return out;
  };

  // The home screen's "your taste" picker feeds the same signal as a follow.
  const followedCategories = [
    ...new Set([...categoryFollows.map((row) => row.slug), ...extraCategories]),
  ];

  return {
    language: user?.contentLocale ?? 'en',
    followedAuthorIds: follows.map((row) => row.followingId),
    followedCategories,
    readStoryIds: progress.map((row) => row.storyId),
    categoryAffinity: share(categoryCounts),
    authorAffinity: share(authorCounts),
  };
}

/**
 * A block hides both sides from each other, and the ranker must obey it too —
 * otherwise a blocked writer comes back through the recommendation door.
 */
async function blockedAuthorIds(userId: string | null): Promise<string[]> {
  if (!userId) return [];
  const rows = await prisma.block.findMany({
    where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
    select: { blockerId: true, blockedId: true },
  });
  return rows.map((row) => (row.blockerId === userId ? row.blockedId : row.blockerId));
}

function toCandidate(story: {
  id: string;
  authorId: string;
  language: string;
  category: string;
  categories: Array<{ slug: string }>;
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
    categories: story.categories.map((link) => link.slug),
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
  /** Set when the feed is empty only because every published story belongs to the viewer. */
  ownStoriesOnly?: boolean;
}

/**
 * X's two candidate sources: everything the people you follow published, plus a
 * popularity pool that supplies out-of-network stories.
 */
async function loadCandidates(
  viewer: RankViewer | null,
  ownAuthorId?: string,
  blockedAuthorIds: string[] = [],
) {
  const followed = (viewer?.followedAuthorIds ?? []).filter((id) => id !== ownAuthorId);
  const hidden = [...blockedAuthorIds, ...(ownAuthorId ? [ownAuthorId] : [])];
  const notOwn = hidden.length > 0 ? { authorId: { notIn: hidden } } : {};

  const [inNetwork, outOfNetwork] = await Promise.all([
    followed.length > 0
      ? prisma.story.findMany({
          where: { status: { in: [...STORY_READABLE_STATUS] }, authorId: { in: followed } },
          include: storyInclude,
          orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
          take: IN_NETWORK_POOL,
        })
      : Promise.resolve([]),
    prisma.story.findMany({
      where: { status: { in: [...STORY_READABLE_STATUS] }, ...notOwn },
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
  /** Shelves the reader picked on the home screen, on top of the ones they follow. */
  extraCategories?: string[];
}): Promise<ForYouResult> {
  const viewer = await loadViewer(params.viewerId, params.extraCategories);
  const blocked = await blockedAuthorIds(params.viewerId);
  const stories = await loadCandidates(viewer, params.viewerId ?? undefined, blocked);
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
  const items = ranked.flatMap((row) => {
    const story = byId.get(row.candidate.id);
    return story ? [summarise(story)] : [];
  });

  if (items.length > 0) return { mode: 'PERSONALISED', items };

  // A thin catalogue can leave nothing once the viewer's own stories are dropped.
  // Falling back to the wider pool keeps the tab from going blank, but the reader's
  // own stories stay out of it — "For you" is what to read next, not what to reread.
  const pool = await loadCandidates(viewer, params.viewerId ?? undefined, blocked);
  const poolBadges = await writerBadgesFor(pool.map((story) => story.authorId));
  const fallback = pool.slice(0, params.limit).map((story) =>
    toStorySummary({ ...story, authorWriterBadge: poolBadges.get(story.authorId) ?? false }),
  );
  if (fallback.length > 0) return { mode: 'POPULAR', items: fallback };

  // Nothing left once the viewer's own work is dropped: say so, instead of
  // claiming the platform has no stories at all.
  const whole = await loadCandidates(viewer, undefined, blocked);
  return { mode: 'POPULAR', items: [], ownStoriesOnly: whole.length > 0 };
}
