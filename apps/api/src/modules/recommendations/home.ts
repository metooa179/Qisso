import type { Prisma } from '@prisma/client';
import { STORY_READABLE_STATUS, HOME_SECTIONS, HOME_SECTIONS_ALWAYS_ON, type HomeFeedView, type HomePreferenceView, type HomeSectionId, type PostView } from '@qisso/shared';
import { prisma } from '../../lib/db.js';
import { toStorySummary } from '../../lib/serialize.js';
import { forYouFeed } from './ranking.js';
import { storyInclude } from '../stories/service.js';
import { writerBadgesFor } from '../writer-studio/writerBadge.js';

const RAIL = 10;
const TRENDING_WINDOW_DAYS = 30;
const POST_INCLUDE = {
  author: {
    select: { id: true, displayName: true, avatarUrl: true, verified: true, verifiedTier: true },
  },
  comments: {
    where: { deletedAt: null },
    orderBy: { createdAt: 'asc' },
    take: 3,
    include: {
      user: { select: { id: true, displayName: true, avatarUrl: true, verifiedTier: true } },
    },
  },
} satisfies Prisma.PostInclude;

type Viewer = { id: string; role: string } | null;

function csv(value: string): string[] {
  return value
    .split(',')
    .map((row) => row.trim())
    .filter(Boolean);
}

/** Only ids the client knows about survive; a stale row must not hide a new rail. */
function cleanSections(ids: string[]): HomeSectionId[] {
  const known = new Set<string>(HOME_SECTIONS);
  const always = new Set<string>(HOME_SECTIONS_ALWAYS_ON);
  return ids.filter((id): id is HomeSectionId => known.has(id) && !always.has(id));
}

export async function loadHomePreferences(userId: string): Promise<HomePreferenceView> {
  const row = await prisma.homePreference.findUnique({ where: { userId } });
  return {
    hiddenSections: cleanSections(csv(row?.hiddenSections ?? '')),
    interests: csv(row?.interests ?? ''),
    languages: csv(row?.languages ?? ''),
  };
}

export async function saveHomePreferences(
  userId: string,
  input: { hiddenSections?: HomeSectionId[]; interests?: string[]; languages?: string[] },
): Promise<HomePreferenceView> {
  const current = await loadHomePreferences(userId);
  const next = {
    hiddenSections: input.hiddenSections ? cleanSections(input.hiddenSections) : current.hiddenSections,
    interests: input.interests ? [...new Set(input.interests)] : current.interests,
    languages: input.languages ? [...new Set(input.languages)] : current.languages,
  };
  await prisma.homePreference.upsert({
    where: { userId },
    create: {
      userId,
      hiddenSections: next.hiddenSections.join(','),
      interests: next.interests.join(','),
      languages: next.languages.join(','),
    },
    update: {
      hiddenSections: next.hiddenSections.join(','),
      interests: next.interests.join(','),
      languages: next.languages.join(','),
    },
  });
  return next;
}

/**
 * Which authors the viewer may see in a rail: everyone public, plus the private
 * accounts they already follow, minus either side of a block.
 */
async function authorFilter(viewer: Viewer): Promise<Prisma.UserWhereInput> {
  const [accepted, blocks] = await Promise.all([
    viewer
      ? prisma.follow.findMany({
          where: { followerId: viewer.id, status: 'ACCEPTED' },
          select: { followingId: true },
        })
      : Promise.resolve([]),
    viewer
      ? prisma.block.findMany({
          where: { OR: [{ blockerId: viewer.id }, { blockedId: viewer.id }] },
          select: { blockerId: true, blockedId: true },
        })
      : Promise.resolve([]),
  ]);
  const allowed = accepted.map((row) => row.followingId);
  const blocked = blocks.map((row) => (row.blockerId === viewer?.id ? row.blockedId : row.blockerId));
  return {
    AND: [
      { OR: [{ profileVisibility: 'PUBLIC' }, { id: { in: allowed } }] },
      ...(blocked.length > 0 ? [{ id: { notIn: blocked } }] : []),
    ],
  };
}

interface StoryQueryContext {
  author: Prisma.UserWhereInput;
  languages: string[];
  /** The viewer's own work stays out of every rail; the shelf is what to read next. */
  viewerId: string | null;
}

function storyWhere(ctx: StoryQueryContext, extra: Prisma.StoryWhereInput = {}): Prisma.StoryWhereInput {
  return {
    status: { in: [...STORY_READABLE_STATUS] },
    author: ctx.author,
    ...(ctx.languages.length > 0 ? { language: { in: ctx.languages } } : {}),
    ...(ctx.viewerId ? { authorId: { not: ctx.viewerId } } : {}),
    ...extra,
  };
}

