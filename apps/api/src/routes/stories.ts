import type { FastifyInstance } from 'fastify';
import {
  createStorySchema,
  discoverQuerySchema,
  updateStorySchema,
} from '@qisso/shared';
import { loadUserFromRequest } from '../lib/auth.js';
import { prisma } from '../lib/db.js';
import { conflict, forbidden, notFound } from '../lib/errors.js';
import { decodeCursor, encodeCursor, parse } from '../lib/http.js';
import { toChapterSummary, toStorySummary } from '../lib/serialize.js';
import { forYouFeed } from '../services/ranking.js';
import {
  discoverStories,
  findStoryBySlugForViewer,
  findStoryOrThrow,
  storyInclude,
  uniqueSlug,
} from '../services/stories.js';

export async function storyRoutes(app: FastifyInstance): Promise<void> {
  /**
   * Ranked "For you" page (X's home-mixer pipeline, see services/ranking.ts).
   * Works signed out too: the viewer is null and the popularity pool is returned.
   */
  app.get('/feed/for-you', async (req) => {
    const query = req.query as { limit?: string };
    const requested = Number.parseInt(query.limit ?? '', 10);
    const limit = Number.isFinite(requested) ? Math.min(Math.max(requested, 1), 50) : 24;
    const viewer = await loadUserFromRequest(req);
    return forYouFeed({ viewerId: viewer?.id ?? null, limit });
  });

  app.get('/stories', async (req) => {
    const query = parse(discoverQuerySchema, req.query);
    const { rows, hasMore } = await discoverStories({
      q: query.q,
      language: query.language,
      category: query.category,
      sort: query.sort,
      offset: decodeCursor(query.cursor),
      limit: query.limit,
    });
    return {
      items: rows.map(toStorySummary),
      nextCursor: hasMore ? encodeCursor(decodeCursor(query.cursor) + query.limit) : null,
    };
  });

  app.get('/stories/:slug', async (req) => {
    const { slug } = req.params as { slug: string };
    const viewer = await loadUserFromRequest(req);
    const story = await findStoryBySlugForViewer(slug, viewer?.id ?? null, viewer?.role);
    const isOwnerView = Boolean(viewer && (viewer.id === story.authorId || viewer.role === 'ADMIN'));

    const [chapters, unlocks, follow, rating, like, review] = await Promise.all([
      prisma.chapter.findMany({
        where: { storyId: story.id, ...(isOwnerView ? {} : { status: 'PUBLISHED' }) },
        orderBy: { index: 'asc' },
      }),
      viewer
        ? prisma.unlock.findMany({ where: { userId: viewer.id, chapter: { storyId: story.id } } })
        : Promise.resolve([]),
      viewer
        ? prisma.follow.findUnique({
            where: { followerId_followingId: { followerId: viewer.id, followingId: story.authorId } },
          })
        : Promise.resolve(null),
      viewer
        ? prisma.rating.findUnique({
            where: { userId_storyId: { userId: viewer.id, storyId: story.id } },
          })
        : Promise.resolve(null),
      viewer
        ? prisma.like.findUnique({
            where: { userId_storyId: { userId: viewer.id, storyId: story.id } },
          })
        : Promise.resolve(null),
      viewer
        ? prisma.comment.count({
            where: { userId: viewer.id, storyId: story.id, deletedAt: null },
          })
        : Promise.resolve(0),
    ]);

    const unlockedIds = new Set(unlocks.map((u) => u.chapterId));
    return {
      ...toStorySummary(story),
      chapters: chapters.map((c) => toChapterSummary(c, unlockedIds.has(c.id))),
      isFollowingAuthor: Boolean(follow),
      myRating: rating?.stars ?? null,
      myReviewed: Boolean(rating) || review > 0,
      myReaction: like ? ('LIKE' as const) : null,
    };
  });

  /**
   * "Read next" shelf: same category outranks same language, which outranks plain
   * popularity. The story being viewed is always excluded.
   */
  app.get('/stories/:slug/similar', async (req) => {
    const { slug } = req.params as { slug: string };
    const story = await prisma.story.findFirst({ where: { slug } });
    if (!story) throw notFound('यह कहानी नहीं मिली');

    const candidates = await prisma.story.findMany({
      where: { status: 'PUBLISHED', id: { not: story.id } },
      include: storyInclude,
      orderBy: [{ readCount: 'desc' }, { likeCount: 'desc' }],
      take: 60,
    });

    const score = (row: (typeof candidates)[number]) =>
      (row.category === story.category ? 2 : 0) + (row.language === story.language ? 1 : 0);

    return candidates
      .sort((a, b) => score(b) - score(a))
      .slice(0, 6)
      .map((row) => toStorySummary(row));
  });

  app.post('/stories', async (req, reply) => {
    const auth = await app.authenticate(req);
    const input = parse(createStorySchema, req.body);
    const story = await prisma.story.create({
      data: {
        authorId: auth.id,
        slug: await uniqueSlug(input.title),
        title: input.title,
        description: input.description,
        language: input.language,
        category: input.category,
        coverUrl: input.coverUrl ?? null,
      },
      include: storyInclude,
    });
    if (auth.role === 'READER') {
      await prisma.user.update({ where: { id: auth.id }, data: { role: 'WRITER' } });
    }
    reply.code(201);
    return toStorySummary(story);
  });

  app.patch('/stories/:id', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const input = parse(updateStorySchema, req.body);
    const story = await findStoryOrThrow(id);
    if (story.authorId !== auth.id && auth.role !== 'ADMIN') throw forbidden();

    const updated = await prisma.story.update({
      where: { id },
      data: {
        ...(input.title ? { title: input.title } : {}),
        ...(input.description ? { description: input.description } : {}),
        ...(input.language ? { language: input.language } : {}),
        ...(input.category ? { category: input.category } : {}),
        ...(input.coverUrl !== undefined ? { coverUrl: input.coverUrl } : {}),
      },
      include: storyInclude,
    });
    return toStorySummary(updated);
  });

  app.post('/stories/:id/publish', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const story = await findStoryOrThrow(id);
    if (story.authorId !== auth.id && auth.role !== 'ADMIN') throw forbidden();

    const publishedChapters = await prisma.chapter.count({
      where: { storyId: id, status: 'PUBLISHED' },
    });
    if (publishedChapters === 0) {
      throw conflict('no_chapters', 'Publish at least one chapter before publishing the story');
    }

    const updated = await prisma.story.update({
      where: { id },
      data: { status: 'PUBLISHED', publishedAt: story.publishedAt ?? new Date() },
      include: storyInclude,
    });
    return toStorySummary(updated);
  });

  app.get('/me/stories', async (req) => {
    const auth = await app.authenticate(req);
    const stories = await prisma.story.findMany({
      where: { authorId: auth.id },
      include: storyInclude,
      orderBy: { updatedAt: 'desc' },
    });
    return stories.map(toStorySummary);
  });

  app.get('/writers/:id', async (req) => {
    const { id } = req.params as { id: string };
    const viewer = await loadUserFromRequest(req);
    const author = await prisma.user.findUnique({ where: { id } });
    if (!author || author.role === 'READER') throw notFound('Writer not found');

    const [storyCount, followerCount, following] = await Promise.all([
      prisma.story.count({ where: { authorId: id, status: 'PUBLISHED' } }),
      prisma.follow.count({ where: { followingId: id } }),
      viewer
        ? prisma.follow.findUnique({
            where: { followerId_followingId: { followerId: viewer.id, followingId: id } },
          })
        : Promise.resolve(null),
    ]);

    return {
      id: author.id,
      displayName: author.displayName,
      role: author.role,
      locale: author.locale,
      avatarUrl: author.avatarUrl,
      verified: author.verified,
      createdAt: author.createdAt.toISOString(),
      storyCount,
      followerCount,
      isFollowing: Boolean(following),
    };
  });

  app.post('/writers/:id/follow', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    if (id === auth.id) throw conflict('self_follow', 'You cannot follow yourself');

    const author = await prisma.user.findUnique({ where: { id } });
    if (!author) throw notFound('Writer not found');

    const existing = await prisma.follow.findUnique({
      where: { followerId_followingId: { followerId: auth.id, followingId: id } },
    });

    if (existing) {
      await prisma.follow.delete({ where: { id: existing.id } });
    } else {
      await prisma.follow.create({ data: { followerId: auth.id, followingId: id } });
    }

    const followerCount = await prisma.follow.count({ where: { followingId: id } });
    return { following: !existing, followerCount };
  });
}
