import type { FastifyInstance } from 'fastify';
import {
  STORY_READABLE_STATUS,
  hasRole,
  isStoryReadable,
  createStorySchema,
  discoverQuerySchema,
  translateStorySchema,
  updateStorySchema,
} from '@qisso/shared';
import { config } from '../config.js';
import { loadUserFromRequest } from '../lib/auth.js';
import { prisma } from '../lib/db.js';
import { AppError, conflict, forbidden, notFound } from '../lib/errors.js';
import { decodeCursor, encodeCursor, parse } from '../lib/http.js';
import { toChapterSummary, toStorySummary } from '../lib/serialize.js';
import { toggleFollow } from '../services/follows.js';
import { assertCategories } from '../services/categories.js';
import { assertContentLanguage } from '../services/languages.js';
import { notify } from '../services/notify.js';
import { announceStoryUpdate } from '../services/storyFanout.js';
import { forYouFeed } from '../services/ranking.js';
import { translateConfigured, translateText } from '../services/translate.js';
import { writerBadgesFor, writerStanding } from '../services/writerBadge.js';
import {
  discoverStories,
  findStoryBySlugForViewer,
  findStoryOrThrow,
  storyInclude,
  tagRows,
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
    const badges = await writerBadgesFor(rows.map((row) => row.authorId));
    return {
      items: rows.map((row) =>
        toStorySummary({ ...row, authorWriterBadge: badges.get(row.authorId) ?? false }),
      ),
      nextCursor: hasMore ? encodeCursor(decodeCursor(query.cursor) + query.limit) : null,
    };
  });

  /** The curated shelf: admins pin stories by rank, readers see them in that order. */
  app.get('/stories/featured', async (req) => {
    const query = req.query as { language?: string };
    const rows = await prisma.story.findMany({
      where: {
        status: { in: [...STORY_READABLE_STATUS] },
        featuredRank: { not: null },
        ...(query.language ? { language: query.language } : {}),
      },
      orderBy: { featuredRank: 'asc' },
      take: 10,
      include: { author: { select: { id: true, displayName: true, avatarUrl: true, verified: true } } },
    });
    const badges = await writerBadgesFor(rows.map((row) => row.authorId));
    return rows.map((row) =>
      toStorySummary({ ...row, authorWriterBadge: badges.get(row.authorId) ?? false }),
    );
  });

  app.get('/stories/:slug', async (req) => {
    const { slug } = req.params as { slug: string };
    const viewer = await loadUserFromRequest(req);
    const story = await findStoryBySlugForViewer(slug, viewer?.id ?? null, viewer?.role);
    const isOwnerView = Boolean(viewer && (viewer.id === story.authorId || hasRole(viewer.role, ['ADMIN'])));

    const [chapters, unlocks, follow, rating, like, review, saved, progress] = await Promise.all([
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
      viewer
        ? prisma.savedStory.count({ where: { userId: viewer.id, storyId: story.id } })
        : Promise.resolve(0),
      viewer
        ? prisma.readProgress.findUnique({
            where: { userId_storyId: { userId: viewer.id, storyId: story.id } },
            include: { chapter: { select: { index: true, title: true } } },
          })
        : Promise.resolve(null),
    ]);

    const unlockedIds = new Set(unlocks.map((u) => u.chapterId));
    const writerBadge = (await writerBadgesFor([story.authorId])).get(story.authorId) ?? false;
    return {
      ...toStorySummary({ ...story, authorWriterBadge: writerBadge }),
      chapters: chapters.map((c) => toChapterSummary(c, unlockedIds.has(c.id))),
      adsEnabled: story.adsEnabled,
      rewardedAdsEnabled: story.rewardedAdsEnabled,
      isFollowingAuthor: follow?.status === 'ACCEPTED',
      myRating: rating?.stars ?? null,
      myReviewed: Boolean(rating) || review > 0,
      myReaction: like ? ('LIKE' as const) : null,
      isSaved: saved > 0,
      progress: progress
        ? {
            chapterId: progress.chapterId,
            chapterIndex: progress.chapter.index,
            chapterTitle: progress.chapter.title,
            percent: progress.percent,
            updatedAt: progress.updatedAt.toISOString(),
          }
        : null,
    };
  });

  /**
   * "Read next" shelf: a shared shelf outranks the same language, which outranks
   * plain popularity. The story being viewed is always excluded.
   */
  app.get('/stories/:slug/similar', async (req) => {
    const { slug } = req.params as { slug: string };
    const story = await prisma.story.findFirst({
      where: { slug },
      include: { categories: { orderBy: { rank: 'asc' } } },
    });
    if (!story) throw new AppError(404, 'story_not_found', 'Story not found');

    const candidates = await prisma.story.findMany({
      where: { status: { in: [...STORY_READABLE_STATUS] }, id: { not: story.id } },
      include: storyInclude,
      orderBy: [{ readCount: 'desc' }, { likeCount: 'desc' }],
      take: 60,
    });

    const myShelves = new Set<string>(
      story.categories.length ? story.categories.map((row) => row.slug) : [story.category],
    );
    const score = (row: (typeof candidates)[number]) =>
      (row.categories.some((row2) => myShelves.has(row2.slug)) ? 2 : 0) +
      (row.language === story.language ? 1 : 0);

    const badges = await writerBadgesFor(candidates.map((row) => row.authorId));
    return candidates
      .sort((a, b) => score(b) - score(a))
      .slice(0, 6)
      .map((row) => toStorySummary({ ...row, authorWriterBadge: badges.get(row.authorId) ?? false }));
  });

  app.post('/stories', async (req, reply) => {
    const auth = await app.authenticate(req);
    const input = parse(createStorySchema, req.body);
    await assertContentLanguage(input.language);
    await assertCategories(input.categories);
    const story = await prisma.story.create({
      data: {
        authorId: auth.id,
        slug: await uniqueSlug(input.title),
        title: input.title,
        description: input.description,
        language: input.language,
        // The schema requires at least one category, so the shelf always exists.
        category: input.categories[0]!,
        coverUrl: input.coverUrl ?? null,
        categories: {
          create: input.categories.map((slug, rank) => ({ slug, rank })),
        },
        tags: { create: tagRows(input.tags) },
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
    if (story.authorId !== auth.id && !hasRole(auth.role, ['ADMIN'])) throw forbidden();
    // Only a *change* is checked: a legacy story may keep a language the picker no longer offers.
    if (input.language && input.language !== story.language) {
      await assertContentLanguage(input.language);
    }
    // Only a *change* is checked: a story filed under a shelf the admin has since
    // switched off keeps its tag when the writer edits something else.
    if (input.categories) {
      const current = await prisma.storyCategory.findMany({
        where: { storyId: id },
        select: { slug: true },
      });
      const unchanged =
        current.length === input.categories.length &&
        current.every((row) => input.categories!.includes(row.slug));
      if (!unchanged) await assertCategories(input.categories);
    }

    // Going live is the same promise as POST /publish: a story needs a readable chapter.
    if (input.status && story.status === 'DRAFT' && isStoryReadable(input.status)) {
      const publishedChapters = await prisma.chapter.count({
        where: { storyId: id, status: 'PUBLISHED' },
      });
      if (publishedChapters === 0) {
        throw conflict('no_chapters', 'Publish at least one chapter before publishing the story');
      }
    }

    const updated = await prisma.story.update({
      where: { id },
      data: {
        ...(input.title ? { title: input.title } : {}),
        ...(input.description ? { description: input.description } : {}),
        ...(input.language ? { language: input.language } : {}),
        ...(input.categories
          ? {
              // The schema requires at least one category, so the shelf always exists.
              category: input.categories[0]!,
              categories: {
                deleteMany: {},
                create: input.categories.map((slug, rank) => ({ slug, rank })),
              },
            }
          : {}),
        ...(input.coverUrl !== undefined ? { coverUrl: input.coverUrl } : {}),
        ...(input.tags
          ? { tags: { deleteMany: {}, create: tagRows(input.tags) } }
          : {}),
        ...(input.status
          ? {
              status: input.status,
              // Leaving the draft state releases the story, so the release date is stamped once.
              ...(isStoryReadable(input.status) && !story.publishedAt
                ? { publishedAt: new Date() }
                : {}),
            }
          : {}),
      },
      include: storyInclude,
    });
    // A story that just went live is news; an edit to a draft is not.
    if (isStoryReadable(updated.status) && !isStoryReadable(story.status)) {
      void announceStoryUpdate(id);
    }
    return toStorySummary(updated);
  });

  app.post('/stories/:id/publish', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const story = await findStoryOrThrow(id);
    if (story.authorId !== auth.id && !hasRole(auth.role, ['ADMIN'])) throw forbidden();

    const publishedChapters = await prisma.chapter.count({
      where: { storyId: id, status: 'PUBLISHED' },
    });
    if (publishedChapters === 0) {
      throw conflict('no_chapters', 'Publish at least one chapter before publishing the story');
    }

    // An admin or a trusted author goes live at once; everyone else queues for review.
    const needsReview = config.moderation.requireReview && !hasRole(auth.role, ['ADMIN']);
    const updated = await prisma.story.update({
      where: { id },
      data: needsReview
        ? { status: 'DRAFT', reviewStatus: 'PENDING', publishedAt: null }
        : {
            status: 'ONGOING',
            reviewStatus: 'APPROVED',
            publishedAt: story.publishedAt ?? new Date(),
          },
      include: storyInclude,
    });
    if (needsReview) {
      await notify({
        userId: auth.id,
        type: 'SYSTEM',
        titleKey: 'notifStoryReviewTitle',
        bodyKey: 'notifStoryReviewBody',
        href: `/story/${updated.slug}`,
      });
    } else if (!isStoryReadable(story.status)) {
      void announceStoryUpdate(id);
    }
    return toStorySummary(updated);
  });

  /** Takes a live story back to drafts (PRD §13); its chapters are untouched. */
  app.post('/stories/:id/unpublish', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const story = await findStoryOrThrow(id);
    if (story.authorId !== auth.id && !hasRole(auth.role, ['ADMIN'])) throw forbidden();

    const updated = await prisma.story.update({
      where: { id },
      // Approval stays: the writer asked to hide the story, not staff to review it again.
      data: { status: 'DRAFT', publishAt: null },
      include: storyInclude,
    });
    return toStorySummary(updated);
  });

  /** The story page as the writer sees it while it is still a draft. */
  app.get('/stories/:id/preview', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    const story = await findStoryOrThrow(id);
    if (story.authorId !== auth.id && !hasRole(auth.role, ['ADMIN'])) throw forbidden();

    const chapters = await prisma.chapter.findMany({
      where: { storyId: id },
      orderBy: { index: 'asc' },
    });
    const writerBadge = (await writerBadgesFor([story.authorId])).get(story.authorId) ?? false;
    return {
      ...toStorySummary({ ...story, authorWriterBadge: writerBadge }),
      chapters: chapters.map((chapter) => toChapterSummary(chapter, true)),
      adsEnabled: story.adsEnabled,
      rewardedAdsEnabled: story.rewardedAdsEnabled,
      isFollowingAuthor: false,
      myRating: null,
      myReviewed: false,
      myReaction: null,
      isSaved: false,
      progress: null,
      draft: true,
      reviewStatus: story.reviewStatus,
      reviewNote: story.reviewNote,
    };
  });

  app.get('/me/stories', async (req) => {
    const auth = await app.authenticate(req);
    const query = req.query as { limit?: string; cursor?: string };
    // The writer's shelf used to load every story they ever wrote; page it instead.
    const limit = Math.min(200, Math.max(1, Number(query.limit) || 50));
    const stories = await prisma.story.findMany({
      where: { authorId: auth.id },
      include: storyInclude,
      orderBy: { updatedAt: 'desc' },
      take: limit,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    // The writer's own shelf also carries the review verdict, which readers never see.
    return stories.map((story) => ({
      ...toStorySummary(story),
      reviewStatus: story.reviewStatus,
      reviewNote: story.reviewNote,
    }));
  });

  app.get('/writers/:id', async (req) => {
    const { id } = req.params as { id: string };
    const viewer = await loadUserFromRequest(req);
    const author = await prisma.user.findUnique({ where: { id } });
    if (!author || author.role === 'READER') throw notFound('Writer not found');

    const [storyCount, followerCount, following] = await Promise.all([
      prisma.story.count({ where: { authorId: id, status: { in: [...STORY_READABLE_STATUS] } } }),
      prisma.follow.count({ where: { followingId: id, status: 'ACCEPTED' } }),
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
      isFollowing: following?.status === 'ACCEPTED',
      writerBadge: (await writerStanding(id)).writerBadge,
    };
  });

  /**
   * Kept for older clients; the follow button now lives on `/users/:id/follow`
   * and both routes go through the same service so a private profile still asks.
   */
  app.post('/writers/:id/follow', async (req) => {
    const auth = await app.authenticate(req);
    const { id } = req.params as { id: string };
    if (id === auth.id) throw conflict('self_follow', 'You cannot follow yourself');

    const author = await prisma.user.findUnique({
      where: { id },
      select: { id: true, displayName: true, profileVisibility: true },
    });
    if (!author) throw notFound('Writer not found');

    const result = await toggleFollow(auth, author);
    return { following: result.following, followerCount: result.followerCount };
  });

  /** Machine translations already made for a story. Public: readers pick a language. */
  app.get('/stories/:id/translations', async (req) => {
    const { id } = req.params as { id: string };
    const [storyRows, chapterRows] = await Promise.all([
      prisma.storyTranslation.findMany({ where: { storyId: id, status: 'READY' } }),
      prisma.chapterTranslation.findMany({
        where: { status: 'READY', chapter: { storyId: id } },
      }),
    ]);
    return {
      providerConfigured: translateConfigured(),
      story: storyRows.map((row) => ({
        storyId: row.storyId,
        locale: row.locale,
        title: row.title,
        description: row.description,
        provider: row.provider,
      })),
      chapters: chapterRows.map((row) => ({
        chapterId: row.chapterId,
        locale: row.locale,
        title: row.title,
        body: row.body,
        provider: row.provider,
      })),
    };
  });

  /**
   * Runs machine translation for a story's copy (and one free chapter, if asked)
   * and stores the result so a reader never waits for the provider.
   */
  app.post(
    '/stories/:id/translate',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req) => {
      const auth = await app.authenticate(req);
      const { id } = req.params as { id: string };
      const input = parse(translateStorySchema, req.body);
      const story = await findStoryOrThrow(id);
      if (story.authorId !== auth.id && !hasRole(auth.role, ['ADMIN'])) throw forbidden();
      if (input.locale === story.language) {
        throw conflict('same_language', 'This story is already in that language');
      }
      await assertContentLanguage(input.locale);

      const chapter = input.chapterId
        ? await prisma.chapter.findFirst({ where: { id: input.chapterId, storyId: id } })
        : null;
      if (input.chapterId && !chapter) throw notFound('Chapter not found');
      if (chapter && chapter.status !== 'PUBLISHED') {
        throw conflict('chapter_not_public', 'Only published chapters can be translated');
      }

      const title = await translateText(story.title, story.language, input.locale);
      const description = await translateText(story.description, story.language, input.locale);
      const storyRow = await prisma.storyTranslation.upsert({
        where: { storyId_locale: { storyId: id, locale: input.locale } },
        create: {
          storyId: id,
          locale: input.locale,
          title: title.text,
          description: description.text,
          provider: title.provider,
        },
        update: {
          title: title.text,
          description: description.text,
          provider: title.provider,
          status: 'READY',
        },
      });

      let chapterRow = null;
      // Premium bodies stay encrypted; only free chapters get a plain-text translation.
      if (chapter && !chapter.isPremium && chapter.body) {
        const translated = await translateText(chapter.body, story.language, input.locale);
        chapterRow = await prisma.chapterTranslation.upsert({
          where: { chapterId_locale: { chapterId: chapter.id, locale: input.locale } },
          create: {
            chapterId: chapter.id,
            locale: input.locale,
            title: chapter.title,
            body: translated.text,
            provider: translated.provider,
          },
          update: { body: translated.text, provider: translated.provider, status: 'READY' },
        });
      }

      return {
        story: {
          storyId: storyRow.storyId,
          locale: storyRow.locale,
          title: storyRow.title,
          description: storyRow.description,
          provider: storyRow.provider,
        },
        chapter: chapterRow
          ? {
              chapterId: chapterRow.chapterId,
              locale: chapterRow.locale,
              title: chapterRow.title,
              body: chapterRow.body,
              provider: chapterRow.provider,
            }
          : null,
      };
    },
  );
}