async function storiesToViews(
  rows: Array<Parameters<typeof toStorySummary>[0]>,
): Promise<HomeFeedView['featured']> {
  const badges = await writerBadgesFor(rows.map((row) => row.authorId));
  // Prisma hands back plain strings where the shared types want the catalogues.
  return rows.map(
    (row) => toStorySummary({ ...row, authorWriterBadge: badges.get(row.authorId) ?? false }),
  ) as unknown as HomeFeedView['featured'];
}

function postToView(
  post: Prisma.PostGetPayload<{ include: typeof POST_INCLUDE }>,
  liked: Set<string>,
): PostView {
  return {
    id: post.id,
    body: post.body,
    imageUrl: post.imageUrl,
    videoUrl: post.videoUrl,
    likeCount: post.likeCount,
    commentCount: post.commentCount,
    likedByMe: liked.has(post.id),
    createdAt: post.createdAt.toISOString(),
    author: {
      id: post.author.id,
      displayName: post.author.displayName,
      avatarUrl: post.author.avatarUrl,
      verified: post.author.verified,
      verifiedTier: (post.author.verifiedTier ?? null) as PostView['author']['verifiedTier'],
    },
    comments: post.comments.map((comment) => ({
      id: comment.id,
      body: comment.body,
      createdAt: comment.createdAt.toISOString(),
      parentId: comment.parentId ?? null,
      replyTo: null,
      author: {
        id: comment.user.id,
        displayName: comment.user.displayName,
        avatarUrl: comment.user.avatarUrl,
        verifiedTier: (comment.user.verifiedTier ?? null) as PostView['comments'][number]['author']['verifiedTier'],
      },
    })),
  };
}

/** One shape for both writer rails: the numbers a reader uses to decide. */
async function authorCards(
  userIds: string[],
  viewer: Viewer,
): Promise<HomeFeedView['popularWriters']> {
  if (userIds.length === 0) return [];
  const [users, follows, stories, badges, myFollows] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: userIds } },
      select: {
        id: true,
        displayName: true,
        username: true,
        avatarUrl: true,
        bio: true,
        verified: true,
        verifiedTier: true,
      },
    }),
    prisma.follow.groupBy({
      by: ['followingId'],
      where: { followingId: { in: userIds }, status: 'ACCEPTED' },
      _count: { _all: true },
    }),
    prisma.story.groupBy({
      by: ['authorId'],
      where: { authorId: { in: userIds }, status: { in: [...STORY_READABLE_STATUS] } },
      _count: { _all: true },
      _sum: { readCount: true },
    }),
    writerBadgesFor(userIds),
    viewer
      ? prisma.follow.findMany({
          where: { followerId: viewer.id, followingId: { in: userIds } },
          select: { followingId: true, status: true },
        })
      : Promise.resolve([]),
  ]);

  const followerCount = new Map(follows.map((row) => [row.followingId, row._count._all]));
  const storyStats = new Map(stories.map((row) => [row.authorId, row]));
  const following = new Set(
    myFollows.filter((row) => row.status === 'ACCEPTED').map((row) => row.followingId),
  );

  return users.map((user) => ({
    id: user.id,
    displayName: user.displayName,
    username: user.username,
    avatarUrl: user.avatarUrl,
    bio: user.bio,
    verified: user.verified,
    verifiedTier: (user.verifiedTier ?? null) as HomeFeedView['popularWriters'][number]['verifiedTier'],
    writerBadge: badges.get(user.id) ?? false,
    followerCount: followerCount.get(user.id) ?? 0,
    storyCount: storyStats.get(user.id)?._count._all ?? 0,
    totalReads: storyStats.get(user.id)?._sum.readCount ?? 0,
    isFollowing: following.has(user.id),
  }));
}

/**
 * The home dashboard. Every rail is built here so a client makes one call, and
 * a section the reader switched off is not queried at all.
 */
export async function buildHomeFeed(viewer: Viewer): Promise<HomeFeedView> {
  const [prefs, account] = await Promise.all([
    viewer
      ? loadHomePreferences(viewer.id)
      : Promise.resolve({
          hiddenSections: [] as HomeSectionId[],
          interests: [] as string[],
          languages: [] as string[],
        }),
    viewer
      ? prisma.user.findUnique({ where: { id: viewer.id }, select: { contentLocale: true } })
      : Promise.resolve(null),
  ]);
  const hidden = new Set<HomeSectionId>(prefs.hiddenSections);
  const on = (id: HomeSectionId) => !hidden.has(id);

  const [author, categoryFollows] = await Promise.all([
    authorFilter(viewer),
    viewer
      ? prisma.categoryFollow.findMany({ where: { userId: viewer.id }, select: { slug: true } })
      : Promise.resolve([]),
  ]);

  // Taste: what the reader picked, else the shelves they follow.
  const interests =
    prefs.interests.length > 0 ? prefs.interests : categoryFollows.map((row) => row.slug);
  // Only an explicit picker narrows the rails. The account's own language is a
  // ranking signal, not a filter — filtering on it empties the dashboard for a
  // reader whose language has few stories yet.
  const languages = prefs.languages;
  const ctx: StoryQueryContext = { author, languages, viewerId: viewer?.id ?? null };
  const trendingSince = new Date(Date.now() - TRENDING_WINDOW_DAYS * 24 * 60 * 60 * 1000);

  const [
    featured,
    continueReading,
    recommended,
    trending,
    newChapters,
    recentlyPublished,
    premium,
    popularWriterIds,
    recommendedAuthorIds,
    communityPosts,
    categoryCounts,
    sponsored,
  ] = await Promise.all([
    on('featured')
      ? prisma.story
          .findMany({
            where: storyWhere(ctx, { featuredRank: { not: null } }),
            include: storyInclude,
            orderBy: [{ featuredRank: 'asc' }, { id: 'asc' }],
            take: RAIL,
          })
          .then(storiesToViews)
      : Promise.resolve([]),

    on('continueReading') && viewer
      ? prisma.readProgress
          .findMany({
            where: {
              userId: viewer.id,
              story: { status: { in: [...STORY_READABLE_STATUS] }, author },
            },
            orderBy: { updatedAt: 'desc' },
            take: RAIL,
            include: {
              story: { include: storyInclude },
              chapter: { select: { id: true, index: true, title: true } },
            },
          })
          .then(async (rows) => {
            // Chapters are numbered from 1: the last one is finished only at 100%.
            const open = rows.filter(
              (row) => row.chapter.index < row.story.chapterCount || row.percent < 100,
            );
            const views = await storiesToViews(open.map((row) => row.story));
            return open.flatMap((row, index) =>
              views[index]
                ? [
                    {
                      story: views[index],
                      chapterId: row.chapter.id,
                      chapterIndex: row.chapter.index,
                      chapterTitle: row.chapter.title,
                      percent: row.percent,
                      updatedAt: row.updatedAt.toISOString(),
                    },
                  ]
                : [],
            );
          })
      : Promise.resolve([]),

    on('recommended')
      ? forYouFeed({
          viewerId: viewer?.id ?? null,
          limit: RAIL,
          extraCategories: interests,
        }).then((result) => ({ mode: result.mode, items: result.items }))
      : Promise.resolve({ mode: 'POPULAR' as const, items: [] }),

    on('trending')
      ? prisma.story
          .findMany({
            where: storyWhere(ctx, { publishedAt: { gte: trendingSince } }),
            include: storyInclude,
            orderBy: [{ readCount: 'desc' }, { likeCount: 'desc' }, { id: 'desc' }],
            take: RAIL,
          })
          .then(storiesToViews)
      : Promise.resolve([]),

    on('newChapters')
      ? prisma.chapter
          .findMany({
            where: {
              status: 'PUBLISHED',
              publishedAt: { not: null },
              story: storyWhere(ctx),
            },
            orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
            take: RAIL,
            include: { story: { include: storyInclude } },
          })
          .then(async (rows) => {
            const views = await storiesToViews(rows.map((row) => row.story));
            return rows.flatMap((row, index) =>
              views[index] && row.publishedAt
                ? [
                    {
                      story: views[index],
                      chapterId: row.id,
                      chapterIndex: row.index,
                      chapterTitle: row.title,
                      publishedAt: row.publishedAt.toISOString(),
                    },
                  ]
                : [],
            );
          })
      : Promise.resolve([]),

    on('recentlyPublished')
      ? prisma.story
          .findMany({
            where: storyWhere(ctx),
            include: storyInclude,
            orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
            take: RAIL,
          })
          .then(storiesToViews)
      : Promise.resolve([]),

    on('premium')
      ? prisma.story
          .findMany({
            where: storyWhere(ctx),
            include: storyInclude,
            orderBy: [{ readCount: 'desc' }, { id: 'desc' }],
            take: RAIL * 4,
          })
          .then((rows) => rows.filter((row) => row.chapterCount > row.freeChapterCount))
          .then((rows) => rows.slice(0, RAIL))
          .then(storiesToViews)
      : Promise.resolve([]),

    on('popularWriters')
      ? prisma.follow
          .groupBy({
            by: ['followingId'],
            where: { status: 'ACCEPTED', following: author },
            _count: { _all: true },
            orderBy: { _count: { followingId: 'desc' } },
            take: RAIL,
          })
          .then((rows) => rows.map((row) => row.followingId))
      : Promise.resolve([]),

    on('recommendedAuthors')
      ? recommendedAuthorIdsFor(ctx, interests, viewer)
      : Promise.resolve([]),

    on('communityPosts')
      ? prisma.post
          .findMany({
            where: { deletedAt: null, author },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: 6,
            include: POST_INCLUDE,
          })
          .then(async (posts) => {
            const liked = viewer
              ? await prisma.postLike.findMany({
                  where: { userId: viewer.id, postId: { in: posts.map((post) => post.id) } },
                  select: { postId: true },
                })
              : [];
            const likedIds = new Set(liked.map((row) => row.postId));
            return posts.map((post) => postToView(post, likedIds));
          })
      : Promise.resolve([]),

    on('popularCategories')
      ? prisma.story
          .findMany({
            where: storyWhere(ctx),
            select: { category: true, categories: { select: { slug: true } } },
          })
          .then((rows) => {
            const counts = new Map<string, number>();
            for (const row of rows) {
              const shelves = row.categories.length > 0 ? row.categories : [{ slug: row.category }];
              for (const shelf of shelves) counts.set(shelf.slug, (counts.get(shelf.slug) ?? 0) + 1);
            }
            const followed = new Set(categoryFollows.map((row) => row.slug));
            return [...counts.entries()]
              .sort((a, b) => b[1] - a[1])
              .slice(0, 8)
              .map(([slug, storyCount]) => ({
                slug: slug as HomeFeedView['popularCategories'][number]['slug'],
                storyCount,
                isFollowing: followed.has(slug),
              }));
          })
      : Promise.resolve([]),

    on('featured') || on('trending')
      ? prisma.story
          .findMany({
            where: storyWhere(ctx, { sponsored: true }),
            include: storyInclude,
            orderBy: [{ readCount: 'desc' }, { id: 'desc' }],
            take: 4,
          })
          .then(storiesToViews)
      : Promise.resolve([]),
  ]);

  // A hidden rail must stay hidden: filling it would quietly bring it back.
  const popularWriterIdsFilled = on('popularWriters')
    ? await fillWriters(popularWriterIds, ctx)
    : [];
  const [popularWriters, recommendedAuthors] = await Promise.all([
    authorCards(popularWriterIdsFilled, viewer),
    authorCards(recommendedAuthorIds, viewer),
  ]);

  return {
    mode: viewer && recommended.mode === 'PERSONALISED' ? 'PERSONALISED' : 'POPULAR',
    language: languages[0] ?? account?.contentLocale ?? 'en',
    hiddenSections: prefs.hiddenSections,
    interests,
    featured,
    continueReading,
    recommended: recommended.items as unknown as HomeFeedView['recommended'],
    trending,
    newChapters,
    recentlyPublished,
    premium,
    popularWriters,
    recommendedAuthors,
    communityPosts,
    popularCategories: categoryCounts,
    sponsored,
  };
}

/**
 * The popular rail should not be empty on a young platform, where almost nobody
 * has followers yet. Followed writers come first, then the most-read ones.
 */
async function fillWriters(ids: string[], ctx: StoryQueryContext): Promise<string[]> {
  if (ids.length >= RAIL) return ids;
  const rows = await prisma.story.findMany({
    where: storyWhere(ctx),
    select: { authorId: true },
    orderBy: [{ readCount: 'desc' }, { id: 'desc' }],
    take: RAIL * 6,
  });
  const seen = new Set(ids);
  const filled = [...ids];
  for (const row of rows) {
    if (filled.length >= RAIL) break;
    if (seen.has(row.authorId)) continue;
    seen.add(row.authorId);
    filled.push(row.authorId);
  }
  return filled;
}

/**
 * Writers the reader does not follow yet, drawn from the shelves and language
 * they read, then ordered by how many readers already trust them.
 */
async function recommendedAuthorIdsFor(
  ctx: StoryQueryContext,
  interests: string[],
  viewer: Viewer,
): Promise<string[]> {
  const stories = await prisma.story.findMany({
    where: storyWhere(
      ctx,
      interests.length > 0
        ? { OR: [{ category: { in: interests } }, { categories: { some: { slug: { in: interests } } } }] }
        : {},
    ),
    select: { authorId: true },
    orderBy: [{ readCount: 'desc' }, { id: 'desc' }],
    take: 120,
  });
  const counts = new Map<string, number>();
  for (const row of stories) counts.set(row.authorId, (counts.get(row.authorId) ?? 0) + 1);
  const candidates = [...counts.keys()].filter((id) => id !== viewer?.id);
  if (candidates.length === 0) return [];

  const follows = await prisma.follow.groupBy({
    by: ['followingId'],
    where: { followingId: { in: candidates }, status: 'ACCEPTED' },
    _count: { _all: true },
  });
  const trusted = new Map(follows.map((row) => [row.followingId, row._count._all]));
  return candidates
    .sort((a, b) => (trusted.get(b) ?? 0) - (trusted.get(a) ?? 0) || (counts.get(b) ?? 0) - (counts.get(a) ?? 0))
    .slice(0, RAIL);
}
